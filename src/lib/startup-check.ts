import { isProduction } from './runtime.ts';

const env = (name: string) => (process.env[name] || '').trim();

/** Settings that make a live site unsafe, in words for the owner. Empty when all is well or the site is not live. */
export function liveSiteProblems(): string[] {
  if (!isProduction()) return [];
  const problems: string[] = [];
  if (env('APP_TEST_MODE') === 'true') problems.push('APP_TEST_MODE is ignored on a live site. Remove it.');
  if (env('ADMIN_PASSCODE').length < 12) problems.push('ADMIN_PASSCODE is missing or shorter than 12 characters. Choose a longer one.');
  if (env('ADMIN_TOKEN_SECRET').length < 32) {
    problems.push('ADMIN_TOKEN_SECRET is missing or shorter than 32 characters. Set a long random text.');
  }
  if (!env('ADMIN_EMAIL')) problems.push('ADMIN_EMAIL is not set, so the built-in owner address is used. Set the Google address of the owner.');
  if (!env('APP_URL').startsWith('https://')) problems.push('APP_URL is not set to the https:// address of the site.');
  return problems;
}
