'use strict';

/* 内存模式自测：起服务 -> 点菜 -> 改状态/份数 -> 留言 -> 清理 */
const { spawn } = require('child_process');
const assert = require('assert');

const PORT = 34567;
const BASE = `http://127.0.0.1:${PORT}`;

async function req(path, options = {}) {
  const res = await fetch(BASE + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function waitReady() {
  for (let i = 0; i < 50; i++) {
    try {
      const { status, data } = await req('/healthz');
      if (status === 200 && data.ok) return;
    } catch { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('服务没起来');
}

async function main() {
  const env = { ...process.env, PORT: String(PORT) };
  delete env.DATABASE_URL;
  const child = spawn('node', ['server.js'], { env, stdio: 'pipe' });
  try {
    await waitReady();

    const home = await fetch(BASE + '/');
    assert.strictEqual(home.status, 200);
    assert.ok((await home.text()).includes('家里点菜'), '首页应包含标题');

    let r = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ dish: '红烧排骨', quantity: 1, note: '少辣', createdBy: 'son' }),
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    assert.strictEqual(r.data.status, 'pending');
    const id = r.data.id;

    r = await req('/api/orders', { method: 'POST', body: JSON.stringify({ dish: '' }) });
    assert.strictEqual(r.status, 400, '空菜名应被拒');

    r = await req(`/api/orders/${id}`, {
      method: 'PATCH', body: JSON.stringify({ status: 'cooking' }),
    });
    assert.strictEqual(r.data.status, 'cooking');

    r = await req(`/api/orders/${id}`, {
      method: 'PATCH', body: JSON.stringify({ quantity: 2 }),
    });
    assert.strictEqual(r.data.quantity, 2);

    r = await req(`/api/orders/${id}`, {
      method: 'PATCH', body: JSON.stringify({ status: 'bogus' }),
    });
    assert.strictEqual(r.status, 400, '非法状态应被拒');

    r = await req('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ author: 'dad', text: '排骨在炖了，半小时' }),
    });
    assert.strictEqual(r.status, 201);

    r = await req('/api/state');
    assert.strictEqual(r.data.orders.length, 1);
    assert.strictEqual(r.data.messages.length, 1);
    assert.strictEqual(r.data.messages[0].author, 'dad');

    await req(`/api/orders/${id}`, {
      method: 'PATCH', body: JSON.stringify({ status: 'done' }),
    });
    r = await req('/api/orders/clear-done', { method: 'POST', body: '{}' });
    assert.strictEqual(r.data.removed, 1);

    r = await req('/api/state');
    assert.strictEqual(r.data.orders.length, 0);

    console.log('PASS 全部测试通过');
  } finally {
    child.kill();
  }
}

main().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
