import type { Segment } from '../types'

const TYPES: Record<string, { label: string; className: string }> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { label: 'DOCX', className: 'bg-blue-100 text-blue-800' },
  'application/msword': { label: 'DOC', className: 'bg-indigo-100 text-indigo-800' },
  'application/vnd.google-apps.document': { label: 'Google Docs', className: 'bg-sky-100 text-sky-800' },
  'application/pdf': { label: 'PDF', className: 'bg-rose-100 text-rose-800' },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { label: 'XLSX', className: 'bg-emerald-100 text-emerald-800' },
  'application/vnd.ms-excel': { label: 'XLS', className: 'bg-emerald-100 text-emerald-800' },
  'text/csv': { label: 'CSV', className: 'bg-emerald-100 text-emerald-800' },
  'application/vnd.google-apps.spreadsheet': { label: 'Sheets', className: 'bg-emerald-100 text-emerald-800' },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { label: 'PPTX', className: 'bg-amber-100 text-amber-800' },
  'application/vnd.ms-powerpoint': { label: 'PPT', className: 'bg-amber-100 text-amber-800' },
  'application/vnd.google-apps.presentation': { label: 'Slides', className: 'bg-amber-100 text-amber-800' },
  'application/zip': { label: 'ZIP', className: 'bg-slate-200 text-slate-700' },
  'application/x-zip-compressed': { label: 'ZIP', className: 'bg-slate-200 text-slate-700' },
  'application/x-rar-compressed': { label: 'RAR', className: 'bg-slate-200 text-slate-700' },
  'application/vnd.rar': { label: 'RAR', className: 'bg-slate-200 text-slate-700' },
  'application/x-7z-compressed': { label: '7Z', className: 'bg-slate-200 text-slate-700' },
}

function resolveType(mimeType: string, name?: string) {
  if (TYPES[mimeType]) return TYPES[mimeType]
  if (mimeType.startsWith('image/')) return { label: 'Gambar', className: 'bg-purple-100 text-purple-800' }
  if (mimeType.startsWith('video/')) return { label: 'Video', className: 'bg-pink-100 text-pink-800' }
  if (mimeType.startsWith('audio/')) return { label: 'Audio', className: 'bg-fuchsia-100 text-fuchsia-800' }
  if (mimeType.startsWith('text/')) return { label: 'Teks', className: 'bg-teal-100 text-teal-800' }
  const ext = name?.match(/\.([a-z0-9]{1,5})$/i)?.[1]?.toUpperCase()
  return { label: ext ?? 'File', className: 'bg-slate-100 text-slate-700' }
}

export function TypeBadge({ mimeType, name }: { mimeType: string; name?: string }) {
  const type = resolveType(mimeType, name)
  return <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${type.className}`}>{type.label}</span>
}

export function Passage({ segments }: { segments: Segment[] }) {
  return (
    <p className="text-sm leading-relaxed text-slate-700">
      {segments.map((segment, index) => segment.hit
        ? <mark key={index} className="rounded bg-yellow-200/80 px-0.5 font-semibold text-slate-900">{segment.text}</mark>
        : <span key={index}>{segment.text}</span>)}
    </p>
  )
}

/** Highlights query words inside short text such as a file name. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])]
  if (!words.length) return <>{text}</>
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  return <>{text.split(pattern).map((part, index) => index % 2
    ? <mark key={index} className="rounded bg-yellow-200/80 px-0.5 text-inherit">{part}</mark>
    : part)}</>
}
