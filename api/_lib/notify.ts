import { createHash } from 'node:crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { firestore } from './clients.js'

const clean = (value: unknown, max = 140) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)

const settingsDoc = () => firestore.doc('notificationSettings/main')
const subscriptionsCol = () => firestore.collection('notificationSubscriptions')

export type NotificationSettings = {
  emailEnabled: boolean
  emailTo: string
  emailFrom: string
  pushEnabled: boolean
}

export type PushSubscriptionInput = {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

const getResendKey = () => process.env.RESEND_API_KEY?.trim() || ''
const getDefaultFrom = () => process.env.RESEND_FROM?.trim() || 'Sobat Guru Digital <onboarding@resend.dev>'
const getVapidPublic = () => process.env.VAPID_PUBLIC_KEY?.trim() || ''
const getVapidPrivate = () => process.env.VAPID_PRIVATE_KEY?.trim() || ''
const getVapidSubject = () => process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@sobatgurudigital.com'

type WebPushLib = typeof import('web-push')
async function configureWebPush(): Promise<WebPushLib | null> {
  const pub = getVapidPublic()
  const priv = getVapidPrivate()
  if (!pub || !priv) return null
  try {
    const mod = await import('web-push') as unknown as { default?: WebPushLib } & WebPushLib
    const lib = (mod.default ?? mod) as WebPushLib
    lib.setVapidDetails(getVapidSubject(), pub, priv)
    return lib
  } catch {
    return null
  }
}

export async function getNotificationSettings(): Promise<{
  settings: NotificationSettings
  resendConfigured: boolean
  pushConfigured: boolean
  vapidPublicKey: string
  devices: { id: string; label: string; updatedAt: string | null }[]
}> {
  const [snap, subSnap] = await Promise.all([settingsDoc().get(), subscriptionsCol().limit(50).get()])
  const data = (snap.exists ? snap.data() : {}) as Partial<NotificationSettings>
  const settings: NotificationSettings = {
    emailEnabled: data.emailEnabled !== undefined ? Boolean(data.emailEnabled) : true,
    emailTo: typeof data.emailTo === 'string' ? data.emailTo.trim() : (process.env.NOTIFY_EMAIL_TO?.trim() || ''),
    emailFrom: typeof data.emailFrom === 'string' && data.emailFrom.trim() ? data.emailFrom.trim() : getDefaultFrom(),
    pushEnabled: data.pushEnabled !== undefined ? Boolean(data.pushEnabled) : true,
  }
  const devices = subSnap.docs.map((d) => {
    const item = d.data()
    return {
      id: d.id,
      label: typeof item.label === 'string' ? item.label : 'Perangkat Browser',
      updatedAt: typeof item.updatedAtIso === 'string' ? item.updatedAtIso : null,
    }
  })

  return {
    settings,
    resendConfigured: Boolean(getResendKey()),
    pushConfigured: Boolean(getVapidPublic() && getVapidPrivate()),
    vapidPublicKey: getVapidPublic(),
    devices,
  }
}

export async function saveNotificationSettings(patch: Partial<NotificationSettings>): Promise<NotificationSettings> {
  const current = (await getNotificationSettings()).settings
  const next: NotificationSettings = {
    emailEnabled: patch.emailEnabled !== undefined ? Boolean(patch.emailEnabled) : current.emailEnabled,
    emailTo: patch.emailTo !== undefined ? clean(patch.emailTo, 300) : current.emailTo,
    emailFrom: patch.emailFrom !== undefined ? (clean(patch.emailFrom, 160) || getDefaultFrom()) : current.emailFrom,
    pushEnabled: patch.pushEnabled !== undefined ? Boolean(patch.pushEnabled) : current.pushEnabled,
  }
  await settingsDoc().set(next, { merge: true })
  return next
}

const subId = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex').slice(0, 32)

export async function savePushSubscription(userId: string, sub: PushSubscriptionInput, label?: string) {
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
    throw new Error('Subscription push browser tidak valid.')
  }
  const id = subId(sub.endpoint)
  await subscriptionsCol().doc(id).set({
    userId,
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    label: clean(label || 'Perangkat Admin', 100),
    updatedAtIso: new Date().toISOString(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true })
  return { id }
}

export async function removePushSubscription(endpointOrId: string) {
  const raw = String(endpointOrId || '').trim()
  if (!raw) return { removed: false }
  const id = raw.startsWith('http') ? subId(raw) : raw
  await subscriptionsCol().doc(id).delete().catch(() => undefined)
  return { removed: true }
}

async function sendResendEmail(toList: string[], from: string, subject: string, html: string) {
  const apiKey = getResendKey()
  if (!apiKey) return { sent: false, reason: 'RESEND_API_KEY belum diisi di Vercel.' }
  if (!toList.length) return { sent: false, reason: 'Email penerima belum diisi di pengaturan.' }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from, to: toList, subject, html }),
  })
  const json = await response.json().catch(() => ({})) as { id?: string; message?: string; error?: { message?: string } }
  if (!response.ok) {
    return { sent: false, reason: json.message || json.error?.message || `Resend HTTP ${response.status}` }
  }
  return { sent: true, id: json.id }
}

