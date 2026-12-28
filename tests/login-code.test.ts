import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, describe, it } from 'node:test';
import express from 'express';
import { useTestDatabase } from './database.ts';

const TOKEN = 'EAAtesttoken1234567890';
process.env['ADMIN_TOKEN_SECRET'] = 'test-secret';
const pg = await useTestDatabase();
const { loginCodeRoutes } = await import('../src/routes/login-code.ts');
const { sameOrigin } = await import('../src/middleware/same-origin.ts');
const { requireAuth, requireAdmin, createCustomerSessionToken } = await import('../src/middleware/auth.ts');
const { hashCode, newCode, loginChannel } = await import('../src/lib/login-code.ts');
const { whatsappSettings } = await import('../src/lib/whatsapp.ts');
const { ipKey } = await import('../src/lib/rate-limiter.ts');

const PHONE = '9876543210';
const MINUTE = 60_000;
const START = Date.now();

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: Record<string, any>;
}

let now = START;
let sent: Sent[] = [];
let metaAnswer: () => Response | Promise<Response>;
let base = '';
let close = () => {};

const accepted = () => Response.json({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.1' }] });
const lastCode = (): string => sent[sent.length - 1].body['template'].components[0].parameters[0].text;
const otherCode = (code: string) => (code === '111111' ? '222222' : '111111');

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text), cookie: res.headers.get('set-cookie') ?? '' };
}
const send = (phone = PHONE, ip = '203.0.113.1') => post('/api/auth/otp/send', { phone }, { 'X-Forwarded-For': ip });
const verify = (otp: string, phone = PHONE) => post('/api/auth/otp/verify', { phone, otp });

function configure() {
  process.env['WHATSAPP_ACCESS_TOKEN'] = TOKEN;
  process.env['WHATSAPP_PHONE_NUMBER_ID'] = '1234567890';
  process.env['WHATSAPP_OTP_TEMPLATE'] = 'login_code';
}

beforeEach(async () => {
  close();
  for (const name of Object.keys(process.env)) if (name.startsWith('WHATSAPP_')) delete process.env[name];
  delete process.env['APP_TEST_MODE'];
  delete process.env['NODE_ENV'];
  delete process.env['APP_URL'];
  configure();
  await pg.exec('DELETE FROM phone_otps; DELETE FROM otp_deliveries; DELETE FROM users;');
  now = START;
  sent = [];
  metaAnswer = accepted;
  const fetcher = (async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return metaAnswer();
  }) as unknown as typeof fetch;

  const app = express();
  app.set('trust proxy', 1);
  app.use('/api', sameOrigin);
  app.use(express.json());
  app.use(loginCodeRoutes({ now: () => now, fetcher }));
  app.get('/api/me', requireAuth, (req, res) => {
    res.json({ ctx: (req as unknown as { authCtx: unknown }).authCtx });
  });
  app.get('/api/admin/whatsapp-login', requireAdmin, (_req, res) => {
    res.json({ ok: true });
  });
  app.post('/api/webhooks/test', (_req, res) => {
    res.json({ ok: true });
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => {
    server.closeAllConnections();
    server.close();
  };
});
after(async () => {
  close();
  await pg.close();
});

describe('code and hash', () => {
  it('makes 6 digits', () => {
    for (let i = 0; i < 500; i++) assert.match(newCode(), /^\d{6}$/);
  });

  it('ties the hash to the phone, the salt and the code', () => {
    const hash = hashCode('+919876543210', 'salt', '123456');
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.equal(hash, hashCode('+919876543210', 'salt', '123456'));
    assert.notEqual(hash, hashCode('+919876543211', 'salt', '123456'));
    assert.notEqual(hash, hashCode('+919876543210', 'other', '123456'));
    assert.notEqual(hash, hashCode('+919876543210', 'salt', '123457'));
  });

  it('stores only the hash', async () => {
    await send();
    const { rows } = await pg.query<{ otp_hash: string; otp_salt: string }>('SELECT * FROM phone_otps');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].otp_hash, hashCode(`+91${PHONE}`, rows[0].otp_salt, lastCode()));
    assert.ok(!Object.values(rows[0]).includes(lastCode()));
  });
});

