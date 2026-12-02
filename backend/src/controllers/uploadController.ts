// Image Upload Controller
// Stores uploaded blog images in the MySQL `blog_images` table (persists across redeploys).
// Falls back to the local upload directory only when no database is configured (local dev).

import { Request, Response, NextFunction } from 'express'
import multer from 'multer'
import path from 'path'
import fs from 'fs'
import { config } from '../config/index.js'
import { pool } from '../config/database.js'
import {
  buildImageFilename,
  detectImageType,
  isPacketTooLargeError,
  saveImageToDb,
} from '../services/imageStore.js'

const maxMb = Math.round(config.uploadMaxBytes / (1024 * 1024))

// Files are received in memory; the real type is checked from the bytes after receipt.
const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.uploadMaxBytes,
  },
})

// Wraps multer so its errors become clear 4xx responses instead of a generic 500.
export function receiveImage(req: Request, res: Response, next: NextFunction): void {
  uploadMiddleware.single('image')(req, res, (err: any) => {
    if (!err) return next()
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        success: false,
        message: `Image is too large. The maximum size is ${maxMb} MB.`,
        timestamp: Date.now(),
      })
      return
    }
    res.status(400).json({
      success: false,
      message: err.message || 'Image upload failed.',
      timestamp: Date.now(),
    })
  })
}

type StoreResult =
  | { ok: true; filename: string; url: string; size: number; mimetype: string }
  | { ok: false; status: number; message: string }

async function storeImage(data: Buffer, originalName: string | undefined): Promise<StoreResult> {
  if (data.length > config.uploadMaxBytes) {
    return { ok: false, status: 413, message: `Image is too large. The maximum size is ${maxMb} MB.` }
  }

  const type = detectImageType(data)
  if (!type) {
    return { ok: false, status: 400, message: 'Only PNG, JPEG, WebP and GIF images are allowed.' }
  }

  const filename = buildImageFilename(originalName, type)

  try {
    if (pool) {
      await saveImageToDb(pool, { filename, contentType: type.mime, data })
      console.log(`[Upload] Stored ${filename} (${Math.round(data.length / 1024)} KB) in database table blog_images`)
    } else {
      // Local development without a database: keep the previous disk behaviour.
      await fs.promises.mkdir(config.uploadDir, { recursive: true })
      await fs.promises.writeFile(path.join(config.uploadDir, filename), data)
      console.log(`[Upload] No database configured; stored ${filename} on disk in ${config.uploadDir}`)
    }
  } catch (err: any) {
    if (isPacketTooLargeError(err)) {
      return {
        ok: false,
        status: 413,
        message: 'Image is too large for the database (max_allowed_packet). Please upload a smaller image.',
      }
    }
    throw err
  }

  return { ok: true, filename, url: `${config.uploadBaseUrl}/${filename}`, size: data.length, mimetype: type.mime }
}

// HTTP POST /api/upload (multipart, field name "image")
export async function uploadImage(req: Request, res: Response): Promise<void> {
  try {
    if (!req.file) {
      res.status(400).json({
        success: false,
        message: 'No image file uploaded.',
        timestamp: Date.now(),
      })
      return
    }

    const result = await storeImage(req.file.buffer, req.file.originalname)
    if (!result.ok) {
      res.status(result.status).json({ success: false, message: result.message, timestamp: Date.now() })
      return
    }

    res.status(200).json({
      success: true,
      message: 'Image uploaded successfully.',
      filename: result.filename,
      url: result.url,
      size: result.size,
      mimetype: result.mimetype,
      timestamp: Date.now(),
    })
  } catch (err: any) {
    console.error('[Upload Error]', err)
    res.status(500).json({
      success: false,
      message: 'Image upload failed.',
      timestamp: Date.now(),
    })
  }
}

// HTTP POST /api/upload/base64 (JSON { base64Data, filename? })
export async function uploadBase64Image(req: Request, res: Response): Promise<void> {
  try {
    const { base64Data, filename } = req.body || {}
    if (!base64Data || typeof base64Data !== 'string') {
      res.status(400).json({
        success: false,
        message: 'Valid base64Data string is required.',
        timestamp: Date.now(),
      })
      return
    }

    // Accept both data URIs and raw base64; the type is detected from the decoded bytes.
    const matches = base64Data.match(/^data:([A-Za-z-+/]+);base64,(.+)$/)
    const buffer = Buffer.from(matches && matches.length === 3 ? matches[2] : base64Data, 'base64')

    const result = await storeImage(buffer, typeof filename === 'string' ? filename : undefined)
    if (!result.ok) {
      res.status(result.status).json({ success: false, message: result.message, timestamp: Date.now() })
      return
    }

    res.status(200).json({
      success: true,
      message: 'Base64 image saved successfully.',
      filename: result.filename,
      url: result.url,
      timestamp: Date.now(),
    })
  } catch (err: any) {
    console.error('[Upload Base64 Error]', err)
    res.status(500).json({
      success: false,
      message: 'Failed to save base64 image.',
      timestamp: Date.now(),
    })
  }
}
