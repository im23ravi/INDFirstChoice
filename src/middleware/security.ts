import type { NextFunction, Request, Response } from 'express';

/*
 * Scripts may come only from this site, Razorpay's checkout and Google's sign-in, so injected code can't run.
 * Frames, connections and forms allow every https address, because a card payment can lead to any bank's page
 * and Razorpay publishes no list of its addresses.
 */
const contentSecurityPolicy = (adTags: boolean) => [
  "default-src 'self'",
  `script-src 'self' https://*.razorpay.com https://apis.google.com${adTags ? AD_SCRIPTS : ''}`,
  "style-src 'self' 'unsafe-inline' https:",
  "font-src 'self' data: https:",
  "img-src 'self' data: blob: https: http:",
  "connect-src 'self' https:",
  "frame-src 'self' https:",
  "form-action 'self' https:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

// Meta Pixel, Google Ads and GA4. Allowed only while the owner has entered an id for one of them.
const AD_SCRIPTS =
  ' https://connect.facebook.net https://www.googletagmanager.com https://www.googleadservices.com https://googleads.g.doubleclick.net';

/** `builtSite` is false for the development server, whose live reload needs inline scripts. */
export function securityHeaders(builtSite: boolean, adTags: () => boolean = () => false) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    // No other website may show ours inside a frame and trick people into clicking there
    res.setHeader('X-Frame-Options', 'DENY');
    // Payment and Google sign-in open their own windows, which still have to report back
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (builtSite) res.setHeader('Content-Security-Policy', contentSecurityPolicy(adTags()));
    if (builtSite && req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  };
}

/** Answers with personal data must not stay in a browser's or proxy's cache. */
export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

export function apiNotFound(_req: Request, res: Response) {
  res.status(404).json({ error: 'Not found.' });
}

/** The last handler. Express's own one shows visitors file paths of the server. */
export function handleError(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) {
    next(err);
    return;
  }
  const claimed = (err as { status?: unknown } | null)?.status;
  const status = typeof claimed === 'number' && claimed >= 400 && claimed < 500 ? claimed : 500;
  if (status === 500) console.error('Unexpected error:', err);
  const error =
    status === 413
      ? 'This is too large to send.'
      : status === 500
        ? 'Something went wrong. Please try again.'
        : 'This request could not be read.';
  res.status(status).json({ error });
}
