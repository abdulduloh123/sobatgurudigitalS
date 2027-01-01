import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { FieldValue, type QueryDocumentSnapshot } from 'firebase-admin/firestore'
import { QUOTA_MESSAGE, firebaseAuth, firestore, isQuotaError, requireUser } from '../_lib/clients.js'

const scrypt = promisify(scryptCallback)
const APP_ID = process.env.FIREBASE_PROJECT_ID || 'sobatguru-digital'
const users = () => firestore.collection(`artifacts/${APP_ID}/public/data/usersData`)
const salesCol = () => firestore.collection(`artifacts/${APP_ID}/public/data/salesData`)
const payoutsCol = () => firestore.collection(`artifacts/${APP_ID}/public/data/payoutsData`)
const credentials = () => firestore.collection('internalAuth')
const HASH_BYTES = 64

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  const hash = await scrypt(password, salt, HASH_BYTES) as Buffer
  return { salt, passwordHash: hash.toString('hex') }
}

async function matchesPassword(password: string, salt: unknown, passwordHash: unknown) {
  if (typeof salt !== 'string' || typeof passwordHash !== 'string' || !/^[a-f\d]{128}$/i.test(passwordHash)) return false
  const actual = await scrypt(password, salt, HASH_BYTES) as Buffer
  const expected = Buffer.from(passwordHash, 'hex')
  return expected.length === actual.length && timingSafeEqual(actual, expected)
}

/** One-time migration: hash legacy passwords and remove them from browser-readable staff records. */
async function migrateLegacyPasswords(accountDocs: QueryDocumentSnapshot[]) {
  const legacy = accountDocs.filter((entry) => typeof entry.data().password === 'string')
  if (!legacy.length) return
  const authRefs = legacy.map((entry) => credentials().doc(entry.id))
  const stored = await firestore.getAll(...authRefs)

  let batch = firestore.batch()
  let operations = 0
  for (let i = 0; i < legacy.length; i++) {
    const entry = legacy[i]
    const data = entry.data()
    const authRef = authRefs[i]
    if (!stored[i].exists) {
      const hashed = await hashPassword(data.password as string)
      batch.set(authRef, {
        username: data.username,
        name: data.name ?? '',
        role: data.role ?? 'staff',
        ...hashed,
        updatedAt: FieldValue.serverTimestamp(),
      })
      operations++
    }
    batch.update(entry.ref, { password: FieldValue.delete() })
    operations++
    if (operations >= 400) {
      await batch.commit()
      batch = firestore.batch()
      operations = 0
    }
  }
  if (operations) await batch.commit()
}

/** Keeps historical sales & commission payouts synced when a staff member's display name changes. */
async function renameStaffHistory(oldName: string, newName: string) {
  if (!oldName || !newName || oldName === newName) return
  const [salesSnap, payoutsSnap] = await Promise.all([
    salesCol().where('staffName', '==', oldName).get(),
    payoutsCol().where('staffName', '==', oldName).get(),
  ])
  const allDocs = [...salesSnap.docs, ...payoutsSnap.docs]
  if (!allDocs.length) return

  let batch = firestore.batch()
  let count = 0
  for (const d of allDocs) {
    batch.update(d.ref, { staffName: newName })
    count++
    if (count >= 400) {
      await batch.commit()
      batch = firestore.batch()
      count = 0
    }
  }
  if (count > 0) await batch.commit()
}

