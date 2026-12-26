import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyRazorpaySignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string,
): boolean {
  if (!/^[A-Fa-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer, signature: string, webhookSecret: string): boolean {
  if (!/^[A-Fa-f0-9]{64}$/.test(signature) || !webhookSecret) return false;
  const expected = createHmac('sha256', webhookSecret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
