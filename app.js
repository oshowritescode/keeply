'use strict';

/* ============================================================
   Constants
   ============================================================ */
const STORAGE = {
  profiles: 'keeply.profiles.v1',
  data: (id) => `keeply.data.v1.${id}`,
  theme: 'keeply.theme.v1',
  lastProfile: 'keeply.lastProfile.v1',
};

const FILES_DB = 'keeply.files.v1';
const FILES_STORE = 'files';
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_NOTE = 12;
const ALLOWED_ATTACHMENT_EXTENSIONS = /\.(jpe?g|png|gif|webp|bmp|heic|heif|pdf|docx?|pptx?|xlsx?|txt|zip|rar)$/i;

const NOTE_COLORS = [
  { id: 'default', name: 'Default', hex: '#ffffff' },
  { id: 'coral', name: 'Coral', hex: '#faafa8' },
  { id: 'peach', name: 'Peach', hex: '#f9d29f' },
  { id: 'sand', name: 'Sand', hex: '#fff8b8' },
  { id: 'sage', name: 'Sage', hex: '#e2f6d3' },
  { id: 'mint', name: 'Mint', hex: '#b9f6ca' },
  { id: 'sky', name: 'Sky', hex: '#cbf0f8' },
  { id: 'teal', name: 'Teal', hex: '#a7ffeb' },
  { id: 'lilac', name: 'Lilac', hex: '#d7aefb' },
  { id: 'pink', name: 'Pink', hex: '#fdcfe8' },
  { id: 'brown', name: 'Brown', hex: '#e6c9a8' },
  { id: 'gray', name: 'Gray', hex: '#e8eaed' },
];

const AVATAR_COLORS = [
  ['#7c6cf6', '#5b8def'],
  ['#f28b82', '#f6a85f'],
  ['#4dd0a1', '#26a69a'],
  ['#f6bf26', '#f29900'],
  ['#ec6fa9', '#d96adf'],
  ['#54b6f0', '#5f7cf6'],
  ['#ff8a65', '#ec407a'],
  ['#8bc34a', '#4caf50'],
];

const FOLDER_COLORS = ['#f28b82', '#fbbc04', '#34a853', '#4285f4', '#a142f4', '#f06292', '#00acc1', '#ff7043'];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/* ============================================================
   State
   ============================================================ */
const state = {
  profiles: [],
  activeProfileId: null,
  data: { notes: [], folders: [] },
  view: 'notes',
  folderId: null,
  search: '',
  theme: 'light',
  editingNoteId: null,
  openPopover: null,
  imageTarget: null,
  fileTarget: null,
  linkTarget: null,
  viewerUrl: null,
  viewerRequest: 0,
  promptHandler: null,
  promptValidator: null,
  confirmHandler: null,
  cloud: {
    available: false,
    configured: false,
    authenticated: false,
    ready: false,
    syncing: false,
    dirty: false,
    status: 'offline',
    label: '',
    lastRemoteUpdatedAt: 0,
    uploadingIds: new Set(),
  },
  composer: {
    open: false,
    mode: 'text',
    title: '',
    body: '',
    items: [],
    color: 'default',
    pinned: false,
    folderId: null,
    image: null,
    attachments: [],
  },
};

let persistTimer = null;
let toastTimer = null;
let toastActionHandler = null;
let filesDbPromise = null;
let attachmentCleanupTimer = null;
let cloudSyncTimer = null;
let cloudSyncTimerActive = false;
let lastCloudFocusCheck = 0;
const recentAttachmentWrites = new Map();

/* ============================================================
   Small helpers
   ============================================================ */
function icon(name, extraClass = '') {
  return `<svg class="icon ${extraClass}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function uid() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function initials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return words.slice(0, 2).map((word) => word[0]).join('').toUpperCase();
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function avatarGradient(profile) {
  const index = Number.isInteger(profile && profile.colorIndex) ? profile.colorIndex : 0;
  return AVATAR_COLORS[((index % AVATAR_COLORS.length) + AVATAR_COLORS.length) % AVATAR_COLORS.length];
}

function folderColor(folder) {
  if (!folder) return FOLDER_COLORS[0];
  if (typeof folder.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(folder.color)) return folder.color;
  const index = Math.max(0, state.data.folders.findIndex((f) => f.id === folder.id));
  return FOLDER_COLORS[index % FOLDER_COLORS.length];
}

function formatDate(timestamp) {
  const date = new Date(timestamp || Date.now());
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, sameYear
    ? { day: 'numeric', month: 'short' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
}

function autoGrow(el) {
  if (!el || el.hidden) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

function slug(value) {
  return String(value || 'notes').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'notes';
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function fileExtensionLabel(name, mime) {
  const extension = String(name || '').split('.').pop().toUpperCase();
  if (mime === 'application/pdf' || extension === 'PDF') return { label: 'PDF', className: 'attachment-ext--pdf', type: 'pdf' };
  if ((mime || '').startsWith('image/')) return { label: 'IMG', className: 'attachment-ext--img', type: 'image' };
  if (extension && extension.length <= 4) return { label: extension, className: '', type: 'file' };
  return { label: 'FILE', className: '', type: 'file' };
}

function normalizeUrl(rawValue) {
  let value = String(rawValue || '').trim();
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(value)) value = `https://${value}`;
    else return null;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch (error) {
    return null;
  }
}

function linkDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch (error) {
    return 'link';
  }
}

function youtubeThumbnail(url) {
  try {
    const parsed = new URL(url);
    let videoId = null;
    if (/(^|\.)youtu\.be$/i.test(parsed.hostname)) {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] || null;
    } else if (/(^|\.)youtube\.com$/i.test(parsed.hostname)) {
      if (parsed.pathname === '/watch') videoId = parsed.searchParams.get('v');
      else {
        const match = parsed.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/);
        if (match) videoId = match[1];
      }
    }
    if (videoId && /^[\w-]{6,}$/.test(videoId)) {
      return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    }
  } catch (error) {
    /* Not a YouTube URL. */
  }
  return null;
}

/* ============================================================
   Storage
   ============================================================ */
function loadProfiles() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE.profiles) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((profile) => profile && profile.id && typeof profile.name === 'string')
      .map((profile) => ({
        id: profile.id,
        name: profile.name,
        colorIndex: Number.isInteger(profile.colorIndex) ? profile.colorIndex : 0,
        createdAt: profile.createdAt || Date.now(),
      }));
  } catch (error) {
    console.error('Could not read profiles', error);
    return [];
  }
}

function saveProfiles() {
  try {
    localStorage.setItem(STORAGE.profiles, JSON.stringify(state.profiles));
    if (state.cloud.authenticated && state.cloud.ready) scheduleCloudSync();
  } catch (error) {
    console.error('Could not save profiles', error);
    showToast('Could not save profiles. Browser storage may be full.');
  }
}

function normalizeChecklistItem(item) {
  return {
    id: item && item.id ? item.id : uid(),
    text: item && typeof item.text === 'string' ? item.text : '',
    done: Boolean(item && item.done),
  };
}

function normalizeAttachment(attachment) {
  if (!attachment || typeof attachment !== 'object') return null;
  if (attachment.kind === 'link') {
    const url = normalizeUrl(attachment.url || '');
    if (!url) return null;
    return {
      id: attachment.id || uid(),
      kind: 'link',
      title: typeof attachment.title === 'string' && attachment.title.trim() ? attachment.title.trim() : linkDomain(url),
      url,
      thumbnail: typeof attachment.thumbnail === 'string' ? attachment.thumbnail : null,
      createdAt: attachment.createdAt || Date.now(),
    };
  }
  if (!attachment.id || typeof attachment.name !== 'string') return null;
  return {
    id: attachment.id,
    kind: 'file',
    name: attachment.name,
    mime: typeof attachment.mime === 'string' ? attachment.mime : 'application/octet-stream',
    size: Number(attachment.size) || 0,
    thumbnail: typeof attachment.thumbnail === 'string' ? attachment.thumbnail : null,
    storage: attachment.storage === 'cloud' ? 'cloud' : 'local',
    chunks: attachment.storage === 'cloud' ? Math.max(1, Math.min(12, Number(attachment.chunks) || 1)) : undefined,
    createdAt: attachment.createdAt || Date.now(),
  };
}

function normalizeNote(note) {
  const colorOk = NOTE_COLORS.some((color) => color.id === note.color);
  return {
    id: note.id || uid(),
    title: typeof note.title === 'string' ? note.title : '',
    body: typeof note.body === 'string' ? note.body : '',
    checklist: Array.isArray(note.checklist) ? note.checklist.map(normalizeChecklistItem) : [],
    type: note.type === 'list' ? 'list' : 'text',
    color: colorOk ? note.color : 'default',
    pinned: Boolean(note.pinned),
    folderId: note.folderId || null,
    image: typeof note.image === 'string' ? note.image : null,
    attachments: Array.isArray(note.attachments) ? note.attachments.map(normalizeAttachment).filter(Boolean) : [],
    archived: Boolean(note.archived),
    trashed: Boolean(note.trashed),
    trashedAt: note.trashedAt || null,
    createdAt: note.createdAt || Date.now(),
    updatedAt: note.updatedAt || note.createdAt || Date.now(),
  };
}

function normalizeFolder(folder, index) {
  return {
    id: folder && folder.id ? folder.id : uid(),
    name: folder && typeof folder.name === 'string' ? folder.name : 'Folder',
    color: folder && typeof folder.color === 'string' ? folder.color : FOLDER_COLORS[index % FOLDER_COLORS.length],
    createdAt: (folder && folder.createdAt) || Date.now(),
  };
}

function loadData(profileId) {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE.data(profileId)) || 'null');
    if (parsed && Array.isArray(parsed.notes)) {
      const folders = Array.isArray(parsed.folders)
        ? parsed.folders.map(normalizeFolder)
        : [];
      const folderIds = new Set(folders.map((folder) => folder.id));
      const notes = parsed.notes.map(normalizeNote);
      notes.forEach((note) => {
        if (note.folderId && !folderIds.has(note.folderId)) note.folderId = null;
      });
      return { notes, folders };
    }
  } catch (error) {
    console.error('Could not read notes', error);
  }
  return { notes: [], folders: [] };
}

function persist(immediate = false) {
  if (!state.activeProfileId) return;
  const profileId = state.activeProfileId;
  let serialized;
  try {
    serialized = JSON.stringify(state.data);
  } catch (error) {
    console.error(error);
    return;
  }

  const write = () => {
    try {
      localStorage.setItem(STORAGE.data(profileId), serialized);
      if (state.cloud.authenticated && state.cloud.ready) scheduleCloudSync();
    } catch (error) {
      console.error('Could not save notes', error);
      showToast('Storage is full. Try removing an image or some old notes.');
    }
  };

  if (immediate) {
    clearTimeout(persistTimer);
    write();
  } else {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(write, 160);
  }
}

/* ============================================================
   Attachment file storage (IndexedDB)
   ============================================================ */
function attachmentKey(profileId, attachmentId) {
  return `${profileId}::${attachmentId}`;
}

function openFilesDB() {
  if (!('indexedDB' in window)) {
    return Promise.reject(new Error('This browser does not support file storage.'));
  }
  if (!filesDbPromise) {
    filesDbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(FILES_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(FILES_STORE)) db.createObjectStore(FILES_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        filesDbPromise = null;
        reject(request.error || new Error('Could not open file storage.'));
      };
    });
  }
  return filesDbPromise;
}

async function storeAttachmentFile(profileId, attachmentId, blob) {
  const db = await openFilesDB();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(FILES_STORE, 'readwrite');
    transaction.objectStore(FILES_STORE).put(blob, attachmentKey(profileId, attachmentId));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Could not save file.'));
    transaction.onabort = () => reject(transaction.error || new Error('Could not save file.'));
  });
  recentAttachmentWrites.set(attachmentId, Date.now());
}

async function getAttachmentFile(profileId, attachmentId) {
  const db = await openFilesDB();
  return new Promise((resolve, reject) => {
    const request = db.transaction(FILES_STORE, 'readonly').objectStore(FILES_STORE).get(attachmentKey(profileId, attachmentId));
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Could not read file.'));
  });
}

async function getAllAttachmentKeys() {
  const db = await openFilesDB();
  return new Promise((resolve, reject) => {
    const request = db.transaction(FILES_STORE, 'readonly').objectStore(FILES_STORE).getAllKeys();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error || new Error('Could not list files.'));
  });
}

async function deleteAttachmentFile(profileId, attachmentId) {
  const db = await openFilesDB();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(FILES_STORE, 'readwrite');
    transaction.objectStore(FILES_STORE).delete(attachmentKey(profileId, attachmentId));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Could not delete file.'));
  });
}

async function deleteProfileAttachmentFiles(profileId) {
  if (!profileId) return;
  try {
    const db = await openFilesDB();
    const keys = await getAllAttachmentKeys();
    const prefix = `${profileId}::`;
    await Promise.all(keys.filter((key) => typeof key === 'string' && key.startsWith(prefix)).map((key) => new Promise((resolve) => {
      const transaction = db.transaction(FILES_STORE, 'readwrite');
      transaction.objectStore(FILES_STORE).delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
    })));
  } catch (error) {
    console.error('Could not remove profile files', error);
  }
}

function referencedAttachmentIds(profileId) {
  const data = profileId === state.activeProfileId ? state.data : loadData(profileId);
  const ids = new Set();
  (data.notes || []).forEach((note) => {
    (note.attachments || []).forEach((attachment) => {
      if (attachment.kind === 'file') ids.add(attachment.id);
    });
  });
  if (profileId === state.activeProfileId) {
    (state.composer.attachments || []).forEach((attachment) => {
      if (attachment.kind === 'file') ids.add(attachment.id);
    });
  }
  return ids;
}

async function cleanupOrphanAttachments(profileId) {
  if (!profileId) return;
  try {
    const referenced = referencedAttachmentIds(profileId);
    const now = Date.now();
    recentAttachmentWrites.forEach((timestamp, id) => {
      if (now - timestamp < 60 * 1000) referenced.add(id);
      else recentAttachmentWrites.delete(id);
    });

    const keys = await getAllAttachmentKeys();
    const prefix = `${profileId}::`;
    const orphans = keys.filter((key) => typeof key === 'string' && key.startsWith(prefix) && !referenced.has(key.slice(prefix.length)));
    if (!orphans.length) return;

    const db = await openFilesDB();
    await Promise.all(orphans.map((key) => new Promise((resolve) => {
      const transaction = db.transaction(FILES_STORE, 'readwrite');
      transaction.objectStore(FILES_STORE).delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
    })));
  } catch (error) {
    console.error('Could not clean up old attachments', error);
  }
}

