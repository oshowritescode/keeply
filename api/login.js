'use strict';

const { configured, passwordMatches, setSession } = require('../lib/auth');
const { sendJson, readJson, sameOrigin, clientIp, delay } = require('../lib/http');

const attempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 10;

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  if (!configured()) {
    sendJson(res, 503, { error: 'cloud_not_configured' });
    return;
  }
  if (!sameOrigin(req)) {
    sendJson(res, 403, { error: 'forbidden' });
    return;
  }

  const ip = clientIp(req);
  const now = Date.now();
  const record = attempts.get(ip) || { count: 0, startedAt: now };
  if (now - record.startedAt > WINDOW_MS) {
    record.count = 0;
    record.startedAt = now;
  }
  if (record.count >= MAX_ATTEMPTS) {
    sendJson(res, 429, { error: 'too_many_attempts' });
    return;
  }

  let body;
  try {
    body = await readJson(req, 8 * 1024);
  } catch (error) {
    sendJson(res, 400, { error: 'invalid_request' });
    return;
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!passwordMatches(password)) {
    record.count += 1;
    attempts.set(ip, record);
    await delay(500);
    sendJson(res, 401, { error: 'invalid_password' });
    return;
  }

  attempts.delete(ip);
  setSession(req, res);
  sendJson(res, 200, { ok: true });
};
