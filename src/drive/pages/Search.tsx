import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, Check, ChevronRight, Copy, Download, Eye, EyeOff, FileText, Folder, FolderOpen, History, Home,
  LoaderCircle, Search as SearchIcon, SearchX, Sparkles, TriangleAlert, User, X,
} from 'lucide-react'
import { browseSamples, downloadSample, getCatalogMeta, searchSamples, setSampleVisibility } from '../lib/api'
import { TIERS, formatBytes, timeAgo } from '../lib/format'
import { Highlight, Passage, TypeBadge } from '../lib/ui'
import PreviewPanel from './PreviewPanel'
import type { BrowseFileItem, BrowseFolderItem, BrowseResponse, CatalogMeta, SearchResponse, SearchResult } from '../types'

const RECENT_KEY = 'samples_recent'
const RECIPIENT_KEY = 'samples_recipient'
const EXAMPLES = ['manusia dan kehidupan', 'modul ajar IPA kelas 7', 'asesmen diagnostik', 'projek penguatan profil pelajar pancasila']

function readStorage<T>(storage: () => Storage, key: string, fallback: T): T {
  try {
    const raw = storage().getItem(key)
    return raw ? JSON.parse(raw) as T : fallback
  } catch {
    return fallback
  }
}

function writeStorage(storage: () => Storage, key: string, value: unknown) {
  try { storage().setItem(key, JSON.stringify(value)) } catch { /* storage may be unavailable */ }
}

type VisFilter = 'all' | 'visible' | 'hidden'

