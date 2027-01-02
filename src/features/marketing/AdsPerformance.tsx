import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Auth } from "firebase/auth";
import { CheckCircle2, Download, Image as ImageIcon, LoaderCircle, Pause, Play, RefreshCw, Settings2, ShieldAlert, TriangleAlert, Wallet } from "lucide-react";
import { buildReport, profit, roas, type AdDay, type Lead, type Row, type Sale } from "./adsReport";

type MetaSettings = {
  adAccountIds: string[];
  pageId: string | null;
  pixelId: string | null;
  capiEnabled: boolean;
  adCostStart: string;
  maxCostPerChat: number;
  maxSpendNoClosing: number;
};

type Status = {
  connected: boolean;
  pageName?: string | null;
  pageError?: string | null;
  expiresAt?: string | null;
  lastSyncAt?: string | null;
  lastError?: string | null;
  needsReconnect?: boolean;
  lastCapiAt?: string | null;
  lastCapiError?: string | null;
  capiSentCount?: number;
  settings?: MetaSettings;
};

type AdAccountAsset = {
  id: string;
  accountId: string;
  name: string;
  businessName: string | null;
  currency: string;
  accountStatus: number;
  balance: number;
  amountSpent: number;
  spendCap: number;
};

type PageAsset = { id: string; name: string };
type LiveCampaign = { id: string; name: string; status: string; effectiveStatus: string; objective: string; dailyBudget: number; lifetimeBudget: number };
type AdCreativeRow = { adId: string; adName: string; adsetName: string; campaignName: string; thumbnailUrl: string | null; spend: number; impressions: number; clicks: number; chats: number; ctr: number };

const rupiah = (value: number) => `Rp ${Math.round(value).toLocaleString("id-ID")}`;
const dayString = (date: Date) => date.toLocaleDateString("en-CA");
const daysAgo = (days: number) => dayString(new Date(Date.now() - days * 86_400_000));
const monthStart = () => { const now = new Date(); return dayString(new Date(now.getFullYear(), now.getMonth(), 1)); };
const moneyOr = (value: number | null) => (value === null ? "-" : rupiah(value));
const perUnit = (spend: number, count: number) => (spend && count ? spend / count : null);

function accountStatusLabel(code: number) {
  if (code === 1) return { text: "Aktif", cls: "bg-emerald-50 text-emerald-700" };
  if (code === 2) return { text: "Nonaktif / Dibatasi", cls: "bg-rose-50 text-rose-700" };
  if (code === 3) return { text: "Tagihan Tertunggak", cls: "bg-amber-50 text-amber-800" };
  return { text: `Status #${code}`, cls: "bg-gray-100 text-gray-600" };
}

function normalizeAudiencePhone(raw?: string | null) {
  const digits = String(raw || "").replace(/[^0-9]/g, "");
  if (digits.length < 9) return "";
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("8")) return `62${digits}`;
  return digits;
}

function buildMetaAudienceRows(sales: Sale[], leads: Lead[], mode: "buyers" | "all") {
  const leadById = new Map(leads.map((l) => [l.id, l]));
  const byPhone = new Map<string, { phone: string; fn: string; ln: string; value: number }>();

  const upsert = (rawPhone: string | undefined | null, rawName: string | undefined | null, amount: number) => {
    const phone = normalizeAudiencePhone(rawPhone);
    if (!phone) return;
    const cleanName = String(rawName || "").trim();
    const parts = cleanName ? cleanName.split(/\s+/) : [];
    const fn = parts[0] || "";
    const ln = parts.length > 1 ? parts[parts.length - 1] : "";
    const existing = byPhone.get(phone);
    if (existing) {
      existing.value += Math.max(0, Math.round(amount || 0));
      if (!existing.fn && fn) existing.fn = fn;
      if (!existing.ln && ln) existing.ln = ln;
    } else {
      byPhone.set(phone, { phone, fn, ln, value: Math.max(0, Math.round(amount || 0)) });
    }
  };

  for (const s of sales) {
    const linked = s.leadId ? leadById.get(s.leadId) : undefined;
    upsert(s.phone || linked?.phone, s.customer || linked?.name, Number(s.amount) || 0);
  }
  for (const l of leads) {
    if (mode === "buyers" && l.status !== "konversi") continue;
    upsert(l.phone, l.name, l.status === "konversi" ? Number(l.saleAmount) || 0 : 0);
  }
  return [...byPhone.values()];
}