/** PUT /api/auth/internal-session — update own profile (staff/admin) or edit any staff account (admin). */
async function handleUpdateAccount(req: VercelRequest, res: VercelResponse) {
  const actor = await requireUser(req, res, ['cs', 'admin'])
  if (!actor) return

  const body = typeof req.body === 'object' && req.body !== null ? req.body as Record<string, unknown> : {}
  const requestedId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : actor.id
  const isSelf = requestedId === actor.id
  if (!isSelf && actor.role !== 'admin') {
    return res.status(403).json({ error: 'Anda hanya dapat mengubah profil akun sendiri.' })
  }

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : ''
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : ''

  if (!name || name.length > 120) return res.status(400).json({ error: 'Nama lengkap wajib diisi (maks 120 karakter).' })
  if (!username || username.length > 128) return res.status(400).json({ error: 'Username wajib diisi.' })
  if (newPassword && (newPassword.length < 8 || newPassword.length > 256)) {
    return res.status(400).json({ error: 'Password baru minimal 8 karakter.' })
  }

  try {
    const userRef = users().doc(requestedId)
    const authRef = credentials().doc(requestedId)
    const [userSnap, authSnap] = await Promise.all([userRef.get(), authRef.get()])
    if (!userSnap.exists || !authSnap.exists) {
      return res.status(404).json({ error: 'Akun tidak ditemukan.' })
    }

    const oldData = userSnap.data() || {}
    const authData = authSnap.data() || {}
    const oldName = typeof oldData.name === 'string' ? oldData.name : ''
    const oldUsername = typeof oldData.username === 'string' ? oldData.username : ''
    const role = (authData.role ?? oldData.role ?? 'staff') as 'admin' | 'staff'

    // If changing own password, verify current password first.
    if (newPassword && isSelf) {
      if (!currentPassword) {
        return res.status(400).json({ error: 'Masukkan password lama untuk mengganti password.' })
      }
      const ok = await matchesPassword(currentPassword, authData.salt, authData.passwordHash)
      if (!ok) return res.status(401).json({ error: 'Password lama tidak sesuai.' })
    }

    // Check username uniqueness if username changed.
    if (username !== oldUsername) {
      const dup = await users().where('username', '==', username).limit(2).get()
      if (dup.docs.some((d) => d.id !== requestedId)) {
        return res.status(409).json({ error: 'Username sudah digunakan akun lain.' })
      }
    }

    const authUpdate: Record<string, unknown> = {
      name,
      username,
      updatedAt: FieldValue.serverTimestamp(),
    }
    if (newPassword) {
      const hashed = await hashPassword(newPassword)
      authUpdate.salt = hashed.salt
      authUpdate.passwordHash = hashed.passwordHash
    }

    const batch = firestore.batch()
    batch.update(userRef, { name, username })
    batch.update(authRef, authUpdate)
    await batch.commit()

    if (oldName && oldName !== name) {
      await renameStaffHistory(oldName, name)
    }

    let token: string | undefined
    if (isSelf) {
      const samplesRole = role === 'admin' ? 'admin' : 'cs'
      token = await firebaseAuth.createCustomToken(requestedId, {
        samplesRole,
        internalRole: role,
        internalName: name.slice(0, 80),
      })
    }

    return res.json({
      ok: true,
      token,
      user: { id: requestedId, name, username, role },
    })
  } catch (error) {
    const value = error as { code?: unknown; message?: unknown }
    console.error('Update internal account failed:', { code: value?.code, message: value?.message })
    return res.status(503).json({ error: isQuotaError(error) ? QUOTA_MESSAGE : 'Gagal memperbarui akun.' })
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'PUT') return handleUpdateAccount(req, res)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Gunakan POST atau PUT.' })
  const body = typeof req.body === 'object' && req.body !== null
    ? req.body as { username?: unknown; password?: unknown }
    : {}
  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  if (!username || !password || username.length > 128 || password.length > 256) {
    return res.status(400).json({ error: 'Masukkan username dan password.' })
  }

  try {
    const matches = await users().where('username', '==', username).limit(10).get()
    if (matches.empty) {
      const error = username.toLowerCase() === 'admin'
        ? 'Akun admin bawaan sudah dihentikan demi keamanan. Gunakan akun admin yang tersimpan di Manajemen Staff.'
        : 'Username atau password salah.'
      return res.status(401).json({ error })
    }
    const authDocs = await firestore.getAll(...matches.docs.map((entry) => credentials().doc(entry.id)))
    let index = -1
    for (let i = 0; i < matches.docs.length; i++) {
      const userData = matches.docs[i].data()
      const authData = authDocs[i].data()
      if (authDocs[i].exists) {
        if (await matchesPassword(password, authData?.salt, authData?.passwordHash)) { index = i; break }
      } else if (typeof userData.password === 'string' && userData.password === password) {
        index = i
        break
      }
    }

    if (index < 0) return res.status(401).json({ error: 'Username atau password salah.' })
    const account = matches.docs[index]
    const data = account.data()
    let role = authDocs[index].data()?.role ?? data.role
    if (role !== 'admin' && role !== 'staff') {
      return res.status(403).json({ error: 'Akun ini belum memiliki peran admin atau CS.' })
    }

    // Migrate every legacy record before issuing a session. This removes old
    // plaintext passwords before the browser receives any staff directory data.
    const allUsers = await users().get()
    await migrateLegacyPasswords(allUsers.docs)
    const secureAccount = await credentials().doc(account.id).get()
    role = secureAccount.data()?.role ?? role
    if (role !== 'admin' && role !== 'staff') return res.status(403).json({ error: 'Akun ini belum memiliki peran admin atau CS.' })

    const samplesRole = role === 'admin' ? 'admin' : 'cs'
    const token = await firebaseAuth.createCustomToken(account.id, {
      samplesRole,
      internalRole: role,
      internalName: typeof data.name === 'string' ? data.name.slice(0, 80) : username,
    })
    // Avoid returning any credential material to the browser.
    return res.json({ token, user: { id: account.id, username, name: data.name ?? username, role } })
  } catch (error) {
    const value = error as { code?: unknown; message?: unknown }
    console.error('Internal login failed:', { code: value?.code, message: value?.message })
    return res.status(503).json({ error: isQuotaError(error) ? QUOTA_MESSAGE : 'Server belum bisa menyiapkan login. Coba lagi sebentar.' })
  }
}
