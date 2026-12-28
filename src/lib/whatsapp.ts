import { maskPhone } from './phone.ts';

/*
 * Login codes through Meta's WhatsApp Cloud API, with an approved Authentication template that has a "Copy code" button.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/copy-code-button-authentication-templates/
 */

// Released 29 July 2026. Meta keeps a version working for about two years: https://developers.facebook.com/docs/graph-api/changelog/versions
const DEFAULT_API_VERSION = 'v26.0';
const DEFAULT_LANGUAGE = 'en';
const TIMEOUT_MS = 10_000;

const read = (name: string) => (process.env[name] || '').trim();

const SETTINGS: Array<{ name: string; fallback?: string; valid?: RegExp; hint?: string }> = [
  { name: 'WHATSAPP_ACCESS_TOKEN', valid: /^\S+$/, hint: 'must not contain spaces' },
  { name: 'WHATSAPP_PHONE_NUMBER_ID', valid: /^\d+$/, hint: 'must be the "Phone number ID" from Meta, digits only' },
  { name: 'WHATSAPP_OTP_TEMPLATE', valid: /^[a-z0-9_]+$/, hint: 'must be the template name: small letters, digits and _' },
  { name: 'WHATSAPP_LANGUAGE', fallback: DEFAULT_LANGUAGE, valid: /^[a-z]{2,3}(_[A-Za-z]+)?$/, hint: 'must be a code such as en or en_US' },
  { name: 'WHATSAPP_API_VERSION', fallback: DEFAULT_API_VERSION, valid: /^v\d+\.\d+$/, hint: `must look like ${DEFAULT_API_VERSION}` },
];

export interface WhatsAppSettingStatus {
  name: string;
  isSet: boolean;
  hasDefault: boolean;
  /** What is wrong with the value. Never the value itself. */
  problem: string;
}

export function whatsappSettings(): WhatsAppSettingStatus[] {
  return SETTINGS.map(({ name, fallback, valid, hint }) => {
    const value = read(name);
    return {
      name,
      isSet: value !== '',
      hasDefault: fallback !== undefined,
      problem: value && valid && !valid.test(value) ? hint! : '',
    };
  });
}

export const whatsappConfigured = () => whatsappSettings().every((s) => (s.isSet || s.hasDefault) && !s.problem);

export type WhatsAppResult = { ok: true } | { ok: false; reason: string };

/** Meta's messages can repeat the token, the number or the code, and none of them may reach a log. */
function withoutSecrets(text: string, phone: string, code: string): string {
  const token = read('WHATSAPP_ACCESS_TOKEN');
  return (token ? text.replaceAll(token, '[token]') : text)
    .replace(/EAA[A-Za-z0-9]{8,}/g, '[token]')
    .replaceAll(phone.slice(1), maskPhone(phone))
    .replaceAll(phone.slice(3), maskPhone(phone))
    .replaceAll(code, '[code]')
    .slice(0, 400);
}

interface MetaReply {
  messages?: Array<{ id?: string }>;
  error?: { message?: string; code?: number; error_data?: { details?: string } };
}

/** `phone` is +91 and ten digits. "ok" means that Meta accepted the message, which it does before delivering it. */
export async function sendWhatsAppCode(phone: string, code: string, fetcher: typeof fetch = fetch): Promise<WhatsAppResult> {
  const version = read('WHATSAPP_API_VERSION') || DEFAULT_API_VERSION;
  const parameters = [{ type: 'text', text: code }];
  try {
    const res = await fetcher(`https://graph.facebook.com/${version}/${read('WHATSAPP_PHONE_NUMBER_ID')}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${read('WHATSAPP_ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phone.slice(1),
        type: 'template',
        template: {
          name: read('WHATSAPP_OTP_TEMPLATE'),
          language: { code: read('WHATSAPP_LANGUAGE') || DEFAULT_LANGUAGE },
          components: [
            { type: 'body', parameters },
            { type: 'button', sub_type: 'url', index: '0', parameters },
          ],
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const reply = (await res.json().catch(() => ({}))) as MetaReply;
    if (res.ok && reply.messages?.[0]?.id) return { ok: true };
    const { message, code: errorCode, error_data } = reply.error ?? {};
    const parts = [message || `Meta answered with HTTP ${res.status}`];
    if (errorCode !== undefined && !message?.includes(String(errorCode))) parts.push(`(code ${errorCode})`);
    if (error_data?.details && error_data.details !== message) parts.push(`- ${error_data.details}`);
    return { ok: false, reason: withoutSecrets(parts.join(' '), phone, code) };
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    return { ok: false, reason: timedOut ? 'Meta did not answer within 10 seconds' : 'Could not reach graph.facebook.com' };
  }
}