describe('message to Meta', () => {
  it('has the shape of an authentication template with a copy code button', async () => {
    assert.equal((await send()).status, 200);
    const parameters = [{ type: 'text', text: lastCode() }];
    assert.equal(sent[0].url, 'https://graph.facebook.com/v26.0/1234567890/messages');
    assert.equal(sent[0].headers['Authorization'], `Bearer ${TOKEN}`);
    assert.deepEqual(sent[0].body, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'template',
      template: {
        name: 'login_code',
        language: { code: 'en' },
        components: [
          { type: 'body', parameters },
          { type: 'button', sub_type: 'url', index: '0', parameters },
        ],
      },
    });
  });

  it('uses the language and version from the settings', async () => {
    process.env['WHATSAPP_LANGUAGE'] = 'en_US';
    process.env['WHATSAPP_API_VERSION'] = 'v25.0';
    await send();
    assert.match(sent[0].url, /\/v25\.0\//);
    assert.equal(sent[0].body['template'].language.code, 'en_US');
  });

  it("logs Meta's reason without the token, number or code, and leaves no usable code", async () => {
    metaAnswer = () =>
      Response.json(
        {
          error: {
            message: `(#131026) Message undeliverable for 919876543210 with ${lastCode()}`,
            code: 131026,
            error_data: { details: `Malformed access token ${TOKEN}` },
          },
        },
        { status: 400 },
      );
    const res = await send();
    assert.equal(res.status, 502);
    assert.ok(!res.text.includes('131026'));
    const { rows } = await pg.query<Record<string, string>>('SELECT * FROM otp_deliveries');
    assert.equal(rows[0]['status'], 'failed');
    assert.equal(rows[0]['phone_masked'], '+91 ******3210');
    assert.match(rows[0]['reason'], /\(#131026\) Message undeliverable/);
    const row = JSON.stringify(rows[0]);
    for (const secret of [TOKEN, PHONE, lastCode()]) assert.ok(!row.includes(secret));
    assert.equal((await verify(lastCode())).status, 400);
  });

  it('reports a network failure as failed', async () => {
    metaAnswer = () => Promise.reject(new TypeError('fetch failed'));
    assert.equal((await send()).status, 502);
    const { rows } = await pg.query<{ reason: string }>('SELECT reason FROM otp_deliveries');
    assert.equal(rows[0].reason, 'Could not reach graph.facebook.com');
  });

  it('keeps the earlier code working when a resend fails', async () => {
    await send();
    const first = lastCode();
    now += MINUTE;
    metaAnswer = () => Response.json({}, { status: 500 });
    assert.equal((await send()).status, 502);
    assert.equal((await verify(first)).status, 200);
  });
});

describe('checking a code', () => {
  it('works once, and not together with a second request', async () => {
    await send();
    const results = await Promise.all([verify(lastCode()), verify(lastCode())]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
    assert.equal((await verify(lastCode())).status, 400);
  });

  it('expires after 5 minutes', async () => {
    await send();
    now += 5 * MINUTE;
    const res = await verify(lastCode());
    assert.equal(res.status, 400);
    assert.match(res.json.error, /expired/);
  });

  it('still works just before 5 minutes', async () => {
    await send();
    now += 5 * MINUTE - 1;
    assert.equal((await verify(lastCode())).status, 200);
  });

  it('stops after 5 wrong tries, even with the right code', async () => {
    await send();
    const code = lastCode();
    const wrong = await Promise.all(Array.from({ length: 5 }, () => verify(otherCode(code))));
    assert.ok(wrong.every((r) => r.status === 400));
    const res = await verify(code);
    assert.equal(res.status, 400);
    assert.match(res.json.error, /Too many wrong tries/);
  });

  it('accepts the right code after 4 wrong tries', async () => {
    await send();
    for (let i = 0; i < 4; i++) await verify(otherCode(lastCode()));
    assert.equal((await verify(lastCode())).status, 200);
  });

  it('refuses the old code after a new one was sent', async () => {
    await send();
    const first = lastCode();
    now += MINUTE;
    await send();
    if (first !== lastCode()) assert.equal((await verify(first)).status, 400);
    assert.equal((await verify(lastCode())).status, 200);
  });

  it('refuses a code that was sent to another number', async () => {
    await send();
    assert.equal((await verify(lastCode(), '9876543211')).status, 400);
  });

  it('has no fixed code', async () => {
    await send();
    for (const code of ['000000', '123456', '999999'].filter((c) => c !== lastCode())) {
      assert.equal((await verify(code)).status, 400);
    }
  });
});

describe('rate limits', () => {
  it('allows 3 sends per number in 10 minutes', async () => {
    for (let i = 0; i < 3; i++) {
      assert.equal((await send(PHONE, `203.0.113.${i}`)).status, 200);
      now += MINUTE;
    }
    assert.equal((await send(PHONE, '203.0.113.9')).status, 429);
    assert.equal(sent.length, 3);
    now = START + 10 * MINUTE;
    assert.equal((await send(PHONE, '203.0.113.9')).status, 200);
  });

  it('allows 10 sends per IP address in an hour', async () => {
    for (let i = 0; i < 10; i++) assert.equal((await send(`987654321${i}`)).status, 200);
    assert.equal((await send('9876500000')).status, 429);
    assert.equal((await send('9876500000', '198.51.100.7')).status, 200);
    now += 60 * MINUTE;
    assert.equal((await send('9876500001')).status, 200);
  });

  it('allows 10 verify tries per number in 10 minutes, across codes', async () => {
    await send();
    for (let i = 0; i < 5; i++) await verify(otherCode(lastCode()));
    now += MINUTE;
    await send();
    for (let i = 0; i < 4; i++) await verify(otherCode(lastCode()));
    assert.equal((await verify(otherCode(lastCode()))).status, 400);
    assert.equal((await verify(lastCode())).status, 429);
    now += 10 * MINUTE;
    assert.equal((await verify(lastCode())).status, 400); // allowed again, but expired by now
  });

  it('waits 30 seconds before a resend, also for parallel requests', async () => {
    const results = await Promise.all([send(), send(), send()]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 429, 429]);
    now += 30_000;
    assert.equal((await send()).status, 200);
  });

  it('counts an IPv6 line as one visitor', () => {
    assert.equal(ipKey('2001:db8:1:2:aaaa::1'), ipKey('2001:db8:1:2:bbbb::2'));
    assert.notEqual(ipKey('2001:db8:1:2::1'), ipKey('2001:db8:1:3::1'));
    assert.equal(ipKey('::ffff:203.0.113.1'), '203.0.113.1');
  });
});

describe('codes and secrets stay out of answers', () => {
  it('returns neither the code nor the login', async () => {
    const asked = await send();
    const wrong = await verify(otherCode(lastCode()));
    const right = await verify(lastCode());
    for (const res of [asked, wrong, right]) {
      assert.ok(!res.text.includes(lastCode()));
      assert.ok(!res.text.includes('mcz_usr_'));
      assert.ok(!res.text.includes(TOKEN));
    }
  });

  it('shows the state of the settings, not their values', () => {
    process.env['WHATSAPP_PHONE_NUMBER_ID'] = '+91 98765 43210';
    const text = JSON.stringify(whatsappSettings());
    for (const value of [TOKEN, '98765', 'login_code']) assert.ok(!text.includes(value));
    assert.equal(loginChannel(), 'off');
  });
});

describe('without WhatsApp settings', () => {
  beforeEach(() => {
    delete process.env['WHATSAPP_ACCESS_TOKEN'];
  });

  it('says that nothing was sent', async () => {
    const res = await send();
    assert.equal(res.status, 503);
    assert.match(res.json.error, /not set up/);
    assert.equal(sent.length, 0);
  });

  it('never prints codes in production, even in test mode', async () => {
    process.env['APP_TEST_MODE'] = 'true';
    process.env['NODE_ENV'] = 'production';
    assert.equal(loginChannel(), 'off');
    assert.equal((await send()).status, 503);
  });

  it('prints the code in the server window in test mode, and only there', async (t) => {
    process.env['APP_TEST_MODE'] = 'true';
    const log = t.mock.method(console, 'log', () => {});
    const res = await send();
    const code = String(log.mock.calls[0].arguments[0]).match(/: (\d{6}) /)![1];
    assert.equal(res.json.channel, 'console');
    assert.ok(!res.text.includes(code));
    assert.equal((await verify(code)).status, 200);
  });
});

describe('login cookie', () => {
  const login = async () => {
    await send();
    return verify(lastCode());
  };

  it('is httpOnly, Secure and SameSite, and signs in one customer', async () => {
    const first = await login();
    assert.match(first.cookie, /^__Host-ifc_session=[^;]+;/);
    for (const flag of [/HttpOnly/, /Secure/, /SameSite=Strict/, /Path=\//]) assert.match(first.cookie, flag);
    assert.equal(first.json.isNewUser, true);
    const cookie = first.cookie.split(';')[0];
    const me = await fetch(`${base}/api/me`, { headers: { Cookie: `theme=dark; ${cookie}` } });
    assert.equal((await me.json()).ctx.phone, `+91${PHONE}`);

    now += MINUTE;
    const second = await login();
    assert.equal(second.json.isNewUser, false);
    assert.equal(second.json.user.id, first.json.user.id);
  });

  it('is needed: the same token in a header or a changed cookie opens nothing', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { json } = await login();
    const token = createCustomerSessionToken(json.user.id, `+91${PHONE}`);
    assert.equal((await fetch(`${base}/api/me`, { headers: { Authorization: `Bearer ${token}` } })).status, 401);
    assert.equal((await fetch(`${base}/api/me`, { headers: { Cookie: `__Host-ifc_session=${token}x` } })).status, 401);
    assert.equal((await fetch(`${base}/api/me`)).status, 401);
  });

  it('does not open the admin panel for a customer', async () => {
    const { cookie } = await login();
    const res = await fetch(`${base}/api/admin/whatsapp-login`, { headers: { Cookie: cookie.split(';')[0] } });
    assert.equal(res.status, 403);
  });

  it('is removed on sign out', async () => {
    const res = await post('/api/auth/logout', {});
    assert.match(res.cookie, /^__Host-ifc_session=;.*Expires=Thu, 01 Jan 1970/);
  });
});

describe('same origin', () => {
  it('refuses changes from another site', async () => {
    for (const origin of ['https://evil.example', 'null']) {
      const res = await post('/api/auth/otp/send', { phone: PHONE }, { Origin: origin });
      assert.equal(res.status, 403);
    }
    assert.equal(sent.length, 0);
  });

  it('refuses a cookie without an Origin, and accepts the public address and webhooks', async () => {
    const plain = (headers: Record<string, string>, path = '/api/auth/logout') => fetch(base + path, { method: 'POST', headers });
    assert.equal((await plain({ Cookie: '__Host-ifc_session=x' })).status, 403);
    process.env['APP_URL'] = 'https://shop.example/';
    assert.equal((await plain({ Origin: 'https://shop.example' })).status, 200);
    assert.equal((await plain({ Origin: 'https://evil.example' }, '/api/webhooks/test')).status, 200);
  });
});
