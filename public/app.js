'use strict';

const MENU = [
  { cat: '荤菜', icon: 'drumstick', dishes: [
    ['红烧排骨', 'ribs'], ['糖醋里脊', 'sweet-pork'], ['可乐鸡翅', 'wings'], ['青椒肉丝', 'pepper-pork'],
    ['番茄炒蛋', 'eggs'], ['土豆炖牛肉', 'beef'], ['辣子鸡', 'chili-chicken', true], ['回锅肉', 'twice-cooked-pork', true],
  ] },
  { cat: '素菜', icon: 'leaf', dishes: [
    ['酸辣土豆丝', 'potatoes', true], ['清炒西兰花', 'broccoli'], ['干煸豆角', 'beans', true],
    ['地三鲜', 'disanxian'], ['蒜蓉生菜', 'lettuce'], ['麻婆豆腐', 'tofu', true],
  ] },
  { cat: '汤', icon: 'soup', dishes: [
    ['紫菜蛋花汤', 'seaweed-soup'], ['番茄鸡蛋汤', 'tomato-soup'], ['排骨玉米汤', 'corn-soup'],
  ] },
  { cat: '主食', icon: 'wheat', dishes: [
    ['米饭', 'rice'], ['蛋炒饭', 'fried-rice'], ['葱油拌面', 'noodles'], ['饺子', 'dumplings'],
  ] },
];

const STATUS_TEXT = { pending: '待做', cooking: '在做', done: '做好了', cancelled: '已取消' };
const STATUS_ORDER = ['pending', 'cooking', 'done', 'cancelled'];

let role = new URLSearchParams(location.search).get('role') === 'dad' ? 'dad' : 'son';
const dishImages = new Map(MENU.flatMap(({ dishes }) => dishes));
let lastState;
let currentRequest;
const busyOrders = new Set();

const $ = (id) => document.getElementById(id);
const ordersEl = $('orders');
const messagesEl = $('messages');

function icon(name) {
  return `<svg aria-hidden="true"><use href="assets/icons.svg#${name}"/></svg>`;
}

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
  toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json' },
    ...options,
  }).catch(() => { throw new Error('连接中断，请核对最新记录后再试'); });
  const data = await res.json().catch(() => { throw new Error('厨房暂时连不上，请稍后再试'); });
  if (!res.ok) throw new Error(data.error || '操作失败，稍后再试');
  return data;
}

function showView(id) {
  document.querySelectorAll('nav button').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.view === id);
    $(btn.dataset.view).classList.toggle('visible', btn.dataset.view === id);
  });
  if (id === 'orderCard') $('orderDot').hidden = true;
  if (id === 'msgCard') {
    $('msgDot').hidden = true;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
  window.scrollTo(0, 0);
}

function applyRole() {
  const dad = role === 'dad';
  document.body.classList.toggle('dad', dad);
  $('roleSon').setAttribute('aria-pressed', !dad);
  $('roleDad').setAttribute('aria-pressed', dad);
  $('greeting').textContent = dad ? '爸爸的厨房' : '今天想吃什么？';
  $('listTitle').textContent = dad ? '厨房点单' : '我的点单';
  $('roleHint').textContent = dad ? '洺辰点菜，这里接单。' : '你来点菜，爸爸下厨。';
  $('menuCard').setAttribute('aria-label', dad ? '给家里加菜' : '菜单');
  $('msgInput').placeholder = dad ? '回复洺辰…' : '给爸爸留言…';
  $('msgDot').hidden = $('orderDot').hidden = $('toast').hidden = true;
  showView(dad ? 'orderCard' : 'menuCard');
  if (lastState) renderState(lastState);
  refresh();
}

function renderMenu() {
  const categories = [{ cat: '全部', icon: 'layout-grid' }, ...MENU];
  $('categories').innerHTML = categories.map(({ cat, icon: symbol }, index) =>
    `<button data-filter="${esc(cat)}" aria-pressed="${index === 0}">${icon(symbol)}${esc(cat)}</button>`).join('');
  $('menu').innerHTML = MENU.map(({ cat, dishes }, group) =>
    dishes.map(([name, image, spicy], index) => `
      <button type="button" class="dish-btn" data-dish="${esc(name)}" data-cat="${esc(cat)}">
        <img src="images/${image}.webp" width="340" height="305" alt=""
             loading="${!group && index < 6 ? 'eager' : 'lazy'}">
        <span class="dish-label">${esc(name)}<span class="add">${icon('plus')}${icon('check')}</span></span>
        ${spicy ? '<span class="spicy">辣</span>' : ''}
        <span class="ordered" hidden><span class="ordered-text"></span><span class="menu-minus" data-minus-dish="${esc(name)}" role="button" aria-label="减少${esc(name)}份数">${icon('minus')}</span></span>
      </button>`).join('')).join('');
}

