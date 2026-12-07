'use strict';

const { clearSession } = require('../lib/auth');
const { sendJson, sameOrigin } = require('../lib/http');

module.exports = (req, res) => {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  if (!sameOrigin(req)) {
    sendJson(res, 403, { error: 'forbidden' });
    return;
  }
  clearSession(req, res);
  sendJson(res, 200, { ok: true });
};
