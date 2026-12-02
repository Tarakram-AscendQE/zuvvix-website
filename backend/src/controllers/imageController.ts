// Image Serving Controller
// Serves uploaded blog images from the MySQL `blog_images` table at `${config.uploadBaseUrl}/:name`.
// If no row exists, passes on to the disk/static handler so images still on disk keep working.

import { Request, Response, NextFunction } from 'express'
import { pool } from '../config/database.js'
import { getImageFromDb, isSafeImageName } from '../services/imageStore.js'

export async function serveUploadedImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  const { name } = req.params

  if (!isSafeImageName(name)) {
    res.status(400).type('text/plain').send('Invalid image name.')
    return
  }

  if (!pool) return next()

  try {
    const image = await getImageFromDb(pool, name)
    if (!image) return next()

    res.set({
      'Content-Type': image.contentType,
      'Content-Length': String(image.data.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    })
    // res.end handles HEAD correctly (headers only, no body).
    res.status(200).end(image.data)
  } catch (err: any) {
    console.error(`[Images] Failed to read ${name} from database:`, err.message)
    next()
  }
}
