import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';

import {
  CURRENCY, DAILY_CAP, LEAD_DAYS, TARIFF, UPSELL, BRIEF_FIELDS, FAQ,
  SOCIAL_PROOF, GUARANTEE,
} from './config.js';
import {
  createOrder, getOrder, getOrderByToken, markPaid, markFailed, setStatus,
  slotsAhead, slotsFor, stats, listOrders, listEvents, logEvent, todayKey, addDays,
} from './db.js';
import { createPayment, paymentsMode, verifyWebhook } from './payments.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

// ---------- helpers ----------
function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('BODY_TOO_LARGE')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { const e = new Error('BAD_JSON'); e.code = 'BAD_JSON'; throw e; }
}

/** Сравнение демо-подписи */
function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Минимальный rate limit: 30 запросов/мин на IP для POST */
const hits = new Map();
function rateLimited(ip, max = 30) {
  const now = Date.now();
  const win = 60_000;
  const arr = (hits.get(ip) || []).filter((t) => now - t < win);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > max;
}

function publicOrder(o) {
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    token: o.token,
    createdAt: o.created_at,
    giftDate: o.gift_date,
    amount: o.amount,
    baseAmount: o.base_amount,
    upsells: JSON.parse(o.upsells || '[]'),
    buyerEmail: o.buyer_email,
    buyerPhone: o.buyer_phone,
    recipient: o.recipient,
    occasion: o.occasion,
    futureDate: o.future_date,
    dream: o.dream,
    details: o.details,
    tone: o.tone,
    deliverTo: o.deliver_to,
    note: o.note,
    paidAt: o.paid_at,
    deliveredAt: o.delivered_at,
    eta: addDays(o.gift_date, LEAD_DAYS),
  };
}

