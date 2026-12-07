'use strict';

const crypto = require('crypto');

const COOKIE_NAME = 'keeply_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;

function passwordValue() {
  return process.env.KEEPLY_PASSWORD || '';
}

function secretValue() {
  return process.env.KEEPLY_SESSION_SECRET || '';
}

function blobConfigured() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

function configured() {
  return Boolean(passwordValue() && secretValue() && blobConfigured());
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  header.split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index === -1) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  });
  return cookies;
}

function signature(expiresAt) {
  return crypto.createHmac('sha256', secretValue()).update(String(expiresAt)).digest('base64url');
}

function isAuthenticated(req) {
  if (!configured()) return false;
  const raw = parseCookies(req)[COOKIE_NAME];
  if (!raw) return false;
  const parts = raw.split('.');
  if (parts.length !== 2) return false;
  const expiresAt = Number(parts[0]);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
  const expected = signature(expiresAt);
  const received = parts[1];
  try {
    return crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));
  } catch (error) {
    return false;
  }
}

function passwordMatches(input) {
  if (!configured()) return false;
  const given = crypto.createHash('sha256').update(String(input || '')).digest();
  const expected = crypto.createHash('sha256').update(passwordValue()).digest();
  return crypto.timingSafeEqual(given, expected);
}

function secureCookie(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return proto === 'https' || Boolean(process.env.VERCEL);
}

function setSession(req, res) {
  const expiresAt = Date.now() + SESSION_SECONDS * 1000;
  const cookie = `${COOKIE_NAME}=${expiresAt}.${signature(expiresAt)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secureCookie(req) ? '; Secure' : ''}`;
  res.setHeader('Set-Cookie', cookie);
}

function clearSession(req, res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookie(req) ? '; Secure' : ''}`);
}

module.exports = {
  configured,
  isAuthenticated,
  passwordMatches,
  setSession,
  clearSession,
  COOKIE_NAME,
};
