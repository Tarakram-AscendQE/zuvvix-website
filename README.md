# Zuvvix Full-Stack Platform

A modern, production-grade monorepo containing the **Zuvvix frontend application**, **backend API service**, and **shared common library**.

---

## 📁 Repository Structure

```text
zuvvix-updated-site/
├── frontend/               # React 18 + Vite + Tailwind CSS v4 Client Application
│   ├── src/                # UI components, pages, hooks, services
│   │   ├── components/     # Reusable UI components & layouts
│   │   ├── pages/          # Application views (Home, ArticlePublish, etc.)
│   │   ├── services/       # Client-side API and auth services
│   │   └── types/          # Frontend-specific types
│   ├── public/             # Static public assets (images, logos, fonts)
│   ├── package.json        # Frontend package configuration
│   └── vite.config.ts      # Vite bundler configuration
│
├── backend/                # Node.js + Express + TypeScript API Server
│   ├── src/
│   │   ├── config/         # Environment variables & DB connection configs
│   │   ├── controllers/    # Request handlers (auth, articles)
│   │   ├── middleware/     # Auth checks, error handling, validation
│   │   ├── models/         # Data models ready for database persistence
│   │   ├── routes/         # REST API route definitions
│   │   └── server.ts       # Express server bootstrap
│   ├── package.json        # Backend package configuration
│   ├── tsconfig.json       # TypeScript compiler configuration
│   └── .env.example        # Sample environment variables
│
├── common/                 # Shared TypeScript models, constants & validators
│   ├── types/              # Cross-boundary interfaces (User, Article, Auth, API)
│   ├── constants/          # Shared endpoints, categories, error codes
│   ├── validators/         # Input sanitizers & validation rules
│   ├── index.ts            # Main export entrypoint
│   └── package.json        # Common package configuration
│
├── package.json            # Monorepo root workspace configuration
└── README.md               # Monorepo documentation
```

---

## 🚀 Quick Start

### 1. Install Dependencies
Run from the root directory:
```bash
npm install
```

### 2. Run Development Servers
- **Frontend Only** (Default Vite dev server on port `5173`):
  ```bash
  npm run dev
  # or
  npm run dev:frontend
  ```

- **Backend Only** (Express API server on port `5000`):
  ```bash
  npm run dev:backend
  ```

- **Start Production Backend**:
  ```bash
  npm run build:backend
  npm run start
  ```

---

## 🛠️ Build Commands

- **Build Frontend**:
  ```bash
  npm run build:frontend
  ```
- **Build Backend**:
  ```bash
  npm run build:backend
  ```
- **Build All**:
  ```bash
  npm run build
  ```

---

## 🔗 Shared Code (`@common`)
Both `frontend/` and `backend/` import shared contracts directly from `common/`:
- **Frontend alias**: `@common/*` mapped to `../common/*` via Vite and TypeScript path mappings.
- **Backend alias**: `@common/*` mapped to `../../common/*` via TypeScript path mappings.

### What is shared?
- `common/types/auth.ts`: Authentication requests, responses, and session structures.
- `common/types/article.ts`: Article creation, editing, status, and tag models.
- `common/types/api.ts`: Standardized JSON API response shapes (`ApiResponse<T>`).
- `common/constants/index.ts`: Standard route endpoints and category lists.
- `common/validators/index.ts`: Form and payload validation logic.

---

## 🔒 Authentication & Blog Writing Flow
- Accessing `/thinking/blog-login` renders the authentication screen.
- Successful login grants access to the **Zuvvix Studio** article editor (Tiptap-powered rich text with lists, image uploads, and emoji picker).
- Once logged in, session tokens are securely held in memory / local storage and authenticated against backend routes.

---

## 🖼️ Blog Images (stored in MySQL)

The app runs on GoDaddy's Node.js app hosting, which rebuilds the app folder from Git on every deploy, so anything written to disk there is lost. **Uploaded blog images are therefore stored in the MySQL database**, in the `blog_images` table, next to the `blogs` table.

- **Upload:** `POST /api/upload` (multipart field `image`) or `POST /api/upload/base64`. The image type is checked from the file's bytes: PNG, JPEG, WebP and GIF are accepted; SVG is refused. Max size is `UPLOAD_MAX_BYTES` (default 15 MB, below the server's 256 MB `max_allowed_packet`).
- **URLs are unchanged:** `/uploads/blogs/<filename>`. The server reads the image from the database; if it is not there, it falls back to the upload folder on disk; otherwise 404.
- **Delete:** deleting an article deletes its images too, except images another article still uses.
- **Table:** created automatically on startup (`CREATE TABLE IF NOT EXISTS`). If the database user cannot create tables, run this once in phpMyAdmin:

  ```sql
  CREATE TABLE IF NOT EXISTS blog_images (
    image_id      INT AUTO_INCREMENT PRIMARY KEY,
    filename      VARCHAR(255) NOT NULL UNIQUE,
    content_type  VARCHAR(50)  NOT NULL,
    size          INT UNSIGNED NOT NULL,
    data          LONGBLOB     NOT NULL,
    created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  ```

- **Backups:** include `blog_images` in database backups; it now holds the only copy of every image. Images count toward the cPanel disk quota.
- **Local development without a database:** uploads are saved to `backend/public/uploads/blogs/` (or `UPLOAD_DIR`) as before.

### Importing images into the database (one-time)

`npm run images:import` copies images into `blog_images`. It skips images already there (safe to run twice), never changes or deletes files, and supports `--dry-run`. Build first (`npm run build:backend`); it uses the `DB_*` settings from `backend/.env`.

```bash
# Download every image the live articles use from the running site
npm run images:import -- --from-site https://<your-domain> --dry-run
npm run images:import -- --from-site https://<your-domain>

# Or import files from a folder
npm run images:import -- --dir /path/to/uploads/blogs --dry-run
```

Images reported as `missing` no longer exist anywhere (lost in an earlier deploy) and must be re-uploaded once in the Studio editor.

---

## 🧪 Tests

```bash
npm test   # backend tests (Vitest + supertest, fake database; no MySQL needed)
```

# zuvvix-website
