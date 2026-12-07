'use strict';

const { isAuthenticated, configured } = require('../../lib/auth');
const { deleteFiles } = require('../../lib/blob');
const { sendJson, readJson, sameOrigin } = require('../../lib/http');

const FILE_ID = /^[a-z0-9][a-z0-9_-]{5,79}$/i;
const MAX_FILES = 20;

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
    body = await readJson(req, 32 * 1024);
  } catch (error) {
    sendJson(res, 400, { error: 'invalid_request' });
    return;
  }

  if (!Array.isArray(body.ids) || body.ids.length > MAX_FILES) {
    sendJson(res, 400, { error: 'invalid_ids' });
    return;
  }

  const ids = Array.from(new Set(body.ids.filter((id) => typeof id === 'string' && FILE_ID.test(id))));
  try {
    await deleteFiles(ids);
    sendJson(res, 200, { ok: true, deleted: ids.length });
  } catch (error) {
    console.error('Could not delete files', error);
    sendJson(res, 500, { error: 'delete_failed' });
  }
};
