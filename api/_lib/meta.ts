import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { firestore } from './clients.js'

const GRAPH = 'https://graph.facebook.com/v23.0'
const REDIRECT_URI = process.env.META_REDIRECT_URI?.trim() || 'https://www.mitragurudigitalindonesia.my.id/api/meta/callback'
const DEFAULT_PAGE_ID = process.env.META_PAGE_ID?.trim() || '729393246922816'
const DEFAULT_AD_COST_START = '2026-11-01'
const SCOPES = 'ads_read,ads_management,leads_retrieval,pages_show_list,pages_manage_metadata,pages_read_engagement,business_management'
const STATE_MS = 15 * 60_000
// A connected account refreshes when an admin opens the report, at most this often.
const FRESH_MS = 6 * 60 * 60_000
const FIRST_SYNC_DAYS = 90
const LATER_SYNC_DAYS = 7
// Raising this refills the stored days once, for when a new field is added to them.
const SYNC_VERSION = 2
const CHAT_ACTION = 'onsite_conversion.messaging_conversation_started_7d'

export const connectionRef = () => firestore.doc('metaConnection/main')
export const settingsRef = () => firestore.doc('metaConnection/settings')
export const campaignNames = () => firestore.doc('metaConnection/campaigns')
export const adsDaily = () => firestore.collection('adsDaily')
const leadsCollection = () => firestore.collection(`artifacts/${process.env.FIREBASE_PROJECT_ID || 'sobatguru-digital'}/public/data/leadsData`)

export type AdCampaign = { id: string; name: string; spend: number; impressions: number; clicks: number; chats: number }
export type Connection = {
  userToken: string
  pageToken: string | null
  pageId: string | null
  pageName: string | null
  pageError: string | null
  connectedBy: string
  connectedAt: string
  expiresAt: string | null
  lastSyncAt: string | null
  syncVersion?: number
  syncAccounts?: string
  lastError: string | null
  needsReconnect: boolean
  lastCapiAt?: string | null
  lastCapiError?: string | null
  capiSentCount?: number
}

export type MetaSettings = {
  adAccountIds: string[]
  pageId: string | null
  pixelId: string | null
  capiEnabled: boolean
  adCostStart: string
  maxCostPerChat: number
  maxSpendNoClosing: number
}

export type MetaAdAccountAsset = {
  id: string
  accountId: string
  name: string
  businessName: string | null
  currency: string
  accountStatus: number
  balance: number
  amountSpent: number
  spendCap: number
}

export type MetaPageAsset = {
  id: string
  name: string
}

export type LiveCampaign = {
  id: string
  name: string
  status: string
  effectiveStatus: string
  objective: string
  dailyBudget: number
  lifetimeBudget: number
}

export type AdCreativeRow = {
  adId: string
  adName: string
  adsetName: string
  campaignName: string
  thumbnailUrl: string | null
  spend: number
  impressions: number
  clicks: number
  chats: number
  ctr: number
}