function scheduleAttachmentCleanup(profileId = state.activeProfileId, delay = 900) {
  if (!profileId) return;
  clearTimeout(attachmentCleanupTimer);
  attachmentCleanupTimer = window.setTimeout(() => {
    cleanupOrphanAttachments(profileId);
  }, delay);
}

/* ============================================================
   Lookups
   ============================================================ */
function getActiveProfile() {
  return state.profiles.find((profile) => profile.id === state.activeProfileId) || null;
}

function getNote(id) {
  return state.data.notes.find((note) => note.id === id) || null;
}

function getFolder(id) {
  return state.data.folders.find((folder) => folder.id === id) || null;
}

function getEditingNote() {
  if (!state.editingNoteId) return null;
  return getNote(state.editingNoteId);
}

function activeNotes() {
  return state.data.notes.filter((note) => !note.trashed && !note.archived);
}

function noteMatches(note, query) {
  if (!query) return true;
  const haystack = [
    note.title,
    note.body,
    ...(note.checklist || []).map((item) => item.text),
    ...(note.attachments || []).map((attachment) => (
      attachment.kind === 'link' ? `${attachment.title} ${attachment.url}` : attachment.name
    )),
  ].join(' ').toLowerCase();
  return haystack.includes(query);
}

function isEmptyNote(note) {
  if (!note) return true;
  return !note.title.trim()
    && !note.body.trim()
    && !(note.checklist || []).some((item) => item.text.trim())
    && !note.image
    && !(note.attachments || []).length;
}

function findAttachment(attachmentId) {
  for (const note of state.data.notes) {
    const attachment = (note.attachments || []).find((item) => item.id === attachmentId);
    if (attachment) return attachment;
  }
  return (state.composer.attachments || []).find((item) => item.id === attachmentId) || null;
}

/* ============================================================
   Boot
   ============================================================ */
function init() {
  state.theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  state.profiles = loadProfiles();
  bindEvents();
  updateThemeButtons();
  updateSearchClear();
  initCloud();
}

/* ============================================================
   Theme
   ============================================================ */
function updateThemeButtons() {
  $$('.theme-toggle').forEach((button) => {
    const label = state.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    button.innerHTML = icon(state.theme === 'dark' ? 'sun' : 'moon');
    button.setAttribute('aria-label', label);
    button.title = label;
  });
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(STORAGE.theme, theme);
  } catch (error) {
    /* Storage may be unavailable, the theme still applies. */
  }
  updateThemeButtons();
}

function toggleTheme() {
  closePopovers();
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  if (state.activeProfileId) renderAll();
}

/* ============================================================
   Cloud boot, login and sync
   ============================================================ */
function isLocalOrigin() {
  return location.protocol === 'file:'
    || ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
}

function hideBoot() {
  const boot = $('#boot-view');
  if (boot) boot.hidden = true;
}

function setProfileChrome() {
  const footText = $('#profile-foot-text');
  if (footText) {
    footText.textContent = state.cloud.authenticated
      ? 'Synced to your private cloud drive.'
      : 'Everything is saved privately in this browser.';
  }
  const bar = $('#profile-cloud-bar');
  if (bar) bar.hidden = !state.cloud.authenticated;
  updateCloudStatus();
}

function updateCloudStatus(label, status) {
  if (typeof label === 'string') state.cloud.label = label;
  if (typeof status === 'string') state.cloud.status = status;

  const element = $('#cloud-status');
  if (element) {
    if (!state.cloud.authenticated) {
      element.hidden = true;
    } else {
      element.hidden = false;
      element.dataset.state = state.cloud.status || 'synced';
      element.innerHTML = '<span class="cloud-dot" aria-hidden="true"></span><span></span>';
      element.lastElementChild.textContent = state.cloud.label || 'Cloud synced';
    }
  }

  const bar = $('#profile-cloud-bar');
  if (bar) {
    bar.hidden = !state.cloud.authenticated;
    if (state.cloud.authenticated) {
      bar.dataset.state = state.cloud.status || 'synced';
      const labelElement = $('#profile-cloud-label');
      if (labelElement) labelElement.textContent = state.cloud.label || 'Private cloud drive';
    }
  }
}

function showCloudLogin(message) {
  state.cloud.authenticated = false;
  state.cloud.ready = false;
  state.cloud.dirty = false;
  state.cloud.syncing = false;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = null;
  closePopovers();
  closeSidebar();

  $('#boot-view').hidden = true;
  $('#profile-view').hidden = true;
  $('#app-view').hidden = true;
  $('#cloud-view').hidden = false;

  const error = $('#cloud-login-error');
  if (error) {
    error.textContent = message || '';
    error.hidden = !message;
  }
  const input = $('#cloud-password');
  if (input) {
    input.value = '';
    window.setTimeout(() => input.focus(), 80);
  }
  setProfileChrome();
  updateCloudStatus();
  document.title = 'Keeply — Sign in';
}

function enterLocalMode() {
  state.cloud.available = false;
  state.cloud.configured = false;
  state.cloud.authenticated = false;
  state.cloud.ready = false;
  state.cloud.dirty = false;
  $('#cloud-view').hidden = true;
  $('#boot-view').hidden = true;
  $('#profile-view').hidden = false;
  $('#app-view').hidden = true;
  setProfileChrome();
  renderProfilePicker();
}

function showProfileView() {
  $('#boot-view').hidden = true;
  $('#cloud-view').hidden = true;
  $('#app-view').hidden = true;
  $('#profile-view').hidden = false;
  setProfileChrome();
  renderProfilePicker();
}

async function initCloud() {
  try {
    const response = await fetch('/api/session', {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
    });

    if (response.status === 404) {
      enterLocalMode();
      return;
    }
    if (!response.ok) throw new Error(`Cloud session failed with ${response.status}`);

    const session = await response.json();
    state.cloud.available = Boolean(session.cloud);
    state.cloud.configured = Boolean(session.configured);

    if (!state.cloud.available || !state.cloud.configured) {
      enterLocalMode();
      return;
    }

    if (session.authenticated) {
      await loadCloudDrive(false);
    } else {
      showCloudLogin();
    }
  } catch (error) {
    console.error(error);
    if (isLocalOrigin()) enterLocalMode();
    else showCloudLogin('Cloud is unreachable. Check your connection and reload.');
  } finally {
    hideBoot();
  }
}

async function submitCloudLogin(event) {
  event.preventDefault();
  const input = $('#cloud-password');
  const button = $('#cloud-login-submit');
  const error = $('#cloud-login-error');
  const password = input ? input.value : '';
  if (!password) {
    if (input) input.focus();
    return;
  }

  if (error) error.hidden = true;
  if (button) {
    button.disabled = true;
    button.textContent = 'Opening…';
  }

  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ password }),
    });

    if (!response.ok) {
      if (error) {
        error.textContent = response.status === 429
          ? 'Too many attempts. Wait a few minutes and try again.'
          : response.status === 401
            ? 'That password did not work.'
            : 'Could not open the drive. Please try again.';
        error.hidden = false;
      }
      if (input) {
        input.focus();
        input.select();
      }
      return;
    }

    const opened = await loadCloudDrive(true);
    if (opened) {
      showToast('Cloud drive connected.');
    } else if (error) {
      error.textContent = 'Signed in, but the drive could not be loaded. Reload to try again.';
      error.hidden = false;
    }
  } catch (requestError) {
    console.error(requestError);
    if (error) {
      error.textContent = 'Could not reach the cloud. Check your connection and try again.';
      error.hidden = false;
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = 'Open my drive';
    }
  }
}

async function loadCloudDrive(notify) {
  const response = await fetch('/api/drive', {
    credentials: 'same-origin',
    cache: 'no-store',
  });

  if (response.status === 401) {
    showCloudLogin('Your session expired. Sign in again.');
    return false;
  }
  if (!response.ok) throw new Error(`Cloud drive failed with ${response.status}`);

  const drive = await response.json();
  const profiles = Array.isArray(drive.profiles) ? drive.profiles : [];
  const cloudEmpty = profiles.length === 0;

  state.cloud.authenticated = true;
  state.cloud.ready = true;
  state.cloud.status = 'synced';
  state.cloud.label = 'Cloud synced';
  state.cloud.lastRemoteUpdatedAt = Number(drive.updatedAt) || 0;

  if (cloudEmpty) {
    const localProfiles = loadProfiles();
    if (localProfiles.length) {
      state.profiles = localProfiles;
      const pushed = await pushCloudDrive();
      if (pushed && notify) showToast('Your local profiles were copied to the cloud.');
    } else {
      applyCloudDrive({ version: 1, profiles: [], data: {}, updatedAt: 0 }, { showPicker: true });
    }
  } else {
    applyCloudDrive(drive, { showPicker: true });
  }

  $('#cloud-view').hidden = true;
  $('#boot-view').hidden = true;
  $('#profile-view').hidden = false;
  $('#app-view').hidden = true;
  setProfileChrome();
  renderProfilePicker();
  document.title = 'Keeply — Your personal drive';
  window.setTimeout(migrateLocalAttachmentsToCloud, 800);
  return true;
}

async function migrateLocalAttachmentsToCloud() {
  if (!state.cloud.authenticated || !state.cloud.ready) return;
  if (state.activeProfileId || state.composer.open || document.querySelector('dialog[open]')) return;

  const profiles = loadProfiles();
  let converted = 0;
  let skipped = 0;

  for (const profile of profiles) {
    const data = loadData(profile.id);
    let changed = false;

    for (const note of data.notes) {
      for (const attachment of note.attachments || []) {
        if (attachment.kind !== 'file' || attachment.storage === 'cloud') continue;
        try {
          const file = await getAttachmentFile(profile.id, attachment.id);
          if (!file) {
            skipped += 1;
            continue;
          }

          state.cloud.uploadingIds.add(attachment.id);
          const chunks = await uploadCloudFile(file, attachment.id, attachment.name);
          attachment.storage = 'cloud';
          attachment.chunks = chunks;
          changed = true;
          converted += 1;
          state.cloud.uploadingIds.delete(attachment.id);
          localStorage.setItem(STORAGE.data(profile.id), JSON.stringify(data));
        } catch (error) {
          console.error('Could not move attachment to cloud', error);
          state.cloud.uploadingIds.delete(attachment.id);
          skipped += 1;
        }
      }
    }

    if (changed) {
      try {
        localStorage.setItem(STORAGE.data(profile.id), JSON.stringify(data));
      } catch (error) {
        console.error(error);
      }
    }
  }

  if (converted) {
    scheduleCloudSync(500);
    showToast(`Moved ${plural(converted, 'attachment', 'attachments')} to the cloud${skipped ? `; ${skipped} stayed on this device` : ''}.`);
  }
}

function applyCloudDrive(drive, options = {}) {
  const profiles = Array.isArray(drive.profiles) ? drive.profiles : [];
  const data = drive.data && typeof drive.data === 'object' && !Array.isArray(drive.data) ? drive.data : {};
  const ids = new Set(profiles.map((profile) => profile.id));
  const prefix = STORAGE.data('');

  for (let index = localStorage.length - 1; index >= 0; index -= 1) {
    const key = localStorage.key(index);
    if (key && key.startsWith(prefix) && !ids.has(key.slice(prefix.length))) {
      localStorage.removeItem(key);
    }
  }

  localStorage.setItem(STORAGE.profiles, JSON.stringify(profiles));
  profiles.forEach((profile) => {
    const profileData = data[profile.id] && typeof data[profile.id] === 'object'
      ? data[profile.id]
      : { notes: [], folders: [] };
    localStorage.setItem(STORAGE.data(profile.id), JSON.stringify(profileData));
  });

  state.profiles = loadProfiles();
  state.cloud.lastRemoteUpdatedAt = Number(drive.updatedAt) || Date.now();
  state.cloud.status = 'synced';
  state.cloud.label = 'Cloud synced';

  if (options.showPicker || !state.activeProfileId || !ids.has(state.activeProfileId)) {
    state.activeProfileId = null;
    state.data = { notes: [], folders: [] };
    state.view = 'notes';
    state.folderId = null;
    state.search = '';
    const search = $('#search-input');
    if (search) search.value = '';
    updateSearchClear();
    resetComposer();
    if ($('#editor-dialog').open) {
      state.editingNoteId = null;
      closeEditor();
    }
    $('#app-view').hidden = true;
    $('#profile-view').hidden = false;
    setProfileChrome();
    renderProfilePicker();
  } else {
    state.data = loadData(state.activeProfileId);
    if (state.view === 'folder' && !getFolder(state.folderId)) {
      state.view = 'notes';
      state.folderId = null;
    }
    renderAll();
  }

  setProfileChrome();
  updateCloudStatus();
}

function buildCloudDrive() {
  if (state.activeProfileId) {
    try {
      localStorage.setItem(STORAGE.data(state.activeProfileId), JSON.stringify(state.data));
    } catch (error) {
      console.error('Could not persist active profile before cloud sync', error);
    }
  }

  const profiles = loadProfiles();
  const data = {};
  profiles.forEach((profile) => {
    data[profile.id] = loadData(profile.id);
  });

  const pendingFileIds = new Set();
  (state.composer.attachments || []).forEach((attachment) => {
    if (attachment.kind === 'file' && attachment.storage === 'cloud') pendingFileIds.add(attachment.id);
  });
  state.cloud.uploadingIds.forEach((id) => pendingFileIds.add(id));

  return {
    version: 1,
    updatedAt: Date.now(),
    profiles,
    data,
    pendingFileIds: Array.from(pendingFileIds),
  };
}

async function pushCloudDrive() {
  if (!state.cloud.authenticated || !state.cloud.ready) return false;
  if (state.cloud.syncing) {
    state.cloud.dirty = true;
    return false;
  }

  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = null;
  state.cloud.syncing = true;
  state.cloud.dirty = false;
  updateCloudStatus('Saving…', 'saving');

  let success = false;
  try {
    const drive = buildCloudDrive();
    const response = await fetch('/api/drive', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(drive),
    });

    if (response.status === 401) {
      handleCloudUnauthorized('Your session expired. Sign in again.');
      return false;
    }
    if (response.status === 413) {
      state.cloud.dirty = true;
      state.cloud.status = 'error';
      updateCloudStatus('Cloud data too large', 'error');
      showToast('Cloud data is too large. Remove some attachments and try again.');
      return false;
    }
    if (!response.ok) throw new Error(`Sync failed with ${response.status}`);

    const result = await response.json();
    state.cloud.lastRemoteUpdatedAt = Number(result.updatedAt) || Date.now();
    state.cloud.status = 'synced';
    state.cloud.label = 'Cloud synced';
    updateCloudStatus('Cloud synced', 'synced');
    success = true;
    return true;
  } catch (error) {
    console.error(error);
    state.cloud.dirty = true;
    state.cloud.status = 'error';
    state.cloud.label = 'Sync failed';
    updateCloudStatus('Sync failed', 'error');
    showToast('Cloud sync failed. Your changes are still saved in this browser.');
    return false;
  } finally {
    state.cloud.syncing = false;
    if (success && state.cloud.dirty) scheduleCloudSync(800);
  }
}

