import crypto from 'node:crypto';

/** Signs sessions and login codes. Without ADMIN_TOKEN_SECRET it lasts only until the server restarts. */
export const SERVER_SECRET = process.env['ADMIN_TOKEN_SECRET'] || crypto.randomBytes(32).toString('hex');
