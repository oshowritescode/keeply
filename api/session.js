'use strict';

const { sendJson } = require('../lib/http');

module.exports = (req, res) => {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  const configured = Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
  sendJson(res, 200, {
    cloud: true,
    configured,
    open: true,
  });
};
