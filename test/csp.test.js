const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

function connectSrc(html) {
  const match = html.match(/http-equiv="Content-Security-Policy"[^>]*content="([^"]+)"/i)
    || html.match(/content="([^"]+)"[^>]*http-equiv="Content-Security-Policy"/i);
  assert.ok(match, 'index.html is missing a Content-Security-Policy meta tag');
  const csp = match[1];
  const part = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('connect-src'));
  assert.ok(part, 'CSP is missing connect-src');
  return part;
}

test('page CSP allows WebSocket connections to a speech server', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const src = connectSrc(html);
  // Scheme sources so a user-configured host:port (LAN or hosted) is not blocked
  // in the packaged Electron renderer. http://127.0.0.1:* is not enough: it does
  // not permit ws:// or wss://, which is how Test connection talks to the server.
  assert.match(src, /(?:^|\s)ws:(?:\s|$)/);
  assert.match(src, /(?:^|\s)wss:(?:\s|$)/);
});
