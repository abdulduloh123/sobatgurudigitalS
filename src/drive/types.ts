export type Role = 'admin' | 'cs' | 'pending'

export type Segment = { text: string; hit?: true }
export type MatchTier = 'frasa' | 'semua' | 'sebagian' | 'judul'

export interface SearchResult {
  id: string
  name: string
  mimeType: string
  path: string
  modifiedTime: string
  size?: number
  extractable?: boolean
  readable: boolean
  visible?: boolean
  tier: MatchTier
  occurrences: number
  passages: Segment[][]
}

export interface SearchResponse {
  results: SearchResult[]
  total: number
  capped: boolean
  offset: number
  hasMore: boolean
  widened: boolean
}

export interface Preview {
  id: string
  name: string
  mimeType: string
  path: string
  modifiedTime: string
  size?: number
  extractable?: boolean
  readable: boolean
  visible?: boolean
  chars: number
  intro: string
  occurrences: number
  passages: Segment[][]
}

export interface FolderCount { path: string; count: number }

export interface CatalogMeta {
  fileCount: number
  visibleFileCount?: number
  readableCount: number
  failedCount: number
  folders: FolderCount[]
  folderVisibility?: Record<string, { total: number; visible: number }>
  indexedAt: string
}

export interface BrowseFolderItem {
  path: string
  name: string
  count: number
  visibleCount: number
  state: 'all' | 'partial' | 'none'
}

export interface BrowseFileItem {
  id: string
  name: string
  mimeType: string
  path: string
  modifiedTime: string
  size: number
  extractable: boolean
  visible: boolean
}

export interface BrowseResponse {
  path: string
  breadcrumbs: { name: string; path: string }[]
  folders: BrowseFolderItem[]
  files: BrowseFileItem[]
  totalFiles: number
  visibleFiles: number
  indexedAt: string | null
}

export interface VisibilityUpdateResponse {
  visibleFileCount: number
  folderVisibility: Record<string, { total: number; visible: number }>
  browse: BrowseResponse
}

export interface IndexStatus {
  meta: CatalogMeta | null
  drive?: {
    folderId: string | null
    folderName: string | null
    folderUrl: string | null
    serviceEmail: string | null
  }
  running: {
    phase: 'legacy' | 'scan' | 'text' | 'finalize'
    scanned: number
    textDone: number
    textFailed: number
    startedAt: string
    active: boolean
  } | null
  pending: number
  failed: { id: string; name: string; path: string; error: string }[]
}

export interface DownloadLog {
  id: string
  fileName: string
  path: string | null
  userName: string
  guru: string | null
  catatan: string | null
  query: string | null
  createdAt: string | null
}

export interface SearchMiss {
  q: string
  count: number
  lastAt: string | null
}