function env(name: 'META_APP_ID' | 'META_APP_SECRET' | 'META_AD_ACCOUNT_ID') {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} belum diisi di Vercel.`)
  return value
}

function optionalEnv(name: 'META_AD_ACCOUNT_ID' | 'META_CAPI_TOKEN' | 'META_PIXEL_ID') {
  return process.env[name]?.trim() || ''
}

export const appSecret = () => env('META_APP_SECRET')

const normalizeAccountId = (raw: string) => {
  const cleaned = raw.trim().replace(/^act_/, '').replace(/[^0-9]/g, '')
  return cleaned ? `act_${cleaned}` : ''
}

const envAdAccounts = () =>
  optionalEnv('META_AD_ACCOUNT_ID')
    .split(',')
    .map(normalizeAccountId)
    .filter(Boolean)

export async function getMetaSettings(): Promise<MetaSettings> {
  const snapshot = await settingsRef().get()
  const stored = (snapshot.exists ? snapshot.data() : {}) as Partial<MetaSettings>
  const storedAccounts = Array.isArray(stored.adAccountIds)
    ? stored.adAccountIds.map((id) => normalizeAccountId(String(id))).filter(Boolean)
    : []
  const adAccountIds = storedAccounts.length > 0 ? storedAccounts : envAdAccounts()
  const pageId = typeof stored.pageId === 'string' && stored.pageId.trim() ? stored.pageId.trim() : DEFAULT_PAGE_ID
  const pixelId = typeof stored.pixelId === 'string' && stored.pixelId.trim()
    ? stored.pixelId.trim()
    : optionalEnv('META_PIXEL_ID') || null
  const adCostStart = typeof stored.adCostStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(stored.adCostStart)
    ? stored.adCostStart
    : DEFAULT_AD_COST_START
  const maxCostPerChat = Number.isFinite(Number(stored.maxCostPerChat)) && Number(stored.maxCostPerChat) > 0
    ? Math.round(Number(stored.maxCostPerChat))
    : 20_000
  const maxSpendNoClosing = Number.isFinite(Number(stored.maxSpendNoClosing)) && Number(stored.maxSpendNoClosing) > 0
    ? Math.round(Number(stored.maxSpendNoClosing))
    : 150_000

  return {
    adAccountIds,
    pageId,
    pixelId,
    capiEnabled: Boolean(stored.capiEnabled),
    adCostStart,
    maxCostPerChat,
    maxSpendNoClosing,
  }
}

export async function saveMetaSettings(patch: Partial<MetaSettings>, connection: Connection | null): Promise<MetaSettings> {
  const current = await getMetaSettings()
  const nextAccounts = Array.isArray(patch.adAccountIds)
    ? patch.adAccountIds.map((id) => normalizeAccountId(String(id))).filter(Boolean)
    : current.adAccountIds
  const nextPageId = patch.pageId !== undefined
    ? (typeof patch.pageId === 'string' && patch.pageId.trim() ? patch.pageId.trim() : null)
    : current.pageId
  const nextPixelId = patch.pixelId !== undefined
    ? (typeof patch.pixelId === 'string' && patch.pixelId.trim() ? patch.pixelId.trim().replace(/[^0-9]/g, '') || null : null)
    : current.pixelId
  const nextAdCostStart = typeof patch.adCostStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patch.adCostStart)
    ? patch.adCostStart
    : current.adCostStart
  const nextMaxCostPerChat = patch.maxCostPerChat !== undefined && Number.isFinite(Number(patch.maxCostPerChat)) && Number(patch.maxCostPerChat) > 0
    ? Math.round(Number(patch.maxCostPerChat))
    : current.maxCostPerChat
  const nextMaxSpendNoClosing = patch.maxSpendNoClosing !== undefined && Number.isFinite(Number(patch.maxSpendNoClosing)) && Number(patch.maxSpendNoClosing) > 0
    ? Math.round(Number(patch.maxSpendNoClosing))
    : current.maxSpendNoClosing

  const next: MetaSettings = {
    adAccountIds: nextAccounts,
    pageId: nextPageId,
    pixelId: nextPixelId,
    capiEnabled: patch.capiEnabled !== undefined ? Boolean(patch.capiEnabled) : current.capiEnabled,
    adCostStart: nextAdCostStart,
    maxCostPerChat: nextMaxCostPerChat,
    maxSpendNoClosing: nextMaxSpendNoClosing,
  }

  await settingsRef().set(next, { merge: true })

  // If the admin switched Page while connected, re-subscribe the newly selected Page for Instant Form leads.
  if (connection && next.pageId && next.pageId !== connection.pageId) {
    let pageToken: string | null = null
    let pageName: string | null = null
    let pageError: string | null = null
    try {
      const pages = await graph<{ data?: { id: string; name: string; access_token: string }[] }>(
        `${GRAPH}/me/accounts?${new URLSearchParams({ fields: 'id,name,access_token', limit: '100', access_token: connection.userToken })}`,
      )
      const page = pages.data?.find((item) => item.id === next.pageId)
      if (!page) throw new Error('Halaman Facebook yang dipilih tidak memiliki izin akses pada token saat ini. Klik Hubungkan ulang.')
      pageToken = page.access_token
      pageName = page.name
      await graph(`${GRAPH}/${page.id}/subscribed_apps`, {
        method: 'POST',
        body: new URLSearchParams({ subscribed_fields: 'leadgen', access_token: page.access_token }),
      })
    } catch (error) {
      pageError = error instanceof Error ? error.message.slice(0, 300) : 'Halaman gagal dihubungkan.'
    }
    await connectionRef().update({
      pageToken,
      pageId: pageToken ? next.pageId : null,
      pageName,
      pageError,
    })
  }

  return next
}

async function resolveAdAccounts(): Promise<string[]> {
  const settings = await getMetaSettings()
  if (settings.adAccountIds.length > 0) return settings.adAccountIds
  throw new Error('Belum ada Ad Account Meta yang dipilih. Pilih Ad Account di Pengaturan Meta atau isi META_AD_ACCOUNT_ID di Vercel.')
}

/** Errors from Meta, kept apart so an expired token can ask the admin to reconnect. */
export class MetaError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message)
  }
  get expired() {
    return this.code === 190 || this.code === 102
  }
}

async function graph<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const json = await response.json().catch(() => ({})) as T & { error?: { message?: string; code?: number } }
  if (!response.ok || json.error) throw new MetaError(json.error?.message || `Meta menolak permintaan (HTTP ${response.status}).`, json.error?.code)
  return json
}

const sign = (value: string) => createHmac('sha256', appSecret()).update(value).digest('base64url')

function sameText(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Facebook Login for Business apps pick permissions through a saved configuration instead of a scope list. */
export function loginUrl(userId: string) {
  const payload = Buffer.from(JSON.stringify({ userId, expires: Date.now() + STATE_MS })).toString('base64url')
  const params = new URLSearchParams({
    client_id: env('META_APP_ID'),
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    state: `${payload}.${sign(payload)}`,
  })
  const configId = process.env.META_LOGIN_CONFIG_ID?.trim()
  if (configId) params.set('config_id', configId)
  else params.set('scope', SCOPES)
  return `https://www.facebook.com/v23.0/dialog/oauth?${params}`
}

