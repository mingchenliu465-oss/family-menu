'use strict';

const MENU = [
  { cat: '荤菜', dishes: [
    ['红烧排骨'], ['糖醋里脊'], ['可乐鸡翅'], ['青椒肉丝'],
    ['番茄炒蛋'], ['土豆炖牛肉'], ['辣子鸡', true], ['回锅肉', true],
  ] },
  { cat: '素菜', dishes: [
    ['酸辣土豆丝', true], ['清炒西兰花'], ['干煸豆角', true],
    ['地三鲜'], ['蒜蓉生菜'], ['麻婆豆腐', true],
  ] },
  { cat: '汤', dishes: [
    ['紫菜蛋花汤'], ['番茄鸡蛋汤'], ['排骨玉米汤'],
  ] },
  { cat: '主食', dishes: [
    ['米饭'], ['蛋炒饭'], ['葱油拌面'], ['饺子'],
  ] },
];

const STATUS_TEXT = { pending: '待做', cooking: '在做', done: '做好了', cancelled: '已取消' };
const STATUS_ORDER = ['pending', 'cooking', 'done', 'cancelled'];

let role = 'son';
const params = new URLSearchParams(location.search);
if (params.get('role') === 'dad' || params.get('role') === 'son') {
  role = params.get('role');
  localStorage.setItem('family-menu-role', role);
} else if (localStorage.getItem('family-menu-role') === 'dad') {
  role = 'dad';
}

const $ = (id) => document.getElementById(id);
const ordersEl = $('orders');
const messagesEl = $('messages');
let lastStateJson = '';

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function fmtTime(iso) {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })
    === today.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
  const hm = d.toLocaleTimeString('zh-CN', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  if (sameDay) return hm;
  const md = d.toLocaleDateString('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric',
  });
  return `${md} ${hm}`;
}

let toastTimer = null;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '操作失败，稍后再试');
  return data;
}

function applyRole() {
  $('roleSon').classList.toggle('active', role === 'son');
  $('roleDad').classList.toggle('active', role === 'dad');
  $('roleHint').textContent = role === 'dad'
    ? '洺辰点了什么，这里马上能看到'
    : '洺辰点菜，爸爸那边马上能看到';
  $('menuTitle').textContent = role === 'dad'
    ? '菜单（点一下也能加菜）'
    : '想吃什么，点一下就下单';
  $('msgInput').placeholder = role === 'dad' ? '回复洺辰' : '给爸爸留言';
  lastStateJson = '';
  refresh();
}

function renderMenu() {
  $('menu').innerHTML = MENU.map(({ cat, dishes }) => `
    <div class="menu-cat">
      <h3>${esc(cat)}</h3>
      <div class="dish-grid">
        ${dishes.map(([name, spicy]) => `
          <button type="button" class="dish-btn" data-dish="${esc(name)}">
            ${esc(name)}${spicy ? '<span class="spicy">辣</span>' : ''}
          </button>`).join('')}
      </div>
    </div>`).join('');
}

function orderCard(o) {
  const actions = [];
  if (o.status === 'pending' || o.status === 'cooking') {
    actions.push(`
      <span class="qty">
        <button type="button" data-act="minus" data-id="${o.id}" aria-label="减少份数">−</button>
        <span>${o.quantity} 份</span>
        <button type="button" data-act="plus" data-id="${o.id}" aria-label="增加份数">+</button>
      </span>`);
  }
  if (role === 'dad' && o.status === 'pending') {
    actions.push(`<button type="button" class="act-btn start" data-act="cooking" data-id="${o.id}">开始做</button>`);
  }
  if (role === 'dad' && o.status === 'cooking') {
    actions.push(`<button type="button" class="act-btn finish" data-act="done" data-id="${o.id}">做好了</button>`);
  }
  if (role === 'son' && o.status === 'pending') {
    actions.push(`<button type="button" class="act-btn cancel" data-act="cancelled" data-id="${o.id}">取消这道</button>`);
  }
  return `
    <div class="order ${o.status}">
      <div class="order-head">
        <span class="order-dish">${esc(o.dish)}</span>
        <span class="badge ${o.status}">${STATUS_TEXT[o.status] || o.status}</span>
        ${o.status === 'done' || o.status === 'cancelled' ? `<span>${o.quantity} 份</span>` : ''}
      </div>
      <div class="order-meta">
        ${fmtTime(o.created_at)} 点的${o.note ? ` · 备注：${esc(o.note)}` : ''}
      </div>
      ${actions.length ? `<div class="order-actions">${actions.join('')}</div>` : ''}
    </div>`;
}

