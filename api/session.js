'use strict';

const { configured, isAuthenticated } = require('../lib/auth');
const { sendJson } = require('../lib/http');

module.exports = (req, res) => {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  sendJson(res, 200, {
    cloud: true,
    configured: configured(),
    authenticated: isAuthenticated(req),
  });
};