export function readState(state: string) {
  const [payload = '', signature = ''] = state.split('.')
  if (!payload || !sameText(signature, sign(payload))) return null
  const value = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { userId: string; expires: number }
  return value.expires > Date.now() ? value : null
}

/** Trades the login code for a long-lived token and subscribes the Page to lead notifications. */
export async function connect(code: string, userId: string) {
  const base = { client_id: env('META_APP_ID'), client_secret: appSecret() }
  const short = await graph<{ access_token: string }>(`${GRAPH}/oauth/access_token?${new URLSearchParams({ ...base, redirect_uri: REDIRECT_URI, code })}`)
  const long = await graph<{ access_token: string; expires_in?: number }>(`${GRAPH}/oauth/access_token?${new URLSearchParams({ ...base, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token })}`)
  const settings = await getMetaSettings()

  let pageToken: string | null = null
  let pageId: string | null = null
  let pageName: string | null = null
  let pageError: string | null = null
  try {
    const pages = await graph<{ data?: { id: string; name: string; access_token: string }[] }>(`${GRAPH}/me/accounts?${new URLSearchParams({ fields: 'id,name,access_token', limit: '100', access_token: long.access_token })}`)
    const page = pages.data?.find((item) => item.id === settings.pageId) ?? pages.data?.[0]
    if (!page) throw new Error('Halaman Facebook tidak ikut dipilih saat login.')
    pageToken = page.access_token
    pageId = page.id
    pageName = page.name
    await graph(`${GRAPH}/${page.id}/subscribed_apps`, {
      method: 'POST',
      body: new URLSearchParams({ subscribed_fields: 'leadgen', access_token: page.access_token }),
    })
  } catch (error) {
    pageError = error instanceof Error ? error.message.slice(0, 300) : 'Halaman gagal dihubungkan.'
  }

  const connection: Connection = {
    userToken: long.access_token,
    pageToken,
    pageId,
    pageName,
    pageError,
    connectedBy: userId,
    connectedAt: new Date().toISOString(),
    expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000).toISOString() : null,
    lastSyncAt: null,
    lastError: null,
    needsReconnect: false,
  }
  await connectionRef().set(connection, { merge: true })
}

export async function getConnection() {
  const snapshot = await connectionRef().get()
  return snapshot.exists ? snapshot.data() as Connection : null
}

const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10)

type InsightRow = { date_start: string; campaign_id: string; campaign_name: string; spend?: string; impressions?: string; clicks?: string; actions?: { action_type: string; value: string }[] }

