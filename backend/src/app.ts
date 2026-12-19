// Zuvvix Express Application
// Builds the app without starting the server or connecting to the database (used by server.ts and tests).

import path from 'node:path'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import express from 'express'
import cors from 'cors'
import type { RowDataPacket } from 'mysql2/promise'
import { config } from './config/index.js'
import { pool } from './config/database.js'
import { apiRouter } from './routes/index.js'
import { errorHandler } from './middleware/errorHandler.js'
import { serveUploadedImage } from './controllers/imageController.js'

const currentDir = path.dirname(fileURLToPath(import.meta.url))

// Works both from backend/src during development
// and backend/dist after the production build.
const defaultFrontendDistPath = path.resolve(currentDir, '../../frontend/dist')

interface BlogSeoRow extends RowDataPacket {
  title: string
  slug: string
  excerpt: string | null
}

const DEFAULT_ARTICLE_DESCRIPTION = 'Read this perspective on enterprise quality operations from Zuvvix Thinking.'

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

// Replace the value of one attribute (`content` or `href`) on the first tag matching `selector`.
// Throws if the tag is missing so a broken index.html is noticed.
function replaceTagValue(html: string, tag: 'meta' | 'link', selector: string, valueAttr: 'content' | 'href', value: string): string {
  const pattern = new RegExp(`(<${tag}\\b(?=[^>]*\\b${selector})[^>]*\\b${valueAttr}=")[^"]*(")`, 'i')

  if (!pattern.test(html)) {
    throw new Error(`Missing <${tag} ${selector}> in frontend/index.html`)
  }

  return html.replace(pattern, (_match, before: string, after: string) => `${before}${escapeHtml(value)}${after}`)
}

// Put an article's title, description and canonical URL into the page head,
// so crawlers and link previews see them without running JavaScript.
export function renderArticleHead(html: string, blog: Pick<BlogSeoRow, 'title' | 'slug' | 'excerpt'>, siteUrl: string): string {
  const pageTitle = `${blog.title} | Zuvvix Thinking`
  const canonicalUrl = `${siteUrl}/thinking/article/${encodeURIComponent(blog.slug)}/`
  const description = blog.excerpt?.trim() || DEFAULT_ARTICLE_DESCRIPTION

  const titlePattern = /<title\b[^>]*>[\s\S]*?<\/title>/i
  if (!titlePattern.test(html)) {
    throw new Error('Missing <title> in frontend/index.html')
  }

  html = html.replace(titlePattern, () => `<title data-rh="true">${escapeHtml(pageTitle)}</title>`)
  html = replaceTagValue(html, 'meta', 'name="description"', 'content', description)
  html = replaceTagValue(html, 'meta', 'property="og:title"', 'content', pageTitle)
  html = replaceTagValue(html, 'meta', 'property="og:description"', 'content', description)
  html = replaceTagValue(html, 'meta', 'property="og:url"', 'content', canonicalUrl)
  html = replaceTagValue(html, 'link', 'rel="canonical"', 'href', canonicalUrl)
  return html
}

export interface AppOptions {
  // Folder holding the built frontend (tests point this at a fixture).
  frontendDistPath?: string
}

export function createApp(options: AppOptions = {}) {
  const app = express()
  const frontendDistPath = options.frontendDistPath ?? defaultFrontendDistPath
  const indexHtmlPath = path.join(frontendDistPath, 'index.html')

  // The built index.html does not change while the server runs, so read it once.
  let indexHtml: string | null = null
  async function readIndexHtml(): Promise<string> {
    if (indexHtml === null) indexHtml = await fs.readFile(indexHtmlPath, 'utf-8')
    return indexHtml
  }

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

  // Serve the production React frontend (prerendered pages carry their own canonical URLs).
  app.use(express.static(frontendDistPath))

  // Article pages: fill in the article's title, description and canonical URL server-side.
  app.get('/thinking/article/:slug', async (req, res, next) => {
    // Without the database (not configured, or a query error) serve the regular page instead.
    if (!pool) return next()

    let blog: BlogSeoRow | undefined
    try {
      const isNumericId = /^\d+$/.test(req.params.slug)
      const [rows] = await pool.execute<BlogSeoRow[]>(
        isNumericId
          ? 'SELECT title, slug, excerpt FROM blogs WHERE blog_id = ? LIMIT 1'
          : 'SELECT title, slug, excerpt FROM blogs WHERE slug = ? LIMIT 1',
        [isNumericId ? Number(req.params.slug) : req.params.slug]
      )
      blog = rows[0]
    } catch (err: any) {
      console.error('[SEO] Article lookup failed; serving the regular page:', err.message)
      return next()
    }

    try {
      const html = await readIndexHtml()

      // Unknown or deleted article: real 404 (the React app shows its not-found state).
      if (!blog) {
        res.status(404).type('html').send(html)
        return
      }

      let pageHtml = html
      try {
        pageHtml = renderArticleHead(html, blog, config.siteUrl)
      } catch (err: any) {
        console.error('[SEO] Could not add article metadata; serving the regular page:', err.message)
      }
      res.type('html').send(pageHtml)
    } catch (error) {
      next(error)
    }
  })

  // React Router fallback: send the frontend for website routes.
  app.get('*', (req, res, next) => {
    // Don't return the React page for unknown API endpoints.
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      return next()
    }

    res.sendFile(indexHtmlPath)
  })

  // Global Error Handler
  app.use(errorHandler)

  return app
}