$('categories').addEventListener('click', (e) => {
  const filter = e.target.closest('button');
  if (!filter) return;
  const cat = filter.dataset.filter;
  // 选菜时分类栏停在屏幕上方，切换后从该分类的第一道菜开始。
  const scrolled = $('menuCard').getBoundingClientRect().top < 0;
  for (const btn of $('categories').children) btn.setAttribute('aria-pressed', btn === filter);
  for (const btn of $('menu').children) {
    btn.hidden = cat !== '全部' && btn.dataset.cat !== cat;
  }
  if (scrolled) $('menuCard').scrollIntoView({ block: 'start' });
});

function showQuantities(active) {
  const quantities = new Map();
  for (const o of active) {
    quantities.set(o.dish, (quantities.get(o.dish) || 0) + o.quantity);
  }
  for (const btn of $('menu').children) {
    const qty = quantities.get(btn.dataset.dish);
    const label = btn.querySelector('.ordered');
    label.hidden = !qty;
    btn.querySelector('.ordered-text').textContent = qty ? `已点 ${qty} 份` : '';
  }
  $('activeCount').hidden = !active.length;
  $('activeCount').textContent = active.length;
  $('activeCount').setAttribute('aria-label', `${active.length} 道菜待做或在做`);
}

function orderCard(o) {
  const actions = [];
  if (o.status === 'pending' || o.status === 'cooking') {
    actions.push(`
      <span class="qty">
        <button type="button" data-act="minus" data-id="${o.id}" aria-label="${o.quantity <= 1 ? `取消${esc(o.dish)}` : `减少${esc(o.dish)}份数`}">${icon('minus')}</button>
        <span>${o.quantity} 份</span>
        <button type="button" data-act="plus" data-id="${o.id}" aria-label="增加${esc(o.dish)}份数" ${o.quantity >= 20 ? 'disabled' : ''}>${icon('plus')}</button>
      </span>`);
  }
  if (role === 'dad' && o.status === 'pending') {
    actions.push(`<button type="button" class="act-btn start" data-act="cooking" data-id="${o.id}">${icon('cooking-pot')}开始做</button>`);
  }
  if (role === 'dad' && o.status === 'cooking') {
    actions.push(`<button type="button" class="act-btn finish" data-act="done" data-id="${o.id}">${icon('circle-check')}做好了</button>`);
  }
  if (role === 'son' && o.status === 'pending') {
    actions.push(`<button type="button" class="act-btn cancel" data-act="cancelled" data-id="${o.id}">取消这道</button>`);
  }
  const image = dishImages.get(o.dish);
  return `
    <div class="order ${o.status}" data-order="${o.id}">
      <div class="order-head">
        ${image ? `<img src="images/${image}.webp" width="68" height="60" alt="">` : ''}
        <div class="order-info">
          <span class="order-dish">${esc(o.dish)}</span>
          <div class="order-time">${o.created_by === 'dad' ? '爸爸' : '洺辰'} · ${fmtTime(o.created_at)}</div>
        </div>
        <div class="order-status">
          <span class="badge ${o.status}">${STATUS_TEXT[o.status]}</span>
          ${!actions.length ? `<span>${o.quantity} 份</span>` : ''}
        </div>
      </div>
      ${o.note ? `<div class="order-meta">${icon('notebook-pen')}<strong>备注：${esc(o.note)}</strong></div>` : ''}
      ${actions.length ? `<div class="order-actions">${actions.join('')}</div>` : ''}
    </div>`;
}