// ---------- API ----------
const api = {
  'GET /api/product': () => ({
    currency: CURRENCY,
    dailyCap: DAILY_CAP,
    leadDays: LEAD_DAYS,
    tariff: TARIFF,
    upsells: UPSELL,
    briefFields: BRIEF_FIELDS,
    faq: FAQ,
    socialProof: SOCIAL_PROOF,
    guarantee: GUARANTEE,
    paymentsMode,
  }),

  'GET /api/slots': (req, url) => {
    const days = Math.min(30, Math.max(1, Number(url.searchParams.get('days') || 7)));
    const date = url.searchParams.get('date');
    const list = slotsAhead(days);
    if (date) {
      const found = list.find((s) => s.date === date);
      if (found) return { dailyCap: DAILY_CAP, today: todayKey(), slots: [found] };
      const used = slotsFor(date);
      return { dailyCap: DAILY_CAP, today: todayKey(), slots: [{ date, used, left: Math.max(0, DAILY_CAP - used) }] };
    }
    return { dailyCap: DAILY_CAP, today: todayKey(), slots: list };
  },

  'POST /api/orders': async (req, url, { ip }) => {
    if (rateLimited(ip)) throw httpError(429, 'RATE_LIMITED');
    const body = await readJson(req);

    const email = String(body.buyerEmail || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw httpError(400, 'VALIDATION', 'e-mail обязателен и должен быть настоящим');

    const required = BRIEF_FIELDS.filter((f) => f.required);
    for (const f of required) {
      const v = String(body.brief?.[f.id] || '').trim();
      if (!v) throw httpError(400, 'VALIDATION', `Не заполнено поле «${f.label}»`);
    }

    const upsells = Array.isArray(body.upsells) ? body.upsells : [];
    const known = new Map(UPSELL.map((u) => [u.id, u]));
    const cleanUpsells = upsells
      .map((u) => known.get(u.id))
      .filter(Boolean)
      .map((u) => ({ id: u.id, name: u.name, price: u.price }));
    const upTotal = cleanUpsells.reduce((s, u) => s + u.price, 0);

    let order;
    try {
      order = createOrder({
        giftDate: body.date || todayKey(),
        tariffId: TARIFF.id,
        baseAmount: TARIFF.price,
        amount: TARIFF.price + upTotal,
        upsells: cleanUpsells,
        buyerEmail: email,
        buyerPhone: String(body.buyerPhone || '').slice(0, 40),
        recipient: String(body.brief?.recipient || '').slice(0, 80),
        occasion: String(body.brief?.occasion || '').slice(0, 40),
        futureDate: String(body.brief?.futureDate || '').slice(0, 40),
        dream: String(body.brief?.dream || '').slice(0, 500),
        details: String(body.brief?.details || '').slice(0, 800),
        tone: String(body.brief?.tone || '').slice(0, 40),
        deliverTo: String(body.brief?.deliverTo || email).slice(0, 120),
        note: String(body.note || '').slice(0, 300),
        dailyCap: DAILY_CAP,
      });
    } catch (e) {
      if (e.code === 'SLOT_FULL') throw httpError(409, 'SLOT_FULL', 'На эту дату больше нет слотов');
      throw e;
    }
    return { order: publicOrder(order) };
  },

  'POST /api/orders/:id/pay': async (req, url, { params, origin }) => {
    const order = getOrder(params.id);
    if (!order) throw httpError(404, 'NOT_FOUND');
    if (['paid', 'in_production', 'delivered'].includes(order.status)) {
      return { alreadyPaid: true, order: publicOrder(order) };
    }
    if (order.status !== 'draft' && order.status !== 'failed') {
      throw httpError(409, 'ORDER_CLOSED');
    }
    const payment = await createPayment({ order, origin });
    logEvent(order.id, 'payment_created', { ref: payment.ref });
    // в демо-режиме подпись для кнопки «я оплатил»
    const body = { ref: payment.ref, confirmUrl: payment.confirmUrl, qr: payment.qr };
    if (paymentsMode === 'demo') {
      const { demoConfirmToken } = await import('./payments.js');
      body.demoToken = demoConfirmToken();
    }
    return body;
  },

  'POST /api/orders/:id/confirm': async (req, url, { params }) => {
    if (paymentsMode !== 'demo') throw httpError(403, 'DEMO_ONLY');
    const body = await readJson(req);
    const { demoConfirm } = await import('./payments.js');
    if (!demoConfirm(body.demoToken ?? body.ref)) {
      throw httpError(403, 'BAD_SIGNATURE');
    }
    const order = getOrder(params.id);
    if (!order) throw httpError(404, 'NOT_FOUND');
    const res = markPaid(order.id, {
      ref: String(body.ref || order.id),
      method: String(body.method || 'demo'),
    });
    return publicOrder(res.order);
  },

  'POST /api/payments/webhook': async (req) => {
    const raw = await readBody(req);
    if (!verifyWebhook(raw, req.headers['x-signature'])) throw httpError(403, 'BAD_SIGNATURE');
    const evt = JSON.parse(raw);
    const orderId = evt?.object?.metadata?.order_id || evt?.orderId;
    if (!orderId) throw httpError(400, 'NO_ORDER');
    if (evt.type === 'payment.succeeded' || evt.event === 'payment_succeeded') {
      const order = getOrder(orderId);
      if (!order) throw httpError(404, 'NOT_FOUND');
      const r = markPaid(orderId, {
        ref: evt.object?.id || evt.ref,
        method: evt.object?.payment_method?.type || 'card',
        paidAt: evt.object?.captured_at,
      });
      return publicOrder(r.order);
    }
    if (evt.type === 'payment.canceled') {
      markFailed(orderId, 'canceled');
      return { ok: true };
    }
    return { ok: true, ignored: true };
  },

  'GET /api/gift/:token': (req, url, { params }) => {
    const order = getOrderByToken(params.token);
    if (!order) throw httpError(404, 'NOT_FOUND');
    if (!['paid', 'in_production', 'delivered'].includes(order.status)) throw httpError(404, 'NOT_FOUND');
    return {
      number: order.number,
      recipient: order.recipient,
      occasion: order.occasion,
      futureDate: order.future_date,
      dream: order.dream,
      tone: order.tone,
      buyerEmail: order.buyer_email,
      eta: addDays(order.gift_date, LEAD_DAYS),
      delivered: order.status === 'delivered',
    };
  },

  // ---- служебное ----
  'GET /api/stats': () => stats(),

  'GET /api/orders': (req, url) => {
    const limit = Math.min(200, Number(url.searchParams.get('limit') || 100));
    return { orders: listOrders({ limit }).map(publicOrder) };
  },

  'GET /api/orders/:id': (req, url, { params }) => {
    const order = getOrder(params.id);
    if (!order) throw httpError(404, 'NOT_FOUND');
    return { ...publicOrder(order), events: listEvents(order.id) };
  },

  'POST /api/orders/:id/status': async (req, url, { params }) => {
    const body = await readJson(req);
    const allowed = ['in_production', 'delivered'];
    if (!allowed.includes(body.status)) throw httpError(400, 'BAD_STATUS');
    const order = getOrder(params.id);
    if (!order) throw httpError(404, 'NOT_FOUND');
    if (!['paid', 'in_production'].includes(order.status)) throw httpError(409, 'ORDER_NOT_PAID');
    return publicOrder(setStatus(params.id, body.status));
  },
};

function httpError(status, error, message) {
  const e = new Error(message || error);
  e.status = status;
  e.error = error;
  return e;
}

// ---------- router ----------
function matchRoute(method, pathname) {
  const key = `${method} ${pathname}`;
  if (api[key]) return { fn: api[key], params: {} };
  for (const route of Object.keys(api)) {
    const [m, pattern] = route.split(' ');
    if (m !== method) continue;
    const pp = pattern.split('/');
    const sp = pathname.split('/');
    if (pp.length !== sp.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(':')) params[pp[i].slice(1)] = decodeURIComponent(sp[i]);
      else if (pp[i] !== sp[i]) { ok = false; break; }
    }
    if (ok) return { fn: api[route], params };
  }
  return null;
}

// ---------- static ----------
async function serveStatic(req, res, pathname) {
  let rel = pathname;
  if (rel === '/' || rel === '') rel = '/index.html';
  if (rel.endsWith('/')) rel += 'index.html';

  // страницы подарка /g/<token>
  if (rel.startsWith('/g/')) rel = '/gift.html';
  // страница подтверждения платежа /pay/<id>
  if (rel.startsWith('/pay/')) rel = '/pay.html';

  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403).end('Forbidden'); return; }

  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Не найдено'); return; }
    const ext = path.extname(file).toLowerCase();
    const isHtml = ext === '.html';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
  const origin = `${url.protocol === 'https:' ? 'https' : 'http'}://${req.headers.host}`;

  try {
    if (pathname.startsWith('/api/')) {
      const route = matchRoute(req.method, pathname);
      if (!route) { json(res, 404, { error: 'NOT_FOUND' }); return; }
      const out = await route.fn(req, url, { params: route.params, ip, origin });
      json(res, 200, out);
      return;
    }
    await serveStatic(req, res, pathname);
  } catch (e) {
    const status = e.status || (e.message === 'BODY_TOO_LARGE' ? 413 : 500);
    if (status >= 500) console.error('[giftos]', e);
    json(res, status, { error: e.error || e.code || 'INTERNAL', message: e.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`GiftOS → http://${HOST}:${PORT}  (payments: ${paymentsMode})`);
  const s = stats();
  console.log(`Слоты на сегодня: ${s.todaySales}/${s.dailyCap} продано, выручка ${s.todayRevenue} ₽`);
});

export { server };
