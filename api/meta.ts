import type { IncomingMessage, ServerResponse } from 'node:http'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { QUOTA_MESSAGE, isQuotaError, requireUser } from './_lib/clients.js'
import {
  getNotificationSettings,
  notifyLead,
  notifySale,
  removePushSubscription,
  saveNotificationSettings,
  savePushSubscription,
  sendTestNotification,
  type NotificationSettings,
  type PushSubscriptionInput,
} from './_lib/notify.js'
import {
  MetaError,
  connect,
  getConnection,
  getMetaSettings,
  listMetaAssets,
  loginUrl,
  readAdCreatives,
  readAds,
  readBillingAndCampaigns,
  readCampaignNames,
  readPixels,
  readState,
  saveLeads,
  saveMetaSettings,
  sendCapiPurchase,
  setCampaignStatus,
  syncAds,
  validSignature,
  verifyToken,
  type MetaSettings,
} from './_lib/meta.js'

// Lead notifications are signed over the exact bytes Meta sent, so the runtime must not parse the body first.
export const config = { helpers: false }

const MAX_REPORT_DAYS = 400
const DATE = /^\d{4}-\d{2}-\d{2}$/

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks)
}

async function readJson<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const raw = (await readBody(req)).toString().trim()
  if (!raw) return {} as T
  return JSON.parse(raw) as T
}

function closeWindow(res: ServerResponse, title: string, detail: string) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(`<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font-family:system-ui;max-width:420px;margin:15vh auto;padding:0 16px;text-align:center"><h1 style="font-size:20px">${title}</h1><p>${detail}</p>
<script>if(window.opener){window.opener.postMessage('meta-connected',location.origin);setTimeout(function(){window.close()},1500)}</script></body></html>`)
}

async function callback(res: ServerResponse, url: URL) {
  const state = readState(url.searchParams.get('state') ?? '')
  const code = url.searchParams.get('code')
  if (!state || !code) {
    res.statusCode = 400
    return closeWindow(res, 'Gagal menghubungkan', 'Izin dibatalkan atau tautan kedaluwarsa. Tutup halaman ini, lalu coba lagi dari dashboard.')
  }
  try {
    await connect(code, state.userId)
    closeWindow(res, 'Meta terhubung', 'Halaman ini bisa ditutup. Kembali ke dashboard.')
  } catch (error) {
    console.error('Meta connect failed:', error)
    res.statusCode = 500
    closeWindow(res, 'Gagal menghubungkan', 'Meta menolak sambungan. Coba lagi, atau minta admin memeriksa Vercel Logs.')
  }
}

async function webhook(req: IncomingMessage, res: ServerResponse, url: URL) {
  if (req.method === 'GET') {
    const token = verifyToken()
    const allowed = token && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === token
    res.statusCode = allowed ? 200 : 403
    return res.end(allowed ? url.searchParams.get('hub.challenge') ?? '' : 'Forbidden')
  }
  const body = await readBody(req)
  const signature = req.headers['x-hub-signature-256']
  if (typeof signature !== 'string' || !validSignature(body, signature)) {
    res.statusCode = 401
    return res.end('Invalid signature')
  }
  await saveLeads(JSON.parse(body.toString()))
  res.end('OK')
}