async function sendWebPushToAll(payload: { title: string; body: string; url?: string; tag?: string }) {
  const webpush = await configureWebPush()
  if (!webpush) return { sent: 0, total: 0, reason: 'VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY belum diisi / valid di Vercel.' }
  const snap = await subscriptionsCol().limit(50).get()
  if (snap.empty) return { sent: 0, total: 0, reason: 'Belum ada perangkat yang mengaktifkan push notification.' }

  let sent = 0
  const bodyStr = JSON.stringify(payload)
  await Promise.all(
    snap.docs.map(async (docSnap) => {
      const data = docSnap.data()
      if (!data.endpoint || !data.keys?.p256dh || !data.keys?.auth) return
      try {
        await webpush.sendNotification(
          { endpoint: data.endpoint, keys: { p256dh: data.keys.p256dh, auth: data.keys.auth } },
          bodyStr,
        )
        sent++
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode
        if (statusCode === 404 || statusCode === 410) {
          await docSnap.ref.delete().catch(() => undefined)
        }
      }
    }),
  )
  return { sent, total: snap.size }
}

export async function notifySale(input: {
  saleId?: string
  date?: string
  staffName?: string
  customer?: string
  product?: string
  amount: number
  source?: string
  notes?: string
}) {
  const { settings } = await getNotificationSettings()
  const amount = Math.round(Number(input.amount) || 0)
  const rp = `Rp ${amount.toLocaleString('id-ID')}`
  const staff = clean(input.staffName || 'Admin', 80)
  const customer = clean(input.customer || '-', 100)
  const product = clean(input.product || 'Paket Modul Digital', 140)
  const date = clean(input.date || new Date().toISOString().slice(0, 10), 20)
  const source = clean(input.source || '-', 40)
  const notes = clean(input.notes || '-', 200)

  const results: { email?: unknown; push?: unknown } = {}

  if (settings.emailEnabled && settings.emailTo) {
    const toList = settings.emailTo.split(',').map((e) => e.trim()).filter((e) => e.includes('@'))
    const html = `
      <div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
        <div style="background:#0f2942;color:#fff;padding:18px 22px;">
          <div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#93c5fd;font-weight:700;">SOBAT GURU DIGITAL</div>
          <h2 style="margin:4px 0 0;font-size:18px;">Closing Penjualan Baru Masuk!</h2>
        </div>
        <div style="padding:20px 22px;background:#fff;color:#0f172a;font-size:14px;">
          <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:12px 16px;margin-bottom:16px;">
            <div style="font-size:11px;color:#166534;font-weight:700;text-transform:uppercase;">Nominal Closing</div>
            <div style="font-size:24px;font-weight:900;color:#15803d;margin-top:2px;">${rp}</div>
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <tr><td style="padding:6px 0;color:#64748b;width:130px;">Tanggal</td><td style="padding:6px 0;font-weight:600;">${date}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Staff Sales</td><td style="padding:6px 0;font-weight:700;color:#1e3a8a;">${staff}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Kustomer</td><td style="padding:6px 0;font-weight:600;">${customer}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Produk / Paket</td><td style="padding:6px 0;font-weight:600;">${product}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Sumber</td><td style="padding:6px 0;">${source}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Catatan</td><td style="padding:6px 0;">${notes}</td></tr>
          </table>
        </div>
        <div style="background:#f8fafc;padding:10px 22px;font-size:11px;color:#94a3b8;border-top:1px solid #e2e8f0;">
          Notifikasi otomatis Dashboard Sobat Guru Digital
        </div>
      </div>`
    results.email = await sendResendEmail(toList, settings.emailFrom, `[Closing Baru] ${rp} — ${customer} (${staff})`, html)
  }

  if (settings.pushEnabled) {
    results.push = await sendWebPushToAll({
      title: `Closing Baru ${rp} 🎉`,
      body: `${staff} closing ${customer} — ${product}`,
      url: '/',
      tag: input.saleId ? `sale-${input.saleId}` : 'sgd-sale',
    })
  }

  return results
}

export async function sendTestNotification() {
  return notifySale({
    saleId: `test_${Date.now()}`,
    date: new Date().toISOString().slice(0, 10),
    staffName: 'Tes Sistem',
    customer: 'Bpk/Ibu Contoh (Uji Notifikasi)',
    product: 'Paket Modul Ajar Lengkap',
    amount: 150000,
    source: 'Meta',
    notes: 'Ini adalah pesan uji coba dari Pengaturan Notifikasi Sobat Guru Digital.',
  })
}

/** Kept as a no-op for backward compatibility with existing lead form calls (Telegram removed per owner request). */
export async function notifyLead(_leadId: unknown): Promise<{ status: number; body: { sent?: boolean; reason?: string } }> {
  return { status: 200, body: { sent: false, reason: 'disabled' } }
}
