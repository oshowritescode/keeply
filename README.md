# Keeply

A personal notes and file drive. It looks and feels like Google Keep, but every profile gets its own space for notes, checklists, photos, PDFs, files, video links and folders — locally or in a private cloud drive.

**Live:** https://keeply-oshowritescode.vercel.app

## Two ways to run it

### Local-only mode

Double-click `Start Keeply.bat` (Windows), or run `npm start` if Node.js is installed.

- Opens [http://localhost:4173](http://localhost:4173)
- No login is needed because the local server has no cloud API.
- Notes and files stay in that browser.

### Cloud mode

The deployed Vercel site adds:

- A password login for the private drive.
- Notes and folders stored in Vercel Blob.
- Files stored privately in Vercel Blob (not public URLs).
- Sync when you save. Use **Refresh from cloud** to pull changes from another device.
- Automatic migration of attachments from the browser that first logs in.

The cloud drive is a **single private workspace**: all profiles inside it are visible to anyone who knows the drive password. It is not a per-person account system.

## Features

- Profiles, folders, notes, checklists, 12 colors, pinning and search.
- Attach up to **12 files per note**, **25 MB each**.
- Photos get thumbnails; PDFs and images open in the built-in viewer.
- Save video links (YouTube/Vimeo/any URL) next to notes.
- Archive, Trash, restore, undo and automatic file cleanup.
- Light/dark mode and mobile layout.
- Import/export notes data (JSON). File bytes are not included in the JSON.

## Cloud setup

The cloud mode is already deployed. It uses these Vercel environment variables:

- `KEEPLY_PASSWORD` — the drive password (set as an encrypted variable).
- `KEEPLY_SESSION_SECRET` — secret used to sign the login cookie.
- `BLOB_READ_WRITE_TOKEN` — added automatically when a private Blob store is connected to the project.
- `BLOB_STORE_ID` / OIDC variables may also be present.

The Vercel project also contains:

- `api/session.js`, `api/login.js`, `api/logout.js`
- `api/drive.js` — encrypted-connection drive read/write
- `api/files/upload.js`, `api/files/chunk.js` — chunked private file upload/download
- `lib/auth.js`, `lib/http.js`, `lib/blob.js`

Files are uploaded in chunks through authenticated server functions. The browser never receives the Blob read-write token, and private blobs are streamed back through the authenticated API.

## Where data lives

### Local mode
- Notes/folders: `localStorage`
- Files: `IndexedDB`

### Cloud mode
- Notes/folders: private Vercel Blob object
- Files: private Vercel Blob objects
- Session: HttpOnly, SameSite=Lax cookie

Clearing browser data removes the local cache, but cloud data can be fetched again after login. Use the export/import tools for an extra copy of note data.

## Files

- `index.html` — app shell and icon set
- `styles.css` — styling, dark theme, responsive layout
- `app.js` — UI, profiles, notes, attachments, local storage, cloud sync
- `api/` — Vercel serverless endpoints
- `lib/` — server auth, HTTP and Blob helpers
- `server.js` — local zero-dependency Node server
- `KeeplyServer.cs` / `Start Keeply.bat` — Windows local launcher
- `vercel.json` — deployment headers and settings