async function cronSync(req: IncomingMessage, res: ServerResponse) {
  const secret = process.env.CRON_SECRET?.trim()
  const authHeader = req.headers.authorization || ''
  const isVercelCron = Boolean(req.headers['x-vercel-cron'])
  if (secret && authHeader !== `Bearer ${secret}` && !isVercelCron) {
    res.statusCode = 401
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify({ error: 'Unauthorized cron request.' }))
  }
  const connection = await getConnection()
  if (!connection) {
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify({ synced: false, reason: 'not-connected' }))
  }
  const result = await syncAds(connection, true)
  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json')
  return res.end(JSON.stringify(result))
}

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? '/', 'https://internal')
  const action = url.searchParams.get('action') ?? url.pathname.split('/').pop()

  try {
    if (action === 'callback') return await callback(response, url)
    if (action === 'lead-webhook') return await webhook(request, response, url)
    if (action === 'cron-sync' && request.method === 'GET') return await cronSync(request, response)
    if (action === 'notify-lead' && request.method === 'POST') {
      // Public on purpose (a visitor just sent the form); notifyLead only trusts the lead id and checks it server-side.
      let leadId: unknown
      try { leadId = (JSON.parse((await readBody(request)).toString()) as { leadId?: unknown }).leadId } catch { leadId = undefined }
      const result = await notifyLead(leadId)
      response.statusCode = result.status
      response.setHeader('Content-Type', 'application/json')
      return response.end(JSON.stringify(result.body))
    }

    // requireUser answers through the helpers that are turned off above.
    const res = response as VercelResponse
    res.status = (code: number) => { response.statusCode = code; return res }
    res.json = (value: unknown) => {
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify(value))
      return res
    }
    const allowedRoles = action === 'campaigns' || action === 'capi-purchase' || action === 'notify-sale' ? ['cs', 'admin'] : ['admin']
    const user = await requireUser(request as VercelRequest, res, allowedRoles)
    if (!user) return

    if (action === 'notify-sale' && request.method === 'POST') {
      const body = await readJson<{
        saleId?: string; date?: string; staffName?: string; customer?: string; product?: string; amount?: number; source?: string; notes?: string
      }>(request)
      const result = await notifySale({
        saleId: body.saleId,
        date: body.date,
        staffName: body.staffName || user.name,
        customer: body.customer,
        product: body.product,
        amount: Number(body.amount) || 0,
        source: body.source,
        notes: body.notes,
      })
      return res.json(result)
    }

    if (action === 'notify-settings' && request.method === 'GET') {
      return res.json(await getNotificationSettings())
    }

    if (action === 'notify-settings' && request.method === 'POST') {
      const body = await readJson<Partial<NotificationSettings>>(request)
      const settings = await saveNotificationSettings(body)
      return res.json({ settings })
    }

    if (action === 'push-subscribe' && request.method === 'POST') {
      const body = await readJson<{ subscription?: PushSubscriptionInput; label?: string }>(request)
      if (!body.subscription) return res.status(400).json({ error: 'Data subscription push tidak ditemukan.' })
      return res.json(await savePushSubscription(user.id, body.subscription, body.label))
    }

    if (action === 'push-unsubscribe' && request.method === 'POST') {
      const body = await readJson<{ endpoint?: string; id?: string }>(request)
      return res.json(await removePushSubscription(body.endpoint || body.id || ''))
    }

    if (action === 'push-test' && request.method === 'POST') {
      return res.json(await sendTestNotification())
    }

    if (action === 'campaigns' && request.method === 'GET') return res.json({ names: await readCampaignNames() })

    if (action === 'capi-purchase' && request.method === 'POST') {
      const body = await readJson<{ saleId?: string; amount?: number; product?: string; customer?: string; phone?: string; source?: string }>(request)
      const result = await sendCapiPurchase({
        saleId: body.saleId,
        amount: Number(body.amount) || 0,
        product: body.product,
        customer: body.customer,
        phone: body.phone,
        source: body.source,
      })
      return res.json(result)
    }

    if (action === 'settings' && request.method === 'GET') {
      return res.json({ settings: await getMetaSettings() })
    }

    if (action === 'settings' && request.method === 'POST') {
      const body = await readJson<Partial<MetaSettings>>(request)
      const connection = await getConnection()
      const settings = await saveMetaSettings(body, connection)
      return res.json({ settings })
    }

    if (action === 'assets' && request.method === 'GET') {
      const connection = await getConnection()
      if (!connection) return res.json({ adAccounts: [], pages: [] })
      return res.json(await listMetaAssets(connection))
    }

    if (action === 'campaigns-live' && request.method === 'GET') {
      const connection = await getConnection()
      if (!connection) return res.json({ billing: null, campaigns: [] })
      return res.json(await readBillingAndCampaigns(connection))
    }

    if (action === 'campaign-status' && request.method === 'POST') {
      const connection = await getConnection()
      if (!connection) return res.status(400).json({ error: 'Meta belum dihubungkan.' })
      const body = await readJson<{ campaignId?: string; status?: string }>(request)
      const status = body.status === 'ACTIVE' ? 'ACTIVE' : body.status === 'PAUSED' ? 'PAUSED' : null
      if (!body.campaignId || !status) return res.status(400).json({ error: 'ID kampanye atau status tidak valid.' })
      return res.json(await setCampaignStatus(connection, body.campaignId, status))
    }

    if (action === 'creatives' && request.method === 'GET') {
      const connection = await getConnection()
      if (!connection) return res.json({ creatives: [] })
      const from = url.searchParams.get('from') ?? ''
      const to = url.searchParams.get('to') ?? ''
      if (!DATE.test(from) || !DATE.test(to) || from > to) return res.status(400).json({ error: 'Rentang tanggal tidak valid.' })
      return res.json({ creatives: await readAdCreatives(connection, from, to) })
    }

    if (action === 'pixels' && request.method === 'GET') {
      const connection = await getConnection()
      return res.json({ pixels: connection ? await readPixels(connection) : [] })
    }

    if (action === 'connect' && request.method === 'POST') return res.json({ url: loginUrl(user.id) })

    if (action === 'status' && request.method === 'GET') {
      const [connection, settings] = await Promise.all([getConnection(), getMetaSettings()])
      return res.json(connection ? {
        connected: true,
        pageName: connection.pageName,
        pageError: connection.pageError,
        expiresAt: connection.expiresAt,
        lastSyncAt: connection.lastSyncAt,
        lastError: connection.lastError,
        needsReconnect: connection.needsReconnect,
        lastCapiAt: connection.lastCapiAt ?? null,
        lastCapiError: connection.lastCapiError ?? null,
        capiSentCount: connection.capiSentCount ?? 0,
        settings,
      } : { connected: false, settings })
    }

    if (action === 'sync' && request.method === 'POST') {
      const connection = await getConnection()
      if (!connection) return res.status(400).json({ error: 'Meta belum dihubungkan.' })
      return res.json(await syncAds(connection, url.searchParams.get('force') === '1'))
    }

    if (action === 'report' && request.method === 'GET') {
      const from = url.searchParams.get('from') ?? ''
      const to = url.searchParams.get('to') ?? ''
      if (!DATE.test(from) || !DATE.test(to) || from > to) return res.status(400).json({ error: 'Rentang tanggal tidak valid.' })
      if (new Date(to).getTime() - new Date(from).getTime() > MAX_REPORT_DAYS * 86_400_000) return res.status(400).json({ error: `Rentang maksimal ${MAX_REPORT_DAYS} hari.` })
      return res.json({ days: await readAds(from, to) })
    }

    return res.status(404).json({ error: 'Perintah tidak dikenal.' })
  } catch (error) {
    console.error('Meta request failed:', action, error)
    response.statusCode = isQuotaError(error) ? 503 : error instanceof MetaError ? 502 : 500
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({ error: isQuotaError(error) ? QUOTA_MESSAGE : error instanceof Error ? error.message.slice(0, 300) : 'Gagal menghubungi Meta.' }))
  }
}
