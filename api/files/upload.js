'use strict';

const { isAuthenticated, configured } = require('../../lib/auth');
const { putChunk } = require('../../lib/blob');
const { sendJson, readJson, sameOrigin } = require('../../lib/http');

const FILE_ID = /^[a-z0-9][a-z0-9_-]{5,79}$/i;
const MAX_CHUNK_BYTES = 2_700_000;
const MAX_CHUNKS = 12;

module.exports = async (req, res) => {
  if (!configured()) {
    sendJson(res, 503, { error: 'cloud_not_configured' });
    return;
  }
  if (!isAuthenticated(req)) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  if (!sameOrigin(req)) {
    sendJson(res, 403, { error: 'forbidden' });
    return;
  }

  let body;
  try {
    body = await readJson(req, 4_200_000);
  } catch (error) {
    if (error && error.message === 'too_large') sendJson(res, 413, { error: 'chunk_too_large' });
    else sendJson(res, 400, { error: 'invalid_json' });
    return;
  }

  const fileId = typeof body.fileId === 'string' ? body.fileId : '';
  const totalChunks = Number(body.totalChunks);
  const index = Number(body.index);

  if (!FILE_ID.test(fileId)
    || !Number.isInteger(totalChunks)
    || totalChunks < 1
    || totalChunks > MAX_CHUNKS
    || !Number.isInteger(index)
    || index < 0
    || index >= totalChunks
    || typeof body.data !== 'string') {
    sendJson(res, 400, { error: 'invalid_chunk' });
    return;
  }

  let buffer;
  try {
    buffer = Buffer.from(body.data, 'base64');
  } catch (error) {
    sendJson(res, 400, { error: 'invalid_data' });
    return;
  }

  if (!buffer.length || buffer.length > MAX_CHUNK_BYTES) {
    sendJson(res, 413, { error: 'chunk_too_large' });
    return;
  }

  try {
    await putChunk(fileId, index, buffer);
    sendJson(res, 200, { ok: true, index, size: buffer.length });
  } catch (error) {
    console.error('Could not upload chunk', error);
    sendJson(res, 500, { error: 'chunk_upload_failed' });
  }
};
