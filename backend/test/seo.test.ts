import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'

// ---- Switchable fake database: tests set `db.pool` to a fake, or to null for "no database" ----
const db = vi.hoisted(() => {
  type Blog = { blog_id: number; title: string; slug: string; excerpt: string | null }
  const state = {
    blogs: [] as Blog[],
    failWith: null as Error | null,
    pool: null as any,
  }
  const fakePool = {
    async execute(sql: string, params: any[] = []): Promise<[any, any]> {
      if (state.failWith) throw state.failWith
      const q = sql.replace(/\s+/g, ' ').trim()
      if (q === 'SELECT title, slug, excerpt FROM blogs WHERE slug = ? LIMIT 1') {
        return [state.blogs.filter((b) => b.slug === params[0]), []]
      }
      if (q === 'SELECT title, slug, excerpt FROM blogs WHERE blog_id = ? LIMIT 1') {
        return [state.blogs.filter((b) => b.blog_id === params[0]), []]
      }
      throw new Error(`FakeDb: unexpected SQL: ${q}`)
    },
  }
  return { state, fakePool }
})

vi.mock('../src/config/database.js', () => ({
  get pool() {
    return db.state.pool
  },
  connectDatabase: async () => true,
  initializeDatabaseTables: async () => {},
}))

import { createApp } from '../src/app.js'

// Minimal stand-in for the built frontend/dist/index.html (same tags the real one has)
const INDEX_HTML = `<!doctype html><html><head>
<title data-rh="true">Zuvvix | Enterprise quality, operated.</title>
<meta data-rh="true" name="description" content="Default description">
<meta name="robots" content="index, follow">
<link data-rh="true" rel="canonical" href="https://www.zuvvix.com/">
<meta data-rh="true" property="og:title" content="Zuvvix | Enterprise quality, operated.">
<meta data-rh="true" property="og:description" content="Default description">
<meta data-rh="true" property="og:url" content="https://www.zuvvix.com/">
</head><body><div id="root"></div></body></html>`

const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zuvvix-test-dist-'))
fs.writeFileSync(path.join(distDir, 'index.html'), INDEX_HTML)
const app = createApp({ frontendDistPath: distDir })

function canonical(html: string): string | undefined {
  return html.match(/<link[^>]*rel="canonical"[^>]*href="([^"]*)"/)?.[1]
}
function meta(html: string, attr: string): string | undefined {
  return html.match(new RegExp(`<meta[^>]*${attr}[^>]*content="([^"]*)"`))?.[1]
}

beforeEach(() => {
  db.state.blogs = [
    { blog_id: 7, title: 'Release evidence', slug: 'release-evidence', excerpt: 'How evidence drives release decisions.' },
    { blog_id: 8, title: 'Tags <script>alert("x")</script> & "quotes"', slug: 'tricky', excerpt: null },
  ]
  db.state.failWith = null
  db.state.pool = db.fakePool
})

describe('GET /thinking/article/:slug', () => {
  it("puts the article's title, description and canonical URL in the page head", async () => {
    const res = await request(app).get('/thinking/article/release-evidence/')
    expect(res.status).toBe(200)
    expect(res.text).toContain('<title data-rh="true">Release evidence | Zuvvix Thinking</title>')
    expect(meta(res.text, 'name="description"')).toBe('How evidence drives release decisions.')
    expect(meta(res.text, 'property="og:title"')).toBe('Release evidence | Zuvvix Thinking')
    expect(meta(res.text, 'property="og:description"')).toBe('How evidence drives release decisions.')
    expect(canonical(res.text)).toBe('https://www.zuvvix.com/thinking/article/release-evidence/')
    expect(meta(res.text, 'property="og:url"')).toBe('https://www.zuvvix.com/thinking/article/release-evidence/')
  })

  it('uses the slug in the canonical URL when the page is opened by numeric id', async () => {
    const res = await request(app).get('/thinking/article/7')
    expect(res.status).toBe(200)
    expect(canonical(res.text)).toBe('https://www.zuvvix.com/thinking/article/release-evidence/')
  })

  it('escapes HTML in titles and falls back to a default description', async () => {
    const res = await request(app).get('/thinking/article/tricky/')
    expect(res.status).toBe(200)
    expect(res.text).not.toContain('<script>alert')
    expect(res.text).toContain('Tags &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;quotes&quot; | Zuvvix Thinking')
    expect(meta(res.text, 'name="description"')).toBe(
      'Read this perspective on enterprise quality operations from Zuvvix Thinking.'
    )
  })

  it('returns 404 with the default head for an unknown or deleted article', async () => {
    const res = await request(app).get('/thinking/article/deleted-post/')
    expect(res.status).toBe(404)
    expect(res.type).toBe('text/html')
    expect(canonical(res.text)).toBe('https://www.zuvvix.com/')
  })

  it('serves the regular page (not a JSON error) when no database is configured', async () => {
    db.state.pool = null
    const res = await request(app).get('/thinking/article/release-evidence/')
    expect(res.status).toBe(200)
    expect(res.type).toBe('text/html')
    expect(canonical(res.text)).toBe('https://www.zuvvix.com/')
  })

  it('serves the regular page (not a JSON error) when the database query fails', async () => {
    db.state.failWith = new Error('connect ETIMEDOUT')
    const res = await request(app).get('/thinking/article/release-evidence/')
    expect(res.status).toBe(200)
    expect(res.type).toBe('text/html')
    expect(canonical(res.text)).toBe('https://www.zuvvix.com/')
  })
})

describe('React Router fallback', () => {
  it('serves the unmodified page for other paths, without a self-referencing canonical', async () => {
    for (const p of ['/random-junk-123', '/thinking/studio', '/thinking/blog-login/']) {
      const res = await request(app).get(p)
      expect(res.status).toBe(200)
      expect(canonical(res.text)).toBe('https://www.zuvvix.com/')
      expect(meta(res.text, 'property="og:url"')).toBe('https://www.zuvvix.com/')
    }
  })

  it('does not return the React page for unknown API endpoints', async () => {
    const res = await request(app).get('/api/does-not-exist')
    expect(res.status).toBe(404)
    expect(res.text).not.toContain('<div id="root">')
  })
})
