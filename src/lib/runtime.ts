/**
 * Test mode simulates payments, prints login codes in the server window and allows first-run admin setup.
 * It must be switched on explicitly, so a live server with a missing key fails closed.
 */
export function isTestMode(): boolean {
  return process.env['APP_TEST_MODE'] === 'true';
}

export function isProduction(): boolean {
  return process.env['NODE_ENV'] === 'production' || process.argv.includes('--production');
}
