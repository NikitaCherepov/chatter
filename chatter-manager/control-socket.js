'use strict';
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

// Local admin access comes exclusively from ownership of the Unix socket.
// Never infer it from an HTTP header, host name or loopback address.
function allowsControl(method, pathname) {
  if (method === 'GET') return ['/api/ctl/status', '/api/ctl/logs', '/api/ctl/operation',
    '/api/server-update', '/api/restart/prepare'].includes(pathname);
  return method === 'POST' && (['/api/server-update', '/api/restart/prepare'].includes(pathname) ||
    /^\/api\/services\/(backend|telegram-bot|webapp-notes|voice)\/(start|stop|restart)$/.test(pathname));
}

function listenControlSocket(directory, handler) {
  const runtime = path.join(directory, 'run');
  fs.mkdirSync(runtime, { recursive: true, mode: 0o700 });
  fs.chmodSync(runtime, 0o700);
  const file = path.join(runtime, 'chatterctl.sock');
  const server = http.createServer((req, res) => handler(req, res, true));
  const report = error => console.error('[manager] local control socket unavailable:', error.message);
  let retried = false;
  server.on('listening', () => {
    try { fs.chmodSync(file, 0o600); }
    catch (error) { report(error); server.close(); }
  });
  server.on('error', error => {
    if (error.code !== 'EADDRINUSE' || retried) return report(error);
    retried = true;
    // A previous manager might have been killed before it could unlink its socket.
    const probe = net.connect(file, () => { probe.end(); report(error); });
    probe.on('error', cause => {
      if (cause.code !== 'ECONNREFUSED') return report(cause);
      try {
        if (!fs.lstatSync(file).isSocket()) return report(error);
        fs.unlinkSync(file);
        server.listen(file);
      } catch (failure) { report(failure); }
    });
  });
  server.listen(file);
  return server;
}

module.exports = { allowsControl, listenControlSocket };