async function fetchInsights(token: string, account: string, since: string, until: string) {
  const rows: InsightRow[] = []
  let url: string | undefined = `${GRAPH}/${account}/insights?${new URLSearchParams({
    level: 'campaign',
    time_increment: '1',
    fields: 'campaign_id,campaign_name,spend,impressions,clicks,actions',
    time_range: JSON.stringify({ since, until }),
    limit: '500',
    access_token: token,
  })}`
  while (url) {
    const page: { data?: InsightRow[]; paging?: { next?: string } } = await graph(url)
    rows.push(...page.data ?? [])
    url = page.paging?.next
  }
  return rows
}

/** Stores spend per day, one document a day, so a month of report costs about 30 reads. */
export async function syncAds(connection: Connection, force = false) {
  const accounts = await resolveAdAccounts()
  const accountKey = accounts.join(',')
  // Adding an account or a stored field refills the earlier days once.
  const current = connection.syncVersion === SYNC_VERSION && connection.syncAccounts === accountKey
  const last = connection.lastSyncAt && current ? new Date(connection.lastSyncAt).getTime() : 0
  if (!force && Date.now() - last < FRESH_MS) return { synced: false, lastSyncAt: connection.lastSyncAt }

  const days = last ? LATER_SYNC_DAYS : FIRST_SYNC_DAYS
  const dates = Array.from({ length: days }, (_, index) => isoDay(Date.now() - index * 86_400_000))
  try {
    const results = await Promise.allSettled(accounts.map((account) => fetchInsights(connection.userToken, account, dates[dates.length - 1], dates[0])))
    const failed = results.flatMap((result, index) => result.status === 'rejected' ? [{ account: accounts[index], reason: result.reason as unknown }] : [])
    const rows = results.flatMap((result) => result.status === 'fulfilled' ? result.value : [])
    // One unreadable old account should not hide the current one, but the report must say so.
    const expired = failed.find((item) => item.reason instanceof MetaError && item.reason.expired)
    if (expired || failed.length === accounts.length) throw (expired ?? failed[0]).reason
    const partialError = failed.length ? `Akun iklan ${failed.map((item) => item.account.replace('act_', '')).join(', ')} tidak bisa dibaca, jadi biayanya belum masuk.` : null
    const byDate = new Map<string, AdCampaign[]>(dates.map((date) => [date, []]))
    for (const row of rows) {
      byDate.get(row.date_start)?.push({
        id: row.campaign_id,
        name: row.campaign_name,
        spend: Number(row.spend) || 0,
        impressions: Number(row.impressions) || 0,
        clicks: Number(row.clicks) || 0,
        chats: Number(row.actions?.find((action) => action.action_type === CHAT_ACTION)?.value) || 0,
      })
    }
    const lastSyncAt = new Date().toISOString()
    const batch = firestore.batch()
    for (const [date, campaigns] of byDate) batch.set(adsDaily().doc(date), { date, campaigns })
    // Newest first, so CS sees the campaigns running now at the top of the closing form.
    const names = [...new Set(dates.flatMap((date) => (byDate.get(date) ?? []).filter((item) => item.spend > 0).map((item) => item.name)))]
    batch.set(campaignNames(), { names })
    batch.update(connectionRef(), { lastSyncAt, syncVersion: SYNC_VERSION, syncAccounts: accountKey, lastError: partialError, needsReconnect: false })
    await batch.commit()
    return { synced: true, lastSyncAt }
  } catch (error) {
    const expired = error instanceof MetaError && error.expired
    const lastError = error instanceof Error ? error.message.slice(0, 300) : 'Gagal mengambil data iklan.'
    await connectionRef().update({ lastError, needsReconnect: expired })
    throw error
  }
}

export async function readAds(from: string, to: string) {
  const snapshot = await adsDaily().where('date', '>=', from).where('date', '<=', to).get()
  return snapshot.docs.map((doc) => doc.data() as { date: string; campaigns: AdCampaign[] })
}

export async function readCampaignNames() {
  return ((await campaignNames().get()).data()?.names ?? []) as string[]
}

export async function readPixels(connection: Connection) {
  const accounts = await resolveAdAccounts()
  const result = await graph<{ data?: { id: string; name: string; last_fired_time?: string }[] }>(
    `${GRAPH}/${accounts[0]}/adspixels?${new URLSearchParams({ fields: 'id,name,last_fired_time', access_token: connection.userToken })}`,
  )
  return result.data ?? []
}

