// Zuvvix Express Application
// Builds the app without starting the server or connecting to the database (used by server.ts and tests).

import path from 'node:path'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import express from 'express'
import cors from 'cors'
import { config } from './config/index.js'
import { apiRouter } from './routes/index.js'
import { errorHandler } from './middleware/errorHandler.js'
import { serveUploadedImage } from './controllers/imageController.js'
import type { RowDataPacket } from 'mysql2/promise'
import { pool } from './config/database.js'

const currentDir = path.dirname(fileURLToPath(import.meta.url))

// Works both from backend/src during development
// and backend/dist after the production build.
const frontendDistPath = path.resolve(currentDir, '../../frontend/dist')

interface BlogSeoRow extends RowDataPacket {
  title: string
  slug: string
  excerpt: string | null
}

function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }

  return value.replace(/[&<>"']/g, (character) => entities[character])
}

function replaceMetaContent(
  html: string,
  attribute: 'name' | 'property',
  key: string,
  content: string,
): string {
  const pattern = new RegExp(
    `(<meta\\b(?=[^>]*\\b${attribute}="${key}")[^>]*\\bcontent=")[^"]*(")`,
    'i',
  )

  if (!pattern.test(html)) {
    throw new Error(`Missing ${attribute}="${key}" metadata in frontend/index.html`)
  }

  return html.replace(
    pattern,
    (_match, before: string, after: string) =>
      `${before}${escapeHtml(content)}${after}`,
  )
}

export function createApp() {
  const app = express()

  // Security & Parsing Middleware
  app.use(
    cors({
      origin: config.corsOrigin,
      credentials: true,
    })
  )
  app.use(express.json({ limit: '10mb' }))
  app.use(express.urlencoded({ extended: true, limit: '10mb' }))

  // Uploaded blog images: served from the database first (GET and HEAD),
  // then from the upload directory on disk for any images not yet in the database.
  app.get(`${config.uploadBaseUrl}/:name`, serveUploadedImage)
  app.use(config.uploadBaseUrl, express.static(config.uploadDir))
  // Unknown upload URLs are a real 404, not the React page.
  app.use('/uploads', (req, res) => {
    res.status(404).type('text/plain').send('Image not found.')
  })

  // Mount Central API Router
  app.use('/api', apiRouter)

  // Serve the production React frontend.
  app.use(express.static(frontendDistPath))

    app.get('/thinking/article/:slug', async (req, res, next) => {
    try {
      if (!pool) {
        return next(new Error('Database connection is unavailable.'))
      }

      const isNumericId = /^\d+$/.test(req.params.slug)
      const [rows] = await pool.execute<BlogSeoRow[]>(
        isNumericId
          ? 'SELECT title, slug, excerpt FROM blogs WHERE blog_id = ? LIMIT 1'
          : 'SELECT title, slug, excerpt FROM blogs WHERE slug = ? LIMIT 1',
        [isNumericId ? Number(req.params.slug) : req.params.slug],
      )

      const blog = rows[0]
      if (!blog) return next()

      const indexPath = path.join(frontendDistPath, 'index.html')
      let html = await fs.readFile(indexPath, 'utf-8')
      const canonicalUrl =
        `https://www.zuvvix.com/thinking/article/${encodeURIComponent(blog.slug)}/`
      const description =
        blog.excerpt?.trim() ||
        'Read this perspective on enterprise quality operations from Zuvvix Thinking.'

      const titlePattern = /<title\b[^>]*>[\s\S]*?<\/title>/i
      if (!titlePattern.test(html)) {
        throw new Error('Missing title metadata in frontend/index.html')
      }

      html = html.replace(
        titlePattern,
        () => `<title data-rh="true">${escapeHtml(`${blog.title} | Zuvvix Thinking`)}</title>`,
      )

      html = replaceMetaContent(html, 'name', 'description', description)
      html = replaceMetaContent(html, 'property', 'og:title', `${blog.title} | Zuvvix Thinking`)
      html = replaceMetaContent(html, 'property', 'og:description', description)
      html = replaceMetaContent(html, 'property', 'og:url', canonicalUrl)

      const canonicalPattern =
        /(<link\b(?=[^>]*\brel="canonical")[^>]*\bhref=")[^"]*(")/i

      if (!canonicalPattern.test(html)) {
        throw new Error('Missing canonical metadata in frontend/index.html')
      }

      html = html.replace(
        canonicalPattern,
        (_match, before: string, after: string) =>
          `${before}${escapeHtml(canonicalUrl)}${after}`,
      )

      res.type('html').send(html)
    } catch (error) {
      next(error)
    }
  })

  // React Router fallback: send the frontend for website routes.
  /*app.get('*', (req, res, next) => {
    // Don't return the React page for unknown API endpoints.
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      return next()
    }

    res.sendFile(path.join(frontendDistPath, 'index.html'))
  })*/

      // React Router fallback: send the frontend for website routes.
 /* app.get('*', async (req, res, next) => {
    // Don't return the React page for unknown API endpoints.
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      return next()
    }*/

        // Serve pre-rendered pages and assets.
  //app.use(express.static(frontendDistPath))

  // Give other website paths a path-specific canonical URL.
  app.get('*', async (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      return next()
    }

    try {
      const indexPath = path.join(frontendDistPath, 'index.html')
      let html = await fs.readFile(indexPath, 'utf-8')
      const canonicalUrl = `https://www.zuvvix.com${req.path}`

      html = html
        .replace(
          /(<link\b(?=[^>]*\brel="canonical")[^>]*\bhref=")[^"]*(")/i,
          (_match, before: string, after: string) =>
            `${before}${escapeHtml(canonicalUrl)}${after}`,
        )
        .replace(
          /(<meta\b(?=[^>]*\bproperty="og:url")[^>]*\bcontent=")[^"]*(")/i,
          (_match, before: string, after: string) =>
            `${before}${escapeHtml(canonicalUrl)}${after}`,
        )

      res.type('html').send(html)
    } catch (error) {
      next(error)
    }
  })

   /* const indexPath = path.join(frontendDistPath, 'index.html')
    let html = await fs.readFile(indexPath, 'utf-8')
    const canonicalUrl = `https://www.zuvvix.com${req.path}`

    html = html
      .replace(
        /(<link[^>]*rel="canonical"[^>]*href=")[^"]*(")/i,
        `$1${canonicalUrl}$2`
      )
      .replace(
        /(<meta[^>]*property="og:url"[^>]*content=")[^"]*(")/i,
        `$1${canonicalUrl}$2`
      )

    res.type('html').send(html)
  })*/

  // Global Error Handler
  app.use(errorHandler)

  return app
}
