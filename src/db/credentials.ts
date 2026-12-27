/**
 * site_settings rows that hold login secrets. Backups leave them out, so a backup file
 * never contains a password hash or an authenticator secret, and a restore keeps the current ones.
 */
export const ADMIN_CREDENTIAL_KEY = 'admin_credential';
export const TWO_FACTOR_KEY_PREFIX = 'two_factor:';

export const isCredentialKey = (key: string) => key === ADMIN_CREDENTIAL_KEY || key.startsWith(TWO_FACTOR_KEY_PREFIX);
