# Keeply

A personal notes and file drive in the browser. It looks and feels like Google Keep, but every profile gets its own private space for notes, checklists, photos, PDFs, files, video links and folders.

## Run it (Windows)

**Double-click `Start Keeply.bat`.**

It starts a local server, opens [http://localhost:4173](http://localhost:4173), and keeps running in a small server window. Leave that window open while you use the app; close it to stop the server.

- If Node.js is installed, the launcher uses it.
- If not, it automatically uses the tiny bundled .NET server (`KeeplyServer.cs`). Nothing needs to be installed.
- Use the same `localhost:4173` address each time so your profiles stay together.

You can also open `index.html` directly, but the local server is recommended. Notes opened from `index.html` live in a different browser origin from notes at `localhost:4173`.

### With Node.js

```bash
npm start
```

Then open [http://localhost:4173](http://localhost:4173).

## What you can do

- **Create profiles** — each profile has completely separate notes, folders and files.
- **Write Keep-style notes** — title + text, 12 colors, pinning, photos and automatic masonry layout.
- **Make checklists** — add items, tick them off, and convert a note between text and checklist.
- **Attach photos and PDFs** — attach up to 12 files per note; photos get thumbnails, PDFs and documents open in the built-in viewer. File limit is 25 MB each.
- **Save video links** — paste YouTube, Vimeo or any web link, add a label, and open it with one click. YouTube links show a thumbnail.
- **Open everything from one card** — images, PDFs and links are shown under the note and open in a viewer / new tab.
- **Create folders** — organize notes into folders and move notes in and out.
- **Search** note text, file names and link titles.
- **Archive and Trash** — restore notes, undo deletes, or empty trash. Attached files are cleaned up automatically when notes are permanently removed.
- **Light and dark mode**.
- **Download notes data** (JSON) of the current profile from the avatar menu.

## Where the data lives

Everything is stored in this browser:

- Notes and folders are in `localStorage`, separated per profile.
- Uploaded files are in `IndexedDB`, also separated per profile.
- Nothing is uploaded to a server.

Important consequences:

- Clearing site data will remove profiles, notes and attached files.
- Profiles and files are local to this browser/device, **not cloud accounts**. Uploading a PDF on your laptop will not show it on your phone.
- The JSON download includes note data and attachment names, but **not the actual file contents**.
- Keeply is a personal organizer, not encrypted storage. Anyone with access to this browser profile can open the notes.
- Very large files can use up the browser's storage quota.

## Deploying

The static site (HTML/CSS/JS) can be hosted on Vercel or any static host. Data still lives in each visitor's browser; hosting the site does not upload their notes. A true multi-device drive would need a backend, authentication and cloud file storage.

## Files

- `index.html` — app shell and SVG icon set
- `styles.css` — all styling, including dark theme and responsive layout
- `app.js` — profiles, notes, attachments, search, editor and local storage
- `server.js` — a zero-dependency Node static server
- `KeeplyServer.cs` — a zero-dependency fallback server for Windows
- `Start Keeply.bat` — one-click Windows launcher
- `vercel.json` — static hosting configuration
