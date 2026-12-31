import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it } from 'node:test';
import express from 'express';
import { simulationAllowed } from '../src/lib/gateways.ts';
import { isTestMode } from '../src/lib/runtime.ts';
import { liveSiteProblems } from '../src/lib/startup-check.ts';
import { PasscodeGuard, rateLimit } from '../src/middleware/rate-limit.ts';
import { apiNotFound, handleError, noStore, securityHeaders } from '../src/middleware/security.ts';
import { csvCell, plainCell } from '../src/utils/csv.ts';

let base = '';
let close = () => {};

before(async () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(securityHeaders(true));
  app.use('/api/account', noStore);
  app.use(express.json({ limit: '1kb' }));
  app.post('/api/limited/:id', rateLimit(3, 60_000), (_req, res) => void res.json({ ok: true }));
  app.get('/api/account/me', (_req, res) => void res.json({ ok: true }));
  app.get('/api/broken', () => {
    throw new Error('secret detail');
  });
  app.use('/api', apiNotFound);
  app.use(handleError);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => {
    server.closeAllConnections();
    server.close();
  };
});
after(() => close());

const post = (path: string, body = '{}', ip = '1.1.1.1') =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body });

describe('rate limit', () => {
  it('counts every spelling of one address together, and each visitor alone', async () => {
    const paths = ['/api/limited/1', '/api/limited/2/', '/API/LIMITED/3', '/api/Limited/4'];
    const statuses = [];
    for (const p of paths) statuses.push((await post(p)).status);
    assert.deepEqual(statuses, [200, 200, 200, 429]);
    assert.equal((await post('/api/limited/1', '{}', '2.2.2.2')).status, 200);
  });
});

describe('admin passcode', () => {
  it('locks a visitor after 10 wrong tries, for 15 minutes', () => {
    let now = 0;
    const guard = new PasscodeGuard(() => now);
    for (let i = 0; i < 10; i++) {
      assert.equal(guard.isLocked('1.1.1.1'), false);
      assert.equal(guard.attempt('1.1.1.1'), 0);
    }
    assert.equal(guard.isLocked('1.1.1.1'), true);
    assert.equal(guard.attempt('1.1.1.1'), 15);
    assert.equal(guard.attempt('2.2.2.2'), 0);
    now = 15 * 60_000 + 1;
    assert.equal(guard.attempt('1.1.1.1'), 0);
  });

  it('starts again after the right passcode', () => {
    const guard = new PasscodeGuard(() => 0);
    for (let i = 0; i < 30; i++) {
      assert.equal(guard.attempt('1.1.1.1'), 0);
      guard.succeeded('1.1.1.1');
    }
  });

  it('stops guessing from many addresses', () => {
    const guard = new PasscodeGuard(() => 0);
    for (let i = 0; i < 100; i++) assert.equal(guard.attempt(`10.0.0.${i}`), 0);
    assert.ok(guard.attempt('10.0.1.1') > 0);
  });
});

describe('answers', () => {
  it('carry the security headers', async () => {
    const res = await fetch(`${base}/api/account/me`, { headers: { 'X-Forwarded-Proto': 'https' } });
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.ok(res.headers.get('strict-transport-security'));
    const scripts = res.headers.get('content-security-policy')!.split('; ').find((d) => d.startsWith('script-src'));
    assert.ok(scripts && !scripts.includes('unsafe'));
  });

  it('show no server details when something goes wrong', async () => {
    for (const [res, status] of [
      [await post('/api/x', '{bad'), 400],
      [await post('/api/x', JSON.stringify({ a: 'x'.repeat(2000) })), 413],
      [await fetch(`${base}/api/broken`), 500],
      [await fetch(`${base}/api/nothing`), 404],
    ] as const) {
      const text = await res.text();
      assert.equal(res.status, status);
      assert.ok(JSON.parse(text).error);
      assert.doesNotMatch(text, /node_modules|secret detail|SyntaxError|<html/);
    }
  });
});

describe('live site', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('never simulates payments, even when APP_TEST_MODE was left on', () => {
    process.env['APP_TEST_MODE'] = 'true';
    assert.equal(isTestMode(), true);
    process.env['NODE_ENV'] = 'production';
    assert.equal(isTestMode(), false);
    assert.equal(simulationAllowed(), false);
  });

  it('names weak settings, but not their values', () => {
    assert.deepEqual(liveSiteProblems(), []);
    Object.assign(process.env, { NODE_ENV: 'production', ADMIN_PASSCODE: 'abc123', ADMIN_TOKEN_SECRET: 'short-one' });
    const text = liveSiteProblems().join('\n');
    assert.match(text, /ADMIN_PASSCODE/);
    assert.match(text, /ADMIN_TOKEN_SECRET/);
    assert.doesNotMatch(text, /abc123|short-one/);
    Object.assign(process.env, {
      ADMIN_PASSCODE: 'a-long-passcode',
      ADMIN_TOKEN_SECRET: 'x'.repeat(32),
      ADMIN_EMAIL: 'owner@example.com',
      APP_URL: 'https://example.com',
    });
    assert.deepEqual(liveSiteProblems(), []);
  });
});

describe('CSV export', () => {
  it('turns formulas into text, and the import turns them back', () => {
    for (const text of ['=HYPERLINK("http://x")', '+1', '-1', '@A1', '\t=1']) {
      assert.ok(csvCell(text).startsWith(`"'`));
      assert.equal(plainCell(`'${text}`), text);
    }
    assert.equal(csvCell('Mixer 5" pipe'), '"Mixer 5"" pipe"');
    assert.equal(plainCell("'quoted' name"), "'quoted' name");
  });
});
