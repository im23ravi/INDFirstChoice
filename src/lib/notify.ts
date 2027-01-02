import nodemailer, { type Transporter } from 'nodemailer';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { siteSettings } from '../db/schema.ts';

let transport: Transporter | null = null;

export function emailConfigured(): boolean {
  return Boolean(process.env['SMTP_HOST'] && process.env['SMTP_USER'] && process.env['SMTP_PASS']);
}

function getTransport(): Transporter {
  if (!transport) {
    const port = Number(process.env['SMTP_PORT'] || 465);
    transport = nodemailer.createTransport({
      host: process.env['SMTP_HOST'],
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: { user: process.env['SMTP_USER'], pass: process.env['SMTP_PASS'] },
    });
  }
  return transport;
}

/** Sends in the background. A mail problem is logged and never fails the order. */
export function sendEmail(to: string, subject: string, lines: string[]): void {
  if (!to || !emailConfigured()) return;
  getTransport()
    .sendMail({
      from: process.env['SMTP_FROM'] || process.env['SMTP_USER'],
      to: { name: '', address: to },
      subject: subject.replace(/[\r\n]+/g, ' '),
      text: [...lines, '', 'IND First Choice'].join('\n'),
    })
    .catch((err: unknown) => console.error('Email send failed:', err instanceof Error ? err.message : err));
}

/** Tells the shop owner, at the support email set in Website Settings. */
export async function notifyShop(subject: string, lines: string[]): Promise<void> {
  if (!emailConfigured()) return;
  try {
    const [row] = await db.select().from(siteSettings).where(eq(siteSettings.key, 'business_config')).limit(1);
    sendEmail(String(row?.value?.['supportEmail'] || ''), subject, lines);
  } catch (err) {
    console.error('Shop notification failed:', err);
  }
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

interface OrderLike {
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  guestEmail: string;
  totalInr: number;
  codBalanceInr: number;
  paymentMethod: string;
  paymentStatus: string;
  courierPartner: string;
  awbNumber: string;
  refundAmountInr: number;
  refundReference: string;
  creditNoteNumber: string;
  items: Array<{ name: string; qty: number }>;
}

const balanceNote = (o: OrderLike) =>
  o.paymentMethod === 'cod'
    ? [`Balance due on delivery: ${inr(o.codBalanceInr)}`]
    : o.paymentStatus === 'balance_pending'
      ? [`Advance received: ${inr(o.totalInr - o.codBalanceInr)}`, `Balance to be paid before dispatch: ${inr(o.codBalanceInr)}`]
      : [];

export function notifyOrderConfirmed(o: OrderLike): void {
  const items = o.items.map((i) => `- ${i.name} x ${i.qty}`);
  const due = balanceNote(o);
  sendEmail(o.guestEmail, `Order ${o.orderNumber} confirmed`, [
    `Dear ${o.customerName},`,
    '',
    `Your order ${o.orderNumber} is confirmed.`,
    ...items,
    `Order total: ${inr(o.totalInr)}`,
    ...due,
    ...(o.paymentStatus === 'balance_pending' ? ['Pay the balance from My Orders on our website. We dispatch the order after that.'] : []),
  ]);
  void notifyShop(`New order ${o.orderNumber}: ${inr(o.totalInr)}`, [
    `${o.customerName}, ${o.customerPhone}`,
    ...items,
    ...due,
  ]);
}

export function notifyBalancePayment(o: OrderLike, result: 'recorded' | 'to_refund' | 'check_by_hand'): void {
  const amount = inr(o.codBalanceInr);
  if (result === 'recorded') {
    sendEmail(o.guestEmail, `Payment received for order ${o.orderNumber}`, [
      `Dear ${o.customerName},`,
      '',
      `We received the balance of ${amount}. Your order ${o.orderNumber} is fully paid and will be dispatched soon.`,
    ]);
  }
  const todo = {
    recorded: 'The order is fully paid and can be dispatched.',
    to_refund: 'The order was already cancelled, so this money was added to the waiting refund.',
    check_by_hand: 'This money was not expected: the order was already paid or refunded. Check the payment gateway and refund it there if needed.',
  }[result];
  void notifyShop(`Balance received for ${o.orderNumber}: ${amount}`, [`${o.customerName}, ${o.customerPhone}`, todo]);
}

export function notifyOrderShipped(o: OrderLike): void {
  sendEmail(o.guestEmail, `Order ${o.orderNumber} shipped`, [
    `Dear ${o.customerName},`,
    '',
    `Your order ${o.orderNumber} has been dispatched.`,
    `Courier: ${o.courierPartner}`,
    ...(o.awbNumber ? [`Tracking number: ${o.awbNumber}`] : []),
  ]);
}

export function notifyOrderCancelled(o: OrderLike): void {
  sendEmail(o.guestEmail, `Order ${o.orderNumber} cancelled`, [
    `Dear ${o.customerName},`,
    '',
    `Your order ${o.orderNumber} has been cancelled.`,
    ...(o.paymentStatus === 'refund_pending' ? [`A refund of ${inr(o.refundAmountInr)} will be processed.`] : []),
  ]);
  void notifyShop(`Order ${o.orderNumber} cancelled`, [
    `${o.customerName}, ${o.customerPhone}`,
    ...(o.paymentStatus === 'refund_pending' ? [`Refund to process: ${inr(o.refundAmountInr)}`] : []),
  ]);
}

export function notifyRefunded(o: OrderLike): void {
  sendEmail(o.guestEmail, `Refund for order ${o.orderNumber}`, [
    `Dear ${o.customerName},`,
    '',
    `A refund of ${inr(o.refundAmountInr)} for order ${o.orderNumber} has been issued.`,
    `Reference: ${o.refundReference}`,
    ...(o.creditNoteNumber ? [`GST credit note: ${o.creditNoteNumber}. You can download it from My Orders on our website.`] : []),
  ]);
}
