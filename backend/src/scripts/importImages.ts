// One-time import of blog images into the MySQL `blog_images` table.
//
// Usage (from backend/, after `npm run build`):
//   npm run images:import -- --dry-run                       # import files from the upload folder (UPLOAD_DIR)
//   npm run images:import -- --dir /path/to/uploads/blogs    # import files from another folder
//   npm run images:import -- --from-site https://zuvvix.com  # download every image the live articles use
//
// - Skips images whose filename already exists in blog_images (safe to run more than once).
// - Never deletes or modifies files or articles.
// - --dry-run reports what would happen without writing anything.

import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import { config } from '../config/index.js'
import { pool } from '../config/database.js'
import {
  detectImageType,
  ensureBlogImagesTable,
  extractBlogImageFilenames,
  imageExistsInDb,
  isSafeImageName,
  saveImageToDb,
  type Db,
} from '../services/imageStore.js'

interface Candidate {
  name: string
  load: () => Promise<Buffer | null>
}

function parseArgs(argv: string[]) {
  const args = { dryRun: false, dir: config.uploadDir, fromSite: '' as string }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') args.dryRun = true
    else if (a === '--dir') args.dir = path.resolve(argv[++i] || '')
    else if (a === '--from-site') args.fromSite = (argv[++i] || '').replace(/\/+$/, '')
    else if (a === '--help' || a === '-h') {
      console.log('Usage: images:import [--dry-run] [--dir <folder> | --from-site <https://site>]')
      process.exit(0)
    } else {
      console.error(`Unknown argument: ${a}`)
      process.exit(1)
    }
  }
  return args
}

async function candidatesFromDir(dir: string): Promise<Candidate[]> {
  if (!fs.existsSync(dir)) {
    console.log(`Folder not found: ${dir} (nothing to import)`)
    return []
  }
  const entries = await fs.promises.readdir(dir, { withFileTypes: true })
  return entries
    .filter((e) => e.isFile() && isSafeImageName(e.name))
    .map((e) => ({ name: e.name, load: () => fs.promises.readFile(path.join(dir, e.name)) }))
}

async function candidatesFromSite(site: string): Promise<Candidate[]> {
  const res = await fetch(`${site}/api/blogs`)
  if (!res.ok) throw new Error(`GET ${site}/api/blogs returned HTTP ${res.status}`)
  const body: any = await res.json()
  const blogs: any[] = Array.isArray(body?.data) ? body.data : []
  const names = new Set<string>()
  for (const blog of blogs) {
    for (const name of extractBlogImageFilenames(blog.cover_image_url, blog.content)) {
      if (isSafeImageName(name)) names.add(name)
    }
  }
  console.log(`Found ${blogs.length} article(s) referencing ${names.size} uploaded image(s) on ${site}`)
  return Array.from(names).map((name) => ({
    name,
    load: async () => {
      const r = await fetch(`${site}${config.uploadBaseUrl}/${encodeURIComponent(name)}`)
      // The old server answers a missing image with the React page (HTTP 200, text/html).
      if (!r.ok || (r.headers.get('content-type') || '').includes('text/html')) return null
      return Buffer.from(await r.arrayBuffer())
    },
  }))
}

async function existsInDb(db: Db, name: string): Promise<boolean> {
  try {
    return await imageExistsInDb(db, name)
  } catch (err: any) {
    if (err?.code === 'ER_NO_SUCH_TABLE') return false // dry run before the table exists
    throw err
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  if (!pool) {
    console.error('No database configured. Set DB_HOST, DB_USER, DB_PASSWORD and DB_NAME (e.g. in backend/.env).')
    process.exitCode = 1
    return
  }
  const db: Db = pool

  console.log(`[images:import] ${args.dryRun ? 'DRY RUN, nothing will be written. ' : ''}Source: ${args.fromSite || args.dir}`)
  if (!args.dryRun) await ensureBlogImagesTable(db)

  const candidates = args.fromSite ? await candidatesFromSite(args.fromSite) : await candidatesFromDir(args.dir)
  const counts = { imported: 0, alreadyInDb: 0, missing: 0, unsupported: 0 }

  for (const c of candidates) {
    if (await existsInDb(db, c.name)) {
      counts.alreadyInDb++
      console.log(`  skip     ${c.name} (already in database)`)
      continue
    }
    const data = await c.load()
    if (!data) {
      counts.missing++
      console.log(`  missing  ${c.name} (not found at source; must be re-uploaded)`)
      continue
    }
    const type = detectImageType(data)
    if (!type) {
      counts.unsupported++
      console.log(`  skip     ${c.name} (not a PNG/JPEG/WebP/GIF image)`)
      continue
    }
    if (!args.dryRun) {
      await saveImageToDb(db, { filename: c.name, contentType: type.mime, data })
    }
    counts.imported++
    console.log(`  ${args.dryRun ? 'would import' : 'imported'} ${c.name} (${Math.round(data.length / 1024)} KB)`)
  }

  console.log(
    `\n[images:import] ${args.dryRun ? 'Would import' : 'Imported'}: ${counts.imported}, ` +
      `already in database: ${counts.alreadyInDb}, missing: ${counts.missing}, unsupported: ${counts.unsupported}`
  )
}

main()
  .catch((err) => {
    console.error('[images:import] Failed:', err.message)
    process.exitCode = 1
  })
  .finally(() => pool?.end())