function downloadMetaAudienceCsv(rows: { phone: string; fn: string; ln: string; value: number }[], filename: string) {
  const esc = (v: string | number) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    "phone,fn,ln,country,value",
    ...rows.map((r) => [r.phone, r.fn, r.ln, "ID", r.value].map(esc).join(",")),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AdsPerformance({ auth, sales, leads }: { auth: Auth; sales: Sale[]; leads: Lead[] }) {
  const [tab, setTab] = useState<"overview" | "creatives" | "settings">("overview");
  const [status, setStatus] = useState<Status | null>(null);
  const [days, setDays] = useState<AdDay[]>([]);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(daysAgo(0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [syncCount, setSyncCount] = useState(0);
  const synced = useRef(false);

  // Live billing & campaign control state
  const [billing, setBilling] = useState<AdAccountAsset | null>(null);
  const [liveCampaigns, setLiveCampaigns] = useState<LiveCampaign[]>([]);
  const [togglingId, setTogglingId] = useState("");

  // Creatives state
  const [creatives, setCreatives] = useState<AdCreativeRow[]>([]);
  const [loadingCreatives, setLoadingCreatives] = useState(false);

  // Settings & Assets state
  const [assets, setAssets] = useState<{ adAccounts: AdAccountAsset[]; pages: PageAsset[] }>({ adAccounts: [], pages: [] });
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [draftSettings, setDraftSettings] = useState<MetaSettings>({
    adAccountIds: [],
    pageId: null,
    pixelId: null,
    capiEnabled: false,
    adCostStart: "2026-11-01",
    maxCostPerChat: 20_000,
    maxSpendNoClosing: 150_000,
  });

  const buyerAudienceRows = useMemo(() => buildMetaAudienceRows(sales, leads, "buyers"), [sales, leads]);
  const allAudienceRows = useMemo(() => buildMetaAudienceRows(sales, leads, "all"), [sales, leads]);

  const call = useCallback(async (path: string, init: RequestInit = {}) => {
    const token = await auth.currentUser?.getIdToken();
    const response = await fetch(`/api/meta/${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` } });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.error || `Gagal menghubungi server (HTTP ${response.status}).`);
    return json;
  }, [auth]);

  const loadLiveControls = useCallback(async () => {
    try {
      const live = await call("campaigns-live");
      setBilling(live.billing ?? null);
      setLiveCampaigns(Array.isArray(live.campaigns) ? live.campaigns : []);
    } catch {
      // Optional; main insights still display
    }
  }, [call]);

  const refresh = useCallback(async (force = false) => {
    setBusy(true);
    setError("");
    try {
      let next: Status = await call("status");
      setStatus(next);
      if (next.settings) setDraftSettings(next.settings);
      if (next.connected) {
        await call(`sync${force ? "?force=1" : ""}`, { method: "POST" });
        next = await call("status");
        setStatus(next);
        if (next.settings) setDraftSettings(next.settings);
        setSyncCount((count) => count + 1);
        void loadLiveControls();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Gagal memuat data iklan.");
      void call("status").then((s) => {
        setStatus(s);
        if (s?.settings) setDraftSettings(s.settings);
      }).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }, [call, loadLiveControls]);

  useEffect(() => {
    if (synced.current) return;
    synced.current = true;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!status?.connected) return;
    let alive = true;
    call(`report?from=${from}&to=${to}`)
      .then((result) => { if (alive) setDays(result.days); })
      .catch((cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : "Gagal memuat data iklan."); });
    return () => { alive = false; };
  }, [status?.connected, call, from, to, syncCount]);

  useEffect(() => {
    if (!status?.connected || tab !== "creatives") return;
    let alive = true;
    setLoadingCreatives(true);
    call(`creatives?from=${from}&to=${to}`)
      .then((res) => { if (alive) setCreatives(Array.isArray(res.creatives) ? res.creatives : []); })
      .catch((cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : "Gagal memuat performa materi iklan."); })
      .finally(() => { if (alive) setLoadingCreatives(false); });
    return () => { alive = false; };
  }, [status?.connected, tab, from, to, call]);

  useEffect(() => {
    if (!status?.connected || tab !== "settings") return;
    let alive = true;
    setLoadingAssets(true);
    call("assets")
      .then((res) => {
        if (alive) setAssets({ adAccounts: res.adAccounts ?? [], pages: res.pages ?? [] });
      })
      .catch(() => undefined)
      .finally(() => { if (alive) setLoadingAssets(false); });
    return () => { alive = false; };
  }, [status?.connected, tab, call]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin === location.origin && event.data === "meta-connected") void refresh(true);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [refresh]);

  async function connect() {
    const popup = window.open("", "_blank");
    try {
      const { url } = await call("connect", { method: "POST" });
      if (popup) popup.location.href = url;
      else location.href = url;
    } catch (cause) {
      popup?.close();
      setError(cause instanceof Error ? cause.message : "Gagal memulai sambungan Meta.");
    }
  }

  async function toggleCampaign(campaign: LiveCampaign) {
    const nextStatus = campaign.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    const actionLabel = nextStatus === "PAUSED" ? "menjeda (PAUSE)" : "mengaktifkan kembali";
    if (!window.confirm(`Yakin ingin ${actionLabel} kampanye "${campaign.name}" langsung di Meta Ads?`)) return;
    setTogglingId(campaign.id);
    setError("");
    setNotice("");
    try {
      await call("campaign-status", { method: "POST", body: JSON.stringify({ campaignId: campaign.id, status: nextStatus }) });
      setLiveCampaigns((prev) => prev.map((c) => (c.id === campaign.id ? { ...c, status: nextStatus, effectiveStatus: nextStatus } : c)));
      setNotice(`Kampanye "${campaign.name}" berhasil diubah menjadi ${nextStatus}.`);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "Gagal mengubah status kampanye.";
      setError(`${msg} (Pastikan Anda sudah klik "Hubungkan ulang" untuk memberi izin ads_management.)`);
    } finally {
      setTogglingId("");
    }
  }

  function toggleAccountSelection(accountId: string) {
    const normalized = accountId.startsWith("act_") ? accountId : `act_${accountId}`;
    setDraftSettings((prev) => {
      const exists = prev.adAccountIds.includes(normalized);
      const next = exists ? prev.adAccountIds.filter((id) => id !== normalized) : [...prev.adAccountIds, normalized];
      return { ...prev, adAccountIds: next };
    });
  }

  async function saveSettingsAndSync(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setError("");
    setNotice("");
    try {
      const res = await call("settings", { method: "POST", body: JSON.stringify(draftSettings) });
      if (res.settings) setDraftSettings(res.settings);
      setNotice("Pengaturan Meta disimpan. Menyinkronkan data dari akun terpilih…");
      await refresh(true);
      setNotice("Pengaturan Meta & sinkronisasi berhasil diperbarui!");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Gagal menyimpan pengaturan Meta.");
    } finally {
      setSavingSettings(false);
    }
  }

  const report = useMemo(() => buildReport(days, sales, leads, from, to), [days, sales, leads, from, to]);
  const total = report.sources.reduce<Row>((sum, row) => ({
    ...sum,
    spend: sum.spend + row.spend, chats: sum.chats + row.chats, leads: sum.leads + row.leads, closings: sum.closings + row.closings,
    revenue: sum.revenue + row.revenue, commission: sum.commission + row.commission,
  }), { label: "Total", spend: 0, impressions: 0, clicks: 0, chats: 0, leads: 0, closings: 0, revenue: 0, commission: 0 });
  const unknown = report.sources.find((row) => row.label === "Belum diisi");
  const metaRow = report.sources.find((row) => row.label === "Meta");
  const metaCostPerChat = metaRow && metaRow.chats > 0 ? metaRow.spend / metaRow.chats : 0;
  const maxCostPerChat = status?.settings?.maxCostPerChat ?? 20_000;

  const presets: [string, string, string][] = [["7 hari", daysAgo(6), daysAgo(0)], ["30 hari", daysAgo(29), daysAgo(0)], ["Bulan ini", monthStart(), daysAgo(0)]];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-gray-800">Performa Iklan &amp; Kontrol Meta</h1>
          <p className="text-sm text-gray-500">Biaya iklan, kontrol kampanye, performa materi iklan, Meta CAPI, dan pindah akun bisnis dalam satu tempat.</p>
        </div>
        {status?.connected && !status.needsReconnect && <div className="flex gap-2">
          <button onClick={() => void connect()} className="rounded-lg border bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">Hubungkan ulang</button>
          <button onClick={() => void refresh(true)} disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg border bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60">
            <RefreshCw size={16} className={busy ? "animate-spin" : ""} /> Perbarui
          </button>
        </div>}
      </div>

      {error && <Notice>{error}</Notice>}
      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}
      {status === null && !error && <p className="flex items-center gap-2 text-sm text-gray-500"><LoaderCircle size={16} className="animate-spin" /> Memuat status Meta…</p>}

      {status && (!status.connected || status.needsReconnect) && <div className="rounded-xl border bg-white p-5">
        <p className="font-bold text-gray-800">{status.needsReconnect ? "Sambungan Meta perlu diperbarui" : "Hubungkan akun Meta"}</p>
        <p className="mt-1 text-sm text-gray-500">Login Facebook sekali, lalu centang Business Portfolio, Ad Account, dan Halaman Facebook Anda. Setelah terhubung, Anda bisa memilih akun iklan &amp; CAPI langsung di tab Pengaturan.</p>
        <button onClick={() => void connect()} className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700">
          {status.needsReconnect ? "Hubungkan ulang" : "Hubungkan Meta"}
        </button>
      </div>}

      {status?.connected && <>
        {status.pageError && <Notice>Prospek belum tersambung: {status.pageError}</Notice>}
        {status.lastError && !status.needsReconnect && <Notice>Sinkronisasi terakhir gagal: {status.lastError}</Notice>}

        {/* Sub-tab Navigation */}
        <div className="flex flex-wrap gap-1.5 rounded-xl bg-gray-100 p-1.5 w-fit">
          <button
            onClick={() => setTab("overview")}
            className={`rounded-lg px-3.5 py-2 text-xs font-bold transition ${tab === "overview" ? "bg-white text-blue-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
          >
            Ringkasan &amp; Kontrol Kampanye
          </button>
          <button
            onClick={() => setTab("creatives")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${tab === "creatives" ? "bg-white text-blue-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
          >
            <ImageIcon size={14} /> Materi Iklan (Ad / Creative)
          </button>
          <button
            onClick={() => setTab("settings")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${tab === "settings" ? "bg-white text-blue-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
          >
            <Settings2 size={14} /> Pengaturan Akun &amp; CAPI
          </button>
        </div>

        {/* Date filter bar for overview & creatives */}
        {tab !== "settings" && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {presets.map(([label, start, end]) => <button key={label} onClick={() => { setFrom(start); setTo(end); }}
              className={`rounded-full px-3 py-1.5 font-semibold ${from === start && to === end ? "bg-blue-600 text-white" : "border bg-white text-gray-600"}`}>{label}</button>)}
            <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} className="rounded-lg border bg-white px-2 py-1.5" />
            <span className="text-gray-400">sampai</span>
            <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} className="rounded-lg border bg-white px-2 py-1.5" />
            {status.lastSyncAt && <span className="text-xs text-gray-400">Data Meta: {new Date(status.lastSyncAt).toLocaleString("id-ID")}</span>}
          </div>
        )}

        {/* TAB 1: OVERVIEW & CAMPAIGN CONTROLS */}
        {tab === "overview" && (
          <div className="space-y-5">
            {metaCostPerChat > maxCostPerChat && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                <ShieldAlert size={18} className="mt-0.5 shrink-0 text-rose-600" />
                <span><b>Alert Boncos:</b> Rata-rata biaya per chat Meta pada periode ini ({rupiah(metaCostPerChat)}) melebihi batas aman ({rupiah(maxCostPerChat)}). Anda bisa menjeda kampanye yang boros di panel Kontrol Kampanye di bawah.</span>
              </div>
            )}

            {/* Billing & Account Status Card */}
            {billing && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="rounded-xl border bg-white p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase text-gray-400 flex items-center gap-1.5"><Wallet size={14} /> Akun Iklan Utama</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${accountStatusLabel(billing.accountStatus).cls}`}>{accountStatusLabel(billing.accountStatus).text}</span>
                  </div>
                  <p className="mt-1.5 font-extrabold text-gray-800 truncate" title={billing.name}>{billing.name}</p>
                  <p className="text-xs text-gray-500">ID: {billing.accountId}{billing.businessName ? ` · ${billing.businessName}` : ""}</p>
                </div>
                <div className="rounded-xl border bg-white p-4">
                  <span className="text-xs font-bold uppercase text-gray-400">Tagihan Berjalan / Balance</span>
                  <p className="mt-1.5 text-xl font-black text-blue-900">{rupiah(billing.balance)}</p>
                  <p className="text-xs text-gray-500">Total kumulatif terpakai: {rupiah(billing.amountSpent)}</p>
                </div>
                <div className="rounded-xl border bg-white p-4">
                  <span className="text-xs font-bold uppercase text-gray-400">Batas Pengeluaran (Spend Cap)</span>
                  <p className="mt-1.5 text-xl font-black text-gray-800">{billing.spendCap > 0 ? rupiah(Math.max(0, billing.spendCap - billing.amountSpent)) : "Tanpa Batas"}</p>
                  <p className="text-xs text-gray-500">{billing.spendCap > 0 ? `Sisa dari limit ${rupiah(billing.spendCap)}` : "CAPI: " + (status.settings?.capiEnabled ? `Aktif (${status.capiSentCount ?? 0} Purchase)` : "Nonaktif")}</p>
                </div>
              </div>
            )}

            <Table title="Per sumber penjualan" nameHeader="Sumber" rows={report.sources} total={total} />
            <Table title="Per kampanye Meta" nameHeader="Kampanye" rows={report.campaigns} />

            {/* Live Campaign Controls (Pause / Resume) */}
            <section className="overflow-hidden rounded-xl border bg-white">
              <div className="flex items-center justify-between border-b px-4 py-3">
                <div>
                  <h2 className="font-bold text-gray-800">Kontrol Kampanye Live (Pause / Aktifkan)</h2>
                  <p className="text-xs text-gray-500">Jeda kampanye yang boncos langsung dari dashboard tanpa membuka Meta Ads Manager.</p>
                </div>
                <button onClick={() => void loadLiveControls()} className="text-xs font-bold text-blue-600 hover:underline">Muat ulang status</button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-sm text-gray-700">
                  <thead className="bg-gray-50 text-xs text-gray-500">
                    <tr>
                      <th className="px-4 py-2.5 text-left">Nama Kampanye</th>
                      <th className="px-4 py-2.5 text-left">Objektif</th>
                      <th className="px-4 py-2.5 text-right">Budget Harian</th>
                      <th className="px-4 py-2.5 text-center">Status</th>
                      <th className="px-4 py-2.5 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {liveCampaigns.length === 0 ? (
                      <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-400">Belum ada kampanye aktif/terbaca pada akun iklan utama.</td></tr>
                    ) : (
                      liveCampaigns.map((c) => {
                        const isActive = c.status === "ACTIVE";
                        return (
                          <tr key={c.id} className="hover:bg-gray-50/60">
                            <td className="px-4 py-3 font-semibold text-gray-800">{c.name}</td>
                            <td className="px-4 py-3 text-xs text-gray-500">{c.objective}</td>
                            <td className="px-4 py-3 text-right font-semibold">{c.dailyBudget > 0 ? rupiah(c.dailyBudget) : c.lifetimeBudget > 0 ? `${rupiah(c.lifetimeBudget)} (Total)` : "ABO / Ad Set"}</td>
                            <td className="px-4 py-3 text-center">
                              <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${isActive ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-600"}`}>
                                {c.effectiveStatus}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-center">
                              <button
                                onClick={() => void toggleCampaign(c)}
                                disabled={togglingId === c.id}
                                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold text-white transition disabled:opacity-50 ${isActive ? "bg-rose-600 hover:bg-rose-700" : "bg-emerald-600 hover:bg-emerald-700"}`}
                              >
                                {isActive ? <><Pause size={12} /> Jeda</> : <><Play size={12} /> Aktifkan</>}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <p className="text-xs text-gray-500">
              Laba = omzet − komisi − biaya iklan. ROAS di baris Total memakai omzet semua sumber, jadi untuk menilai iklan lihat baris Meta.
              {unknown ? ` ${unknown.closings} closing belum punya sumber, sehingga ROAS bisa terlihat lebih rendah dari aslinya.` : ""}
            </p>
          </div>
        )}

        {/* TAB 2: AD & AD SET CREATIVES */}
        {tab === "creatives" && (
          <section className="overflow-hidden rounded-xl border bg-white">
            <div className="border-b px-4 py-3 flex items-center justify-between">
              <div>
                <h2 className="font-bold text-gray-800">Performa Materi Iklan (Level Ad &amp; Ad Set)</h2>
                <p className="text-xs text-gray-500">Bandingkan konten video/gambar mana yang menghasilkan biaya per chat paling murah.</p>
              </div>
              {loadingCreatives && <span className="flex items-center gap-1.5 text-xs text-gray-500"><LoaderCircle size={14} className="animate-spin" /> Memuat materi…</span>}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-sm text-gray-700">
                <thead className="bg-gray-50 text-xs text-gray-500">
                  <tr>
                    <th className="px-4 py-2.5 text-left">Materi Iklan (Ad)</th>
                    <th className="px-4 py-2.5 text-left">Ad Set / Kampanye</th>
                    <th className="px-4 py-2.5 text-right">Biaya Iklan</th>
                    <th className="px-4 py-2.5 text-right">Chat</th>
                    <th className="px-4 py-2.5 text-right">Biaya / Chat</th>
                    <th className="px-4 py-2.5 text-right">Klik</th>
                    <th className="px-4 py-2.5 text-right">CTR</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {!loadingCreatives && creatives.length === 0 ? (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-400">Belum ada data performa materi iklan pada rentang tanggal ini.</td></tr>
                  ) : (
                    creatives.map((ad) => {
                      const cpc = perUnit(ad.spend, ad.chats);
                      const isExpensive = cpc !== null && cpc > maxCostPerChat;
                      return (
                        <tr key={ad.adId || ad.adName} className="hover:bg-gray-50/50">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              {ad.thumbnailUrl ? (
                                <img src={ad.thumbnailUrl} alt={ad.adName} className="h-11 w-11 rounded-lg border object-cover shrink-0 bg-gray-100" />
                              ) : (
                                <div className="h-11 w-11 rounded-lg border bg-gray-100 flex items-center justify-center text-gray-400 shrink-0"><ImageIcon size={16} /></div>
                              )}
                              <div className="min-w-0">
                                <p className="font-bold text-gray-800 truncate max-w-[240px]" title={ad.adName}>{ad.adName}</p>
                                <p className="text-[11px] text-gray-400">Impresi: {ad.impressions.toLocaleString("id-ID")}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <p className="font-semibold text-gray-700 truncate max-w-[220px]" title={ad.adsetName}>{ad.adsetName}</p>
                            <p className="text-gray-400 truncate max-w-[220px]" title={ad.campaignName}>{ad.campaignName}</p>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold">{rupiah(ad.spend)}</td>
                          <td className="px-4 py-3 text-right font-bold text-blue-700">{ad.chats}</td>
                          <td className={`px-4 py-3 text-right font-bold ${isExpensive ? "text-rose-600" : "text-emerald-700"}`}>{moneyOr(cpc)}</td>
                          <td className="px-4 py-3 text-right">{ad.clicks.toLocaleString("id-ID")}</td>
                          <td className="px-4 py-3 text-right text-xs font-semibold text-gray-600">{ad.ctr.toFixed(2)}%</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* TAB 3: SETTINGS & CAPI */}
        {tab === "settings" && (
          <form onSubmit={saveSettingsAndSync} className="space-y-5 rounded-2xl border bg-white p-6 shadow-sm">
            <div className="border-b pb-3 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-extrabold text-blue-950">Pengaturan Akun Bisnis, CAPI &amp; Alert Boncos</h2>
                <p className="text-xs text-gray-500">Pilih Ad Account &amp; Page langsung dari sini tanpa perlu mengubah Environment Variable di Vercel.</p>
              </div>
              {loadingAssets && <span className="flex items-center gap-1 text-xs text-gray-400"><LoaderCircle size={14} className="animate-spin" /> Memuat daftar akun Meta…</span>}
            </div>

            {/* Ad Accounts picker */}
            <div className="space-y-2">
              <label className="block text-xs font-bold uppercase text-gray-600">Pilih Ad Account Meta (Urutan pertama = Akun Utama)</label>
              {assets.adAccounts.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {assets.adAccounts.map((acc) => {
                    const checked = draftSettings.adAccountIds.includes(acc.id);
                    const st = accountStatusLabel(acc.accountStatus);
                    return (
                      <label key={acc.id} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition ${checked ? "border-blue-600 bg-blue-50/40" : "hover:bg-gray-50"}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAccountSelection(acc.id)}
                          className="mt-1 h-4 w-4 rounded text-blue-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-sm text-gray-800 truncate">{acc.name}</span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0 ${st.cls}`}>{st.text}</span>
                          </div>
                          <p className="text-xs text-gray-500">ID: {acc.accountId}{acc.businessName ? ` · Portfolio: ${acc.businessName}` : ""}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <input
                  type="text"
                  value={draftSettings.adAccountIds.map((id) => id.replace(/^act_/, "")).join(", ")}
                  onChange={(e) => setDraftSettings({ ...draftSettings, adAccountIds: e.target.value.split(",").map((v) => v.trim()).filter(Boolean).map((v) => (v.startsWith("act_") ? v : `act_${v}`)) })}
                  placeholder="Contoh: 123456789012345"
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                />
              )}
              <p className="text-[11px] text-gray-400">Jika akun baru belum muncul, klik <b>Hubungkan ulang</b> di kanan atas lalu centang Business Portfolio baru Anda.</p>
            </div>

            {/* Page & Pixel / CAPI */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase text-gray-600">Halaman Facebook (Lead Instant Form)</label>
                {assets.pages.length > 0 ? (
                  <select
                    value={draftSettings.pageId || ""}
                    onChange={(e) => setDraftSettings({ ...draftSettings, pageId: e.target.value || null })}
                    className="w-full rounded-lg border bg-white px-3 py-2 text-sm font-medium"
                  >
                    <option value="">— Pilih Halaman Facebook —</option>
                    {assets.pages.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.id})</option>)}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={draftSettings.pageId || ""}
                    onChange={(e) => setDraftSettings({ ...draftSettings, pageId: e.target.value || null })}
                    placeholder="Page ID Facebook"
                    className="w-full rounded-lg border px-3 py-2 text-sm"
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase text-gray-600">Tanggal Mulai Biaya Meta Masuk Pengeluaran</label>
                <input
                  type="date"
                  value={draftSettings.adCostStart}
                  onChange={(e) => setDraftSettings({ ...draftSettings, adCostStart: e.target.value })}
                  className="w-full rounded-lg border px-3 py-2 text-sm font-semibold"
                />
                <p className="text-[11px] text-gray-400">Biaya Meta sebelum tanggal ini tidak dihitung ke Pengeluaran agar tidak dobel dengan catatan manual lama.</p>
              </div>
            </div>

            {/* Meta Conversions API (CAPI) */}
            <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-blue-950 text-sm">Meta Conversions API (CAPI) — Otomatis Kirim Event Purchase</h3>
                  <p className="text-xs text-gray-600">Setiap kali Staff/Admin menyimpan closing dari sumber <b>Meta</b>, server otomatis mengirim event <code>Purchase</code> (beserta nominal Rp) ke Meta untuk melatih algoritma iklan.</p>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftSettings.capiEnabled}
                    onChange={(e) => setDraftSettings({ ...draftSettings, capiEnabled: e.target.checked })}
                    className="h-4 w-4 rounded text-blue-600"
                  />
                  <span className="text-xs font-bold text-blue-900">{draftSettings.capiEnabled ? "Aktif" : "Nonaktif"}</span>
                </label>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1">Meta Pixel ID (untuk CAPI)</label>
                  <input
                    type="text"
                    value={draftSettings.pixelId || ""}
                    onChange={(e) => setDraftSettings({ ...draftSettings, pixelId: e.target.value.replace(/[^0-9]/g, "") || null })}
                    placeholder="Contoh: 1234567890123456"
                    className="w-full rounded-lg border bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div className="flex flex-col justify-end text-xs text-gray-600">
                  <span>Event Purchase terkirim: <b>{status.capiSentCount ?? 0}</b></span>
                  <span>Terakhir kirim: <b>{status.lastCapiAt ? new Date(status.lastCapiAt).toLocaleString("id-ID") : "Belum pernah"}</b></span>
                </div>
              </div>
            </div>

            {/* Meta Custom Audience CSV Export (untuk data pembeli & leads lama > 7 hari) */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
              <div>
                <h3 className="font-bold text-emerald-950 text-sm">Ekspor Data WA Lama ke Meta Custom Audience (Lookalike)</h3>
                <p className="text-xs text-gray-600 mt-0.5">
                  CAPI hanya menerima transaksi <b>maksimal 7 hari terakhir</b>. Untuk melatih algoritma Meta dari nomor WA pembeli/leads lama (berbulan-bulan lalu), ekspor CSV di bawah lalu unggah di <b>Meta Ads Manager → Audiences → Custom Audience → Customer List</b>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={buyerAudienceRows.length === 0}
                  onClick={() => downloadMetaAudienceCsv(buyerAudienceRows, `meta-audience-pembeli-${dayString(new Date())}.csv`)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Download size={14} /> Ekspor Pembeli Closing ({buyerAudienceRows.length} nomor WA)
                </button>
                <button
                  type="button"
                  disabled={allAudienceRows.length === 0}
                  onClick={() => downloadMetaAudienceCsv(allAudienceRows, `meta-audience-semua-leads-${dayString(new Date())}.csv`)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                >
                  <Download size={14} /> Ekspor Semua Leads &amp; Pembeli ({allAudienceRows.length} nomor WA)
                </button>
              </div>
            </div>

            {/* Boncos Alert Thresholds */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase text-gray-600">Batas Alert Biaya per Chat (Rp)</label>
                <input
                  type="number"
                  min={1000}
                  value={draftSettings.maxCostPerChat}
                  onChange={(e) => setDraftSettings({ ...draftSettings, maxCostPerChat: Number(e.target.value) || 20000 })}
                  className="w-full rounded-lg border px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase text-gray-600">Batas Alert Spend Harian Tanpa Closing (Rp)</label>
                <input
                  type="number"
                  min={10000}
                  value={draftSettings.maxSpendNoClosing}
                  onChange={(e) => setDraftSettings({ ...draftSettings, maxSpendNoClosing: Number(e.target.value) || 150000 })}
                  className="w-full rounded-lg border px-3 py-2 text-sm font-semibold"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={savingSettings}
                className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
              >
                {savingSettings ? "Menyimpan & Menyinkronkan…" : "Simpan Pengaturan & Sinkronkan"}
              </button>
            </div>
          </form>
        )}
      </>}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><TriangleAlert size={18} className="mt-0.5 shrink-0" /><span>{children}</span></div>;
}

function Table({ title, nameHeader, rows, total }: { title: string; nameHeader: string; rows: Row[]; total?: Row }) {
  const cells = (row: Row) => {
    const value = roas(row);
    return <>
      <td className="px-4 py-3 text-right">{row.spend ? rupiah(row.spend) : "-"}</td>
      <td className="px-4 py-3 text-right">{row.chats}</td>
      <td className="px-4 py-3 text-right">{moneyOr(perUnit(row.spend, row.chats))}</td>
      <td className="px-4 py-3 text-right">{row.leads}</td>
      <td className="px-4 py-3 text-right">{row.closings}</td>
      <td className="px-4 py-3 text-right">{moneyOr(perUnit(row.spend, row.closings))}</td>
      <td className="px-4 py-3 text-right">{rupiah(row.revenue)}</td>
      <td className="px-4 py-3 text-right">{value === null ? "-" : `${value.toFixed(1)}×`}</td>
      <td className={`px-4 py-3 text-right font-bold ${profit(row) >= 0 ? "text-green-600" : "text-rose-600"}`}>{rupiah(profit(row))}</td>
    </>;
  };
  return (
    <section className="overflow-hidden rounded-xl border bg-white">
      <h2 className="border-b px-4 py-3 font-bold text-gray-800">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm text-gray-700">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr>
              <th className="px-4 py-2.5 text-left">{nameHeader}</th>
              {["Biaya iklan", "Chat", "Biaya/chat", "Lead", "Closing", "Biaya/closing", "Omzet", "ROAS", "Laba"].map((label) => <th key={label} className="px-4 py-2.5 text-right">{label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row) => <tr key={row.label}><td className="px-4 py-3 font-medium text-gray-800">{row.label}</td>{cells(row)}</tr>)}
            {!rows.length && <tr><td colSpan={10} className="px-4 py-8 text-center text-gray-400">Belum ada data pada periode ini.</td></tr>}
            {total && rows.length > 0 && <tr className="bg-gray-50 font-bold"><td className="px-4 py-3">{total.label}</td>{cells(total)}</tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