/** Lists all Ad Accounts (with Business Portfolio & billing info) and Pages accessible by the connected token. */
export async function listMetaAssets(connection: Connection): Promise<{ adAccounts: MetaAdAccountAsset[]; pages: MetaPageAsset[] }> {
  const [accRes, pageRes] = await Promise.all([
    graph<{
      data?: {
        id: string
        account_id?: string
        name?: string
        currency?: string
        account_status?: number
        balance?: string
        amount_spent?: string
        spend_cap?: string
        business?: { id?: string; name?: string }
      }[]
    }>(
      `${GRAPH}/me/adaccounts?${new URLSearchParams({
        fields: 'id,account_id,name,currency,account_status,balance,amount_spent,spend_cap,business{id,name}',
        limit: '100',
        access_token: connection.userToken,
      })}`,
    ).catch(() => ({ data: [] })),
    graph<{ data?: { id: string; name: string }[] }>(
      `${GRAPH}/me/accounts?${new URLSearchParams({
        fields: 'id,name',
        limit: '100',
        access_token: connection.userToken,
      })}`,
    ).catch(() => ({ data: [] })),
  ])

  // Meta returns balance/amount_spent/spend_cap in minor currency units (for IDR, usually cents or raw depending on account offset; IDR has offset 100 in Graph API).
  const toCurrencyUnits = (raw: string | undefined, currency: string) => {
    const val = Number(raw) || 0
    if (!val) return 0
    const zeroDecimal = ['JPY', 'KRW', 'VND'].includes(currency.toUpperCase())
    return zeroDecimal ? val : Math.round(val / 100)
  }

  const adAccounts: MetaAdAccountAsset[] = (accRes.data ?? []).map((item) => {
    const currency = item.currency || 'IDR'
    return {
      id: item.id,
      accountId: item.account_id || item.id.replace(/^act_/, ''),
      name: item.name || item.id,
      businessName: item.business?.name || null,
      currency,
      accountStatus: Number(item.account_status) || 1,
      balance: toCurrencyUnits(item.balance, currency),
      amountSpent: toCurrencyUnits(item.amount_spent, currency),
      spendCap: toCurrencyUnits(item.spend_cap, currency),
    }
  })

  const pages: MetaPageAsset[] = (pageRes.data ?? []).map((p) => ({ id: p.id, name: p.name }))
  return { adAccounts, pages }
}

/** Fetches primary Ad Account billing status and live campaign statuses for Pause/Resume control. */
export async function readBillingAndCampaigns(connection: Connection): Promise<{
  billing: MetaAdAccountAsset | null
  campaigns: LiveCampaign[]
}> {
  const accounts = await resolveAdAccounts()
  const primary = accounts[0]
  const [accInfo, campRes] = await Promise.all([
    graph<{
      id: string
      account_id?: string
      name?: string
      currency?: string
      account_status?: number
      balance?: string
      amount_spent?: string
      spend_cap?: string
      business?: { id?: string; name?: string }
    }>(
      `${GRAPH}/${primary}?${new URLSearchParams({
        fields: 'id,account_id,name,currency,account_status,balance,amount_spent,spend_cap,business{id,name}',
        access_token: connection.userToken,
      })}`,
    ).catch(() => null),
    graph<{
      data?: {
        id: string
        name: string
        status?: string
        effective_status?: string
        objective?: string
        daily_budget?: string
        lifetime_budget?: string
      }[]
    }>(
      `${GRAPH}/${primary}/campaigns?${new URLSearchParams({
        fields: 'id,name,status,effective_status,objective,daily_budget,lifetime_budget',
        limit: '100',
        access_token: connection.userToken,
      })}`,
    ).catch(() => ({ data: [] })),
  ])

  const currency = accInfo?.currency || 'IDR'
  const toUnits = (raw?: string) => {
    const val = Number(raw) || 0
    if (!val) return 0
    return ['JPY', 'KRW', 'VND'].includes(currency.toUpperCase()) ? val : Math.round(val / 100)
  }

  const billing: MetaAdAccountAsset | null = accInfo
    ? {
        id: accInfo.id,
        accountId: accInfo.account_id || accInfo.id.replace(/^act_/, ''),
        name: accInfo.name || accInfo.id,
        businessName: accInfo.business?.name || null,
        currency,
        accountStatus: Number(accInfo.account_status) || 1,
        balance: toUnits(accInfo.balance),
        amountSpent: toUnits(accInfo.amount_spent),
        spendCap: toUnits(accInfo.spend_cap),
      }
    : null

  const campaigns: LiveCampaign[] = (campRes.data ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    status: c.status || 'UNKNOWN',
    effectiveStatus: c.effective_status || c.status || 'UNKNOWN',
    objective: c.objective || '-',
    dailyBudget: toUnits(c.daily_budget),
    lifetimeBudget: toUnits(c.lifetime_budget),
  }))

  return { billing, campaigns }
}

