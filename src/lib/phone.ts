export function normalizeIndianPhone(raw: string): string | null {
  const digits = String(raw || '').replace(/\D/g, '');
  let tenDigits = digits;
  if (digits.length === 12 && digits.startsWith('91')) {
    tenDigits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    tenDigits = digits.slice(1);
  }
  if (!/^[6-9]\d{9}$/.test(tenDigits)) {
    return null;
  }
  return `+91${tenDigits}`;
}

/** For logs and screens that must not show whose number it is: +91 ******3210 */
export const maskPhone = (normalizedPhone: string) => `+91 ******${normalizedPhone.slice(-4)}`;
