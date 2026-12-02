// Blog Image Store
// Uploaded blog images are stored in the MySQL `blog_images` table so they survive
// redeploys (the GoDaddy Node.js app disk is rebuilt from Git on every deploy).
// They are served at the same URLs as before: `${config.uploadBaseUrl}/<filename>`.

import path from 'path'

// Minimal DB interface (satisfied by the mysql2 Pool, and by fakes in tests)
export interface Db {
  execute(sql: string, params?: any[]): Promise<[any, any]>
}

export interface DetectedImageType {
  mime: string
  ext: string
  // Extensions a client may already use for this type (kept if it matches)
  aliases: string[]
}

const IMAGE_TYPES = {
  png: { mime: 'image/png', ext: '.png', aliases: ['.png'] },
  jpeg: { mime: 'image/jpeg', ext: '.jpg', aliases: ['.jpg', '.jpeg'] },
  gif: { mime: 'image/gif', ext: '.gif', aliases: ['.gif'] },
  webp: { mime: 'image/webp', ext: '.webp', aliases: ['.webp'] },
} satisfies Record<string, DetectedImageType>

// Detect the real image type from the file's first bytes (never from its name).
// Only PNG, JPEG, GIF and WebP are accepted; SVG and everything else is refused.
export function detectImageType(buf: Buffer): DetectedImageType | null {
  if (!buf || buf.length < 12) return null

  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return IMAGE_TYPES.png
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return IMAGE_TYPES.jpeg
  }
  const head6 = buf.subarray(0, 6).toString('latin1')
  if (head6 === 'GIF87a' || head6 === 'GIF89a') {
    return IMAGE_TYPES.gif
  }
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return IMAGE_TYPES.webp
  }
  return null
}

// Same naming pattern as the original multer diskStorage:
//   blog_<timestamp>_<5 random chars>_<sanitised original name><ext>
// The extension follows the detected type (the client's extension is kept if it matches).
export function buildImageFilename(originalName: string | undefined, type: DetectedImageType): string {
  const original = originalName || ''
  const origExt = path.extname(original).toLowerCase()
  const ext = type.aliases.includes(origExt) ? origExt : type.ext
  const safeName = path.basename(original, path.extname(original)).replace(/[^\w-]/g, '').slice(0, 100)
  const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`
  return safeName ? `blog_${uniqueSuffix}_${safeName}${ext}` : `blog_${uniqueSuffix}${ext}`
}

// A plain file name: no slashes, no "..", no leading dot.
export function isSafeImageName(name: unknown): name is string {
  return typeof name === 'string' && /^[\w-][\w.-]{0,254}$/.test(name) && !name.includes('..')
}

// Extract every uploaded-image file name referenced by an article's cover and content.
export function extractBlogImageFilenames(coverImageUrl?: string | null, content?: any): string[] {
  const filenames = new Set<string>()
  const urlPattern = /\/uploads\/blogs\/([a-zA-Z0-9_\-\.]+\.(?:png|jpe?g|webp|gif|svg))/gi

  if (coverImageUrl && typeof coverImageUrl === 'string' && coverImageUrl.includes('/uploads/blogs/')) {
    const match = coverImageUrl.match(/\/uploads\/blogs\/([a-zA-Z0-9_\-\.]+\.(?:png|jpe?g|webp|gif|svg))/i)
    if (match && match[1]) {
      filenames.add(path.basename(match[1]))
    } else {
      const base = path.basename(coverImageUrl.split('?')[0])
      if (base && /\.(png|jpe?g|webp|gif|svg)$/i.test(base)) {
        filenames.add(base)
      }
    }
  }

  if (content) {
    try {
      const contentStr = typeof content === 'string' ? content : JSON.stringify(content)
      for (const m of contentStr.matchAll(urlPattern)) {
        if (m[1]) filenames.add(path.basename(m[1]))
      }
    } catch {
      // Ignore serialization issues
    }
  }

  return Array.from(filenames)
}

export function isPacketTooLargeError(err: any): boolean {
  return err?.code === 'ER_NET_PACKET_TOO_LARGE' || err?.errno === 1153
}

export const CREATE_BLOG_IMAGES_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS blog_images (
    image_id      INT AUTO_INCREMENT PRIMARY KEY,
    filename      VARCHAR(255) NOT NULL UNIQUE,
    content_type  VARCHAR(50)  NOT NULL,
    size          INT UNSIGNED NOT NULL,
    data          LONGBLOB     NOT NULL,
    created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`

export async function ensureBlogImagesTable(db: Db): Promise<void> {
  await db.execute(CREATE_BLOG_IMAGES_TABLE_SQL)
}

export async function saveImageToDb(
  db: Db,
  image: { filename: string; contentType: string; data: Buffer }
): Promise<void> {
  await db.execute(
    'INSERT INTO blog_images (filename, content_type, size, data) VALUES (?, ?, ?, ?)',
    [image.filename, image.contentType, image.data.length, image.data]
  )
}

export async function getImageFromDb(
  db: Db,
  filename: string
): Promise<{ contentType: string; data: Buffer } | null> {
  const [rows]: any = await db.execute(
    'SELECT content_type, data FROM blog_images WHERE filename = ? LIMIT 1',
    [filename]
  )
  if (!rows || rows.length === 0) return null
  return { contentType: rows[0].content_type, data: Buffer.from(rows[0].data) }
}

export async function imageExistsInDb(db: Db, filename: string): Promise<boolean> {
  const [rows]: any = await db.execute('SELECT image_id FROM blog_images WHERE filename = ? LIMIT 1', [filename])
  return !!rows && rows.length > 0
}

export async function deleteImagesFromDb(db: Db, filenames: string[]): Promise<number> {
  if (filenames.length === 0) return 0
  const placeholders = filenames.map(() => '?').join(', ')
  const [result]: any = await db.execute(`DELETE FROM blog_images WHERE filename IN (${placeholders})`, filenames)
  return Number(result?.affectedRows || 0)
}

// Of the given file names, return those still referenced by any article other than `excludeBlogId`
// (so deleting one article never breaks an image another article also uses).
export async function findImagesUsedByOtherBlogs(
  db: Db,
  excludeBlogId: number,
  filenames: string[]
): Promise<Set<string>> {
  const stillUsed = new Set<string>()
  for (const name of filenames) {
    const needle = `/uploads/blogs/${name}`
    const [rows]: any = await db.execute(
      'SELECT blog_id FROM blogs WHERE blog_id <> ? AND (INSTR(COALESCE(cover_image_url, \'\'), ?) > 0 OR INSTR(content, ?) > 0) LIMIT 1',
      [excludeBlogId, needle, needle]
    )
    if (rows && rows.length > 0) stillUsed.add(name)
  }
  return stillUsed
}
