import QRCode from 'qrcode';
import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Платёжный слой.
 *
 * В DEMO-режиме (PAYMENTS=demo) платёж создаётся локально:
 * генерируется QR со ссылкой на страницу подтверждения — это ровно тот экран,
 * который настоящая касса (ЮKassa / Тинькофф / СБП) отдаёт после создания платежа.
 *
 * Чтобы подключить реальную кассу: реализуйте createPayment() через их API
 * и принимайте вебхук в /api/payments/webhook (проверка подписи уже есть).
 */

const MODE = process.env.PAYMENTS || 'demo';
const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || 'dev-secret-change-me';
const PUBLIC_URL = process.env.PUBLIC_URL || '';

export const paymentsMode = MODE;

export async function createPayment({ order, origin }) {
  const ref = `pay_${randomUUID()}`;
  const base = (PUBLIC_URL || origin || '').replace(/\/$/, '');

  if (MODE === 'demo') {
    const confirmUrl = `${base}/pay/${order.id}?ref=${ref}`;
    const qr = await QRCode.toDataURL(confirmUrl, {
      margin: 1,
      width: 320,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
    return {
      ref,
      confirmUrl,
      qr,
      // в реальной кассе здесь пришёл бы confirmation_url / qr от СБП
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    };
  }

  throw new Error(`PAYMENTS_MODE_NOT_IMPLEMENTED:${MODE}`);
}

/** Демо-подтверждение: только для MODE=demo. */
export function demoConfirm(token) {
  if (MODE !== 'demo') return false;
  if (!token) return false;
  const expected = createHmac('sha256', WEBHOOK_SECRET).update('demo-confirm').digest('hex').slice(0, 16);
  try {
    const a = Buffer.from(String(token));
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function demoConfirmToken() {
  return createHmac('sha256', WEBHOOK_SECRET).update('demo-confirm').digest('hex').slice(0, 16);
}

/** Проверка подписи вебхука: HMAC-SHA256(body, secret) в заголовке x-signature. */
export function verifyWebhook(body, signature) {
  if (!signature) return false;
  const expected = createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
  try {
    const a = Buffer.from(String(signature));
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
