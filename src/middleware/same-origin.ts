import type { NextFunction, Request, Response } from 'express';
import { readSessionCookie } from './auth.ts';

/**
 * Refuses changes that another website asks the visitor's browser to make.
 * Browsers always name the calling site in Origin. Server-to-server calls have none, and no login cookie either.
 */
export function sameOrigin(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path.startsWith('/webhooks/')) {
    next();
    return;
  }
  const origin = req.get('origin');
  const appUrl = process.env['APP_URL'] || '';
  const allowed =
    origin === undefined
      ? readSessionCookie(req) === ''
      : URL.canParse(origin) &&
        (new URL(origin).host === req.get('host') || (URL.canParse(appUrl) && new URL(origin).origin === new URL(appUrl).origin));
  if (!allowed) {
    res.status(403).json({ error: 'This request did not come from our website. Please reload the page and try again.' });
    return;
  }
  next();
}