/** Pauses or activates a Meta campaign directly from the dashboard (requires ads_management scope). */
export async function setCampaignStatus(connection: Connection, campaignId: string, status: 'ACTIVE' | 'PAUSED') {
  if (!/^\d{5,30}$/.test(campaignId)) throw new Error('ID kampanye tidak valid.')
  await graph(`${GRAPH}/${campaignId}`, {
    method: 'POST',
    body: new URLSearchParams({
      status,
      access_token: connection.userToken,
    }),
  })
  return { id: campaignId, status }
}

/** Reads Ad & Ad Set level insights with creative thumbnails so owners can spot winning creatives. */
export async function readAdCreatives(connection: Connection, from: string, to: string): Promise<AdCreativeRow[]> {
  const accounts = await resolveAdAccounts()
  const primary = accounts[0]

  type AdInsight = {
    ad_id?: string
    ad_name?: string
    adset_name?: string
    campaign_name?: string
    spend?: string
    impressions?: string
    clicks?: string
    ctr?: string
    actions?: { action_type: string; value: string }[]
  }

  const [insightsRes, adsRes] = await Promise.all([
    graph<{ data?: AdInsight[] }>(
      `${GRAPH}/${primary}/insights?${new URLSearchParams({
        level: 'ad',
        fields: 'ad_id,ad_name,adset_name,campaign_name,spend,impressions,clicks,ctr,actions',
        time_range: JSON.stringify({ since: from, until: to }),
        limit: '200',
        access_token: connection.userToken,
      })}`,
    ),
    graph<{ data?: { id: string; creative?: { thumbnail_url?: string } }[] }>(
      `${GRAPH}/${primary}/ads?${new URLSearchParams({
        fields: 'id,creative{thumbnail_url}',
        limit: '200',
        access_token: connection.userToken,
      })}`,
    ).catch(() => ({ data: [] })),
  ])

  const thumbs = new Map<string, string>()
  for (const ad of adsRes.data ?? []) {
    if (ad.id && ad.creative?.thumbnail_url) thumbs.set(ad.id, ad.creative.thumbnail_url)
  }

  return (insightsRes.data ?? [])
    .map((row) => ({
      adId: row.ad_id || '',
      adName: row.ad_name || 'Tanpa Nama Iklan',
      adsetName: row.adset_name || '-',
      campaignName: row.campaign_name || '-',
      thumbnailUrl: row.ad_id ? thumbs.get(row.ad_id) ?? null : null,
      spend: Number(row.spend) || 0,
      impressions: Number(row.impressions) || 0,
      clicks: Number(row.clicks) || 0,
      chats: Number(row.actions?.find((a) => a.action_type === CHAT_ACTION)?.value) || 0,
      ctr: Number(row.ctr) || 0,
    }))
    .sort((a, b) => b.spend - a.spend)
}

const sha256 = (value: string) => createHash('sha256').update(value.trim().toLowerCase()).digest('hex')

/**
 * Sends a server-to-server Purchase event to Meta Conversions API (CAPI) when a WhatsApp closing is recorded.
 * Uses event_id for deduplication and SHA-256 hashes PII per Meta's CAPI specification.
 */
