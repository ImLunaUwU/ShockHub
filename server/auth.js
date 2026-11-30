// Token checks for the speech server.
const crypto = require('crypto');

function headerToken(req) {
  const header = req?.headers?.authorization || req?.headers?.Authorization || '';
  const bearer = String(header).match(/^Bearer\s+(.+)$/i);
  return bearer ? bearer[1].trim() : '';
}

function queryToken(req) {
  try {
    const host = req?.headers?.host || 'localhost';
    return new URL(req.url || '/', `http://${host}`).searchParams.get('token') || '';
  } catch {
    return '';
  }
}

function tokenFromRequest(req, helloToken) {
  return headerToken(req) || queryToken(req) || String(helloToken || '');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function tokenAllowed(provided, tokens) {
  const list = Array.isArray(tokens) ? tokens.filter(Boolean) : [];
  if (!list.length) return true;
  if (!provided) return false;
  return list.some((t) => {
    try { return safeEqual(provided, t); } catch { return provided === t; }
  });
}

module.exports = { tokenFromRequest, tokenAllowed, headerToken, queryToken };