function scheduleCloudSync(delay = 1400) {
  if (!state.cloud.authenticated || !state.cloud.ready) return;
  state.cloud.dirty = true;
  updateCloudStatus('Saving…', 'saving');
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = window.setTimeout(() => {
    cloudSyncTimer = null;
    pushCloudDrive();
  }, delay);
}

async function refreshCloudDrive(manual = false) {
  if (!state.cloud.authenticated || !state.cloud.ready) return false;
  if (state.cloud.syncing || state.cloud.dirty || cloudSyncTimer) {
    if (manual) showToast('Still saving your latest changes. Try again in a moment.');
    return false;
  }
  if (state.composer.open || document.querySelector('dialog[open]')) {
    if (manual) showToast('Close the open note first.');
    return false;
  }

  try {
    const response = await fetch('/api/drive', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (response.status === 401) {
      handleCloudUnauthorized('Your session expired. Sign in again.');
      return false;
    }
    if (!response.ok) throw new Error(`Refresh failed with ${response.status}`);

    const drive = await response.json();
    if (!Array.isArray(drive.profiles)) throw new Error('Invalid cloud drive');
    if (!manual && Number(drive.updatedAt) === state.cloud.lastRemoteUpdatedAt) return true;
    if (!drive.profiles.length) {
      if (manual) showToast('The cloud drive is empty.');
      return false;
    }

    applyCloudDrive(drive, { showPicker: false });
    if (manual) showToast('Cloud drive refreshed.');
    return true;
  } catch (error) {
    console.error(error);
    if (manual) showToast('Could not refresh from the cloud.');
    return false;
  }
}

function handleCloudUnauthorized(message = 'Your session expired. Sign in again.') {
  state.cloud.authenticated = false;
  state.cloud.ready = false;
  state.cloud.dirty = false;
  state.cloud.syncing = false;
  state.cloud.uploadingIds.clear();
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = null;
  closePopovers();

  if (state.composer.open) closeComposer(true, false);
  if ($('#editor-dialog').open) {
    state.editingNoteId = null;
    closeEditor();
  }

  state.activeProfileId = null;
  state.data = { notes: [], folders: [] };
  state.profiles = loadProfiles();

  $('#app-view').hidden = true;
  $('#profile-view').hidden = true;
  $('#boot-view').hidden = true;
  showCloudLogin(message);
}

async function logoutCloud() {
  if (state.cloud.authenticated && (state.cloud.dirty || state.cloud.syncing || cloudSyncTimer)) {
    await pushCloudDrive();
  }
  closePopovers();
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = null;
  state.cloud.authenticated = false;
  state.cloud.ready = false;
  state.cloud.dirty = false;
  state.cloud.syncing = false;
  state.cloud.uploadingIds.clear();
  state.activeProfileId = null;
  state.data = { notes: [], folders: [] };

  try {
    await fetch('/api/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch (error) {
    console.error(error);
  }

  $('#app-view').hidden = true;
  $('#profile-view').hidden = true;
  showCloudLogin('You are signed out.');
}

function maybeRefreshCloud() {
  if (document.visibilityState === 'hidden') return;
  if (Date.now() - lastCloudFocusCheck < 4000) return;
  lastCloudFocusCheck = Date.now();
  if (!state.cloud.authenticated || !state.cloud.ready) return;
  if (state.cloud.syncing || state.cloud.dirty || cloudSyncTimer) return;
  if (state.composer.open || document.querySelector('dialog[open]')) return;
  refreshCloudDrive(false);
}

/* ============================================================
   Profile picker
   ============================================================ */
function renderProfilePicker() {
  state.profiles = loadProfiles();
  const grid = $('#profile-grid');
  const lastProfile = (() => {
    try { return localStorage.getItem(STORAGE.lastProfile); } catch (error) { return null; }
  })();

  if (!state.profiles.length) {
    grid.innerHTML = `
      <button class="profile-tile profile-tile--new" data-act="new-profile">
        <span class="profile-avatar profile-avatar--new">${icon('plus')}</span>
        <span class="profile-name">Create your first profile</span>
        <span class="profile-count">Start a personal space</span>
      </button>`;
  } else {
    const tiles = state.profiles.map((profile) => {
      const data = loadData(profile.id);
      const noteCount = data.notes.filter((note) => !note.trashed).length;
      const folderCount = data.folders.length;
      const [from, to] = avatarGradient(profile);
      const isLast = profile.id === lastProfile;
      const meta = `${plural(noteCount, 'note', 'notes')} · ${plural(folderCount, 'folder', 'folders')}`;
      return `
        <div class="profile-tile-wrap">
          <button class="profile-tile" data-act="open-profile" data-id="${esc(profile.id)}">
            <span class="profile-avatar" style="--av-a:${from};--av-b:${to}">
              ${esc(initials(profile.name))}
              ${isLast ? '<span class="last-dot" title="Last opened" aria-label="Last opened"></span>' : ''}
            </span>
            <span class="profile-name">${esc(profile.name)}</span>
            <span class="profile-count">${meta}</span>
          </button>
          <button class="icon-btn profile-more" data-act="profile-menu" data-id="${esc(profile.id)}" aria-label="Options for ${esc(profile.name)}">
            ${icon('more')}
          </button>
        </div>`;
    }).join('');

    grid.innerHTML = `${tiles}
      <button class="profile-tile profile-tile--new" data-act="new-profile">
        <span class="profile-avatar profile-avatar--new">${icon('plus')}</span>
        <span class="profile-name">New profile</span>
        <span class="profile-count">Another personal space</span>
      </button>`;
  }

  document.title = 'Keeply — Your personal drive';
  setProfileChrome();
}

function openNewProfilePrompt() {
  openPrompt({
    title: 'Create a profile',
    desc: 'Every profile gets its own notes and folders. Give this personal space a name.',
    placeholder: 'Your name',
    submitText: 'Create profile',
    validate: (name) => {
      if (state.profiles.some((profile) => profile.name.toLowerCase() === name.toLowerCase())) {
        return 'A profile with that name already exists.';
      }
      return '';
    },
    onSubmit: (name) => {
      const profile = {
        id: uid(),
        name,
        colorIndex: state.profiles.length % AVATAR_COLORS.length,
        createdAt: Date.now(),
      };
      state.profiles.push(profile);
      saveProfiles();
      renderProfilePicker();
      showToast(`Profile “${name}” is ready.`);
    },
  });
}

function enterProfile(profileId) {
  const profile = state.profiles.find((item) => item.id === profileId);
  if (!profile) return;

  state.activeProfileId = profile.id;
  state.data = loadData(profile.id);
  state.view = 'notes';
  state.folderId = null;
  state.search = '';
  state.editingNoteId = null;

  resetComposer();
  $('#search-input').value = '';
  updateSearchClear();
  closeSidebar();

  try { localStorage.setItem(STORAGE.lastProfile, profile.id); } catch (error) { /* ignore */ }

  $('#profile-view').hidden = true;
  $('#app-view').hidden = false;
  document.title = `${profile.name} — Keeply`;
  closePopovers();

  renderAll();
  scheduleAttachmentCleanup(profile.id, 1400);
}

function leaveProfile() {
  if (state.composer.open) closeComposer(true, false);
  persist(true);
  closePopovers();

  if ($('#editor-dialog').open) closeEditor();

  state.activeProfileId = null;
  state.data = { notes: [], folders: [] };
  state.editingNoteId = null;
  state.view = 'notes';
  state.folderId = null;
  state.search = '';
  $('#search-input').value = '';
  updateSearchClear();
  closeSidebar();

  $('#app-view').hidden = true;
  $('#profile-view').hidden = false;
  renderProfilePicker();
}

function openProfileTileMenu(anchor, profileId) {
  const profile = state.profiles.find((item) => item.id === profileId);
  if (!profile) return;

  openPopover(anchor, `
    <button class="menu-item" data-act="rename-profile" data-id="${esc(profile.id)}">
      ${icon('pencil')}<span>Rename profile</span>
    </button>
    <button class="menu-item danger" data-act="delete-profile" data-id="${esc(profile.id)}">
      ${icon('trash')}<span>Delete profile</span>
    </button>
  `, { align: 'end' });
}

function openAccountMenu(anchor) {
  const profile = getActiveProfile();
  if (!profile) return;
  const [from, to] = avatarGradient(profile);
  const theme = state.theme;
  const cloud = state.cloud.authenticated;

  openPopover(anchor, `
    <div class="menu-head">
      <span class="avatar avatar-sm" style="--avatar-a:${from};--avatar-b:${to}">${esc(initials(profile.name))}</span>
      <div class="menu-head-text">
        <strong>${esc(profile.name)}</strong>
        <span>${cloud ? 'Private cloud drive' : 'Personal space'}</span>
      </div>
    </div>
    <div class="menu-divider"></div>
    <button class="menu-item" data-act="switch-profile">${icon('switch')}<span>Switch profile</span></button>
    <button class="menu-item" data-act="toggle-theme">${icon(theme === 'dark' ? 'sun' : 'moon')}<span>${theme === 'dark' ? 'Light mode' : 'Dark mode'}</span></button>
    ${cloud ? `
      <div class="menu-divider"></div>
      <button class="menu-item" data-act="cloud-refresh">${icon('restore')}<span>Refresh from cloud</span></button>
      <button class="menu-item" data-act="cloud-logout">${icon('switch')}<span>Sign out of cloud</span></button>
    ` : ''}
    <div class="menu-divider"></div>
    <button class="menu-item" data-act="export-profile">${icon('download')}<span>Download notes data</span></button>
    <button class="menu-item" data-act="import-data">${icon('file')}<span>Import notes data</span></button>
  `, { align: 'end' });
}

/* ============================================================
   App rendering
   ============================================================ */
function updateProfileChrome() {
  const profile = getActiveProfile();
  if (!profile) return;
  const [from, to] = avatarGradient(profile);
  const avatar = $('#avatar-btn');
  avatar.textContent = initials(profile.name);
  avatar.style.setProperty('--avatar-a', from);
  avatar.style.setProperty('--avatar-b', to);
  avatar.setAttribute('aria-label', `Profile menu for ${profile.name}`);
  avatar.title = profile.name;
  document.title = `${profile.name} — Keeply`;
}

function renderAll() {
  if (!state.activeProfileId) return;
  updateProfileChrome();
  renderSidebar();
  renderMain();
  renderComposerChrome();
  updateThemeButtons();
}

function renderSidebar() {
  const notes = activeNotes();
  const archived = state.data.notes.filter((note) => note.archived && !note.trashed);
  const trashed = state.data.notes.filter((note) => note.trashed);

  $('#count-notes').textContent = notes.length ? String(notes.length) : '';
  $('#count-archive').textContent = archived.length ? String(archived.length) : '';
  $('#count-trash').textContent = trashed.length ? String(trashed.length) : '';

  $('#nav-notes').classList.toggle('is-active', !state.search && state.view === 'notes');
  $('#nav-archive').classList.toggle('is-active', !state.search && state.view === 'archive');
  $('#nav-trash').classList.toggle('is-active', !state.search && state.view === 'trash');

  const folderList = $('#folder-list');
  if (!state.data.folders.length) {
    folderList.innerHTML = '<p class="sidebar-empty">Folders you create will appear here.</p>';
  } else {
    folderList.innerHTML = state.data.folders.map((folder) => {
      const count = notes.filter((note) => note.folderId === folder.id).length;
      const isActive = !state.search && state.view === 'folder' && state.folderId === folder.id;
      return `
        <div class="nav-item folder-item ${isActive ? 'is-active' : ''}"
             data-act="go-folder" data-id="${esc(folder.id)}" role="button" tabindex="0">
          <span class="folder-dot" style="background:${folderColor(folder)}"></span>
          <span class="nav-label">${esc(folder.name)}</span>
          <span class="nav-count" aria-hidden="true">${count || ''}</span>
          <button class="icon-btn mini folder-more" data-act="folder-menu" data-id="${esc(folder.id)}" aria-label="Options for folder ${esc(folder.name)}">
            ${icon('more')}
          </button>
        </div>`;
    }).join('');
  }

  const profile = getActiveProfile();
  if (profile) {
    const [from, to] = avatarGradient(profile);
    $('#sidebar-foot').innerHTML = `
      <div class="mini-profile">
        <span class="avatar avatar-xs" style="--avatar-a:${from};--avatar-b:${to}">${esc(initials(profile.name))}</span>
        <div class="mini-profile-text">
          <span class="mini-name">${esc(profile.name)}</span>
          <span class="mini-cap">${state.cloud.authenticated ? 'Private cloud drive' : 'Personal notes'}</span>
        </div>
        <button class="icon-btn" data-act="switch-profile" aria-label="Switch profile" title="Switch profile">
          ${icon('switch')}
        </button>
      </div>`;
  } else {
    $('#sidebar-foot').innerHTML = '';
  }
  updateCloudStatus();
}

function renderMain() {
  if (!state.activeProfileId) return;

  if (state.view === 'folder' && !getFolder(state.folderId)) {
    state.view = 'notes';
    state.folderId = null;
  }

  const query = state.search.trim();
  const lowerQuery = query.toLowerCase();
  let notes = [];
  let title = 'Notes';
  let subtitle = '';
  let mode = state.search ? 'search' : state.view;

  if (query) {
    notes = state.data.notes.filter((note) => !note.trashed && noteMatches(note, lowerQuery));
    title = 'Search results';
    subtitle = `${plural(notes.length, 'result', 'results')} for “${query}”`;
  } else if (mode === 'archive') {
    notes = state.data.notes.filter((note) => note.archived && !note.trashed);
    title = 'Archive';
    subtitle = plural(notes.length, 'archived note', 'archived notes');
  } else if (mode === 'trash') {
    notes = state.data.notes.filter((note) => note.trashed);
    title = 'Trash';
    subtitle = plural(notes.length, 'deleted note', 'deleted notes');
  } else if (mode === 'folder') {
    const folder = getFolder(state.folderId);
    notes = activeNotes().filter((note) => note.folderId === (folder ? folder.id : null));
    title = folder ? folder.name : 'Folder';
    subtitle = plural(notes.length, 'note', 'notes');
  } else {
    notes = activeNotes();
    title = 'Notes';
    subtitle = plural(notes.length, 'note', 'notes');
  }

  notes = [...notes].sort((a, b) => {
    if (mode === 'trash') return (b.trashedAt || b.updatedAt) - (a.trashedAt || a.updatedAt);
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  $('#view-title').textContent = title;
  $('#view-sub').textContent = subtitle;

  $('#view-actions').innerHTML = (!query && mode === 'trash' && notes.length)
    ? `<button class="text-btn danger" data-act="empty-trash">${icon('trash')}Empty trash</button>`
    : '';

  const showComposer = !query && (mode === 'notes' || mode === 'folder');
  $('#composer').hidden = !showComposer;

  const grid = $('#notes-grid');
  const empty = $('#empty-state');

  if (!notes.length) {
    grid.innerHTML = '';
    grid.hidden = true;
    empty.hidden = false;
    empty.innerHTML = emptyStateHTML(mode);
  } else {
    empty.hidden = true;
    grid.hidden = false;
    renderNotesGrid(notes, grid);
  }
}

function estimateNoteHeight(note) {
  let height = 70;
  if (note.title.trim()) height += 26;
  if (note.type === 'list') {
    height += note.checklist.filter((item) => item.text.trim()).length * 27;
  } else if (note.body.trim()) {
    height += note.body.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(line.length / 30)), 0) * 21;
  }
  if (note.image) height += 150;
  height += (note.attachments || []).length * 60;
  return height;
}

function renderNotesGrid(notes, grid) {
  const isMobile = window.innerWidth <= 640;
  const gap = isMobile ? 12 : 16;
  const minWidth = isMobile ? 210 : 220;
  const width = grid.clientWidth || 900;
  const count = Math.max(1, Math.floor((width + gap) / (minWidth + gap)));
  const columns = Array.from({ length: count }, () => ({ html: [], estimate: 0 }));

  notes.forEach((note) => {
    let target = 0;
    for (let index = 1; index < columns.length; index += 1) {
      if (columns[index].estimate < columns[target].estimate) target = index;
    }
    columns[target].html.push(noteCardHTML(note));
    columns[target].estimate += estimateNoteHeight(note) + gap;
  });

  grid.style.gridTemplateColumns = `repeat(${count}, minmax(0, 1fr))`;
  grid.innerHTML = columns.map((column) => `<div class="notes-column">${column.html.join('')}</div>`).join('');
}

function emptyStateHTML(mode) {
  const art = `
    <svg class="empty-art" viewBox="0 0 180 140" fill="none" aria-hidden="true">
      <rect x="27" y="31" width="126" height="82" rx="10" fill="var(--surface-2)" transform="rotate(-4 90 72)"/>
      <rect x="38" y="26" width="118" height="87" rx="9" fill="var(--surface)" stroke="var(--border)" stroke-width="1.5"/>
      <rect x="53" y="43" width="57" height="7" rx="3.5" fill="var(--surface-3)"/>
      <rect x="53" y="60" width="86" height="6" rx="3" fill="var(--surface-2)"/>
      <rect x="53" y="74" width="70" height="6" rx="3" fill="var(--surface-2)"/>
      <rect x="53" y="88" width="46" height="6" rx="3" fill="var(--surface-2)"/>
      <circle cx="140" cy="104" r="15" fill="#fbbc04" opacity="0.95"/>
      <path d="M140 98v6l4 2" stroke="#202124" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;

  if (mode === 'search') {
    return `${art}
      <h3>No notes found</h3>
      <p>Nothing matches that search. Try a different word or clear the search.</p>
      <button class="text-btn" data-act="clear-search">${icon('close')}Clear search</button>`;
  }
  if (mode === 'archive') {
    return `${art}
      <h3>Nothing archived yet</h3>
      <p>Notes you archive are tucked away here, out of your main list.</p>`;
  }
  if (mode === 'trash') {
    return `${art}
      <h3>Trash is empty</h3>
      <p>Deleted notes stay here until you remove them forever.</p>`;
  }
  if (mode === 'folder') {
    return `${art}
      <h3>This folder is empty</h3>
      <p>Use the box above. Anything you write or attach there will be saved in this folder.</p>
      <button class="text-btn" data-act="expand-composer">${icon('plus')}Add a note here</button>`;
  }
  return `${art}
    <h3>Capture what's on your mind</h3>
    <p>Write a note, make a list, attach a photo or PDF, or save a video link — all in one place.</p>
    <button class="text-btn" data-act="expand-composer">${icon('plus')}Write a note</button>`;
}

function attachmentRowHTML(attachment) {
  if (!attachment) return '';
  if (attachment.kind === 'link') {
    const domain = linkDomain(attachment.url);
    return `
      <a class="attachment-row" href="${esc(attachment.url)}" target="_blank" rel="noopener noreferrer"
         data-act="open-link" title="Open ${esc(attachment.title)}">
        <span class="attachment-thumb attachment-thumb--play">
          ${attachment.thumbnail ? `<img src="${esc(attachment.thumbnail)}" alt="" loading="lazy" />` : ''}
          <span class="attachment-play-overlay">${icon('play')}</span>
        </span>
        <span class="attachment-info">
          <span class="attachment-name">${esc(attachment.title)}</span>
          <span class="attachment-meta">${icon('link')}<span>${esc(domain)}</span></span>
        </span>
      </a>`;
  }

  const info = fileExtensionLabel(attachment.name, attachment.mime);
  const fallbackIcon = info.type === 'image' ? 'image' : 'file';
  return `
    <button class="attachment-row" type="button" data-act="open-file" data-id="${esc(attachment.id)}" title="Open ${esc(attachment.name)}">
      <span class="attachment-thumb ${info.type === 'pdf' ? 'attachment-thumb--pdf' : ''}">
        ${attachment.thumbnail ? `<img src="${esc(attachment.thumbnail)}" alt="" loading="lazy" />` : icon(fallbackIcon)}
      </span>
      <span class="attachment-info">
        <span class="attachment-name">${esc(attachment.name)}</span>
        <span class="attachment-meta">
          <span class="attachment-ext ${info.className}">${info.label}</span>
          <span>${formatBytes(attachment.size)}</span>
        </span>
      </span>
    </button>`;
}

function attachmentsHTML(attachments) {
  if (!attachments || !attachments.length) return '';
  return `<div class="note-attachments">${attachments.map(attachmentRowHTML).join('')}</div>`;
}

function attachmentEditorHTML(attachment, target) {
  const name = attachment.kind === 'link' ? attachment.title : attachment.name;
  return `
    <div class="attachment-edit">
      ${attachmentRowHTML(attachment)}
      <button class="icon-btn attachment-remove" type="button"
              data-act="${target === 'composer' ? 'compose-remove-attachment' : 'editor-remove-attachment'}"
              data-id="${esc(attachment.id)}" aria-label="Remove ${esc(name)}" title="Remove">
        ${icon('close')}
      </button>
    </div>`;
}

function renderComposerAttachments() {
  const wrap = $('#composer-attachments');
  if (!wrap) return;
  const attachments = state.composer.attachments;
  wrap.hidden = !attachments.length;
  wrap.innerHTML = attachments.map((attachment) => attachmentEditorHTML(attachment, 'composer')).join('');
}

function renderEditorAttachments() {
  const wrap = $('#editor-attachments');
  if (!wrap) return;
  const note = getEditingNote();
  const attachments = note ? note.attachments : [];
  wrap.hidden = !attachments.length;
  wrap.innerHTML = attachments.map((attachment) => attachmentEditorHTML(attachment, 'editor')).join('');
}

function noteCardHTML(note) {
  const folder = note.folderId ? getFolder(note.folderId) : null;
  const isTrash = Boolean(note.trashed);
  const pinButton = isTrash ? '' : `
    <button class="icon-btn note-pin ${note.pinned ? 'is-active' : ''}"
            data-act="toggle-pin" data-id="${esc(note.id)}"
            aria-label="${note.pinned ? 'Unpin note' : 'Pin note'}" title="${note.pinned ? 'Unpin' : 'Pin'}">
      ${icon('pin')}
    </button>`;

  const body = note.body.trim()
    ? `<div class="note-body">${esc(note.body)}</div>`
    : '';

  const list = note.type === 'list'
    ? `<ul class="note-list">${note.checklist
        .filter((item) => item.text.trim())
        .map((item) => `
          <li class="list-item ${item.done ? 'done' : ''}">
            <button class="check-box" data-act="toggle-item" data-note="${esc(note.id)}" data-item="${esc(item.id)}"
                    role="checkbox" aria-checked="${item.done}" aria-label="${esc(item.text)}">
              ${item.done ? icon('check') : ''}
            </button>
            <span class="item-text">${esc(item.text)}</span>
          </li>`).join('')}</ul>`
    : '';

  const image = note.image
    ? `<div class="note-image"><img src="${esc(note.image)}" alt="Attached image" loading="lazy" /></div>`
    : '';

  const attachments = attachmentsHTML(note.attachments);

  const folderChip = folder
    ? `<button class="folder-chip" data-act="go-folder" data-id="${esc(folder.id)}" title="Open folder ${esc(folder.name)}">
         <span class="folder-dot" style="background:${folderColor(folder)}"></span>
         <span>${esc(folder.name)}</span>
       </button>`
    : '';

  let tags = folderChip;
  if (isTrash) {
    const deleted = note.trashedAt || note.updatedAt;
    tags = `<span class="trash-date">Deleted ${formatDate(deleted)}</span>`;
  }

  let actions;
  if (isTrash) {
    actions = `
      <div class="note-actions note-actions--trash">
        <button class="text-btn small" data-act="restore-note" data-id="${esc(note.id)}">${icon('restore')}Restore</button>
        <button class="text-btn small danger" data-act="delete-forever" data-id="${esc(note.id)}">Delete forever</button>
      </div>`;
  } else {
    actions = `
      <div class="note-actions">
        <button class="icon-btn mini" data-act="note-color" data-id="${esc(note.id)}" aria-label="Change color" title="Background options">${icon('palette')}</button>
        <button class="icon-btn mini" data-act="note-folder" data-id="${esc(note.id)}" aria-label="Move to folder" title="Move to folder">${icon('folder')}</button>
        <button class="icon-btn mini" data-act="toggle-archive" data-id="${esc(note.id)}" aria-label="${note.archived ? 'Unarchive' : 'Archive'}" title="${note.archived ? 'Unarchive' : 'Archive'}">${icon(note.archived ? 'unarchive' : 'archive')}</button>
        <button class="icon-btn mini" data-act="note-more" data-id="${esc(note.id)}" aria-label="More options" title="More">${icon('more')}</button>
      </div>`;
  }

  const cardAction = isTrash
    ? ''
    : `data-act="open-note" data-id="${esc(note.id)}" tabindex="0" role="button"`;

  return `
    <article class="note ${note.pinned ? 'is-pinned' : ''} ${isTrash ? 'is-trashed' : ''}"
             data-color="${note.color}" ${cardAction}>
      ${pinButton}
      ${note.title ? `<h3 class="note-title">${esc(note.title)}</h3>` : ''}
      ${body}
      ${list}
      ${image}
      ${attachments}
      <div class="note-foot">
        <div class="note-tags">${tags}</div>
        ${actions}
      </div>
    </article>`;
}

/* ============================================================
   Composer
   ============================================================ */
function resetComposer() {
  state.composer = {
    open: false,
    mode: 'text',
    title: '',
    body: '',
    items: [],
    color: 'default',
    pinned: false,
    folderId: null,
    image: null,
    attachments: [],
  };
  const title = $('#composer-title');
  const body = $('#composer-body');
  const imageWrap = $('#composer-image');
  if (title) title.value = '';
  if (body) {
    body.value = '';
    body.style.height = '';
  }
  if (imageWrap) imageWrap.hidden = true;
  renderComposerChrome();
}

function openComposer(options = {}) {
  const wasOpen = state.composer.open;
  state.composer.open = true;

  if (!wasOpen) {
    if (options.mode) state.composer.mode = options.mode;
    if (state.view === 'folder' && state.folderId && !options.keepFolder) {
      state.composer.folderId = state.folderId;
    }
    $('#composer-title').value = state.composer.title;
    $('#composer-body').value = state.composer.body;
  }

  if (options.mode) state.composer.mode = options.mode;

  if (state.composer.mode === 'list' && !state.composer.items.length) {
    state.composer.items.push({ id: uid(), text: '', done: false });
  }

  renderComposerChrome();

  if (options.focus === 'item') {
    const inputs = $$('#composer-list .item-input');
    const target = inputs[inputs.length - 1];
    if (target) target.focus();
  } else if (options.focus !== false) {
    if (state.composer.mode === 'text') {
      $('#composer-title').focus();
    }
  }
}

function renderComposerChrome() {
  const composer = $('#composer');
  if (!composer) return;
  const c = state.composer;
  const isList = c.mode === 'list';

  composer.dataset.color = c.color;
  composer.classList.toggle('is-open', c.open);
  $('#composer-collapsed').hidden = c.open;
  $('#composer-expanded').hidden = !c.open;

  $('#composer-pin').classList.toggle('is-active', c.pinned);
  $('#composer-body').hidden = isList;

  const listWrap = $('#composer-list');
  listWrap.hidden = !isList;
  if (isList) renderComposerChecklist();

  const listToggle = $('#composer-expanded [data-act="compose-list-toggle"]');
  if (listToggle) listToggle.classList.toggle('is-active', isList);

  const imageWrap = $('#composer-image');
  if (c.image) {
    imageWrap.hidden = false;
    imageWrap.querySelector('img').src = c.image;
  } else {
    imageWrap.hidden = true;
    imageWrap.querySelector('img').removeAttribute('src');
  }

  const folder = c.folderId ? getFolder(c.folderId) : null;
  const folderButton = $('#compose-folder-btn');
  folderButton.classList.toggle('has-value', Boolean(folder));
  folderButton.title = folder ? `Folder: ${folder.name}` : 'Move to folder';
  folderButton.setAttribute('aria-label', folder ? `Move to folder (currently ${folder.name})` : 'Move to folder');

  renderComposerAttachments();
  autoGrow($('#composer-body'));
}

function renderComposerChecklist() {
  const wrap = $('#composer-list');
  wrap.innerHTML = state.composer.items.map((item, index) => `
    <div class="check-row ${item.done ? 'done' : ''}">
      <button class="check-box" type="button" data-act="composer-item-toggle" data-index="${index}"
              role="checkbox" aria-checked="${item.done}" aria-label="${item.done ? 'Mark item incomplete' : 'Mark item complete'}">
        ${item.done ? icon('check') : ''}
      </button>
      <input class="item-input" type="text" data-index="${index}" value="${esc(item.text)}"
             placeholder="List item" aria-label="List item ${index + 1}" autocomplete="off" />
      <button class="icon-btn mini remove-item" type="button" data-act="composer-item-remove" data-index="${index}" aria-label="Remove item">
        ${icon('close')}
      </button>
    </div>`).join('')
    + `<button class="add-item" type="button" data-act="composer-item-add">${icon('plus')}Add item</button>`;
}

function addComposerItem() {
  state.composer.items.push({ id: uid(), text: '', done: false });
  renderComposerChecklist();
  focusChecklistInput('#composer-list', state.composer.items.length - 1);
}

function toggleComposerItem(index) {
  const item = state.composer.items[index];
  if (!item) return;
  item.done = !item.done;
  renderComposerChecklist();
}

function removeComposerItem(index) {
  state.composer.items.splice(index, 1);
  renderComposerChecklist();
  if (state.composer.items.length) {
    focusChecklistInput('#composer-list', Math.max(0, index - 1));
  }
}

function toggleComposerPin() {
  state.composer.pinned = !state.composer.pinned;
  $('#composer-pin').classList.toggle('is-active', state.composer.pinned);
}

function toggleComposerList() {
  const c = state.composer;
  if (!c.open) {
    openComposer({ mode: 'list', focus: 'item' });
    return;
  }

  if (c.mode === 'list') {
    if (!c.body.trim()) {
      c.body = c.items.map((item) => item.text).filter((text) => text.trim()).join('\n');
    }
    c.items = [];
    c.mode = 'text';
    $('#composer-body').value = c.body;
    renderComposerChrome();
    autoGrow($('#composer-body'));
    $('#composer-body').focus();
  } else {
    const lines = c.body.split('\n').map((line) => line.trim()).filter(Boolean);
    c.items = lines.length
      ? lines.map((text) => ({ id: uid(), text, done: false }))
      : [{ id: uid(), text: '', done: false }];
    c.body = '';
    c.mode = 'list';
    $('#composer-body').value = '';
    renderComposerChrome();
    focusChecklistInput('#composer-list', c.items.length - 1);
  }
}

function commitComposer() {
  if (!state.activeProfileId) return null;
  const c = state.composer;
  if (!c.open) return null;

  const title = ($('#composer-title').value || c.title || '').trim();
  const body = c.mode === 'text' ? ($('#composer-body').value || c.body || '').trim() : '';
  const items = c.mode === 'list'
    ? c.items.map((item) => ({ ...item, text: item.text.trim() })).filter((item) => item.text)
    : [];

  if (!title && !body && !items.length && !c.image && !c.attachments.length) return null;

  let folderId = c.folderId;
  if (folderId && !getFolder(folderId)) folderId = null;

  const now = Date.now();
  const note = {
    id: uid(),
    title,
    body,
    checklist: items,
    type: c.mode,
    color: c.color,
    pinned: c.pinned,
    folderId,
    image: c.image,
    attachments: c.attachments.map((attachment) => ({ ...attachment })),
    archived: false,
    trashed: false,
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  state.data.notes.unshift(note);
  persist();
  return note;
}

function closeComposer(save = true, render = true) {
  if (!state.composer.open) return;
  const hadAttachments = state.composer.attachments.length > 0;
  const profileId = state.activeProfileId;
  let note = null;
  if (save) note = commitComposer();
  resetComposer();
  if (render) renderAll();
  if (hadAttachments && profileId) {
    scheduleAttachmentCleanup(profileId, 1400);
    if (state.cloud.authenticated) scheduleCloudSync(900);
  }
}

/* ============================================================
   Editor
   ============================================================ */
function openEditor(noteId) {
  const note = getNote(noteId);
  if (!note || note.trashed) return;

  state.editingNoteId = note.id;
  renderEditorFields();

  const dialog = $('#editor-dialog');
  if (!dialog.open) dialog.showModal();

  window.setTimeout(() => {
    if (!state.editingNoteId) return;
    if (note.type === 'list') {
      const inputs = $$('#editor-checklist .item-input');
      (inputs[0] || $('#editor-body')).focus();
    } else if (note.title.trim()) {
      const body = $('#editor-body');
      body.focus();
      const end = body.value.length;
      body.setSelectionRange(end, end);
    } else {
      $('#editor-title').focus();
    }
  }, 30);
}

function renderEditorFields() {
  const note = getEditingNote();
  if (!note) return;
  const isList = note.type === 'list';

  $('#editor-title').value = note.title;
  $('#editor-body').value = note.body;
  $('#editor-card').dataset.color = note.color;

  $('#editor-pin').classList.toggle('is-active', note.pinned);
  $('#editor-body').hidden = isList;
  $('#editor-checklist').hidden = !isList;
  if (isList) renderEditorChecklist();

  const listToggle = $('[data-act="editor-list-toggle"]');
  if (listToggle) listToggle.classList.toggle('is-active', isList);

  const archiveButton = $('#editor-archive');
  archiveButton.innerHTML = icon(note.archived ? 'unarchive' : 'archive');
  archiveButton.title = note.archived ? 'Unarchive note' : 'Archive note';
  archiveButton.setAttribute('aria-label', note.archived ? 'Unarchive note' : 'Archive note');

  renderEditorImage();
  renderEditorAttachments();
  renderEditorMeta();
  autoGrow($('#editor-body'));
}

function renderEditorChecklist() {
  const note = getEditingNote();
  if (!note) return;
  const wrap = $('#editor-checklist');
  wrap.innerHTML = note.checklist.map((item, index) => `
    <div class="check-row ${item.done ? 'done' : ''}">
      <button class="check-box" type="button" data-act="editor-item-toggle" data-index="${index}"
              role="checkbox" aria-checked="${item.done}" aria-label="${item.done ? 'Mark item incomplete' : 'Mark item complete'}">
        ${item.done ? icon('check') : ''}
      </button>
      <input class="item-input" type="text" data-index="${index}" value="${esc(item.text)}"
             placeholder="List item" aria-label="List item ${index + 1}" autocomplete="off" />
      <button class="icon-btn mini remove-item" type="button" data-act="editor-item-remove" data-index="${index}" aria-label="Remove item">
        ${icon('close')}
      </button>
    </div>`).join('')
    + `<button class="add-item" type="button" data-act="editor-item-add">${icon('plus')}Add item</button>`;
}

function renderEditorImage() {
  const note = getEditingNote();
  if (!note) return;
  const wrap = $('#editor-image');
  if (note.image) {
    wrap.hidden = false;
    wrap.querySelector('img').src = note.image;
  } else {
    wrap.hidden = true;
    wrap.querySelector('img').removeAttribute('src');
  }
}

function renderEditorMeta() {
  const note = getEditingNote();
  if (!note) return;
  const folder = note.folderId ? getFolder(note.folderId) : null;
  let html = '';
  if (folder) {
    html += `<span class="meta-folder"><span class="folder-dot" style="background:${folderColor(folder)}"></span>${esc(folder.name)}</span><span class="dot">·</span>`;
  }
  html += `<span>Edited ${formatDate(note.updatedAt)}</span>`;
  if (note.archived) html += '<span class="dot">·</span><span>Archived</span>';
  $('#editor-meta').innerHTML = html;
}

function closeEditor() {
  const dialog = $('#editor-dialog');
  if (dialog.open) dialog.close();
  handleEditorClosed();
}

function closePromptDialog() {
  const dialog = $('#prompt-dialog');
  if (dialog.open) dialog.close();
  state.promptHandler = null;
  state.promptValidator = null;
}

function closeConfirmDialog() {
  const dialog = $('#confirm-dialog');
  if (dialog.open) dialog.close();
  state.confirmHandler = null;
}

function closeLinkDialog() {
  const dialog = $('#link-dialog');
  if (dialog.open) dialog.close();
  state.linkTarget = null;
  $('#link-error').hidden = true;
  $('#link-error').textContent = '';
}

function closeViewer() {
  const dialog = $('#viewer-dialog');
  if (dialog.open) dialog.close();
  handleViewerClosed();
}

function closeDialogById(id) {
  if (id === 'editor-dialog') closeEditor();
  else if (id === 'prompt-dialog') closePromptDialog();
  else if (id === 'confirm-dialog') closeConfirmDialog();
  else if (id === 'link-dialog') closeLinkDialog();
  else if (id === 'viewer-dialog') closeViewer();
}

function handleEditorClosed() {
  const id = state.editingNoteId;
  state.editingNoteId = null;
  closePopovers();
  if (id) {
    const note = getNote(id);
    if (note && !note.trashed && isEmptyNote(note)) {
      state.data.notes = state.data.notes.filter((item) => item.id !== id);
      persist();
      scheduleAttachmentCleanup(state.activeProfileId, 1000);
    }
  }
  if (state.activeProfileId) renderAll();
}

function updateEditingNote(patch) {
  const note = getEditingNote();
  if (!note) return;
  Object.assign(note, patch, { updatedAt: Date.now() });
  persist();
}

function toggleEditorPin() {
  const note = getEditingNote();
  if (!note) return;
  note.pinned = !note.pinned;
  note.updatedAt = Date.now();
  persist();
  $('#editor-pin').classList.toggle('is-active', note.pinned);
}

function toggleEditorList() {
  const note = getEditingNote();
  if (!note) return;

  if (note.type === 'list') {
    if (!note.body.trim()) {
      note.body = note.checklist.map((item) => item.text).filter((text) => text.trim()).join('\n');
    }
    note.checklist = [];
    note.type = 'text';
  } else {
    const lines = note.body.split('\n').map((line) => line.trim()).filter(Boolean);
    note.checklist = lines.length
      ? lines.map((text) => ({ id: uid(), text, done: false }))
      : [{ id: uid(), text: '', done: false }];
    note.body = '';
    note.type = 'list';
  }

  note.updatedAt = Date.now();
  persist();
  renderEditorFields();
  if (note.type === 'list') {
    const inputs = $$('#editor-checklist .item-input');
    if (inputs[0]) inputs[0].focus();
  } else {
    $('#editor-body').focus();
  }
}

function addEditorItem() {
  const note = getEditingNote();
  if (!note) return;
  note.checklist.push({ id: uid(), text: '', done: false });
  note.updatedAt = Date.now();
  persist();
  renderEditorChecklist();
  focusChecklistInput('#editor-checklist', note.checklist.length - 1);
}

function toggleEditorItem(index) {
  const note = getEditingNote();
  const item = note && note.checklist[index];
  if (!item) return;
  item.done = !item.done;
  note.updatedAt = Date.now();
  persist();
  renderEditorChecklist();
}

function removeEditorItem(index) {
  const note = getEditingNote();
  if (!note) return;
  note.checklist.splice(index, 1);
  note.updatedAt = Date.now();
  persist();
  renderEditorChecklist();
  if (note.checklist.length) {
    focusChecklistInput('#editor-checklist', Math.max(0, index - 1));
  }
}

function toggleEditorArchive() {
  const note = getEditingNote();
  if (!note) return;
  note.archived = !note.archived;
  note.updatedAt = Date.now();
  persist();
  const message = note.archived ? 'Note archived' : 'Note moved back to Notes';
  closeEditor();
  showToast(message);
}

function deleteEditingNote() {
  const note = getEditingNote();
  if (!note) return;
  // Skip the empty-note cleanup; the note is going to trash intentionally.
  state.editingNoteId = null;
  closeEditor();
  moveNoteToTrash(note);
}

function focusChecklistInput(containerSelector, index) {
  window.setTimeout(() => {
    const container = $(containerSelector);
    if (!container) return;
    const input = container.querySelector(`.item-input[data-index="${index}"]`);
    if (input) {
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
    }
  }, 0);
}

/* ============================================================
   Folders
   ============================================================ */
function openNewFolderPrompt(onCreated) {
  openPrompt({
    title: 'New folder',
    desc: 'Folders keep related notes together. You can move notes in and out at any time.',
    placeholder: 'Folder name',
    submitText: 'Create',
    validate: (name) => {
      if (state.data.folders.some((folder) => folder.name.toLowerCase() === name.toLowerCase())) {
        return 'A folder with that name already exists.';
      }
      return '';
    },
    onSubmit: (name) => {
      const folder = {
        id: uid(),
        name,
        color: FOLDER_COLORS[state.data.folders.length % FOLDER_COLORS.length],
        createdAt: Date.now(),
      };
      state.data.folders.push(folder);
      persist();
      if (typeof onCreated === 'function') {
        onCreated(folder);
      } else {
        renderAll();
        showToast(`Folder “${name}” created.`);
      }
    },
  });
}

function openFolderTileMenu(anchor, folderId) {
  const folder = getFolder(folderId);
  if (!folder) return;
  openPopover(anchor, `
    <button class="menu-item" data-act="rename-folder" data-id="${esc(folder.id)}">
      ${icon('pencil')}<span>Rename folder</span>
    </button>
    <button class="menu-item danger" data-act="delete-folder" data-id="${esc(folder.id)}">
      ${icon('trash')}<span>Delete folder</span>
    </button>
  `, { align: 'start' });
}

function renameFolder(folderId) {
  const folder = getFolder(folderId);
  if (!folder) return;
  openPrompt({
    title: 'Rename folder',
    value: folder.name,
    placeholder: 'Folder name',
    submitText: 'Save',
    validate: (name) => {
      if (state.data.folders.some((item) => item.id !== folder.id && item.name.toLowerCase() === name.toLowerCase())) {
        return 'A folder with that name already exists.';
      }
      return '';
    },
    onSubmit: (name) => {
      folder.name = name;
      persist();
      renderAll();
      showToast('Folder renamed.');
    },
  });
}

function deleteFolder(folderId) {
  const folder = getFolder(folderId);
  if (!folder) return;
  openConfirm({
    title: `Delete “${folder.name}”?`,
    desc: 'Notes inside this folder will be moved to Notes. They will not be deleted.',
    confirmText: 'Delete folder',
    danger: true,
    onConfirm: () => {
      state.data.notes.forEach((note) => {
        if (note.folderId === folder.id) note.folderId = null;
      });
      state.data.folders = state.data.folders.filter((item) => item.id !== folder.id);
      if (state.composer.folderId === folder.id) state.composer.folderId = null;
      if (state.view === 'folder' && state.folderId === folder.id) {
        state.view = 'notes';
        state.folderId = null;
      }
      persist();
      renderAll();
      showToast('Folder deleted. Its notes are safe in Notes.');
    },
  });
}

/* ============================================================
   Notes: actions
   ============================================================ */
function togglePin(noteId) {
  const note = getNote(noteId);
  if (!note) return;
  note.pinned = !note.pinned;
  note.updatedAt = Date.now();
  persist();
  renderAll();
  showToast(note.pinned ? 'Note pinned' : 'Note unpinned');
}

function toggleArchive(noteId) {
  const note = getNote(noteId);
  if (!note) return;
  note.archived = !note.archived;
  note.updatedAt = Date.now();
  persist();
  renderAll();
  showToast(note.archived ? 'Note archived' : 'Note moved back to Notes');
}

function moveNoteToTrash(note) {
  if (!note || note.trashed) return;
  const previousTrashed = note.trashed;
  const previousTrashedAt = note.trashedAt;

  note.trashed = true;
  note.trashedAt = Date.now();
  note.updatedAt = Date.now();
  persist();
  renderAll();

  showToast('Note moved to trash', 'Undo', () => {
    note.trashed = previousTrashed;
    note.trashedAt = previousTrashedAt;
    note.updatedAt = Date.now();
    persist();
    renderAll();
  });
}

function restoreNote(noteId) {
  const note = getNote(noteId);
  if (!note) return;
  note.trashed = false;
  note.trashedAt = null;
  note.updatedAt = Date.now();
  persist();
  renderAll();
  showToast('Note restored.');
}

function deleteNoteForever(noteId) {
  const note = getNote(noteId);
  if (!note) return;
  openConfirm({
    title: 'Delete this note forever?',
    desc: 'This cannot be undone.',
    confirmText: 'Delete forever',
    danger: true,
    onConfirm: () => {
      state.data.notes = state.data.notes.filter((item) => item.id !== note.id);
      if (state.editingNoteId === note.id) closeEditor();
      persist();
      renderAll();
      scheduleAttachmentCleanup(state.activeProfileId, 1000);
      showToast('Note deleted forever.');
    },
  });
}

function emptyTrash() {
  const count = state.data.notes.filter((note) => note.trashed).length;
  if (!count) return;
  openConfirm({
    title: 'Empty trash?',
    desc: `${plural(count, 'note', 'notes')} in trash will be deleted forever. This cannot be undone.`,
    confirmText: 'Empty trash',
    danger: true,
    onConfirm: () => {
      state.data.notes = state.data.notes.filter((note) => !note.trashed);
      persist();
      renderAll();
      scheduleAttachmentCleanup(state.activeProfileId, 1000);
      showToast('Trash emptied.');
    },
  });
}

function duplicateNote(noteId) {
  const source = getNote(noteId);
  if (!source) return;
  const now = Date.now();
  const copy = {
    ...source,
    id: uid(),
    pinned: false,
    archived: false,
    trashed: false,
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
    checklist: source.checklist.map((item) => ({ ...item, id: uid() })),
  };
  state.data.notes.unshift(copy);
  persist();
  renderAll();
  showToast('Note copied.');
}

function openNoteMenu(anchor, noteId) {
  const note = getNote(noteId);
  if (!note) return;

  if (note.trashed) {
    openPopover(anchor, `
      <button class="menu-item" data-act="restore-note" data-id="${esc(note.id)}">${icon('restore')}<span>Restore</span></button>
      <button class="menu-item danger" data-act="delete-forever" data-id="${esc(note.id)}">${icon('trash')}<span>Delete forever</span></button>
    `, { align: 'end' });
    return;
  }

  openPopover(anchor, `
    <button class="menu-item" data-act="duplicate-note" data-id="${esc(note.id)}">${icon('copy')}<span>Make a copy</span></button>
    <button class="menu-item" data-act="toggle-archive" data-id="${esc(note.id)}">
      ${icon(note.archived ? 'unarchive' : 'archive')}<span>${note.archived ? 'Unarchive' : 'Archive'}</span>
    </button>
    <div class="menu-divider"></div>
    <button class="menu-item danger" data-act="trash-note" data-id="${esc(note.id)}">${icon('trash')}<span>Delete note</span></button>
  `, { align: 'end' });
}

/* ============================================================
   Popovers
   ============================================================ */
function openPopover(anchor, html, options = {}) {
  closePopovers();
  const popover = document.createElement('div');
  popover.className = 'popover';
  popover.setAttribute('data-popover', '');
  popover.innerHTML = html;

  // Native dialogs live in the browser's top layer, so a popover opened from
  // the editor must be attached inside the dialog to appear above it.
  const host = $('dialog[open]') || document.body;
  host.appendChild(popover);

  popover.style.visibility = 'hidden';
  popover.style.left = '0px';
  popover.style.top = '0px';

  const rect = anchor.getBoundingClientRect();
  const width = popover.offsetWidth;
  const height = popover.offsetHeight;
  const margin = 8;
  const align = options.align === 'end' ? 'end' : 'start';

  let left = align === 'end' ? rect.right - width : rect.left;
  left = Math.min(Math.max(margin, left), window.innerWidth - width - margin);

  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - margin) {
    top = rect.top - height - 6;
    if (top < margin) top = Math.max(margin, window.innerHeight - height - margin);
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
  popover.style.visibility = '';

  state.openPopover = popover;
  return popover;
}

function closePopovers() {
  if (state.openPopover) {
    state.openPopover.remove();
    state.openPopover = null;
  }
  $$('[data-popover]').forEach((element) => element.remove());
}

function openPalette(anchor, target, noteId) {
  let current = 'default';
  if (target === 'composer') {
    current = state.composer.color;
  } else if (target === 'editor') {
    const note = getEditingNote();
    current = note ? note.color : 'default';
  } else {
    const note = getNote(noteId);
    current = note ? note.color : 'default';
  }

  openPopover(anchor, `
    <div class="palette">
      <div class="palette-label">Background</div>
      <div class="palette-grid">
        ${NOTE_COLORS.map((color) => `
          <button class="swatch ${color.id === current ? 'active' : ''}" type="button"
                  data-act="set-color" data-color="${color.id}" data-target="${target}" data-note="${esc(noteId || '')}"
                  style="background:${color.hex}" aria-label="${color.name}" title="${color.name}"></button>`).join('')}
      </div>
    </div>
  `);
}

function openFolderMenu(anchor, target, noteId) {
  let current = null;
  if (target === 'composer') {
    current = state.composer.folderId;
  } else if (target === 'editor') {
    const note = getEditingNote();
    current = note ? note.folderId : null;
  } else {
    const note = getNote(noteId);
    current = note ? note.folderId : null;
  }

  const folderButtons = state.data.folders.map((folder) => `
    <button class="menu-item" data-act="assign-folder" data-target="${target}" data-note="${esc(noteId || '')}" data-folder="${esc(folder.id)}">
      <span class="folder-dot" style="background:${folderColor(folder)}"></span>
      <span class="nav-label">${esc(folder.name)}</span>
      ${folder.id === current ? `<span class="check">${icon('check')}</span>` : ''}
    </button>`).join('');

  openPopover(anchor, `
    <div class="menu-label">Move to folder</div>
    <button class="menu-item" data-act="assign-folder" data-target="${target}" data-note="${esc(noteId || '')}" data-folder="">
      <span class="folder-dot" style="background:var(--text-faint)"></span>
      <span class="nav-label">No folder</span>
      ${!current ? `<span class="check">${icon('check')}</span>` : ''}
    </button>
    ${folderButtons}
    <div class="menu-divider"></div>
    <button class="menu-item" data-act="assign-new-folder" data-target="${target}" data-note="${esc(noteId || '')}">
      ${icon('folder-plus')}<span>New folder…</span>
    </button>
  `);
}

function assignFolder(target, noteId, folderId) {
  const folder = folderId ? getFolder(folderId) : null;
  const resolvedId = folder ? folder.id : null;

  if (target === 'composer') {
    state.composer.folderId = resolvedId;
    closePopovers();
    renderComposerChrome();
    showToast(folder ? `This note will be saved in “${folder.name}”.` : 'This note will not be in a folder.');
    return;
  }

  const note = target === 'editor' ? getEditingNote() : getNote(noteId);
  if (!note) return;
  note.folderId = resolvedId;
  note.updatedAt = Date.now();
  persist();
  closePopovers();

  if (target === 'editor') {
    renderEditorMeta();
  } else {
    renderAll();
  }
  showToast(folder ? `Moved to “${folder.name}”.` : 'Removed from folder.');
}

/* ============================================================
   Toast
   ============================================================ */
function showToast(message, actionLabel, actionHandler) {
  const toast = $('#toast');
  const action = $('#toast-action');
  $('#toast-msg').textContent = message;

  toastActionHandler = typeof actionHandler === 'function' ? actionHandler : null;
  if (actionLabel && toastActionHandler) {
    action.hidden = false;
    action.textContent = actionLabel;
  } else {
    action.hidden = true;
    action.textContent = '';
  }

  toast.hidden = false;
  requestAnimationFrame(() => toast.classList.add('show'));

  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(hideToast, actionLabel ? 5000 : 2600);
}

function hideToast() {
  const toast = $('#toast');
  clearTimeout(toastTimer);
  toast.classList.remove('show');
  const handler = toastActionHandler;
  toastActionHandler = null;
  window.setTimeout(() => {
    if (!toast.classList.contains('show')) toast.hidden = true;
  }, 220);
  return handler;
}

/* ============================================================
   Dialogs
   ============================================================ */
function openPrompt(options) {
  closePopovers();
  const dialog = $('#prompt-dialog');
  $('#prompt-title').textContent = options.title || 'Name';
  $('#prompt-desc').textContent = options.desc || '';
  $('#prompt-desc').hidden = !options.desc;

  const input = $('#prompt-input');
  input.value = options.value || '';
  input.placeholder = options.placeholder || '';
  input.classList.remove('invalid');
  $('#prompt-error').hidden = true;
  $('#prompt-error').textContent = '';
  $('#prompt-submit').textContent = options.submitText || 'Save';

  state.promptHandler = options.onSubmit || null;
  state.promptValidator = options.validate || null;

  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => {
    input.focus();
    input.select();
  }, 40);
}

function submitPrompt(event) {
  event.preventDefault();
  const input = $('#prompt-input');
  const value = input.value.trim();

  if (!value) {
    input.classList.add('invalid');
    $('#prompt-error').textContent = 'Please enter a name.';
    $('#prompt-error').hidden = false;
    input.focus();
    return;
  }

  if (state.promptValidator) {
    const message = state.promptValidator(value);
    if (message) {
      input.classList.add('invalid');
      $('#prompt-error').textContent = message;
      $('#prompt-error').hidden = false;
      input.focus();
      input.select();
      return;
    }
  }

  const handler = state.promptHandler;
  state.promptHandler = null;
  state.promptValidator = null;
  closePromptDialog();
  if (handler) handler(value);
}

function openConfirm(options) {
  closePopovers();
  const dialog = $('#confirm-dialog');
  $('#confirm-title').textContent = options.title || 'Are you sure?';
  $('#confirm-desc').textContent = options.desc || '';
  $('#confirm-desc').hidden = !options.desc;

  const submit = $('#confirm-submit');
  submit.textContent = options.confirmText || 'Confirm';
  submit.className = `btn btn-primary${options.danger ? ' danger' : ''}`;

  state.confirmHandler = options.onConfirm || null;
  if (!dialog.open) dialog.showModal();
}

function submitConfirm(event) {
  event.preventDefault();
  const handler = state.confirmHandler;
  state.confirmHandler = null;
  closeConfirmDialog();
  if (handler) handler();
}

/* ============================================================
   Images
   ============================================================ */
function pickImage(target) {
  state.imageTarget = target;
  const input = $('#image-input');
  input.value = '';
  input.click();
}

function loadImageElement(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not read image'));
    image.src = source;
  });
}

async function compressImage(file) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImageElement(objectUrl);
    const maxSize = 1400;
    const scale = Math.min(1, maxSize / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height));
    const width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
    const height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function handleImageInput(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;

  if (!file.type.startsWith('image/')) {
    showToast('Please choose an image file.');
    return;
  }
  if (file.size > 12 * 1024 * 1024) {
    showToast('That image is too large. Please choose one under 12 MB.');
    return;
  }

  const target = state.imageTarget;
  state.imageTarget = null;

  try {
    const dataUrl = await compressImage(file);

    if (target === 'composer') {
      if (!state.composer.open) return;
      state.composer.image = dataUrl;
      renderComposerChrome();
    } else if (target === 'editor') {
      const note = getEditingNote();
      if (!note || !$('#editor-dialog').open) return;
      note.image = dataUrl;
      note.updatedAt = Date.now();
      persist();
      renderEditorImage();
      renderEditorMeta();
    }
  } catch (error) {
    console.error(error);
    showToast('Could not add that image.');
  }
}

/* ============================================================
   Files, links and the attachment viewer
   ============================================================ */
function pickFiles(target) {
  state.fileTarget = target;
  const input = $('#file-input');
  input.value = '';
  input.click();
}

async function compressAttachmentImage(file) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImageElement(objectUrl);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const scale = Math.min(1, 1800 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
    if (!blob) throw new Error('Could not compress image');

    const thumbScale = Math.min(1, 160 / Math.max(canvas.width, canvas.height));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = Math.max(1, Math.round(canvas.width * thumbScale));
    thumbCanvas.height = Math.max(1, Math.round(canvas.height * thumbScale));
    const thumbContext = thumbCanvas.getContext('2d');
    if (!thumbContext) throw new Error('Canvas unavailable');
    thumbContext.fillStyle = '#ffffff';
    thumbContext.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
    thumbContext.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);

    return { blob, thumbnail: thumbCanvas.toDataURL('image/jpeg', 0.72) };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function readBlobAsBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error || new Error('Could not read file'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function uploadCloudFile(blob, fileId, label) {
  const chunkSize = 2.4 * 1024 * 1024;
  const totalChunks = Math.max(1, Math.ceil(blob.size / chunkSize));
  showToast(`Uploading ${label}…`);

  for (let index = 0; index < totalChunks; index += 1) {
    const slice = blob.slice(index * chunkSize, Math.min(blob.size, (index + 1) * chunkSize));
    const data = await readBlobAsBase64(slice);
    const response = await fetch('/api/files/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ fileId, index, totalChunks, data }),
    });

    if (response.status === 401) {
      handleCloudUnauthorized('Your session expired. Sign in again.');
      throw new Error('unauthorized');
    }
    if (!response.ok) throw new Error(`Upload failed with ${response.status}`);
    if (totalChunks > 1) showToast(`Uploading ${label}… ${index + 1}/${totalChunks}`);
  }

  return totalChunks;
}

async function downloadCloudFile(attachment, onProgress, isCancelled) {
  const totalChunks = Math.max(1, Math.min(12, Number(attachment.chunks) || 1));
  const parts = [];

  for (let index = 0; index < totalChunks; index += 1) {
    if (isCancelled && isCancelled()) throw new Error('cancelled');
    const response = await fetch(`/api/files/chunk?fileId=${encodeURIComponent(attachment.id)}&index=${index}`, {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (response.status === 401) {
      handleCloudUnauthorized('Your session expired. Sign in again.');
      throw new Error('unauthorized');
    }
    if (!response.ok) throw new Error(`Download failed with ${response.status}`);
    const payload = await response.json();
    parts.push(base64ToBytes(payload.data));
    if (onProgress) onProgress(index + 1, totalChunks);
  }

  return new Blob(parts, { type: attachment.mime || 'application/octet-stream' });
}

async function handleFileInput(event) {
  const files = Array.from(event.target.files || []);
  event.target.value = '';
  const target = state.fileTarget;
  state.fileTarget = null;
  if (!files.length || !state.activeProfileId) return;

  const cloud = state.cloud.authenticated && state.cloud.ready;
  const profileId = state.activeProfileId;
  const targetNoteId = target === 'editor' ? state.editingNoteId : null;
  if (target === 'composer' && !state.composer.open) return;
  if (target === 'editor' && !targetNoteId) return;

  let added = 0;
  const problems = [];

  for (const file of files) {
    const note = target === 'editor' ? getNote(targetNoteId) : null;
    const list = target === 'composer' ? state.composer.attachments : (note ? note.attachments : null);
    if (!list) break;
    if (list.length >= MAX_ATTACHMENTS_PER_NOTE) {
      problems.push(`A note can hold up to ${MAX_ATTACHMENTS_PER_NOTE} attachments.`);
      break;
    }
    if (!ALLOWED_ATTACHMENT_EXTENSIONS.test(file.name || '')) {
      problems.push(`${file.name || 'That file'} is not a supported file type.`);
      continue;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      problems.push(`${file.name} is larger than 25 MB.`);
      continue;
    }
    if (!file.size) {
      problems.push(`${file.name} is empty.`);
      continue;
    }

    let attachmentId = null;
    let localStored = false;
    let cloudTagged = false;

    try {
      let blob = file;
      let thumbnail = null;
      let mime = file.type || 'application/octet-stream';

      if (mime.startsWith('image/')) {
        const compressed = await compressAttachmentImage(file);
        blob = compressed.blob;
        thumbnail = compressed.thumbnail;
        mime = 'image/jpeg';
      }

      if (state.activeProfileId !== profileId) {
        problems.push('The profile changed before the file was saved.');
        break;
      }

      attachmentId = uid();
      let chunks = null;
      if (cloud) {
        state.cloud.uploadingIds.add(attachmentId);
        cloudTagged = true;
        chunks = await uploadCloudFile(blob, attachmentId, file.name || 'file');
      } else {
        await storeAttachmentFile(profileId, attachmentId, blob);
        localStored = true;
      }

      const attachment = {
        id: attachmentId,
        kind: 'file',
        name: file.name || 'Attachment',
        mime,
        size: blob.size,
        thumbnail,
        storage: cloud ? 'cloud' : 'local',
        createdAt: Date.now(),
      };
      if (cloud) attachment.chunks = chunks;

      if (target === 'composer') {
        if (!state.composer.open || state.activeProfileId !== profileId) {
          if (localStored) await deleteAttachmentFile(profileId, attachmentId);
          if (cloud) {
            state.cloud.uploadingIds.delete(attachmentId);
            scheduleCloudSync(400);
          }
          break;
        }
        state.composer.attachments.push(attachment);
        renderComposerAttachments();
      } else {
        const currentNote = state.editingNoteId === targetNoteId ? getNote(targetNoteId) : null;
        if (!currentNote) {
          if (localStored) await deleteAttachmentFile(profileId, attachmentId);
          if (cloud) {
            state.cloud.uploadingIds.delete(attachmentId);
            scheduleCloudSync(400);
          }
          break;
        }
        currentNote.attachments.push(attachment);
        currentNote.updatedAt = Date.now();
        persist();
        renderEditorAttachments();
        renderEditorMeta();
      }

      if (cloud) state.cloud.uploadingIds.delete(attachmentId);
      cloudTagged = false;
      added += 1;
    } catch (error) {
      console.error(error);
      if (attachmentId) {
        if (cloudTagged) {
          state.cloud.uploadingIds.delete(attachmentId);
          scheduleCloudSync(600);
        } else if (localStored) {
          deleteAttachmentFile(profileId, attachmentId);
        }
      }
      problems.push(`Could not attach ${file.name}.`);
    }
  }

  if (added && problems.length) {
    showToast(`${plural(added, 'file', 'files')} attached. ${problems[0]}`);
  } else if (added) {
    showToast(`${plural(added, 'file', 'files')} attached.`);
  } else if (problems.length) {
    showToast(problems[0]);
  }
}

function removeComposerAttachment(attachmentId) {
  const attachment = state.composer.attachments.find((item) => item.id === attachmentId);
  if (!attachment) return;
  state.composer.attachments = state.composer.attachments.filter((item) => item.id !== attachmentId);
  renderComposerAttachments();
  if (attachment.kind === 'file') {
    if (attachment.storage === 'cloud') {
      if (state.cloud.authenticated) scheduleCloudSync(700);
    } else {
      scheduleAttachmentCleanup(state.activeProfileId, 1200);
    }
  }
  showToast('Attachment removed.');
}

function removeEditorAttachment(attachmentId) {
  const note = getEditingNote();
  if (!note) return;
  const attachment = note.attachments.find((item) => item.id === attachmentId);
  if (!attachment) return;
  note.attachments = note.attachments.filter((item) => item.id !== attachmentId);
  note.updatedAt = Date.now();
  persist();
  renderEditorAttachments();
  renderEditorMeta();
  if (attachment.kind === 'file') {
    if (attachment.storage === 'cloud') {
      if (state.cloud.authenticated) scheduleCloudSync(700);
    } else {
      scheduleAttachmentCleanup(state.activeProfileId, 1200);
    }
  }
  showToast('Attachment removed.');
}

function openLinkDialog(target) {
  if (target === 'composer') {
    openComposer({ focus: false });
    if (!state.composer.open) return;
  } else {
    const note = getEditingNote();
    if (!note) return;
  }

  const current = target === 'composer' ? state.composer.attachments : getEditingNote().attachments;
  if (current.length >= MAX_ATTACHMENTS_PER_NOTE) {
    showToast(`A note can hold up to ${MAX_ATTACHMENTS_PER_NOTE} attachments.`);
    return;
  }

  state.linkTarget = target;
  $('#link-title').value = '';
  $('#link-url').value = '';
  $('#link-error').hidden = true;
  $('#link-error').textContent = '';
  $('#link-url').classList.remove('invalid');
  const dialog = $('#link-dialog');
  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => $('#link-title').focus(), 40);
}

function submitLink(event) {
  event.preventDefault();
  const title = $('#link-title').value.trim();
  const url = normalizeUrl($('#link-url').value);
  if (!url) {
    $('#link-url').classList.add('invalid');
    $('#link-error').textContent = 'Enter a valid http or https link.';
    $('#link-error').hidden = false;
    $('#link-url').focus();
    return;
  }

  const target = state.linkTarget;
  const attachment = {
    id: uid(),
    kind: 'link',
    title: title || linkDomain(url),
    url,
    thumbnail: youtubeThumbnail(url),
    createdAt: Date.now(),
  };

  closeLinkDialog();

  if (target === 'composer') {
    if (!state.composer.open) return;
    state.composer.attachments.push(attachment);
    renderComposerAttachments();
  } else {
    const note = getEditingNote();
    if (!note) return;
    note.attachments.push(attachment);
    note.updatedAt = Date.now();
    persist();
    renderEditorAttachments();
    renderEditorMeta();
  }
  showToast('Link added.');
}

function revokeViewerUrl() {
  if (state.viewerUrl) {
    URL.revokeObjectURL(state.viewerUrl);
    state.viewerUrl = null;
  }
}

function showViewerBlob(blob, attachment, info) {
  const url = URL.createObjectURL(blob);
  state.viewerUrl = url;
  const openLink = $('#viewer-open');
  openLink.href = url;
  openLink.hidden = false;
  $('#viewer-meta').textContent = `${info.label} · ${formatBytes(attachment.size)}`;
  const mime = blob.type || attachment.mime || '';
  const body = $('#viewer-body');

  if (info.type === 'image' || mime.startsWith('image/')) {
    body.innerHTML = `<img src="${esc(url)}" alt="${esc(attachment.name)}" />`;
  } else if (info.type === 'pdf' || mime === 'application/pdf') {
    body.innerHTML = `<iframe src="${esc(url)}" title="${esc(attachment.name)}"></iframe>`;
  } else {
    body.innerHTML = `
      <div class="viewer-empty">
        ${icon('file')}
        <h3>${esc(attachment.name)}</h3>
        <p>This file can't be previewed here. Open it in a new tab to view or download it.</p>
        <a class="text-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('download')}Open file</a>
      </div>`;
  }
}

async function openFileAttachment(attachmentId) {
  const profileId = state.activeProfileId;
  if (!profileId) return;
  const attachment = findAttachment(attachmentId);
  if (!attachment || attachment.kind !== 'file') return;

  const viewer = $('#viewer-dialog');
  const body = $('#viewer-body');
  const openLink = $('#viewer-open');
  const info = fileExtensionLabel(attachment.name, attachment.mime);
  const requestToken = ++state.viewerRequest;

  $('#viewer-name').textContent = attachment.name;
  $('#viewer-meta').textContent = `${info.label} · ${formatBytes(attachment.size)}`;
  openLink.hidden = true;
  openLink.removeAttribute('href');
  body.innerHTML = `<div class="viewer-empty">${icon('file')}<p>Opening file…</p></div>`;

  revokeViewerUrl();
  if (!viewer.open) viewer.showModal();

  try {
    let blob;
    if (attachment.storage === 'cloud') {
      if (!state.cloud.authenticated) {
        body.innerHTML = `<div class="viewer-empty">${icon('lock')}<h3>Sign in required</h3><p>Sign in to open files from your cloud drive.</p></div>`;
        return;
      }
      blob = await downloadCloudFile(attachment, (done, total) => {
        if (requestToken !== state.viewerRequest) return;
        $('#viewer-meta').textContent = `${info.label} · ${formatBytes(attachment.size)} · Downloading ${done}/${total}`;
      }, () => requestToken !== state.viewerRequest || !viewer.open);
    } else {
      blob = await getAttachmentFile(profileId, attachmentId);
    }

    if (requestToken !== state.viewerRequest || !viewer.open) return;
    if (!blob) {
      body.innerHTML = `<div class="viewer-empty">${icon('file')}<h3>File not available</h3><p>This attachment is no longer stored in this browser.</p></div>`;
      return;
    }

    showViewerBlob(blob, attachment, info);
  } catch (error) {
    if (error && (error.message === 'cancelled' || error.message === 'unauthorized')) return;
    if (requestToken !== state.viewerRequest) return;
    console.error(error);
    body.innerHTML = `<div class="viewer-empty">${icon('file')}<h3>Could not open file</h3><p>Try again, or re-attach the file.</p></div>`;
  }
}

function handleViewerClosed() {
  state.viewerRequest += 1;
  const url = state.viewerUrl;
  state.viewerUrl = null;
  $('#viewer-open').removeAttribute('href');
  $('#viewer-open').hidden = true;
  $('#viewer-body').innerHTML = '';
  if (url) {
    window.setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
  }
}

/* ============================================================
   Navigation and search
   ============================================================ */
function setView(view, folderId = null) {
  if (state.composer.open) closeComposer(true, false);

  state.view = view;
  state.folderId = view === 'folder' ? folderId : null;
  state.search = '';
  $('#search-input').value = '';
  updateSearchClear();
  closeSidebar();
  renderAll();
}

function updateSearchClear() {
  const input = $('#search-input');
  const button = $('#search-clear');
  if (!input || !button) return;
  button.hidden = !input.value;
}

function clearSearch() {
  $('#search-input').value = '';
  state.search = '';
  updateSearchClear();
  renderMain();
  renderSidebar();
}

function handleSearchInput() {
  const input = $('#search-input');
  state.search = input.value;
  updateSearchClear();
  if (state.composer.open) closeComposer(true, false);
  renderMain();
  renderSidebar();
}

function toggleSidebar() {
  const sidebar = $('#sidebar');
  const scrim = $('#sidebar-scrim');
  const isOpen = sidebar.classList.toggle('is-open');
  scrim.classList.toggle('is-open', isOpen);
}

function closeSidebar() {
  $('#sidebar').classList.remove('is-open');
  $('#sidebar-scrim').classList.remove('is-open');
}

/* ============================================================
   Export
   ============================================================ */
function exportProfile() {
  const profile = getActiveProfile();
  if (!profile) return;
  persist(true);
  closePopovers();

  const payload = {
    app: 'Keeply',
    version: 1,
    exportedAt: new Date().toISOString(),
    profile: { name: profile.name },
    folders: state.data.folders,
    notes: state.data.notes,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `keeply-${slug(profile.name)}-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Notes data downloaded. File attachments stay in this browser.');
  if (state.activeProfileId) renderAll();
}

async function handleImportInput(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) {
    showToast('That import file is too large.');
    return;
  }

  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || !Array.isArray(parsed.notes)) throw new Error('Not a Keeply export');

    const baseName = String((parsed.profile && parsed.profile.name) || parsed.name || 'Imported').trim() || 'Imported';
    const profiles = loadProfiles();
    let name = baseName;
    let suffix = 2;
    while (profiles.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
      name = `${baseName} ${suffix}`;
      suffix += 1;
    }

    const folders = Array.isArray(parsed.folders) ? parsed.folders.map(normalizeFolder) : [];
    const folderIds = new Set(folders.map((folder) => folder.id));
    let skippedFiles = 0;

    const notes = parsed.notes.map(normalizeNote).map((note) => {
      const attachments = (note.attachments || []).filter((attachment) => {
        if (attachment.kind === 'file') {
          skippedFiles += 1;
          return false;
        }
        return true;
      });
      return {
        ...note,
        folderId: note.folderId && folderIds.has(note.folderId) ? note.folderId : null,
        attachments,
      };
    });

    const profile = {
      id: uid(),
      name,
      colorIndex: profiles.length % AVATAR_COLORS.length,
      createdAt: Date.now(),
    };
    profiles.push(profile);
    state.profiles = profiles;
    saveProfiles();
    localStorage.setItem(STORAGE.data(profile.id), JSON.stringify({ notes, folders }));

    if (state.cloud.authenticated && state.cloud.ready) scheduleCloudSync(800);
    renderProfilePicker();
    showToast(`Imported “${name}” with ${plural(notes.length, 'note', 'notes')}${skippedFiles ? ` (${skippedFiles} file attachments skipped)` : ''}.`);
  } catch (error) {
    console.error(error);
    showToast('That file is not a valid Keeply export.');
  }
}