export async function sendCapiPurchase(input: {
  saleId?: string
  amount: number
  product?: string
  customer?: string
  phone?: string
  source?: string
}): Promise<{ sent: boolean; reason?: string }> {
  const settings = await getMetaSettings()
  if (!settings.capiEnabled) return { sent: false, reason: 'capi-disabled' }
  if (!settings.pixelId) return { sent: false, reason: 'no-pixel-id' }

  const connection = await getConnection()
  const token = optionalEnv('META_CAPI_TOKEN') || connection?.userToken
  if (!token) return { sent: false, reason: 'not-connected' }

  const amount = Math.round(Number(input.amount) || 0)
  if (amount <= 0) return { sent: false, reason: 'invalid-amount' }

  const userData: Record<string, string[]> = { country: [sha256('id')] }
  const normalizedPhone = phone62(input.phone)
  if (normalizedPhone.length >= 10) userData.ph = [sha256(normalizedPhone)]
  const cleanName = String(input.customer || '').trim()
  if (cleanName) {
    const parts = cleanName.split(/\s+/)
    if (parts[0]) userData.fn = [sha256(parts[0])]
    if (parts.length > 1) userData.ln = [sha256(parts[parts.length - 1])]
  }

  const eventId = input.saleId ? `sgd_sale_${input.saleId}` : `sgd_${Date.now()}`
  const payload = {
    data: [
      {
        event_name: 'Purchase',
        event_time: Math.floor(Date.now() / 1000),
        event_id: eventId,
        action_source: 'chat',
        user_data: userData,
        custom_data: {
          currency: 'IDR',
          value: amount,
          content_name: String(input.product || 'Paket Modul Digital').slice(0, 120),
          content_type: 'product',
        },
      },
    ],
  }

  try {
    await graph(`${GRAPH}/${settings.pixelId}/events?${new URLSearchParams({ access_token: token })}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (connection) {
      await connectionRef().update({
        lastCapiAt: new Date().toISOString(),
        lastCapiError: null,
        capiSentCount: FieldValue.increment(1),
      }).catch(() => undefined)
    }
    return { sent: true }
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : 'Gagal mengirim event CAPI.'
    if (connection) {
      await connectionRef().update({ lastCapiError: message }).catch(() => undefined)
    }
    return { sent: false, reason: message }
  }
}

export function validSignature(rawBody: Buffer, header: string) {
  const expected = createHmac('sha256', appSecret()).update(rawBody).digest('hex')
  return sameText(header.replace('sha256=', ''), expected)
}

export const verifyToken = () => process.env.META_VERIFY_TOKEN?.trim() ?? ''

const phone62 = (value: unknown) => {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.startsWith('0') ? `62${digits.slice(1)}` : digits
}

type LeadChange = { leadgen_id: string; ad_id?: string; form_id?: string; page_id?: string; created_time?: number }
type LeadPayload = { entry?: { changes?: { field?: string; value?: LeadChange }[] }[] }

/** Saves each new Instant Form lead to the CRM. The fixed id keeps a repeated notification from duplicating it. */
export async function saveLeads(payload: LeadPayload) {
  const connection = await getConnection()
  if (!connection?.pageToken) throw new Error('Meta belum dihubungkan, atau Halaman belum tersambung.')
  const token = connection.pageToken
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value
      if (change.field !== 'leadgen' || !value?.leadgen_id) continue
      try {
        const lead = await graph<{ field_data?: { name: string; values?: string[] }[] }>(`${GRAPH}/${value.leadgen_id}?${new URLSearchParams({ access_token: token })}`)
        const fields = Object.fromEntries((lead.field_data ?? []).map((item) => [item.name, item.values?.[0]]))
        const ad = value.ad_id
          ? await graph<{ name?: string; campaign?: { name?: string } }>(`${GRAPH}/${value.ad_id}?${new URLSearchParams({ fields: 'name,campaign{name}', access_token: connection.userToken })}`).catch(() => null)
          : null
        await leadsCollection().doc(`meta_${value.leadgen_id}`).set({
          name: fields.full_name || fields.first_name || 'Tanpa Nama',
          phone: fields.phone_number || '',
          phoneNorm: phone62(fields.phone_number),
          email: fields.email || null,
          date: new Date((value.created_time || Date.now() / 1000) * 1000).toISOString(),
          status: 'belum_dichat',
          source: 'facebook',
          medium: 'lead_ads',
          campaign: ad?.campaign?.name || ad?.name || null,
          content: value.ad_id || null,
          origin: 'meta_lead_ads',
          metaLeadId: value.leadgen_id,
          formId: value.form_id || null,
          pageId: value.page_id || null,
          ref: null,
        }, { merge: true })
      } catch (error) {
        console.error('Meta lead failed:', value.leadgen_id, error)
      }
    }
  }
}
