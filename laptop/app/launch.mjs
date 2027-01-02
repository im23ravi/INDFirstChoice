import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkKeys, loadKeys } from './keys.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const isFree = (port) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });

const openBrowser = (link) => {
  if (process.platform === 'win32' && !process.env.DEMO_NO_BROWSER) {
    spawn('cmd', ['/c', 'start', '', link], { detached: true, stdio: 'ignore' }).unref();
  }
};

// Two copies must never open the same data folder, so stop if the app already answers on one of its ports.
for (let p = 3000; p < 3020; p++) {
  if (await isFree(p)) continue;
  try {
    const res = await fetch(`http://127.0.0.1:${p}/api/bootstrap`, { signal: AbortSignal.timeout(3000) });
    const body = await res.json();
    if (Array.isArray(body.products) && body.settings) {
      console.log(`\n  App pehle se chal raha hai: http://localhost:${p}`);
      console.log('  Naya version chalane ke liye app ki purani window band karke dobara kholein.\n');
      openBrowser(`http://localhost:${p}`);
      await new Promise((r) => setTimeout(r, 1500));
      process.exit(0);
    }
  } catch {}
}

let port = 3000;
while (port < 3020 && !(await isFree(port))) port++;
process.env.PORT = String(port);
// Not production, so that a login code can be printed in this window while WhatsApp has no keys
process.env.NODE_ENV = 'development';
process.env.SERVE_BUILT_SITE = 'true';
process.env.APP_TEST_MODE = 'true';
const keyFile = path.join(here, '..', 'session.key');
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'));
process.env.ADMIN_TOKEN_SECRET = fs.readFileSync(keyFile, 'utf8').trim();
const keyNotes = loadKeys(path.join(here, '..'), path.join(here, 'keys-template.txt'));
const url = `http://localhost:${port}`;

console.log('\n  Machinzo app chalu ho raha hai, kripya 10-20 second rukiye...\n');
await import(pathToFileURL(path.join(here, 'server', 'server.mjs')).href);

for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(`http://127.0.0.1:${port}/api/bootstrap`)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 1000));
}
console.log(`\n  App chal raha hai:  ${url}`);
console.log(`  Admin panel:        ${url}/admin`);
for (const line of [...keyNotes, ...(await checkKeys())]) console.log(`  ${line}`);
console.log('\n  Yeh window khuli rakhein. App band karne ke liye ise band kar dein.\n');
openBrowser(url);
