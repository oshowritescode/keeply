'use strict';

const { isAuthenticated, configured } = require('../lib/auth');
const { readDrive, writeDrive, cleanupOrphanFiles } = require('../lib/blob');
const { sendJson, readJson, sameOrigin } = require('../lib/http');

const MAX_DRIVE_BYTES = 4_200_000;
const FILE_ID = /^[a-z0-9][a-z0-9_-]{5,79}$/i;

function unauthorized(res) {
  sendJson(res, 401, { error: 'unauthorized' });
}

module.exports = async (req, res) => {
  if (!configured()) {
    sendJson(res, 503, { error: 'cloud_not_configured' });
    return;
  }
  if (!isAuthenticated(req)) {
    unauthorized(res);
    return;
  }

  if (req.method === 'GET') {
    try {
      const drive = await readDrive();
      sendJson(res, 200, drive || { version: 1, profiles: [], data: {}, updatedAt: 0 });
    } catch (error) {
      console.error('Could not read cloud drive', error);
      sendJson(res, 500, { error: 'drive_read_failed' });
    }
    return;
  }

  if (req.method === 'PUT') {
    if (!sameOrigin(req)) {
      sendJson(res, 403, { error: 'forbidden' });
      return;
    }

    let body;
    try {
      body = await readJson(req, MAX_DRIVE_BYTES);
    } catch (error) {
      if (error && error.message === 'too_large') {
        sendJson(res, 413, { error: 'drive_too_large' });
      } else {
        sendJson(res, 400, { error: 'invalid_json' });
      }
      return;
    }

    if (!body || !Array.isArray(body.profiles) || body.profiles.length > 100 || !body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
      sendJson(res, 400, { error: 'invalid_drive' });
      return;
    }

    for (const profile of body.profiles) {
      if (!profile || typeof profile.id !== 'string' || typeof profile.name !== 'string') {
        sendJson(res, 400, { error: 'invalid_profile' });
        return;
      }
    }

    const drive = {
      version: 1,
      updatedAt: Date.now(),
      profiles: body.profiles,
      data: body.data,
    };

    if (Buffer.byteLength(JSON.stringify(drive)) > MAX_DRIVE_BYTES) {
      sendJson(res, 413, { error: 'drive_too_large' });
      return;
    }

    const pendingFileIds = Array.isArray(body.pendingFileIds)
      ? body.pendingFileIds.filter((id) => typeof id === 'string' && FILE_ID.test(id)).slice(0, 100)
      : [];
    const referenced = new Set(pendingFileIds);
    Object.values(drive.data).forEach((profileData) => {
      const notes = profileData && Array.isArray(profileData.notes) ? profileData.notes : [];
      notes.forEach((note) => {
        (note.attachments || []).forEach((attachment) => {
          if (attachment && attachment.kind === 'file' && attachment.storage === 'cloud' && typeof attachment.id === 'string') {
            referenced.add(attachment.id);
          }
        });
      });
    });

    try {
      await writeDrive(drive);
    } catch (error) {
      console.error('Could not save cloud drive', error);
      sendJson(res, 500, { error: 'drive_write_failed' });
      return;
    }

    try {
      await cleanupOrphanFiles(referenced);
    } catch (error) {
      console.error('Could not clean up orphaned files', error);
    }

    sendJson(res, 200, { ok: true, updatedAt: drive.updatedAt });
    return;
  }

  sendJson(res, 405, { error: 'method_not_allowed' });
};
