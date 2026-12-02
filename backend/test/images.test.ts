import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'

// ---- Fake database (stands in for the mysql2 pool) ----
const fake = vi.hoisted(() => {
  type ImageRow = { content_type: string; size: number; data: Buffer }
  type BlogRow = { blog_id: number; title: string; cover_image_url: string | null; content: string }

  const db = {
    images: new Map<string, ImageRow>(),
    blogs: [] as BlogRow[],
    failNextInsertWith: null as any,
    reset() {
      db.images.clear()
      db.blogs = []
      db.failNextInsertWith = null
    },
    async execute(sql: string, params: any[] = []): Promise<[any, any]> {
      const q = sql.replace(/\s+/g, ' ').trim()

      if (q.startsWith('CREATE TABLE IF NOT EXISTS blog_images')) return [{}, []]

      if (q.startsWith('INSERT INTO blog_images')) {
        if (db.failNextInsertWith) {
          const err = db.failNextInsertWith
          db.failNextInsertWith = null
          throw err
        }
        const [filename, content_type, size, data] = params
        if (db.images.has(filename)) throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' })
        db.images.set(filename, { content_type, size, data: Buffer.from(data) })
        return [{ affectedRows: 1 }, []]
      }

      if (q.startsWith('SELECT content_type, data FROM blog_images WHERE filename = ?')) {
        const row = db.images.get(params[0])
        return [row ? [{ content_type: row.content_type, data: row.data }] : [], []]
      }

      if (q.startsWith('SELECT image_id FROM blog_images WHERE filename = ?')) {
        return [db.images.has(params[0]) ? [{ image_id: 1 }] : [], []]
      }

      if (q.startsWith('DELETE FROM blog_images WHERE filename IN')) {
        let affectedRows = 0
        for (const name of params) if (db.images.delete(name)) affectedRows++
        return [{ affectedRows }, []]
      }

      if (q.startsWith('SELECT blog_id, title, cover_image_url, content FROM blogs WHERE blog_id = ?')) {
        return [db.blogs.filter((b) => b.blog_id === params[0]), []]
      }

      if (q.startsWith('DELETE FROM blogs WHERE blog_id = ?')) {
        db.blogs = db.blogs.filter((b) => b.blog_id !== params[0])
        return [{ affectedRows: 1 }, []]
      }

      if (q.startsWith('SELECT blog_id FROM blogs WHERE blog_id <> ?')) {
        const [excludeId, needle] = params
        const hits = db.blogs.filter(
          (b) => b.blog_id !== excludeId && ((b.cover_image_url || '').includes(needle) || b.content.includes(needle))
        )
        return [hits.slice(0, 1).map((b) => ({ blog_id: b.blog_id })), []]
      }

      throw new Error(`FakeDb: unexpected SQL: ${q}`)
    },
  }
  return db
})

vi.mock('../src/config/database.js', () => ({
  pool: fake,
  connectDatabase: async () => true,
  initializeDatabaseTables: async () => {},
}))

import { createApp } from '../src/app.js'
import { detectImageType, isSafeImageName, buildImageFilename } from '../src/services/imageStore.js'

const app = createApp()
const uploadDir = process.env.UPLOAD_DIR as string
const AUTH = { Authorization: 'Bearer test-token' }

// A real 1x1 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)])
const GIF = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.alloc(32, 1)])
const WEBP = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WEBPVP8 ', 'latin1'), Buffer.alloc(32, 1)])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

function binaryParser(res: any, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = []
  res.on('data', (c: Buffer) => chunks.push(c))
  res.on('end', () => cb(null, Buffer.concat(chunks)))
}

function filesOnDisk(): string[] {
  return fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir) : []
}

beforeEach(() => {
  fake.reset()
  for (const f of filesOnDisk()) fs.unlinkSync(path.join(uploadDir, f))
})

describe('image type detection and names', () => {
  it('detects PNG, JPEG, GIF and WebP from bytes, and refuses SVG and text', () => {
    expect(detectImageType(PNG)?.mime).toBe('image/png')
    expect(detectImageType(JPEG)?.mime).toBe('image/jpeg')
    expect(detectImageType(GIF)?.mime).toBe('image/gif')
    expect(detectImageType(WEBP)?.mime).toBe('image/webp')
    expect(detectImageType(SVG)).toBeNull()
    expect(detectImageType(Buffer.from('just some text, not an image'))).toBeNull()
  })

  it('keeps the original file-name pattern', () => {
    const type = detectImageType(PNG)!
    expect(buildImageFilename('My Photo!.png', type)).toMatch(/^blog_\d+_[a-z0-9]{1,5}_MyPhoto\.png$/)
    // Extension follows the real type, not the claimed one
    expect(buildImageFilename('trick.svg', type)).toMatch(/^blog_\d+_[a-z0-9]{1,5}_trick\.png$/)
    expect(buildImageFilename('photo.jpeg', detectImageType(JPEG)!)).toMatch(/_photo\.jpeg$/)
  })

  it('accepts only plain file names', () => {
    expect(isSafeImageName('blog_1760610000000_k3x9a_hero.png')).toBe(true)
    for (const bad of ['../x.png', '..', 'a/b.png', '.hidden.png', 'a..png', '', 'a\\b.png']) {
      expect(isSafeImageName(bad)).toBe(false)
    }
  })
})

