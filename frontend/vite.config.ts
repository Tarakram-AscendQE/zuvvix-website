//import { defineConfig } from 'vite'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import type {} from 'vite-react-ssg'

function devDynamicCanonicalPlugin(): Plugin {
  return {
    name: 'dev-dynamic-canonical',
    transformIndexHtml(html, ctx) {
      if (!ctx.server) return html
      const urlPath = (ctx.originalUrl || '/').split('?')[0]
      const canonicalUrl = `https://www.zuvvix.com${urlPath}`
      return html
        .replace(
          /(<link[^>]*rel="canonical"[^>]*href=")[^"]*(")/i,
          `$1${canonicalUrl}$2`
        )
        .replace(
          /(<meta[^>]*property="og:url"[^>]*content=")[^"]*(")/i,
          `$1${canonicalUrl}$2`
        )
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ isSsrBuild }) => ({
  plugins: [
    react(),
    tailwindcss(),
    devDynamicCanonicalPlugin(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@common': path.resolve(__dirname, '../common'),
    },
  },
  server: {
    port: 5182,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 1000,
    rollupOptions: isSsrBuild
      ? undefined
      : {
          output: {
            manualChunks: {
              'vendor-react': ['react', 'react-dom', 'react-router-dom'],
              'vendor-ui': ['@radix-ui/react-dialog', 'sonner', 'react-hook-form'],
              'vendor-editor': ['@tiptap/react', '@tiptap/starter-kit', '@tiptap/extension-link', '@tiptap/extension-image'],
              'vendor-emoji': ['emoji-picker-react'],
            },
          },
        },
  },
  ssgOptions: {
    entry: 'src/main.tsx',
    dirStyle: 'nested',
    includedRoutes() {
      return [
        '/',
        '/from-change-to-evidence/',
        '/category/',
        '/how-it-works/',
        '/quality-mandate/',
        '/assurance-case/',
        '/readiness/',
        '/continuous-release-assurance/',
        '/trust/',
        '/design-partnership/',
        '/thinking/',
        '/privacy/',
      ]
    },
  },
}))

/*import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'


export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@common': path.resolve(__dirname, '../common'),
    },
  },
  server: {
    port: 5182,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-ui': ['@radix-ui/react-dialog', 'sonner', 'react-hook-form'],
          'vendor-editor': ['@tiptap/react', '@tiptap/starter-kit', '@tiptap/extension-link', '@tiptap/extension-image'],
          'vendor-emoji': ['emoji-picker-react'],
        },
      },
    },
  },
})*/

