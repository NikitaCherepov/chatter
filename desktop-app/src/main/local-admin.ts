import { app } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

// Only the pre-rendered entry and Next's public assets. No HTTP listener,
// server bundle, session cookies or administrative API on this origin.
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
export async function adminAsset(request: Request) {
  const { host, pathname } = new URL(request.url);
  const file = pathname === '/' || /^\/users\/\d+\/?$/.test(pathname) ? 'index.html' : pathname.slice(1);
  const type = types[path.extname(file)];
  if (host !== 'panel' || request.method !== 'GET' || !type || file.includes('..')
      || !/^(?:index\.html|favicon\.ico|boosty\.svg|_next\/static\/[\w./-]+)$/.test(file)) {
    return new Response(null, { status: 404 });
  }
  try {
    const bytes = await readFile(path.join(app.getAppPath(), 'dist', 'admin', file));
    return new Response(bytes, { headers: {
      'Content-Type': type, 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'",
    } });
  } catch { return new Response(null, { status: 404 }); }
}