describe('POST /api/upload', () => {
  it('stores the image as a database row and writes no file', async () => {
    const res = await request(app).post('/api/upload').set(AUTH).attach('image', PNG, 'cover.png')

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.url).toMatch(/^\/uploads\/blogs\/blog_\d+_[a-z0-9]{1,5}_cover\.png$/)
    expect(res.body.url).toBe(`/uploads/blogs/${res.body.filename}`)

    const row = fake.images.get(res.body.filename)
    expect(row?.content_type).toBe('image/png')
    expect(row?.size).toBe(PNG.length)
    expect(row?.data.equals(PNG)).toBe(true)
    expect(filesOnDisk()).toEqual([])
  })

  it('refuses SVG and files whose bytes are not an image, whatever their name', async () => {
    const svg = await request(app).post('/api/upload').set(AUTH).attach('image', SVG, { filename: 'x.svg', contentType: 'image/svg+xml' })
    expect(svg.status).toBe(400)

    const fakePng = await request(app).post('/api/upload').set(AUTH).attach('image', Buffer.from('not really a png at all'), { filename: 'x.png', contentType: 'image/png' })
    expect(fakePng.status).toBe(400)

    expect(fake.images.size).toBe(0)
    expect(filesOnDisk()).toEqual([])
  })

  it('requires a Bearer token', async () => {
    const res = await request(app).post('/api/upload').attach('image', PNG, 'cover.png')
    expect(res.status).toBe(401)
  })

  it('answers 413 when the database refuses the packet size', async () => {
    fake.failNextInsertWith = Object.assign(new Error('Got a packet bigger than max_allowed_packet'), {
      code: 'ER_NET_PACKET_TOO_LARGE',
      errno: 1153,
    })
    const res = await request(app).post('/api/upload').set(AUTH).attach('image', PNG, 'cover.png')
    expect(res.status).toBe(413)
    expect(res.body.message).toMatch(/too large/i)
  })

  it('answers 413 when the file exceeds UPLOAD_MAX_BYTES', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(1024 * 1024 + 1)])
    const res = await request(app).post('/api/upload').set(AUTH).attach('image', big, 'big.png')
    expect(res.status).toBe(413)
    expect(fake.images.size).toBe(0)
  })

  it('stores base64 uploads in the database too', async () => {
    const res = await request(app)
      .post('/api/upload/base64')
      .set(AUTH)
      .send({ base64Data: `data:image/png;base64,${PNG.toString('base64')}`, filename: 'pasted.png' })
    expect(res.status).toBe(200)
    expect(fake.images.get(res.body.filename)?.data.equals(PNG)).toBe(true)
    expect(filesOnDisk()).toEqual([])
  })
})

describe('GET/HEAD /uploads/blogs/:name', () => {
  const name = 'blog_1760610000000_k3x9a_cover.png'

  it('returns identical bytes with the right headers', async () => {
    fake.images.set(name, { content_type: 'image/png', size: PNG.length, data: PNG })
    const res = await request(app).get(`/uploads/blogs/${name}`).buffer(true).parse(binaryParser)

    expect(res.status).toBe(200)
    expect((res.body as Buffer).equals(PNG)).toBe(true)
    expect(res.headers['content-type']).toBe('image/png')
    expect(res.headers['content-length']).toBe(String(PNG.length))
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
  })

  it('supports HEAD', async () => {
    fake.images.set(name, { content_type: 'image/png', size: PNG.length, data: PNG })
    const res = await request(app).head(`/uploads/blogs/${name}`)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('image/png')
    expect(res.headers['content-length']).toBe(String(PNG.length))
    expect(res.text ?? '').toBe('')
  })

  it('returns 404 for a name that exists nowhere (not the React page)', async () => {
    const res = await request(app).get('/uploads/blogs/blog_1_abcde_missing.png')
    expect(res.status).toBe(404)
  })

  it('refuses traversal and hidden names', async () => {
    expect((await request(app).get('/uploads/blogs/..%2Fx.png')).status).toBe(400)
    expect((await request(app).get('/uploads/blogs/..%2F..%2Fpackage.json')).status).toBe(400)
    expect((await request(app).get('/uploads/blogs/.hidden.png')).status).toBe(400)
  })

  it('still serves an image that exists only on disk', async () => {
    const diskName = 'blog_1700000000000_old01_legacy.png'
    fs.writeFileSync(path.join(uploadDir, diskName), PNG)

    const res = await request(app).get(`/uploads/blogs/${diskName}`).buffer(true).parse(binaryParser)
    expect(res.status).toBe(200)
    expect((res.body as Buffer).equals(PNG)).toBe(true)
  })
})

describe('DELETE /api/blogs/:id', () => {
  it("removes the article's image rows but keeps images another article still uses", async () => {
    const own = 'blog_1_aaaaa_own-cover.png'
    const inline = 'blog_2_bbbbb_inline.png'
    const shared = 'blog_3_ccccc_shared.png'
    const unrelated = 'blog_4_ddddd_other.png'
    for (const n of [own, inline, shared, unrelated]) {
      fake.images.set(n, { content_type: 'image/png', size: PNG.length, data: PNG })
    }
    const content = (srcs: string[]) =>
      JSON.stringify({ type: 'doc', content: srcs.map((s) => ({ type: 'image', attrs: { src: `/uploads/blogs/${s}` } })) })

    fake.blogs = [
      { blog_id: 1, title: 'To delete', cover_image_url: `/uploads/blogs/${own}`, content: content([inline, shared]) },
      { blog_id: 2, title: 'Keeps shared', cover_image_url: null, content: content([shared]) },
    ]

    const res = await request(app).delete('/api/blogs/1').set(AUTH)
    expect(res.status).toBe(200)
    expect(res.body.deleted_images_count).toBe(2)
    expect(fake.images.has(own)).toBe(false)
    expect(fake.images.has(inline)).toBe(false)
    expect(fake.images.has(shared)).toBe(true)
    expect(fake.images.has(unrelated)).toBe(true)
    expect(fake.blogs.map((b) => b.blog_id)).toEqual([2])

    expect((await request(app).get(`/uploads/blogs/${own}`)).status).toBe(404)
  })
})