/* ============================================================
   Action dispatch
   ============================================================ */
function handleAction(action, element) {
  const id = element.dataset.id;

  switch (action) {
    /* theme & profiles */
    case 'toggle-theme':
      toggleTheme();
      break;
    case 'new-profile':
      openNewProfilePrompt();
      break;
    case 'open-profile':
      enterProfile(id);
      break;
    case 'profile-menu':
      if (id) openProfileTileMenu(element, id);
      else openAccountMenu(element);
      break;
    case 'rename-profile':
      renameProfile(id);
      break;
    case 'delete-profile':
      deleteProfile(id);
      break;
    case 'switch-profile':
      leaveProfile();
      break;
    case 'export-profile':
      exportProfile();
      break;
    case 'cloud-refresh':
      refreshCloudDrive(true);
      break;
    case 'cloud-logout':
      logoutCloud();
      break;
    case 'import-data':
      $('#import-input').click();
      break;

    /* navigation */
    case 'go-notes':
      setView('notes');
      break;
    case 'go-archive':
      setView('archive');
      break;
    case 'go-trash':
      setView('trash');
      break;
    case 'go-folder':
      setView('folder', id);
      break;
    case 'toggle-sidebar':
      toggleSidebar();
      break;
    case 'close-sidebar':
      closeSidebar();
      break;
    case 'clear-search':
      clearSearch();
      break;

    /* folders */
    case 'new-folder':
      openNewFolderPrompt();
      break;
    case 'folder-menu':
      openFolderTileMenu(element, id);
      break;
    case 'rename-folder':
      renameFolder(id);
      break;
    case 'delete-folder':
      deleteFolder(id);
      break;
    case 'assign-folder':
      assignFolder(element.dataset.target, element.dataset.note, element.dataset.folder || null);
      break;
    case 'assign-new-folder': {
      const target = element.dataset.target;
      const noteId = element.dataset.note;
      closePopovers();
      openNewFolderPrompt((folder) => {
        assignFolder(target, noteId, folder.id);
        renderAll();
      });
      break;
    }

    /* composer */
    case 'expand-composer':
      openComposer();
      break;
    case 'compose-list':
      openComposer({ mode: 'list', focus: 'item' });
      break;
    case 'compose-image':
      openComposer({ focus: false });
      pickImage('composer');
      break;
    case 'compose-attach':
      openComposer({ focus: false });
      pickFiles('composer');
      break;
    case 'compose-link':
      openLinkDialog('composer');
      break;
    case 'compose-remove-attachment':
      removeComposerAttachment(id);
      break;
    case 'compose-palette': {
      const wasOpen = state.composer.open;
      openComposer({ focus: false });
      const anchor = wasOpen ? element : $('#composer-expanded [data-act="compose-palette"]');
      openPalette(anchor, 'composer');
      break;
    }
    case 'compose-pin':
      toggleComposerPin();
      break;
    case 'compose-remove-image':
      state.composer.image = null;
      renderComposerChrome();
      break;
    case 'compose-list-toggle':
      toggleComposerList();
      break;
    case 'compose-folder':
      openComposer({ focus: false });
      openFolderMenu($('#compose-folder-btn'), 'composer');
      break;
    case 'close-composer':
      closeComposer(true);
      break;
    case 'composer-item-add':
      addComposerItem();
      break;
    case 'composer-item-toggle':
      toggleComposerItem(Number(element.dataset.index));
      break;
    case 'composer-item-remove':
      removeComposerItem(Number(element.dataset.index));
      break;

    /* notes */
    case 'open-note':
      openEditor(id);
      break;
    case 'toggle-pin':
      togglePin(id);
      break;
    case 'note-color':
      openPalette(element, 'note', id);
      break;
    case 'note-folder':
      openFolderMenu(element, 'note', id);
      break;
    case 'toggle-archive':
      toggleArchive(id);
      break;
    case 'note-more':
      openNoteMenu(element, id);
      break;
    case 'toggle-item':
      toggleChecklistItem(element.dataset.note, element.dataset.item, element);
      break;
    case 'set-color':
      setNoteColor(element.dataset.target, element.dataset.note, element.dataset.color);
      break;
    case 'trash-note': {
      const note = getNote(id);
      closePopovers();
      if (note) moveNoteToTrash(note);
      break;
    }
    case 'restore-note':
      restoreNote(id);
      break;
    case 'delete-forever':
      deleteNoteForever(id);
      break;
    case 'empty-trash':
      emptyTrash();
      break;
    case 'duplicate-note':
      closePopovers();
      duplicateNote(id);
      break;

    /* editor */
    case 'editor-pin':
      toggleEditorPin();
      break;
    case 'editor-palette':
      openPalette(element, 'editor');
      break;
    case 'editor-list-toggle':
      toggleEditorList();
      break;
    case 'editor-image':
      pickImage('editor');
      break;
    case 'editor-attach':
      pickFiles('editor');
      break;
    case 'editor-link':
      openLinkDialog('editor');
      break;
    case 'editor-remove-attachment':
      removeEditorAttachment(id);
      break;
    case 'open-file':
      openFileAttachment(id);
      break;
    case 'open-link':
      closePopovers();
      break;
    case 'viewer-close':
      closeViewer();
      break;
    case 'editor-remove-image': {
      const note = getEditingNote();
      if (!note) break;
      note.image = null;
      note.updatedAt = Date.now();
      persist();
      renderEditorImage();
      renderEditorMeta();
      break;
    }
    case 'editor-folder':
      openFolderMenu(element, 'editor');
      break;
    case 'editor-archive':
      toggleEditorArchive();
      break;
    case 'editor-delete':
      deleteEditingNote();
      break;
    case 'editor-close':
      closeEditor();
      break;
    case 'editor-item-add':
      addEditorItem();
      break;
    case 'editor-item-toggle':
      toggleEditorItem(Number(element.dataset.index));
      break;
    case 'editor-item-remove':
      removeEditorItem(Number(element.dataset.index));
      break;

    /* dialogs */
    case 'prompt-cancel':
      closePromptDialog();
      break;
    case 'confirm-cancel':
      closeConfirmDialog();
      break;
    case 'link-cancel':
      closeLinkDialog();
      break;

    default:
      break;
  }
}

