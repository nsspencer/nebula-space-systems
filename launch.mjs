import { spawn } from 'node:child_process';
import { start } from './server.mjs';

let url;
try {
  ({ url } = await start({ host: '127.0.0.1', port: 4173 }));
} catch (error) {
  if (error.code !== 'EADDRINUSE') throw error;
  const existing = await fetch('http://127.0.0.1:4173/api/config').then(response => response.json()).catch(() => null);
  if (!existing?.observer) throw error;
  url = 'http://127.0.0.1:4173';
}

spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, detached: true, stdio: 'ignore' })
  .on('error', () => console.log(`Open ${url} in your browser.`)).unref();