function renderState(state) {
  const orders = [...state.orders].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || b.id - a.id,
  );
  const pending = orders.filter((o) => o.status === 'pending' || o.status === 'cooking').length;
  $('pendingCount').textContent = pending ? `（${pending} 道待做）` : '';
  ordersEl.innerHTML = orders.length
    ? orders.map(orderCard).join('')
    : '<div class="empty">还没点菜，洺辰想吃什么？</div>';

  messagesEl.innerHTML = state.messages.length
    ? state.messages.map((m) => `
        <div class="msg">
          <span class="msg-who ${m.author}">${m.author === 'dad' ? '爸爸' : '洺辰'}</span>
          <span class="msg-time">${fmtTime(m.created_at)}</span>
          <div>${esc(m.text)}</div>
        </div>`).join('')
    : '<div class="empty">还没有留言</div>';
}

async function refresh() {
  try {
    const state = await api('/api/state');
    const json = JSON.stringify(state) + role;
    if (json !== lastStateJson) {
      lastStateJson = json;
      renderState(state);
    }
  } catch {
    // 网络抖动时不打扰，下一轮轮询再试
  }
}

async function placeOrder(dish, btn) {
  const note = $('noteInput').value.trim();
  try {
    await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ dish, quantity: 1, note, createdBy: role }),
    });
    $('noteInput').value = '';
    toast(`已点：${dish}`);
    if (btn) {
      const original = btn.innerHTML;
      btn.classList.add('added');
      btn.textContent = '已点 ✓';
      setTimeout(() => { btn.classList.remove('added'); btn.innerHTML = original; }, 1200);
    }
    refresh();
  } catch (err) {
    toast(err.message);
  }
}

$('menu').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-dish]');
  if (btn) placeOrder(btn.dataset.dish, btn);
});

$('customBtn').addEventListener('click', () => {
  const dish = $('customDish').value.trim();
  if (!dish) { toast('先写菜名'); return; }
  $('customDish').value = '';
  placeOrder(dish, null);
});
$('customDish').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('customBtn').click();
});

ordersEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.dataset.id;
  const act = btn.dataset.act;
  try {
    if (act === 'plus' || act === 'minus') {
      const state = await api('/api/state');
      const order = state.orders.find((o) => String(o.id) === id);
      if (!order) return;
      const quantity = Math.min(20, Math.max(1, order.quantity + (act === 'plus' ? 1 : -1)));
      await api(`/api/orders/${id}`, { method: 'PATCH', body: JSON.stringify({ quantity }) });
    } else {
      await api(`/api/orders/${id}`, { method: 'PATCH', body: JSON.stringify({ status: act }) });
      toast(act === 'cooking' ? '开始做了' : act === 'done' ? '做好了，开饭' : '已取消');
    }
    refresh();
  } catch (err) {
    toast(err.message);
  }
});

$('clearDone').addEventListener('click', async () => {
  if (!confirm('清掉所有已完成和已取消的菜？')) return;
  try {
    const { removed } = await api('/api/orders/clear-done', { method: 'POST', body: '{}' });
    toast(removed ? `清掉了 ${removed} 道` : '没有可清的');
    refresh();
  } catch (err) {
    toast(err.message);
  }
});

async function sendMessage() {
  const text = $('msgInput').value.trim();
  if (!text) { toast('先写留言'); return; }
  try {
    await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ author: role, text }),
    });
    $('msgInput').value = '';
    refresh();
  } catch (err) {
    toast(err.message);
  }
}
$('msgBtn').addEventListener('click', sendMessage);
$('msgInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendMessage();
});

$('roleSon').addEventListener('click', () => {
  role = 'son';
  localStorage.setItem('family-menu-role', role);
  applyRole();
});
$('roleDad').addEventListener('click', () => {
  role = 'dad';
  localStorage.setItem('family-menu-role', role);
  applyRole();
});

renderMenu();
applyRole();
setInterval(refresh, 3000);
