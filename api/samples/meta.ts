import type { VercelRequest, VercelResponse } from '@vercel/node'
import { QUOTA_MESSAGE, isQuotaError, requireUser } from '../_lib/clients.js'
import { browseCatalogFolder, filterFoldersForRole, loadCatalog, loadVisibility } from '../_lib/samples.js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Gunakan GET.' })
  const user = await requireUser(req, res, ['cs', 'admin'])
  if (!user) return

  const isAdmin = user.role === 'admin'
  try {
    const [{ meta, map }, visibility] = await Promise.all([loadCatalog(), loadVisibility()])
    if (req.query.browse === '1') {
      const path = typeof req.query.path === 'string' ? req.query.path.slice(0, 500) : ''
      const view = browseCatalogFolder(map, visibility, path, isAdmin)
      return res.json({ ...view, indexedAt: meta?.indexedAt ?? null })
    }
    if (!meta) return res.json({ meta: null })
    const { folders, visibleFileCount, folderVisibility } = filterFoldersForRole(map, visibility, isAdmin)
    return res.json({
      meta: {
        fileCount: isAdmin ? meta.fileCount : visibleFileCount,
        visibleFileCount,
        readableCount: meta.readableCount,
        failedCount: meta.failedCount,
        folders,
        ...(isAdmin ? { folderVisibility } : {}),
        indexedAt: meta.indexedAt,
      },
    })
  } catch (error) {
    console.error('Sample meta read failed:', error)
    return res.status(isQuotaError(error) ? 503 : 500).json({ error: isQuotaError(error) ? QUOTA_MESSAGE : 'Gagal membaca status katalog.' })
  }
}
