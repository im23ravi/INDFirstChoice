/** Contact details customers see until the admin saves other ones in Website Settings. */
export const DEFAULT_SUPPORT_PHONE = '+91 79914 45004';
export const DEFAULT_SUPPORT_EMAIL = 'info@indfirstchoice.com';
export const DEFAULT_WHATSAPP_NUMBER = '917991445004';

export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;
