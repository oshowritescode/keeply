'use strict';

const { isAuthenticated, configured } = require('../../lib/auth');
const { readChunk } = require('../../lib/blob');
const { sendJson } = require('../../lib/http');

const FILE_ID = /^[a-z0-9][a-z0-9_-]{5,79}$/i;

module.exports = async (req, res) => {
  if (!configured()) {
    sendJson(res, 503, { error: 'cloud_not_configured' });
    return;
  }
  if (!isAuthenticated(req)) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'method_not_allowed' });
    return;
  }

  let url;
  try {
    url = new URL(req.url, 'https://keeply.local');
  } catch (error) {
    sendJson(res, 400, { error: 'invalid_request' });
    return;
  }

  const fileId = url.searchParams.get('fileId') || '';
  const index = Number(url.searchParams.get('index'));

  if (!FILE_ID.test(fileId) || !Number.isInteger(index) || index < 0 || index > 20) {
    sendJson(res, 400, { error: 'invalid_chunk' });
    return;
  }

  try {
    const buffer = await readChunk(fileId, index);
    if (!buffer) {
      sendJson(res, 404, { error: 'chunk_not_found' });
      return;
    }
    sendJson(res, 200, { data: buffer.toString('base64'), size: buffer.length });
  } catch (error) {
    console.error('Could not read chunk', error);
    sendJson(res, 500, { error: 'chunk_read_failed' });
  }
};
