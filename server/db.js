import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DAILY_CAP as CAP } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.GIFTOS_DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
export const DB_PATH = path.join(DATA_DIR, 'giftos.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS orders (
    id              TEXT PRIMARY KEY,
    number          TEXT UNIQUE NOT NULL,
    created_at      TEXT NOT NULL,
    gift_date       TEXT NOT NULL,          -- YYYY-MM-DD, дата слота производства
    status          TEXT NOT NULL,          -- draft | paid | failed | in_production | delivered | cancelled
    tariff_id       TEXT NOT NULL,
    amount          INTEGER NOT NULL,       -- итог в рублях
    base_amount     INTEGER NOT NULL,
    upsells         TEXT NOT NULL DEFAULT '[]',
    buyer_email     TEXT NOT NULL,
    buyer_phone     TEXT NOT NULL DEFAULT '',
    recipient       TEXT NOT NULL DEFAULT '',
    occasion        TEXT NOT NULL DEFAULT '',
    future_date     TEXT NOT NULL DEFAULT '',
    dream           TEXT NOT NULL DEFAULT '',
    details         TEXT NOT NULL DEFAULT '',
    tone            TEXT NOT NULL DEFAULT '',
    deliver_to      TEXT NOT NULL DEFAULT '',
    token           TEXT UNIQUE,
    note            TEXT NOT NULL DEFAULT '',
    payment_ref     TEXT UNIQUE,            -- ключ идемпотентности от платёжки
    payment_method  TEXT NOT NULL DEFAULT '',
    paid_at         TEXT,
    delivered_at    TEXT,
    updated_at      TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id   TEXT NOT NULL,
    at         TEXT NOT NULL,
    kind       TEXT NOT NULL,
    payload    TEXT NOT NULL DEFAULT '{}',
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_orders_gift_date ON orders (gift_date, status);
  CREATE INDEX IF NOT EXISTS idx_events_order ON events (order_id);
`);

const now = () => new Date().toISOString();

/** YYYY-MM-DD в UTC — ключ слота */
export function todayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function addDays(dateKey, days) {
  const d = new Date(dateKey + 'T00:00:00.000Z');
  d.setUTCDate(d.getUTCDate() + days);
  return todayKey(d);
}

export function logEvent(orderId, kind, payload = {}) {
  db.prepare('INSERT INTO events (order_id, at, kind, payload) VALUES (?, ?, ?, ?)')
    .run(orderId, now(), kind, JSON.stringify(payload));
}

function nextNumber() {
  const row = db.prepare('SELECT COUNT(*) AS n FROM orders').get();
  return `GIFT-${String(Number(row.n) + 1).padStart(4, '0')}`;
}

export function makeToken() {
  return randomBytes(16).toString('base64url');
}

/** Создать черновик заказа. Слот проверяем ещё раз внутри транзакции. */
export function createOrder(input) {
  const date = input.giftDate || todayKey();
  const id = randomUUID();
  const number = nextNumber();
  const token = makeToken();

  db.exec('BEGIN IMMEDIATE');
  try {
    const active = db.prepare(
      `SELECT COUNT(*) AS n FROM orders
        WHERE gift_date = ? AND status IN ('paid','in_production','delivered')`
    ).get(date).n;
    if (active >= input.dailyCap) {
      const err = new Error('SLOT_FULL');
      err.code = 'SLOT_FULL';
      throw err;
    }

    db.prepare(`INSERT INTO orders (
      id, number, created_at, gift_date, status, tariff_id, amount, base_amount,
      upsells, buyer_email, buyer_phone, recipient, occasion, future_date, dream,
      details, tone, deliver_to, note, token, updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, number, now(), date, 'draft', input.tariffId || 'future-classic',
      input.amount, input.baseAmount, JSON.stringify(input.upsells || []),
      input.buyerEmail, input.buyerPhone || '', input.recipient || '',
      input.occasion || '', input.futureDate || '', input.dream || '',
      input.details || '', input.tone || '', input.deliverTo || input.buyerEmail,
      input.note || '', token, now()
    );
    db.exec('COMMIT');
    logEvent(id, 'order_created', { amount: input.amount, giftDate: date });
    return { ...getOrder(id), token };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function getOrder(id) {
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
}

export function getOrderByToken(token) {
  return db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
}

export function getOrderByNumber(number) {
  return db.prepare('SELECT * FROM orders WHERE number = ?').get(number);
}

export function markPaid(id, { ref, method, paidAt }) {
  const existing = db.prepare('SELECT * FROM orders WHERE payment_ref = ?').get(ref);
  if (existing) return { order: existing, idempotent: true };

  const order = getOrder(id);
  if (!order) throw new Error('NOT_FOUND');
  if (order.status === 'paid' || order.status === 'in_production' || order.status === 'delivered') {
    return { order, idempotent: true };
  }

  db.prepare(`UPDATE orders SET status='paid', payment_ref=?, payment_method=?,
              paid_at=?, updated_at=? WHERE id=?`)
    .run(ref, method, paidAt || now(), now(), id);
  logEvent(id, 'payment_succeeded', { ref, method, amount: order.amount });
  return { order: getOrder(id), idempotent: false };
}

export function markFailed(id, reason) {
  const order = getOrder(id);
  if (!order || order.status !== 'draft') return order;
  db.prepare(`UPDATE orders SET status='failed', updated_at=? WHERE id=?`).run(now(), id);
  logEvent(id, 'payment_failed', { reason });
  return getOrder(id);
}

export function setStatus(id, status) {
  const col = status === 'delivered' ? ', delivered_at = ?' : '';
  const args = status === 'delivered' ? [status, now(), now(), id] : [status, now(), id];
  db.prepare(`UPDATE orders SET status=?, updated_at=?${col} WHERE id=?`).run(...args);
  logEvent(id, 'status_changed', { status });
  return getOrder(id);
}

export function slotsFor(date) {
  return db.prepare(
    `SELECT COUNT(*) AS used FROM orders
      WHERE gift_date = ? AND status IN ('paid','in_production','delivered')`
  ).get(date).used;
}

export function slotsAhead(days = 7) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(todayKey(), i);
    const used = slotsFor(date);
    out.push({ date, used, left: Math.max(0, CAP - used) });
  }
  return out;
}

export function stats() {
  const today = todayKey();
  const paidToday = db.prepare(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS sum FROM orders
      WHERE gift_date = ? AND status IN ('paid','in_production','delivered')`
  ).get(today);
  const all = db.prepare(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS sum FROM orders
      WHERE status IN ('paid','in_production','delivered')`
  ).get();
  const pipeline = db.prepare(
    `SELECT status, COUNT(*) AS n FROM orders GROUP BY status`
  ).all();
  return {
    today,
    todaySales: paidToday.n,
    todayRevenue: paidToday.sum,
    dailyCap: CAP,
    todayLeft: Math.max(0, CAP - paidToday.n),
    totalSales: all.n,
    totalRevenue: all.sum,
    pipeline,
  };
}

export function listOrders({ limit = 100 } = {}) {
  return db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT ?').all(limit);
}

export function listEvents(orderId) {
  return db.prepare('SELECT * FROM events WHERE order_id = ? ORDER BY id').all(orderId);
}
