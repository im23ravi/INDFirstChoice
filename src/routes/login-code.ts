import { Router } from 'express';
import { checkCode, loginChannel, sendCode } from '../lib/login-code.ts';
import { normalizeIndianPhone } from '../lib/phone.ts';
import { ipKey, RateLimiter } from '../lib/rate-limiter.ts';
import {
  clearCustomerSession,
  createCustomerSessionToken,
  getOrCreatePhoneUser,
  setCustomerSession,
} from '../middleware/auth.ts';

const MINUTE = 60_000;

const waitText = (seconds: number) => {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
};

/** Login with a mobile number and a one-time code on WhatsApp. The options exist for the tests. */
export function loginCodeRoutes({ now = Date.now, fetcher }: { now?: () => number; fetcher?: typeof fetch } = {}): Router {
  const router = Router();
  const resendPause = new RateLimiter(1, 30_000, now);
  const sendsPerNumber = new RateLimiter(3, 10 * MINUTE, now);
  const sendsPerIp = new RateLimiter(10, 60 * MINUTE, now);
  const triesPerNumber = new RateLimiter(10, 10 * MINUTE, now);

  router.post('/api/auth/otp/send', async (req, res) => {
    try {
      const phone = normalizeIndianPhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
      if (!phone) {
        res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
        return;
      }
      const channel = loginChannel();
      if (channel === 'off') {
        res.status(503).json({ error: 'WhatsApp login is not set up on this site yet, so no code was sent.' });
        return;
      }

      const ip = ipKey(req.ip);
      const wait = Math.max(sendsPerNumber.waitSeconds(phone), resendPause.waitSeconds(phone));
      const ipWait = sendsPerIp.waitSeconds(ip);
      if (wait > 0 || ipWait > 0) {
        res.status(429).json({
          error:
            wait > 0
              ? `Please wait ${waitText(wait)} before asking for another code.`
              : `Too many codes were requested from your internet connection. Please try again in ${waitText(ipWait)}.`,
        });
        return;
      }
      // Counted before sending, so that parallel requests can't slip past the limits
      resendPause.record(phone);
      sendsPerNumber.record(phone);
      sendsPerIp.record(ip);

      if (!(await sendCode(phone, channel, now(), fetcher))) {
        resendPause.clear(phone);
        res.status(502).json({ error: 'The code could not be sent on WhatsApp. Check that this number is on WhatsApp and try again.' });
        return;
      }
      res.json({ sent: true, channel, phone });
    } catch (err) {
      console.error('Send login code error:', err);
      res.status(500).json({ error: 'Unable to send the code right now. Please try again.' });
    }
  });

  router.post('/api/auth/otp/verify', async (req, res) => {
    try {
      const phone = normalizeIndianPhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
      const code = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
      if (!phone) {
        res.status(400).json({ error: 'Invalid mobile number.' });
        return;
      }
      if (!/^\d{6}$/.test(code)) {
        res.status(400).json({ error: 'Please enter the 6-digit code.' });
        return;
      }
      const wait = triesPerNumber.waitSeconds(phone);
      if (wait > 0) {
        res.status(429).json({ error: `Too many tries. Please wait ${waitText(wait)}.` });
        return;
      }
      triesPerNumber.record(phone);

      const check = await checkCode(phone, code, now());
      if (check.status === 'wrong') {
        res.status(400).json({ error: `Wrong code. ${check.triesLeft} ${check.triesLeft === 1 ? 'try' : 'tries'} left.` });
        return;
      }
      if (check.status !== 'ok') {
        const error = {
          none: 'This code no longer works. Please ask for a new one.',
          expired: 'This code has expired. Please ask for a new one.',
          locked: 'Too many wrong tries. Please ask for a new code.',
        }[check.status];
        res.status(400).json({ error });
        return;
      }

      const { user, isNewUser } = await getOrCreatePhoneUser(phone);
      setCustomerSession(res, createCustomerSessionToken(user.id, user.phone || phone));
      res.json({ user, isNewUser });
    } catch (err) {
      console.error('Verify login code error:', err);
      res.status(500).json({ error: 'Unable to check the code right now. Please try again.' });
    }
  });

  router.post('/api/auth/logout', (_req, res) => {
    clearCustomerSession(res);
    res.json({ signedOut: true });
  });

  return router;
}