function renderState(state) {
  const orders = [...state.orders].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || b.id - a.id,
  );
  const pending = orders.filter((o) => o.status === 'pending');
  const cooking = orders.filter((o) => o.status === 'cooking');
  showQuantities([...pending, ...cooking]);
  const newCount = pending.filter((o) => o.created_by === 'son').length;
  $('pendingCount').textContent = [
    pending.length && `${pending.length} 待做`,
    cooking.length && `${cooking.length} 在做`,
  ].filter(Boolean).join(' · ');
  $('newOrders').hidden = role !== 'dad' || !newCount;
  $('newText').textContent = `新点单 · 洺辰点了 ${newCount} 道菜`;
  $('clearDone').hidden = orders.length === pending.length + cooking.length;
  const focus = ordersEl.contains(document.activeElement) ? document.activeElement.dataset : null;
  ordersEl.innerHTML = orders.length
    ? orders.map(orderCard).join('')
    : `<div class="empty">
        ${icon('cooking-pot')}
        ${role === 'dad' ? '还没有人点菜，爸爸先歇会儿吧。' : '还没点菜，挑两道爱吃的吧！'}
      </div>`;
  if (focus?.act) {
    ordersEl.querySelector(`[data-id="${focus.id}"][data-act="${focus.act}"]`)?.focus({ preventScroll: true });
  }
  for (const id of busyOrders) setOrderBusy(id, true);

  messagesEl.innerHTML = state.messages.length
    ? state.messages.map((m) => `
        <div class="msg${m.author === role ? ' own' : ''}">
          <span class="msg-who ${m.author}">${m.author === 'dad' ? '爸爸' : '洺辰'}</span>
          <span class="msg-time">${fmtTime(m.created_at)}</span>
          <div class="bubble">${esc(m.text)}</div>
        </div>`).join('')
    : `<div class="empty">${role === 'dad' ? '想和洺辰说点什么？' : '想和爸爸说点什么？'}</div>`;
}

function notifyChanges(state) {
  if (!lastState) return;
  const message = state.messages.at(-1);
  if (message && message.author !== role && message.id !== lastState.messages.at(-1)?.id) {
    toast(role === 'dad' ? '洺辰有新留言' : '爸爸有新留言');
    $('msgDot').hidden = $('msgCard').classList.contains('visible');
  }
  const previous = new Map(lastState.orders.map((o) => [o.id, o]));
  const updates = state.orders.filter((o) => {
    const old = previous.get(o.id);
    if (!old || old.created_at !== o.created_at) {
      return role === 'dad' && o.created_by === 'son' && o.status === 'pending';
    }
    return old.status !== o.status && !busyOrders.has(String(o.id));
  });
  if (!updates.length) return;
  const first = updates[0];
  const prefix = first.status === 'pending' ? '新点单！' : '';
  toast(`${prefix}${first.dish} · ${STATUS_TEXT[first.status]}`);
  $('orderDot').hidden = $('orderCard').classList.contains('visible');
}

async function refresh() {
  // 写入后立即重查，较早发出的查询即使晚返回也不能覆盖新状态。
  const request = api('/api/state');
  currentRequest = request;
  try {
    const state = await request;
    if (request !== currentRequest) return;
    $('network').hidden = true;
    $('sync').textContent = '已同步';
    if (JSON.stringify(state) === JSON.stringify(lastState)) return;
    notifyChanges(state);
    const newMessage = state.messages.at(-1)?.id !== lastState?.messages.at(-1)?.id;
    renderState(state);
    if (newMessage) messagesEl.scrollTop = messagesEl.scrollHeight;
    lastState = state;
  } catch {
    if (request !== currentRequest) return;
    $('network').hidden = false;
    $('sync').textContent = '重连中';
  } finally {
    if (currentRequest === request) currentRequest = null;
  }
}

async function placeOrder(dish, btn) {
  const note = $('noteInput').value;
  const custom = btn === $('customBtn');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ dish, quantity: 1, note: note.trim(), createdBy: role }),
    });
    if ($('noteInput').value === note) $('noteInput').value = '';
    if (custom && $('customDish').value.trim() === dish) $('customDish').value = '';
    toast(`已下单 · ${dish} 1 份`);
    btn.classList.add('added');
    setTimeout(() => {
      btn.classList.remove('added');
      btn.disabled = false;
    }, 1000);
    refresh();
  } catch (err) {
    btn.disabled = false;
    toast(err.message);
  }
}

