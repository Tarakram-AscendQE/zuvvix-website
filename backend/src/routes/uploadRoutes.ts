// Upload Routes
// Endpoints for saving blog images (stored in the MySQL `blog_images` table)

import { Router } from 'express'
import {
  receiveImage,
  uploadImage,
  uploadBase64Image,
} from '../controllers/uploadController.js'
import { requireAuth } from '../middleware/authMiddleware.js'

export const uploadRouter = Router()

// Multipart form file upload (field name 'image')
uploadRouter.post('/', requireAuth, receiveImage, uploadImage)

// Base64 image payload upload
uploadRouter.post('/base64', requireAuth, uploadBase64Image)
