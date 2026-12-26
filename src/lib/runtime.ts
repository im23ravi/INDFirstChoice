/**
 * Test mode simulates payments, shows OTPs on screen and allows first-run admin setup.
 * It must be switched on explicitly, so a live server with a missing key fails closed.
 */
export function isTestMode(): boolean {
  return process.env['APP_TEST_MODE'] === 'true';
}