const busyDishes = new Set();
async function decrementDish(dish) {
  if (busyDishes.has(dish)) return;
  busyDishes.add(dish);
  try {
    const state = await api('/api/state');
    const active = state.orders
      .filter((o) => o.dish === dish && (o.status === 'pending' || o.status === 'cooking'))
      .sort((a, b) => (a.status === b.status ? b.id - a.id : a.status === 'pending' ? -1 : 1));
    const order = active[0];
    if (!order) { toast('这道菜不在单子上了'); return; }
    if (order.quantity <= 1) {
      if (!confirm(`取消${dish}吗？`)) return;
      await api(`/api/orders/${order.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) });
      toast(`已取消 · ${dish}`);
    } else {
      await api(`/api/orders/${order.id}`, { method: 'PATCH', body: JSON.stringify({ quantity: order.quantity - 1 }) });
      toast(`已减 1 份 · ${dish}`);
    }
  } catch (err) {
    toast(err.message);
  } finally {
    busyDishes.delete(dish);
    refresh();
  }
}

$('menu').addEventListener('click', (e) => {
  const minus = e.target.closest('[data-minus-dish]');
  if (minus) { decrementDish(minus.dataset.minusDish); return; }
  const btn = e.target.closest('[data-dish]');
  if (btn) placeOrder(btn.dataset.dish, btn);
});

$('customToggle').addEventListener('click', () => {
  const row = $('customRow');
  row.hidden = !row.hidden;
  $('customToggle').setAttribute('aria-expanded', !row.hidden);
  if (!row.hidden) $('customDish').focus();
});
$('customBtn').addEventListener('click', () => {
  const dish = $('customDish').value.trim();
  if (!dish) { $('customDish').focus(); toast('先写菜名'); return; }
  placeOrder(dish, $('customBtn'));
});
$('customDish').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) $('customBtn').click();
});

function setOrderBusy(id, busy) {
  const row = ordersEl.querySelector(`[data-order="${id}"]`);
  if (row) row.inert = busy;
}

ordersEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.dataset.id;
  const act = btn.dataset.act;
  if (act === 'cancelled' && !confirm('取消这道菜吗？')) return;
  if (busyOrders.has(id)) return;
  busyOrders.add(id);
  setOrderBusy(id, true);
  try {
    if (act === 'plus' || act === 'minus') {
      const state = await api('/api/state');
      const order = state.orders.find((o) => String(o.id) === id);
      if (!order) return;
      if (act === 'minus' && order.quantity <= 1) {
        if (!confirm('取消这道菜吗？')) return;
        await api(`/api/orders/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) });
        toast('已取消');
      } else {
        const quantity = Math.min(20, Math.max(1, order.quantity + (act === 'plus' ? 1 : -1)));
        await api(`/api/orders/${id}`, { method: 'PATCH', body: JSON.stringify({ quantity }) });
      }
    } else {
      await api(`/api/orders/${id}`, { method: 'PATCH', body: JSON.stringify({ status: act }) });
      toast(act === 'cooking' ? '开始做了' : act === 'done' ? '做好了，开饭' : '已取消');
    }
  } catch (err) {
    toast(err.message);
  } finally {
    await refresh();
    busyOrders.delete(id);
    setOrderBusy(id, false);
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
  if (!text) { $('msgInput').focus(); toast('先写留言'); return; }
  $('msgBtn').disabled = true;
  try {
    await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ author: role, text }),
    });
    if ($('msgInput').value.trim() === text) $('msgInput').value = '';
    toast('留言已发送');
    refresh();
  } catch (err) {
    toast(err.message);
  } finally {
    $('msgBtn').disabled = false;
  }
}
$('msgBtn').addEventListener('click', sendMessage);
$('msgInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) $('msgBtn').click();
});

function switchRole(nextRole) {
  role = nextRole;
  const url = new URL(location.href);
  url.searchParams.set('role', role);
  history.replaceState(null, '', url);
  applyRole();
}
$('roleSon').addEventListener('click', () => switchRole('son'));
$('roleDad').addEventListener('click', () => switchRole('dad'));
document.querySelectorAll('nav button').forEach((btn) => {
  btn.addEventListener('click', () => showView(btn.dataset.view));
});

renderMenu();
applyRole();
setInterval(() => { if (!currentRequest) refresh(); }, 3000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});
