# kaviii keep notes

A personal notes and file drive. It looks and feels like Google Keep, but every profile gets its own space for notes, checklists, photos, PDFs, files, video links and folders — locally or in an open cloud drive.

> ⚠️ **The cloud drive has no password.** Anyone who has the URL can open, read and edit the drive. Keep the URL private. The files are stored in a private Vercel Blob store, but this app's API intentionally has no login. The page is marked `noindex` and has a disallowing `robots.txt`, but that is not access control.

## Two ways to run it

### Local-only mode

Double-click `Start kaviii keep notes.bat` (Windows), or run `npm start` if Node.js is installed.

- Opens [http://localhost:4173](http://localhost:4173)
- No cloud API is present, so the app works entirely offline.
- Notes and files stay in that browser.

### Cloud mode

The deployed Vercel site adds:

- Notes, folders and file metadata stored in Vercel Blob.
- Photos and PDFs stored privately in Vercel Blob, streamed through the app's API.
- Automatic sync while you work and a **Refresh from cloud** action.
- Automatic migration of local attachments from the browser that first opens it.
- No login screen or password.

The cloud drive is a **single shared workspace**: all profiles inside it are visible to anyone who opens the URL.

## Features

- Profiles, folders, notes, checklists, 12 colors, pinning and search.
- Attach up to **12 files per note**, **25 MB each**.
- Photos get thumbnails; PDFs and images open in the built-in viewer.
- Save video links (YouTube/Vimeo/any URL) next to notes.
- Archive, Trash, restore, undo and automatic file cleanup.
- Light/dark mode and mobile layout.
- Import/export notes data (JSON). File bytes are not included in the JSON.

## Cloud setup

The project needs a Vercel Blob store connected to it. That adds:

- `BLOB_READ_WRITE_TOKEN` — used by the serverless API to read/write private blobs.
- `BLOB_STORE_ID` / OIDC variables may also be present.

There are no password or session environment variables.

Serverless endpoints:

- `api/session.js` — reports whether cloud storage is configured
- `api/drive.js` — reads/writes the drive JSON and cleans up orphaned files
- `api/files/upload.js` — accepts chunked uploads from the app
- `api/files/chunk.js` — streams file chunks back to the browser
- `lib/http.js`, `lib/blob.js` — server helpers

Files are uploaded in chunks through the API. The browser never receives the Blob read-write token, but the API itself has no login.

## Where data lives

### Local mode
- Notes/folders: `localStorage`
- Files: `IndexedDB`

### Cloud mode
- Notes/folders: private Vercel Blob object
- Files: private Vercel Blob objects
- No session cookie or login

Clearing browser data removes the local cache, but cloud data can be fetched again when the app opens. Use the export/import tools for an extra copy of note data.

## Files

- `index.html` — app shell and icon set
- `styles.css` — styling, dark theme, responsive layout
- `app.js` — UI, profiles, notes, attachments, local storage, cloud sync
- `api/` — Vercel serverless endpoints
- `lib/` — server HTTP and Blob helpers
- `server.js` — local zero-dependency Node server
- `KeeplyServer.cs` / `Start kaviii keep notes.bat` — Windows local launcher
- `vercel.json` — deployment headers and settings
