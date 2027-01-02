// Reads the owner's own keys from keys.txt, next to the start file. Values are never printed.
import fs from 'node:fs';
import path from 'node:path';

const WHATSAPP_NEEDED = ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_OTP_TEMPLATE'];
const NAMES = [
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'DELHIVERY_API_TOKEN',
  'DELHIVERY_PICKUP_NAME',
  'PHONEPE_ENV',
  'PHONEPE_CLIENT_ID',
  'PHONEPE_CLIENT_SECRET',
  'PHONEPE_CLIENT_VERSION',
  ...WHATSAPP_NEEDED,
  'WHATSAPP_LANGUAGE',
  'WHATSAPP_API_VERSION',
];

function readText(file) {
  const raw = fs.readFileSync(file);
  // Notepad can save as UTF-16
  return (raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf8')).replace(/^\uFEFF/, '');
}

/** A keys.txt from an older version gets the newer sections at its end. What is already in it stays as it is. */
function addNewSections(file, template) {
  for (const [title, prefix] of [['PhonePe', 'PHONEPE_'], ['WhatsApp', 'WHATSAPP_']]) {
    if (new RegExp(`^\\s*${prefix}`, 'm').test(readText(file))) continue;
    const section = readText(template)
      .split(/(?=^# (?:PhonePe|WhatsApp)\b(?=[^:\r\n]*\r?$))/m)
      .find((part) => part.startsWith(`# ${title}`));
    const raw = fs.readFileSync(file);
    const utf16 = raw[0] === 0xff && raw[1] === 0xfe;
    fs.appendFileSync(file, Buffer.from(`\r\n\r\n${section.trimEnd()}\r\n`, utf16 ? 'utf16le' : 'utf8'));
  }
}

export function loadKeys(root, template) {
  const file = path.join(root, 'keys.txt');
  if (!fs.existsSync(file)) fs.copyFileSync(template, file);
  try {
    addNewSections(file, template);
  } catch {
    // The file is read-only or locked; the app still starts with the keys that are there
  }
  for (const name of NAMES) delete process.env[name];
  for (const line of readText(file).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*[=:]\s*(.*?)\s*$/);
    if (!m || !NAMES.includes(m[1])) continue;
    const value = m[2].replace(/^["'](.*)["']$/, '$1').trim();
    if (value) process.env[m[1]] = value;
  }

  const notes = [];
  const id = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (id || secret) {
    const problem = !id
      ? 'Key ID khali hai'
      : !secret
        ? 'Key Secret khali hai'
        : !/^rzp_(test|live)_\w+$/.test(id)
          ? 'Key ID galat lag rahi hai (rzp_test_ ya rzp_live_ se shuru honi chahiye)'
          : '';
    if (problem) {
      delete process.env.RAZORPAY_KEY_ID;
      delete process.env.RAZORPAY_KEY_SECRET;
      notes.push(`Razorpay: ${problem}. Razorpay abhi nahi chalega.`);
    }
  }
  // Real money only when the owner writes "live"; the server treats an empty value as live
  if (/^live$/i.test(process.env.PHONEPE_ENV || '')) delete process.env.PHONEPE_ENV;
  else process.env.PHONEPE_ENV = 'sandbox';
  if (Boolean(process.env.PHONEPE_CLIENT_ID) !== Boolean(process.env.PHONEPE_CLIENT_SECRET)) {
    notes.push(`PhonePe: Client ${process.env.PHONEPE_CLIENT_ID ? 'Secret' : 'ID'} khali hai. PhonePe abhi nahi chalega.`);
    delete process.env.PHONEPE_CLIENT_ID;
    delete process.env.PHONEPE_CLIENT_SECRET;
  }
  if (process.env.DELHIVERY_API_TOKEN && !process.env.DELHIVERY_PICKUP_NAME) {
    notes.push('Delhivery: pickup name khali hai. Booking ke liye woh zaroori hai.');
  }
  const filled = WHATSAPP_NEEDED.filter((name) => process.env[name]);
  if (filled.length > 0 && filled.length < WHATSAPP_NEEDED.length) {
    notes.push(`WhatsApp: ${WHATSAPP_NEEDED.filter((name) => !process.env[name]).join(', ')} khali hai. Login code abhi isi window mein aayega.`);
  }
  return notes;
}

async function status(url, authorization, body) {
  try {
    const headers = authorization ? { authorization } : {};
    return (await fetch(url, { method: body ? 'POST' : 'GET', headers, body, signal: AbortSignal.timeout(8000) })).status;
  } catch {
    return 0;
  }
}

const verdict = (code) =>
  code === 200
    ? 'key sahi hai'
    : code === 401 || code === 403
      ? 'KEY GALAT HAI, keys.txt dobara dekhein'
      : 'key check nahi ho payi (internet dekhein)';

/** Read-only calls that tell whether the keys are accepted. */
export async function checkKeys() {
  const lines = [];
  const id = process.env.RAZORPAY_KEY_ID;
  if (id) {
    const auth = `Basic ${Buffer.from(`${id}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64')}`;
    const mode = id.startsWith('rzp_live_') ? 'LIVE, ASLI PAISA KATEGA' : 'test mode, asli paisa nahi katega';
    lines.push(`Razorpay (${mode}): ${verdict(await status('https://api.razorpay.com/v1/payments?count=1', auth))}`);
  } else {
    lines.push('Razorpay: key nahi daali');
  }
  if (process.env.PHONEPE_CLIENT_ID) {
    const sandbox = process.env.PHONEPE_ENV === 'sandbox';
    const code = await status(
      sandbox
        ? 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token'
        : 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token',
      '',
      new URLSearchParams({
        client_id: process.env.PHONEPE_CLIENT_ID,
        client_version: process.env.PHONEPE_CLIENT_VERSION || '1',
        client_secret: process.env.PHONEPE_CLIENT_SECRET,
        grant_type: 'client_credentials',
      }),
    );
    const mode = sandbox ? 'test mode, asli paisa nahi katega' : 'LIVE, ASLI PAISA KATEGA';
    lines.push(`PhonePe (${mode}): ${verdict(code >= 400 && code < 500 && code !== 429 ? 401 : code)}`);
  } else {
    lines.push('PhonePe: key nahi daali');
  }
  if (process.env.DELHIVERY_API_TOKEN) {
    const code = await status(
      'https://track.delhivery.com/c/api/pin-codes/json/?filter_codes=208022',
      `Token ${process.env.DELHIVERY_API_TOKEN}`,
    );
    lines.push(`Delhivery: ${verdict(code)}`);
  } else {
    lines.push('Delhivery: token nahi daala');
  }
  if (WHATSAPP_NEEDED.every((name) => process.env[name])) {
    const url = `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || 'v26.0'}/${encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID)}?fields=id`;
    const code = await status(url, `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`);
    lines.push(`WhatsApp login: ${verdict(code === 400 || code === 404 ? 401 : code)}`);
  } else {
    lines.push('WhatsApp login: keys nahi hain, isliye login code isi window mein aayega');
  }
  if (!id && !process.env.PHONEPE_CLIENT_ID) lines.push('Payment: koi key nahi hai, isliye nakli test payment chalega');
  return lines;
}