function setNoteColor(target, noteId, colorId) {
  if (!NOTE_COLORS.some((color) => color.id === colorId)) return;

  if (target === 'composer') {
    state.composer.color = colorId;
    $('#composer').dataset.color = colorId;
  } else {
    const note = target === 'editor' ? getEditingNote() : getNote(noteId);
    if (!note) return;
    note.color = colorId;
    note.updatedAt = Date.now();
    persist();
    if (target === 'editor') {
      $('#editor-card').dataset.color = colorId;
      renderEditorMeta();
    } else {
      renderAll();
    }
  }

  closePopovers();
}

function toggleChecklistItem(noteId, itemId, button) {
  const note = getNote(noteId);
  if (!note) return;
  const item = note.checklist.find((entry) => entry.id === itemId);
  if (!item) return;
  item.done = !item.done;
  note.updatedAt = Date.now();
  persist();

  if (button) {
    const row = button.closest('.list-item');
    if (row) row.classList.toggle('done', item.done);
    button.setAttribute('aria-checked', String(item.done));
    button.innerHTML = item.done ? icon('check') : '';
  }
}

/* ============================================================
   Profile maintenance
   ============================================================ */
function renameProfile(profileId) {
  const profile = state.profiles.find((item) => item.id === profileId);
  if (!profile) return;
  openPrompt({
    title: 'Rename profile',
    value: profile.name,
    placeholder: 'Profile name',
    submitText: 'Save',
    validate: (name) => {
      if (state.profiles.some((item) => item.id !== profile.id && item.name.toLowerCase() === name.toLowerCase())) {
        return 'A profile with that name already exists.';
      }
      return '';
    },
    onSubmit: (name) => {
      profile.name = name;
      saveProfiles();
      renderProfilePicker();
      showToast('Profile renamed.');
    },
  });
}

