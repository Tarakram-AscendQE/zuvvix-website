// Zuvvix Express Application
// Builds the app without starting the server or connecting to the database (used by server.ts and tests).

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import cors from 'cors'
import { config } from './config/index.js'
import { apiRouter } from './routes/index.js'
import { errorHandler } from './middleware/errorHandler.js'
import { serveUploadedImage } from './controllers/imageController.js'

const currentDir = path.dirname(fileURLToPath(import.meta.url))

// Works both from backend/src during development
// and backend/dist after the production build.
const frontendDistPath = path.resolve(currentDir, '../../frontend/dist')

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

  // React Router fallback: send the frontend for website routes.
  app.get('*', (req, res, next) => {
    // Don't return the React page for unknown API endpoints.
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      return next()
    }

    res.sendFile(path.join(frontendDistPath, 'index.html'))
  })

  // Global Error Handler
  app.use(errorHandler)

  return app
}
