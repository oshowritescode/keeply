'use strict';

const { put, get, list, del } = require('@vercel/blob');

const DRIVE_PATH = 'keeply/drive.json';
const FILE_ROOT = 'keeply/files';

async function readDrive() {
  try {
    const result = await get(DRIVE_PATH, { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const text = await new Response(result.stream).text();
    return JSON.parse(text);
  } catch (error) {
    if (error && (error.name === 'BlobNotFoundError' || error.statusCode === 404)) return null;
    throw error;
  }
}

async function writeDrive(drive) {
  const body = JSON.stringify(drive);
  return put(DRIVE_PATH, body, {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/json',
    cacheControlMaxAge: 60,
  });
}

function chunkPath(fileId, index) {
  return `${FILE_ROOT}/${fileId}/${String(index).padStart(3, '0')}.bin`;
}

async function putChunk(fileId, index, buffer) {
  return put(chunkPath(fileId, index), buffer, {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/octet-stream',
    cacheControlMaxAge: 60,
  });
}

async function readChunk(fileId, index) {
  try {
    const result = await get(chunkPath(fileId, index), { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  } catch (error) {
    if (error && (error.name === 'BlobNotFoundError' || error.statusCode === 404)) return null;
    throw error;
  }
}

async function deleteFileChunks(fileId) {
  let cursor;
  do {
    const page = await list({ prefix: `${FILE_ROOT}/${fileId}/`, cursor, limit: 1000 });
    const urls = (page.blobs || []).map((blob) => blob.url);
    if (urls.length) await del(urls);
    cursor = page.cursor;
    if (!page.hasMore) break;
  } while (cursor);
}

async function deleteFiles(fileIds) {
  await Promise.all(fileIds.map((fileId) => deleteFileChunks(fileId)));
}

async function cleanupOrphanFiles(referencedIds) {
  const prefix = `${FILE_ROOT}/`;
  const orphans = [];
  let cursor;

  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    (page.blobs || []).forEach((blob) => {
      if (!blob.pathname || !blob.pathname.startsWith(prefix)) return;
      const rest = blob.pathname.slice(prefix.length);
      const fileId = rest.split('/')[0];
      if (fileId && !referencedIds.has(fileId)) orphans.push(blob.url);
    });
    cursor = page.cursor;
    if (!page.hasMore) break;
  } while (cursor);

  for (let index = 0; index < orphans.length; index += 50) {
    await del(orphans.slice(index, index + 50));
  }

  return orphans.length;
}

module.exports = {
  readDrive,
  writeDrive,
  putChunk,
  readChunk,
  deleteFileChunks,
  deleteFiles,
  cleanupOrphanFiles,
};