export default function Search({ isAdmin }: { isAdmin: boolean }) {
  const initial = useMemo(() => new URLSearchParams(window.location.search), [])
  const [input, setInput] = useState(initial.get('q') ?? '')
  const [q, setQ] = useState(initial.get('q') ?? '')
  const [folder, setFolder] = useState(initial.get('folder') ?? '')
  // Results are tagged with the query they belong to, so "loading" is simply a mismatch.
  const [data, setData] = useState<(SearchResponse & { key: string; error: string }) | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [meta, setMeta] = useState<CatalogMeta | null | undefined>(undefined)
  const [browseState, setBrowseState] = useState<{ key: string; data: BrowseResponse | null; error: string } | null>(null)
  const [visFilter, setVisFilter] = useState<VisFilter>('all')
  const [togglingKey, setTogglingKey] = useState<string | null>(null)
  const [recent, setRecent] = useState<string[]>(() => readStorage(() => localStorage, RECENT_KEY, []))
  const [recipient, setRecipient] = useState<{ guru: string; catatan: string }>(() => readStorage(() => sessionStorage, RECIPIENT_KEY, { guru: '', catatan: '' }))
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [downloading, setDownloading] = useState<Set<string>>(new Set())
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set())
  const [toast, setToast] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const refreshMeta = useCallback(() => {
    void getCatalogMeta().then(setMeta).catch(() => setMeta(null))
  }, [])

  useEffect(() => {
    refreshMeta()
  }, [refreshMeta])

  // Load folder contents whenever we are in Folder Explorer mode (no active search query).
  useEffect(() => {
    if (q) return
    const controller = new AbortController()
    browseSamples(folder, controller.signal).then((response) => {
      setBrowseState({ key: folder, data: response, error: '' })
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return
      setBrowseState({ key: folder, data: null, error: cause instanceof Error ? cause.message : 'Gagal membuka isi folder.' })
    })
    return () => controller.abort()
  }, [folder, q])

  const browseLoading = !q && browseState?.key !== folder
  const browse = !browseLoading && browseState ? browseState.data : null
  const browseError = !browseLoading && browseState ? browseState.error : ''

  // Type-to-search with a short pause, so staff does not need to press Enter.
  useEffect(() => {
    const value = input.trim()
    if (value === q) return
    if (value && value.length < 3) return
    const timer = setTimeout(() => setQ(value), 650)
    return () => clearTimeout(timer)
  }, [input, q])

  useEffect(() => {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (folder) params.set('folder', folder)
    const search = params.toString()
    history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`)
  }, [q, folder])

  const rememberQuery = useCallback((value: string) => {
    setRecent((current) => {
      const next = [value, ...current.filter((item) => item.toLowerCase() !== value.toLowerCase())].slice(0, 8)
      writeStorage(() => localStorage, RECENT_KEY, next)
      return next
    })
  }, [])

  const key = `${q}|${folder}`
  useEffect(() => {
    if (!q) return
    const controller = new AbortController()
    searchSamples(q, folder, 0, controller.signal).then((response) => {
      setData({ ...response, key: `${q}|${folder}`, error: '' })
      if (response.total) rememberQuery(q)
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return
      setData({ results: [], total: 0, capped: false, offset: 0, hasMore: false, widened: false, key: `${q}|${folder}`, error: cause instanceof Error ? cause.message : 'Pencarian gagal.' })
    })
    return () => controller.abort()
  }, [q, folder, rememberQuery])

  const loading = Boolean(q) && data?.key !== key
  const current = !loading && data ? data : null
  const results: SearchResult[] = current?.results ?? []
  const total = current?.total ?? 0
  const hasMore = current?.hasMore ?? false
  const widened = current?.widened ?? false
  const error = current?.error ?? ''

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(target.tagName)) {
        event.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 2800)
    return () => clearTimeout(timer)
  }, [toast])

  function submit(value = input) {
    const next = value.trim()
    setInput(next)
    setQ(next)
    inputRef.current?.blur()
  }

  async function loadMore() {
    setLoadingMore(true)
    try {
      const response = await searchSamples(q, folder, results.length)
      setData((previous) => previous && previous.key === key ? {
        ...previous,
        hasMore: response.hasMore,
        results: [...previous.results, ...response.results.filter((item) => !previous.results.some((existing) => existing.id === item.id))],
      } : previous)
    } catch (cause) {
      setToast(cause instanceof Error ? cause.message : 'Gagal memuat hasil berikutnya.')
    } finally {
      setLoadingMore(false)
    }
  }

  function updateRecipient(changes: Partial<typeof recipient>) {
    setRecipient((currentValue) => {
      const next = { ...currentValue, ...changes }
      writeStorage(() => sessionStorage, RECIPIENT_KEY, next)
      return next
    })
  }

  async function download(file: { id: string; name: string }) {
    setDownloading((currentValue) => new Set(currentValue).add(file.id))
    try {
      await downloadSample(file, recipient.guru, recipient.catatan, q)
      setDownloaded((currentValue) => new Set(currentValue).add(file.id))
      setToast(`Mengunduh ${file.name}`)
    } catch (cause) {
      setToast(cause instanceof Error ? cause.message : 'Gagal mengunduh.')
    } finally {
      setDownloading((currentValue) => { const next = new Set(currentValue); next.delete(file.id); return next })
    }
  }

  async function copyName(name: string) {
    try {
      await navigator.clipboard.writeText(name)
      setToast('Nama file disalin')
    } catch {
      setToast('Browser tidak mengizinkan menyalin otomatis.')
    }
  }

  async function toggleFolderAccess(targetPath: string, show: boolean) {
    setTogglingKey(`folder:${targetPath}`)
    try {
      const res = await setSampleVisibility({ target: 'folder', path: targetPath, show, currentPath: folder })
      setBrowseState({ key: folder, data: res.browse, error: '' })
      setMeta((prev) => prev ? { ...prev, visibleFileCount: res.visibleFileCount, folderVisibility: res.folderVisibility } : prev)
      setToast(show ? `Folder "${targetPath || 'Utama'}" ditampilkan ke staff` : `Folder "${targetPath || 'Utama'}" disembunyikan dari staff`)
    } catch (cause) {
      setToast(cause instanceof Error ? cause.message : 'Gagal memperbarui akses folder.')
    } finally {
      setTogglingKey(null)
    }
  }

  async function toggleFileAccess(file: { id: string; name: string }, show: boolean) {
    setTogglingKey(`file:${file.id}`)
    try {
      const res = await setSampleVisibility({ target: 'file', id: file.id, show, currentPath: folder })
      setBrowseState({ key: folder, data: res.browse, error: '' })
      setMeta((prev) => prev ? { ...prev, visibleFileCount: res.visibleFileCount, folderVisibility: res.folderVisibility } : prev)
      setData((prev) => prev ? {
        ...prev,
        results: prev.results.map((item) => item.id === file.id ? { ...item, visible: show } : item),
      } : prev)
      setToast(show ? `"${file.name}" ditampilkan ke staff` : `"${file.name}" disembunyikan dari staff`)
    } catch (cause) {
      setToast(cause instanceof Error ? cause.message : 'Gagal memperbarui akses file.')
    } finally {
      setTogglingKey(null)
    }
  }

  const folders = meta?.folders ?? []
  const topFolders = folders.filter((item) => !item.path.includes('/'))
  const activeTop = folder.split('/')[0]
  const subFolders = activeTop ? folders.filter((item) => item.path.startsWith(`${activeTop}/`)) : []

  const filteredBrowseFolders = useMemo(() => {
    if (!browse) return []
    if (!isAdmin || visFilter === 'all') return browse.folders
    if (visFilter === 'visible') return browse.folders.filter((item) => item.visibleCount > 0)
    return browse.folders.filter((item) => item.visibleCount < item.count)
  }, [browse, isAdmin, visFilter])

  const filteredBrowseFiles = useMemo(() => {
    if (!browse) return []
    if (!isAdmin || visFilter === 'all') return browse.files
    if (visFilter === 'visible') return browse.files.filter((item) => item.visible)
    return browse.files.filter((item) => !item.visible)
  }, [browse, isAdmin, visFilter])

  const parentPath = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : ''

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-5 md:py-8">
      <section className="rounded-2xl bg-gradient-to-br from-slate-950 via-blue-950 to-blue-800 p-5 text-white shadow-lg md:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-200">Pusat sampel perangkat ajar</p>
        <h1 className="mt-1 text-2xl font-bold md:text-3xl">Jelajah folder & cari file</h1>
        <p className="mt-1 text-sm text-blue-100">
          {meta === undefined ? 'Memuat status katalog…'
            : meta ? isAdmin
              ? `${meta.fileCount.toLocaleString('id-ID')} total file · ${(meta.visibleFileCount ?? 0).toLocaleString('id-ID')} tampil ke staff · diperbarui ${timeAgo(meta.indexedAt)}`
              : `${meta.fileCount.toLocaleString('id-ID')} file siap dijelajahi & diunduh · diperbarui ${timeAgo(meta.indexedAt)}`
              : 'Jelajahi folder atau ketik materi yang dicari. Semua file dapat langsung diunduh dari website.'}
        </p>

        <form onSubmit={(event) => { event.preventDefault(); submit() }} className="relative mt-5">
          <SearchIcon size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') { setInput(''); setQ('') } }}
            enterKeyHint="search"
            placeholder="Cari nama file atau isi materi (kosongkan untuk jelajah folder)…"
            className="w-full rounded-xl border-0 bg-white py-4 pl-12 pr-24 text-base text-slate-900 shadow-inner outline-none ring-4 ring-transparent transition placeholder:text-slate-400 focus:ring-blue-300/50"
          />
          <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
            {input && <button type="button" onClick={() => { setInput(''); setQ(''); inputRef.current?.focus() }} aria-label="Hapus pencarian"
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={18} /></button>}
            <button type="submit" className="rounded-lg bg-blue-950 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-900">Cari</button>
          </div>
        </form>
        <p className="mt-2 hidden text-xs text-blue-200 md:block">Tekan <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono">/</kbd> untuk mencari, <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono">Esc</kbd> untuk kembali ke tampilan folder.</p>
      </section>

      {meta === null && <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <TriangleAlert size={18} className="mt-0.5 shrink-0" />
        <span>
          Katalog belum disiapkan, sehingga daftar folder belum tersedia.
          {isAdmin ? <> Buka <a href="#/kelola" className="font-semibold underline">Kelola & Akses</a> lalu tekan <b>Siapkan katalog</b>.</> : ' Minta admin menyiapkan katalog terlebih dahulu.'}
        </span>
      </div>}

      <details className="group rounded-xl border border-slate-200 bg-white" open={Boolean(recipient.guru || recipient.catatan)}>
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm text-slate-700">
          <User size={16} className="text-slate-400" />
          {recipient.guru ? <span>Mengirim untuk <b>{recipient.guru}</b></span> : <span>Catat untuk guru siapa <span className="text-slate-400">(opsional, masuk ke log unduhan)</span></span>}
          <ChevronRight size={16} className="ml-auto text-slate-400 transition group-open:rotate-90" />
        </summary>
        <div className="grid gap-2 border-t border-slate-100 p-3 sm:grid-cols-2">
          <input value={recipient.guru} onChange={(event) => updateRecipient({ guru: event.target.value })} placeholder="Nama guru"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <input value={recipient.catatan} onChange={(event) => updateRecipient({ catatan: event.target.value })} placeholder="Catatan, misal: sekolah / no. WA"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>
      </details>

      {/* ---------- IN-HOUSE FOLDER EXPLORER (when search query is empty) ---------- */}
      {!q && <section className="space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          {/* Breadcrumbs & Back button */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <nav aria-label="Lokasi folder" className="flex flex-wrap items-center gap-1 text-sm">
              <button onClick={() => setFolder('')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-semibold transition ${!folder ? 'bg-blue-50 text-blue-950' : 'text-slate-600 hover:bg-slate-100'}`}>
                <Home size={15} /> Semua Folder
              </button>
              {browse?.breadcrumbs.map((crumb, idx) => (
                <span key={crumb.path} className="inline-flex items-center gap-1">
                  <ChevronRight size={14} className="text-slate-300" />
                  <button onClick={() => setFolder(crumb.path)}
                    className={`rounded-lg px-2 py-1 transition ${idx === browse.breadcrumbs.length - 1 ? 'bg-blue-50 font-semibold text-blue-950' : 'text-slate-600 hover:bg-slate-100'}`}>
                    {crumb.name}
                  </button>
                </span>
              ))}
            </nav>
            {folder && <button onClick={() => setFolder(parentPath)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <ArrowLeft size={14} /> Kembali
            </button>}
          </div>

          {/* Admin visibility controls bar */}
          {isAdmin && browse && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 font-semibold text-slate-600">Filter Admin:</span>
              {([
                ['all', 'Semua'],
                ['visible', 'Tampil ke Staff'],
                ['hidden', 'Tersembunyi'],
              ] as [VisFilter, string][]).map(([keyFilter, label]) => (
                <button key={keyFilter} onClick={() => setVisFilter(keyFilter)}
                  className={`rounded-full px-2.5 py-1 font-semibold transition ${visFilter === keyFilter ? 'bg-blue-950 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'}`}>
                  {label}
                </button>
              ))}
            </div>
            {folder && <div className="flex flex-wrap items-center gap-1.5">
              <button onClick={() => void toggleFolderAccess(folder, true)} disabled={togglingKey !== null}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                {togglingKey === `folder:${folder}` ? <LoaderCircle size={13} className="animate-spin" /> : <Eye size={13} />}
                Tampilkan folder ini
              </button>
              <button onClick={() => void toggleFolderAccess(folder, false)} disabled={togglingKey !== null}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">
                <EyeOff size={13} /> Sembunyikan folder ini
              </button>
            </div>}
          </div>}

          {browseError && <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <TriangleAlert size={18} className="mt-0.5 shrink-0" /><span>{browseError}</span>
          </div>}

          {browseLoading && <div className="mt-4 space-y-2">
            {Array.from({ length: 4 }, (_, idx) => <div key={idx} className="h-12 animate-pulse rounded-xl bg-slate-100" />)}
          </div>}

          {!browseLoading && !browseError && browse && (
            <div className="mt-4 space-y-5">
              {/* Subfolders */}
              {filteredBrowseFolders.length > 0 && <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Folder ({filteredBrowseFolders.length.toLocaleString('id-ID')})
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {filteredBrowseFolders.map((item) => (
                    <FolderRow
                      key={item.path}
                      item={item}
                      isAdmin={isAdmin}
                      busy={togglingKey === `folder:${item.path}`}
                      disabled={togglingKey !== null}
                      onOpen={() => setFolder(item.path)}
                      onToggle={(show) => void toggleFolderAccess(item.path, show)}
                    />
                  ))}
                </div>
              </div>}

              {/* Files in current folder */}
              {filteredBrowseFiles.length > 0 && <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  File di folder ini ({filteredBrowseFiles.length.toLocaleString('id-ID')})
                </p>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {filteredBrowseFiles.map((file) => (
                    <FileRow
                      key={file.id}
                      file={file}
                      isAdmin={isAdmin}
                      downloading={downloading.has(file.id)}
                      downloaded={downloaded.has(file.id)}
                      toggling={togglingKey === `file:${file.id}`}
                      toggleDisabled={togglingKey !== null}
                      onDownload={() => void download(file)}
                      onPreview={() => setPreviewId(file.id)}
                      onCopy={() => void copyName(file.name)}
                      onToggle={(show) => void toggleFileAccess(file, show)}
                    />
                  ))}
                </div>
              </div>}

              {/* Empty state */}
              {filteredBrowseFolders.length === 0 && filteredBrowseFiles.length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-200 px-6 py-10 text-center">
                  <FolderOpen size={34} className="mx-auto text-slate-300" />
                  {!isAdmin && browse.visibleFiles === 0 ? (
                    <>
                      <p className="mt-3 font-semibold text-slate-800">Belum ada folder atau file yang ditampilkan</p>
                      <p className="mt-1 text-sm text-slate-500">Hubungi admin untuk mengaktifkan akses folder atau file yang dapat dilihat staff.</p>
                    </>
                  ) : isAdmin && visFilter !== 'all' ? (
                    <>
                      <p className="mt-3 font-semibold text-slate-800">Tidak ada item yang cocok dengan filter ini</p>
                      <button onClick={() => setVisFilter('all')} className="mt-3 rounded-lg bg-blue-950 px-3.5 py-2 text-xs font-semibold text-white">Tampilkan semua</button>
                    </>
                  ) : (
                    <>
                      <p className="mt-3 font-semibold text-slate-800">Folder ini kosong</p>
                      <p className="mt-1 text-sm text-slate-500">
                        {isAdmin ? 'Jika Anda baru mengunggah folder ke Google Drive, buka tab Kelola & Akses lalu klik Perbarui katalog.' : 'Tidak ada file di dalam folder ini.'}
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Compact quick search suggestions */}
        <section className="space-y-3 rounded-2xl border border-dashed border-slate-300 bg-white p-4">
          {recent.length > 0 && <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500"><History size={13} /> Pencarian terakhir</p>
            <div className="flex flex-wrap gap-1.5">
              {recent.map((item) => <span key={item} className="inline-flex items-center rounded-full bg-slate-100 text-xs text-slate-700">
                <button onClick={() => submit(item)} className="py-1 pl-3 pr-1 hover:text-blue-800">{item}</button>
                <button aria-label={`Hapus ${item}`} onClick={() => setRecent((currentValue) => {
                  const next = currentValue.filter((value) => value !== item)
                  writeStorage(() => localStorage, RECENT_KEY, next)
                  return next
                })} className="rounded-full p-1 text-slate-400 hover:text-slate-700"><X size={12} /></button>
              </span>)}
            </div>
          </div>}
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500"><Sparkles size={13} /> Contoh pencarian cepat</p>
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLES.map((item) => <button key={item} onClick={() => submit(item)}
                className="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:border-blue-300 hover:text-blue-800">{item}</button>)}
            </div>
          </div>
        </section>
      </section>}

      {/* ---------- SEARCH MODE (when search query is non-empty) ---------- */}
      {q && <>
        {topFolders.length > 0 && <section className="space-y-2">
          <div className="flex gap-2 overflow-x-auto pb-1">
            <FolderChip label="Semua folder" active={!folder} onClick={() => setFolder('')} />
            {topFolders.map((item) => <FolderChip key={item.path} label={item.path} count={item.count} active={activeTop === item.path} onClick={() => setFolder(activeTop === item.path ? '' : item.path)} />)}
          </div>
          {subFolders.length > 0 && <div className="flex gap-2 overflow-x-auto pb-1 pl-3">
            {subFolders.map((item) => <FolderChip key={item.path} small label={item.path.split('/').slice(1).join('/')} count={item.count}
              active={folder === item.path || folder.startsWith(`${item.path}/`)} onClick={() => setFolder(folder === item.path ? activeTop : item.path)} />)}
          </div>}
        </section>}
        {folder && !folders.some((item) => item.path === folder) && <button onClick={() => setFolder('')}
          className="inline-flex items-center gap-1.5 rounded-full bg-blue-950 px-3 py-1.5 text-xs font-semibold text-white">
          <Folder size={13} /> {folder} <X size={13} />
        </button>}

        <section className="space-y-3" aria-live="polite">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <p className="text-slate-600">
              {loading ? 'Mencari file…'
                : error ? ''
                  : total ? <><b className="text-slate-900">{total.toLocaleString('id-ID')}{current?.capped ? '+' : ''}</b> file untuk “{q}”{folder && <> di <b>{folder}</b></>}</>
                    : null}
            </p>
            {widened && !loading && total > 0 && <p className="text-xs text-amber-700">Hasil persis sedikit, jadi ikut ditampilkan file yang memuat sebagian kata.</p>}
          </div>

          {error && <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <TriangleAlert size={18} className="mt-0.5 shrink-0" /><span>{error}</span>
          </div>}

          {loading && Array.from({ length: 3 }, (_, index) => <div key={index} className="animate-pulse space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="h-4 w-2/3 rounded bg-slate-200" /><div className="h-3 w-1/3 rounded bg-slate-100" />
            <div className="h-12 rounded bg-slate-100" />
          </div>)}

          {!loading && !error && total === 0 && <div className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center">
            <SearchX size={34} className="mx-auto text-slate-300" />
            <p className="mt-3 font-semibold text-slate-800">Belum ada file yang cocok</p>
            <ul className="mx-auto mt-2 max-w-md space-y-1 text-sm text-slate-500">
              <li>Periksa ejaan, misalnya “kehidupan” bukan “kehidupn”.</li>
              <li>Kurangi kata, misalnya cukup “ekosistem” daripada kalimat panjang.</li>
              <li>File yang baru diunggah ke Drive butuh beberapa menit sebelum muncul di pencarian isi.</li>
            </ul>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {folder && <button onClick={() => setFolder('')} className="rounded-lg bg-blue-950 px-4 py-2 text-sm font-semibold text-white">Cari di semua folder</button>}
              <button onClick={() => { setInput(''); setQ('') }} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Kembali ke Jelajah Folder</button>
            </div>
          </div>}

          {!loading && results.map((result) => <ResultCard key={result.id} result={result} q={q} isAdmin={isAdmin}
            downloading={downloading.has(result.id)} downloaded={downloaded.has(result.id)}
            toggling={togglingKey === `file:${result.id}`} toggleDisabled={togglingKey !== null}
            onDownload={() => void download(result)} onPreview={() => setPreviewId(result.id)} onCopy={() => void copyName(result.name)}
            onFolder={(path) => { setFolder(path); setInput(''); setQ('') }}
            onToggle={(show) => void toggleFileAccess(result, show)} />)}

          {!loading && hasMore && <button onClick={() => void loadMore()} disabled={loadingMore}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            {loadingMore ? <><LoaderCircle size={16} className="animate-spin" /> Memuat…</> : 'Tampilkan hasil berikutnya'}
          </button>}
        </section>
      </>}

      {previewId && <PreviewPanel key={previewId} id={previewId} q={q} onClose={() => setPreviewId(null)}
        downloading={downloading.has(previewId)} onDownload={(file) => void download(file)} />}

      {toast && <div role="status" className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg">{toast}</div>}
    </div>
  )
}

function FolderRow(props: {
  item: BrowseFolderItem
  isAdmin: boolean
  busy: boolean
  disabled: boolean
  onOpen: () => void
  onToggle: (show: boolean) => void
}) {
  const { item, isAdmin } = props
  const allShown = item.state === 'all'
  const partial = item.state === 'partial'
  return (
    <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 transition hover:border-blue-300 hover:bg-blue-50/30">
      <button onClick={props.onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <div className={`rounded-lg p-2 ${allShown || !isAdmin ? 'bg-blue-50 text-blue-700' : partial ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-400'}`}>
          <Folder size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">{item.name}</p>
          <p className="text-xs text-slate-500">
            {isAdmin
              ? `${item.visibleCount.toLocaleString('id-ID')} / ${item.count.toLocaleString('id-ID')} file tampil ke staff`
              : `${item.count.toLocaleString('id-ID')} file`}
          </p>
        </div>
      </button>
      {isAdmin && (
        <button
          onClick={() => props.onToggle(!allShown)}
          disabled={props.disabled}
          title={allShown ? 'Sembunyikan folder ini dari staff' : 'Tampilkan folder ini ke staff'}
          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
            allShown ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              : partial ? 'border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
          }`}
        >
          {props.busy ? <LoaderCircle size={13} className="animate-spin" /> : allShown ? <Eye size={13} /> : <EyeOff size={13} />}
          <span className="hidden sm:inline">{allShown ? 'Tampil' : partial ? 'Sebagian' : 'Tersembunyi'}</span>
        </button>
      )}
    </div>
  )
}

function FileRow(props: {
  file: BrowseFileItem
  isAdmin: boolean
  downloading: boolean
  downloaded: boolean
  toggling: boolean
  toggleDisabled: boolean
  onDownload: () => void
  onPreview: () => void
  onCopy: () => void
  onToggle: (show: boolean) => void
}) {
  const { file, isAdmin } = props
  return (
    <div className="flex flex-col gap-2.5 px-3.5 py-3 transition hover:bg-slate-50/70 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <div className="mt-0.5"><TypeBadge mimeType={file.mimeType} name={file.name} /></div>
        <div className="min-w-0 flex-1">
          <button onClick={props.onPreview} className="block max-w-full truncate text-left text-sm font-semibold text-slate-900 hover:text-blue-800">
            {file.name}
          </button>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {file.size > 0 && <span>{formatBytes(file.size)}</span>}
            <span>diubah {timeAgo(file.modifiedTime)}</span>
            {isAdmin && (
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${file.visible ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>
                {file.visible ? 'Tampil ke Staff' : 'Tersembunyi'}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
        {isAdmin && (
          <button
            onClick={() => props.onToggle(!file.visible)}
            disabled={props.toggleDisabled}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
              file.visible ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100' : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            {props.toggling ? <LoaderCircle size={13} className="animate-spin" /> : file.visible ? <EyeOff size={13} /> : <Eye size={13} />}
            {file.visible ? 'Sembunyikan' : 'Tampilkan'}
          </button>
        )}
        {file.extractable && (
          <button onClick={props.onPreview} title="Pratinjau isi dokumen"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100">
            <Eye size={14} /> <span className="hidden md:inline">Pratinjau</span>
          </button>
        )}
        <button onClick={props.onCopy} title="Salin nama file"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100">
          <Copy size={14} />
        </button>
        <button onClick={props.onDownload} disabled={props.downloading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-950 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-60">
          {props.downloading ? <LoaderCircle size={14} className="animate-spin" /> : props.downloaded ? <Check size={14} /> : <Download size={14} />}
          {props.downloading ? 'Mengunduh…' : props.downloaded ? 'Unduh lagi' : 'Unduh'}
        </button>
      </div>
    </div>
  )
}

function FolderChip(props: { label: string; count?: number; active: boolean; small?: boolean; onClick: () => void }) {
  return (
    <button onClick={props.onClick}
      className={`shrink-0 rounded-full font-semibold transition ${props.small ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'} ${props.active ? 'bg-blue-950 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:border-blue-300'}`}>
      {props.label}{props.count !== undefined && <span className="ml-1 opacity-60">{props.count.toLocaleString('id-ID')}</span>}
    </button>
  )
}

function ResultCard(props: {
  result: SearchResult
  q: string
  isAdmin: boolean
  downloading: boolean
  downloaded: boolean
  toggling: boolean
  toggleDisabled: boolean
  onDownload: () => void
  onPreview: () => void
  onCopy: () => void
  onFolder: (path: string) => void
  onToggle: (show: boolean) => void
}) {
  const { result, isAdmin } = props
  const tier = TIERS[result.tier]
  const parts = result.path ? result.path.split('/') : []
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-blue-200 hover:shadow">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 hidden rounded-lg bg-blue-50 p-2 text-blue-700 sm:block"><FileText size={20} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <TypeBadge mimeType={result.mimeType} name={result.name} />
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tier.className}`}>{tier.label}</span>
            {isAdmin && (
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${result.visible ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>
                {result.visible ? 'Tampil ke Staff' : 'Tersembunyi'}
              </span>
            )}
            {result.occurrences > 1 && <span className="text-[11px] text-slate-500">muncul {result.occurrences.toLocaleString('id-ID')}×</span>}
          </div>
          <button onClick={props.onPreview} className="mt-1.5 block text-left font-semibold leading-snug text-slate-900 hover:text-blue-800">
            <Highlight text={result.name} query={props.q} />
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-0.5 text-xs text-slate-500">
            <Folder size={12} className="mr-0.5" />
            {parts.length ? parts.map((part, index) => <span key={index} className="inline-flex items-center">
              {index > 0 && <ChevronRight size={12} className="text-slate-300" />}
              <button onClick={() => props.onFolder(parts.slice(0, index + 1).join('/'))} className="hover:text-blue-700 hover:underline">{part}</button>
            </span>) : 'Folder utama'}
            {result.size ? <span className="ml-2 text-slate-400">· {formatBytes(result.size)}</span> : null}
            <span className="ml-2 text-slate-400">· diubah {timeAgo(result.modifiedTime)}</span>
          </div>
        </div>
      </div>

      {result.passages.length > 0 ? <div className="mt-3 space-y-2">
        {result.passages.map((segments, index) => <div key={index} className="rounded-lg border-l-4 border-yellow-300 bg-yellow-50/50 px-3 py-2"><Passage segments={segments} /></div>)}
      </div> : <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
        {result.extractable === false
          ? 'File ini dapat langsung diunduh dari tombol di bawah.'
          : result.readable ? 'Kata kunci cocok di judul atau metadata dokumen.' : 'Isi dokumen tidak bisa dibaca untuk cuplikan, tetapi Google Drive menandainya cocok.'}
      </p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={props.onDownload} disabled={props.downloading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-950 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-900 disabled:opacity-60">
          {props.downloading ? <LoaderCircle size={16} className="animate-spin" /> : props.downloaded ? <Check size={16} /> : <Download size={16} />}
          {props.downloading ? 'Mengunduh…' : props.downloaded ? 'Unduh lagi' : 'Unduh'}
        </button>
        {result.extractable !== false && (
          <button onClick={props.onPreview} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <Eye size={16} /> Lihat semua cuplikan
          </button>
        )}
        {isAdmin && (
          <button onClick={() => props.onToggle(!result.visible)} disabled={props.toggleDisabled}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50 ${
              result.visible ? 'border border-slate-200 text-slate-700 hover:bg-slate-50' : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}>
            {props.toggling ? <LoaderCircle size={15} className="animate-spin" /> : result.visible ? <EyeOff size={15} /> : <Eye size={15} />}
            {result.visible ? 'Sembunyikan dari Staff' : 'Tampilkan ke Staff'}
          </button>
        )}
        <button onClick={props.onCopy} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
          <Copy size={16} /> Salin nama
        </button>
      </div>
    </article>
  )
}