function deleteProfile(profileId) {
  const profile = state.profiles.find((item) => item.id === profileId);
  if (!profile) return;
  openConfirm({
    title: `Delete “${profile.name}”?`,
    desc: 'This removes the profile and all of its notes and folders from this browser. This cannot be undone.',
    confirmText: 'Delete profile',
    danger: true,
    onConfirm: () => {
      state.profiles = state.profiles.filter((item) => item.id !== profile.id);
      saveProfiles();
      try {
        localStorage.removeItem(STORAGE.data(profile.id));
        if (localStorage.getItem(STORAGE.lastProfile) === profile.id) {
          localStorage.removeItem(STORAGE.lastProfile);
        }
      } catch (error) {
        console.error(error);
      }
      state.activeProfileId = null;
      renderProfilePicker();
      deleteProfileAttachmentFiles(profile.id);
      showToast('Profile deleted.');
    },
  });
}

/* ============================================================
   Events
   ============================================================ */
function bindEvents() {
  /* Single delegated click handler. If the composer is open and the click is
     outside it, commit the note before running the click's action, then render
     afterwards if no menu or dialog is left open. This keeps the clicked
     element alive for the action. */
  document.addEventListener('click', (event) => {
    const actionElement = event.target.closest('[data-act]');
    const insideComposer = Boolean(event.target.closest('#composer'));
    const insideOverlay = Boolean(event.target.closest('[data-popover]')) || Boolean(event.target.closest('dialog'));
    const shouldCloseComposer = state.composer.open && !insideComposer && !insideOverlay;

    if (shouldCloseComposer) closeComposer(true, false);

    if (actionElement) {
      const allowDefault = actionElement.tagName === 'A' && actionElement.dataset.act === 'open-link';
      if (!allowDefault) event.preventDefault();
      handleAction(actionElement.dataset.act, actionElement, event);
    }

    if (shouldCloseComposer && !state.openPopover && !document.querySelector('dialog[open]')) {
      renderAll();
    }
  });

  /* Close floating menus when pressing somewhere else. */
  document.addEventListener('pointerdown', (event) => {
    if (!state.openPopover) return;
    if (event.target.closest('[data-popover]')) return;
    closePopovers();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (state.openPopover) {
        closePopovers();
        return;
      }
      const openDialogs = Array.from(document.querySelectorAll('dialog[open]'));
      if (openDialogs.length) {
        event.preventDefault();
        closeDialogById(openDialogs[openDialogs.length - 1].id);
        return;
      }
      if (state.composer.open) {
        closeComposer(true);
        return;
      }
    }

    const target = event.target;
    if ((event.key === 'Enter' || event.key === ' ') && target instanceof Element) {
      if (target.matches('.note[data-act="open-note"], .folder-item[data-act], .composer-collapsed[data-act]')) {
        event.preventDefault();
        target.click();
      }
    }
  });

  window.addEventListener('resize', closePopovers);
  window.addEventListener('scroll', closePopovers, true);

  let notesRelayoutTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(notesRelayoutTimer);
    notesRelayoutTimer = window.setTimeout(() => {
      if (state.activeProfileId) renderMain();
    }, 140);
  });

  /* Search */
  $('#search-input').addEventListener('input', handleSearchInput);

  /* Composer fields */
  $('#composer-title').addEventListener('input', (event) => {
    state.composer.title = event.target.value;
  });

  $('#composer-body').addEventListener('input', (event) => {
    state.composer.body = event.target.value;
    autoGrow(event.target);
  });

  const composerList = $('#composer-list');
  composerList.addEventListener('input', (event) => {
    if (!event.target.matches('.item-input')) return;
    const index = Number(event.target.dataset.index);
    if (state.composer.items[index]) state.composer.items[index].text = event.target.value;
  });

  composerList.addEventListener('keydown', (event) => {
    if (!event.target.matches('.item-input')) return;
    const index = Number(event.target.dataset.index);

    if (event.key === 'Enter') {
      event.preventDefault();
      const item = state.composer.items[index];
      if (!item || !item.text.trim()) return;
      state.composer.items.splice(index + 1, 0, { id: uid(), text: '', done: false });
      renderComposerChecklist();
      focusChecklistInput('#composer-list', index + 1);
    } else if (event.key === 'Backspace' && !event.target.value && state.composer.items.length > 1) {
      event.preventDefault();
      state.composer.items.splice(index, 1);
      renderComposerChecklist();
      focusChecklistInput('#composer-list', Math.max(0, index - 1));
    }
  });

  /* Editor fields */
  $('#editor-title').addEventListener('input', (event) => {
    updateEditingNote({ title: event.target.value });
    renderEditorMeta();
  });

  $('#editor-body').addEventListener('input', (event) => {
    updateEditingNote({ body: event.target.value });
    autoGrow(event.target);
    renderEditorMeta();
  });

  const editorList = $('#editor-checklist');
  editorList.addEventListener('input', (event) => {
    if (!event.target.matches('.item-input')) return;
    const note = getEditingNote();
    if (!note) return;
    const index = Number(event.target.dataset.index);
    if (note.checklist[index]) {
      note.checklist[index].text = event.target.value;
      note.updatedAt = Date.now();
      persist();
    }
  });

  editorList.addEventListener('keydown', (event) => {
    if (!event.target.matches('.item-input')) return;
    const note = getEditingNote();
    if (!note) return;
    const index = Number(event.target.dataset.index);

    if (event.key === 'Enter') {
      event.preventDefault();
      const item = note.checklist[index];
      if (!item || !item.text.trim()) return;
      note.checklist.splice(index + 1, 0, { id: uid(), text: '', done: false });
      note.updatedAt = Date.now();
      persist();
      renderEditorChecklist();
      focusChecklistInput('#editor-checklist', index + 1);
    } else if (event.key === 'Backspace' && !event.target.value && note.checklist.length > 1) {
      event.preventDefault();
      note.checklist.splice(index, 1);
      note.updatedAt = Date.now();
      persist();
      renderEditorChecklist();
      focusChecklistInput('#editor-checklist', Math.max(0, index - 1));
    }
  });

  /* Dialogs */
  $('#prompt-form').addEventListener('submit', submitPrompt);
  $('#confirm-form').addEventListener('submit', submitConfirm);

  $('#prompt-input').addEventListener('input', () => {
    $('#prompt-input').classList.remove('invalid');
    $('#prompt-error').hidden = true;
  });

  $$('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialogById(dialog.id);
    });
  });

  /* Images and files */
  $('#image-input').addEventListener('change', handleImageInput);
  $('#file-input').addEventListener('change', handleFileInput);

  /* Link dialog */
  $('#link-form').addEventListener('submit', submitLink);
  $('#link-url').addEventListener('input', () => {
    $('#link-url').classList.remove('invalid');
    $('#link-error').hidden = true;
  });

  /* Cloud login and sync */
  $('#cloud-login-form').addEventListener('submit', submitCloudLogin);
  $('#cloud-password').addEventListener('input', () => {
    const error = $('#cloud-login-error');
    if (error) error.hidden = true;
  });
  $('#import-input').addEventListener('change', handleImportInput);
  window.addEventListener('focus', maybeRefreshCloud);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') maybeRefreshCloud();
  });

  /* Toast action */
  $('#toast-action').addEventListener('click', () => {
    const handler = hideToast();
    if (handler) handler();
  });
}

/* ============================================================
   Go
   ============================================================ */
init();
