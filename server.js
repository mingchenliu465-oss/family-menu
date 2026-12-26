'use strict';

const path = require('path');
const express = require('express');

const STATUSES = ['pending', 'cooking', 'done', 'cancelled'];
const ROLES = ['son', 'dad'];

/* ---------------- 存储层：有 DATABASE_URL 用 PostgreSQL，否则内存兜底 ---------------- */

class MemoryStore {
  constructor() {
    this.orders = [];
    this.messages = [];
    this.nextOrderId = 1;
    this.nextMessageId = 1;
  }
  async init() {
    console.log('[store] 未设置 DATABASE_URL，使用内存存储（重启后数据清空）');
  }
  async listOrders() {
    return [...this.orders].sort((a, b) => b.id - a.id).slice(0, 100);
  }
  async createOrder({ dish, quantity, note, createdBy }) {
    const now = new Date().toISOString();
    const order = {
      id: this.nextOrderId++, dish, quantity, note,
      status: 'pending', created_by: createdBy,
      created_at: now, updated_at: now,
    };
    this.orders.push(order);
    return order;
  }
  async updateOrder(id, fields) {
    const order = this.orders.find((o) => o.id === id);
    if (!order) return null;
    Object.assign(order, fields, { updated_at: new Date().toISOString() });
    return order;
  }
  async deleteOrder(id) {
    const i = this.orders.findIndex((o) => o.id === id);
    if (i < 0) return false;
    this.orders.splice(i, 1);
    return true;
  }
  async clearDone() {
    const before = this.orders.length;
    this.orders = this.orders.filter((o) => o.status !== 'done' && o.status !== 'cancelled');
    return before - this.orders.length;
  }
  async listMessages() {
    return [...this.messages].sort((a, b) => a.id - b.id).slice(-50);
  }
  async createMessage({ author, text }) {
    const msg = { id: this.nextMessageId++, author, text, created_at: new Date().toISOString() };
    this.messages.push(msg);
    return msg;
  }
}

class PgStore {
  constructor(connectionString) {
    const { Pool } = require('pg');
    let host = '';
    try { host = new URL(connectionString).hostname; } catch { /* 交给 pg 报错 */ }
    const useSsl = process.env.DATABASE_SSL === 'true' || host.includes('postgres.render.com');
    this.pool = new Pool({
      connectionString,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      max: 5,
    });
  }
  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        dish TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        created_by TEXT NOT NULL DEFAULT 'son',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS messages (
        id SERIAL PRIMARY KEY,
        author TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    console.log('[store] PostgreSQL 已连接，表已就绪');
  }
  async listOrders() {
    const { rows } = await this.pool.query('SELECT * FROM orders ORDER BY id DESC LIMIT 100');
    return rows;
  }
  async createOrder({ dish, quantity, note, createdBy }) {
    const { rows } = await this.pool.query(
      'INSERT INTO orders (dish, quantity, note, created_by) VALUES ($1,$2,$3,$4) RETURNING *',
      [dish, quantity, note, createdBy],
    );
    return rows[0];
  }
  async updateOrder(id, fields) {
    const sets = [];
    const values = [];
    for (const key of ['status', 'quantity']) {
      if (fields[key] !== undefined) {
        values.push(fields[key]);
        sets.push(`${key} = $${values.length}`);
      }
    }
    if (!sets.length) return null;
    values.push(id);
    const { rows } = await this.pool.query(
      `UPDATE orders SET ${sets.join(', ')}, updated_at = now() WHERE id = $${values.length} RETURNING *`,
      values,
    );
    return rows[0] || null;
  }
  async deleteOrder(id) {
    const { rowCount } = await this.pool.query('DELETE FROM orders WHERE id = $1', [id]);
    return rowCount > 0;
  }
  async clearDone() {
    const { rowCount } = await this.pool.query(
      "DELETE FROM orders WHERE status IN ('done','cancelled')",
    );
    return rowCount;
  }
  async listMessages() {
    const { rows } = await this.pool.query(
      'SELECT * FROM (SELECT * FROM messages ORDER BY id DESC LIMIT 50) t ORDER BY id ASC',
    );
    return rows;
  }
  async createMessage({ author, text }) {
    const { rows } = await this.pool.query(
      'INSERT INTO messages (author, text) VALUES ($1,$2) RETURNING *',
      [author, text],
    );
    return rows[0];
  }
}

const store = process.env.DATABASE_URL
  ? new PgStore(process.env.DATABASE_URL)
  : new MemoryStore();

/* ---------------- 校验 ---------------- */

function cleanText(value, maxLen) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > maxLen) return null;
  return text;
}

function parseId(raw) {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/* ---------------- 应用 ---------------- */

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

app.get('/healthz', (req, res) => res.json({ ok: true }));

app.get('/api/state', async (req, res, next) => {
  try {
    const [orders, messages] = await Promise.all([store.listOrders(), store.listMessages()]);
    res.json({ orders, messages });
  } catch (err) { next(err); }
});

app.post('/api/orders', async (req, res, next) => {
  try {
    const body = req.body || {};
    const dish = cleanText(body.dish, 40);
    if (!dish) return res.status(400).json({ error: '菜名不能为空，最多 40 个字' });
    const quantity = body.quantity === undefined ? 1 : Number(body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return res.status(400).json({ error: '份数要是 1 到 20 的整数' });
    }
    let note = '';
    if (body.note !== undefined && body.note !== '') {
      note = cleanText(body.note, 100);
      if (note === null) return res.status(400).json({ error: '备注最多 100 个字' });
    }
    const createdBy = ROLES.includes(body.createdBy) ? body.createdBy : 'son';
    const order = await store.createOrder({ dish, quantity, note, createdBy });
    res.status(201).json(order);
  } catch (err) { next(err); }
});

app.patch('/api/orders/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: '订单号不对' });
    const body = req.body || {};
    const fields = {};
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status)) return res.status(400).json({ error: '状态不对' });
      fields.status = body.status;
    }
    if (body.quantity !== undefined) {
      const quantity = Number(body.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
        return res.status(400).json({ error: '份数要是 1 到 20 的整数' });
      }
      fields.quantity = quantity;
    }
    if (!Object.keys(fields).length) return res.status(400).json({ error: '没有要改的内容' });
    const order = await store.updateOrder(id, fields);
    if (!order) return res.status(404).json({ error: '这道菜不在单子上了' });
    res.json(order);
  } catch (err) { next(err); }
});

app.delete('/api/orders/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: '订单号不对' });
    const ok = await store.deleteOrder(id);
    if (!ok) return res.status(404).json({ error: '这道菜不在单子上了' });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/orders/clear-done', async (req, res, next) => {
  try {
    const removed = await store.clearDone();
    res.json({ ok: true, removed });
  } catch (err) { next(err); }
});

app.post('/api/messages', async (req, res, next) => {
  try {
    const body = req.body || {};
    const text = cleanText(body.text, 200);
    if (!text) return res.status(400).json({ error: '留言不能为空，最多 200 个字' });
    const author = ROLES.includes(body.author) ? body.author : 'son';
    const msg = await store.createMessage({ author, text });
    res.status(201).json(msg);
  } catch (err) { next(err); }
});

app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: '服务器出错了，稍后再试' });
});

async function start() {
  await store.init();
  const port = Number(process.env.PORT) || 3000;
  return app.listen(port, '0.0.0.0', () => {
    console.log(`家里点菜已启动，端口 ${port}`);
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.error('启动失败', err);
    process.exit(1);
  });
}

module.exports = { app, start, store };
