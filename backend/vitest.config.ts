import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig } from 'vitest/config'

// Tests write only to a throwaway upload folder, never to backend/public/uploads.
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zuvvix-test-uploads-'))

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    env: {
      UPLOAD_DIR: uploadDir,
      UPLOAD_MAX_BYTES: String(1024 * 1024), // 1 MB keeps the size-limit test fast
    },
  },
})
