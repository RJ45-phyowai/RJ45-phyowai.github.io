// Point of sale screen: product search / scan, cart, split payments, credit, receipt
import { h, clear, field, modal, toast, confirmBox, money, num, uid, addMonths, fmtDate, parseDate, sum } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';
import { saleHTML, printHTML, saleText, shareText } from '../receipt.js';
import { openScanner, scanSupported } from '../scan.js';
import { pickCustomer } from './customers.js';

// cart survives navigating to other screens
const cart = { lines: [], customer: null, disc: 0, discMode: 'ks', pays: [{ method: 'cash', amount: '' }], payTouched: false, dueDate: '', note: '', open: false };
let payInput0 = null;
let q = '', cat = 'all';
let listEl, cartEl, rootEl, barEl;

export const title = () => t('nav_sell');
export function render(root) {
  rootEl = root;
  const search = h('input', { class: 'input big-input', type: 'search', placeholder: t('search_scan'), autocomplete: 'off', autofocus: true, value: q,
    oninput: e => { q = e.target.value; renderList(); },
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); onEnter(search); } } });
  listEl = h('div', { class: 'grid-products' });
  cartEl = h('aside', { class: 'cart' });
  barEl = h('button', { class: 'cartbar', type: 'button', onclick: () => { cart.open = true; rootEl.classList.add('cart-open'); } });
  const chips = h('div', { class: 'chips' }, ['all', ...S.CATEGORIES].map(c =>
    h('button', { type: 'button', class: 'chip' + (cat === c ? ' on' : ''), onclick: e => { cat = c; chips.querySelectorAll('.chip').forEach(x => x.classList.remove('on')); e.currentTarget.classList.add('on'); renderList(); } }, c === 'all' ? t('all') : t('cat_' + c))));
  clear(root, h('div', { class: 'sell' + (cart.open ? ' cart-open' : '') },
    h('section', { class: 'catalog' },
      h('div', { class: 'row' }, search, scanSupported() ? h('button', { class: 'btn', type: 'button', title: t('scan'), onclick: () => openScanner(code => { handleCode(code); return true; }) }, '📷') : null),
      chips, listEl),
    cartEl, barEl));
  rootEl = root.firstChild;
  renderList(); renderCart();
}
export function onData() { if (listEl?.isConnected) renderList(); }

function stockOf(p) { return S.tracksStock(p) ? (p.track_imei ? S.imeisInStock(S.state.branchId, p.id).length : S.stockQty(S.state.branchId, p.id)) : null; }

function renderList() {
  const ql = q.trim().toLowerCase();
  let ps = S.activeProducts().filter(p => cat === 'all' || p.category === cat);
  if (ql) ps = ps.filter(p => [p.name, p.sku, p.barcode].some(x => (x || '').toLowerCase().includes(ql)) ||
    (p.track_imei && S.imeisInStock(S.state.branchId, p.id).some(i => i.toLowerCase().includes(ql.toUpperCase().toLowerCase()))));
  ps.sort((a, b) => a.name.localeCompare(b.name));
  clear(listEl, ps.length ? ps.slice(0, 80).map(p => {
    const st = stockOf(p);
    return h('button', { type: 'button', 'data-cat': p.category, class: 'pcard' + (st !== null && st <= 0 ? ' out' : ''), onclick: () => addProduct(p) },
      h('div', { class: 'pname' }, p.name),
      h('div', { class: 'row between' }, h('b', {}, money(p.price)),
        st === null ? h('span', { class: 'badge' }, t('cat_service')) : h('span', { class: 'badge ' + (st <= 0 ? 'bad' : st <= (p.min_stock || 0) ? 'warn' : 'ok') }, st)));
  }) : h('div', { class: 'empty' }, S.products().length ? t('no_results') : t('no_products_hint')));
}

function onEnter(input) {
  const v = input.value.trim();
  if (!v) return;
  if (handleCode(v)) { input.value = ''; q = ''; renderList(); return; }
  const ql = v.toLowerCase();
  const m = S.activeProducts().filter(p => [p.name, p.sku, p.barcode].some(x => (x || '').toLowerCase().includes(ql)));
  if (m.length === 1) { addProduct(m[0]); input.value = ''; q = ''; renderList(); }
  else if (!m.length) toast(t('not_found'), 'bad');
}

// scanned/typed code: an in-stock IMEI at this branch, or a barcode/SKU
export function handleCode(code) {
  code = code.trim(); if (!code) return false;
  const imei = code.toUpperCase();
  const e = S.imeiHere(imei);
  if (e && S.product(e.pid)) { addImei(S.product(e.pid), imei); return true; }
  if (S.idx.imei.has(imei) && !e) { toast(t('imei_not_here', { imei }), 'bad'); return true; }
  const p = S.findByCode(code);
  if (p) { addProduct(p); return true; }
  return false;
}

function addProduct(p) {
  if (S.tracksStock(p) && p.track_imei) return pickImei(p);
  const ex = cart.lines.find(l => l.product_id === p.id && !l.imei);
  if (ex) ex.qty++;
  else cart.lines.push({ key: uid(), product_id: p.id, name: p.name, category: p.category, qty: 1, price: p.price, tracked: S.tracksStock(p), warranty_months: p.warranty_months || 0 });
  renderCart();
}
function addImei(p, imei) {
  if (cart.lines.some(l => l.imei === imei)) return toast(t('already_in_cart'), 'bad');
  cart.lines.push({ key: uid(), product_id: p.id, name: p.name, category: p.category, qty: 1, price: p.price, imei, tracked: true, warranty_months: p.warranty_months || 0 });
  renderCart();
}

function pickImei(p) {
  const inCart = new Set(cart.lines.map(l => l.imei));
  const all = S.imeisInStock(S.state.branchId, p.id).filter(i => !inCart.has(i));
  const sel = new Set();
  const list = h('div', { class: 'list' });
  const f = h('input', { class: 'input', type: 'search', placeholder: 'IMEI / SN', autocomplete: 'off',
    oninput: () => draw(), onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); const m = all.filter(i => i.includes(f.value.trim().toUpperCase())); if (m.length === 1) { addImei(p, m[0]); mm.close(); } } } });
  const draw = () => {
    const v = f.value.trim().toUpperCase();
    const m = all.filter(i => i.includes(v)).slice(0, 100);
    clear(list, m.length ? m.map(i => h('label', { class: 'li' }, h('input', { type: 'checkbox', checked: sel.has(i), onchange: e => e.target.checked ? sel.add(i) : sel.delete(i) }), h('span', { class: 'mono' }, i))) :
      h('div', { class: 'empty' }, all.length ? t('no_results') : t('no_imei_stock')));
  };
  const mm = modal(`${p.name} — ${t('choose_imei')}`, h('div', {}, f, list), {
    actions: [h('button', { class: 'btn primary', type: 'button', onclick: () => { [...sel].forEach(i => addImei(p, i)); mm.close(); } }, t('add_selected'))],
  });
  draw();
}

// ---- totals
function calc() {
  const subtotal = sum(cart.lines, l => l.qty * l.price);
  const disc = +cart.disc || 0;
  const discount = Math.min(subtotal, Math.max(0, Math.round(cart.discMode === '%' ? subtotal * disc / 100 : disc)));
  const total = subtotal - discount;
  const paid = sum(cart.pays, p => +p.amount);
  return { subtotal, discount, total, paid, due: Math.max(0, total - paid), change: Math.max(0, paid - total) };
}

let totalsEls = {};
// Until the cashier edits the payment, a single payment row always equals the full total (typical cash sale).
function autoFill() {
  if (cart.payTouched || cart.pays.length !== 1) return;
  const total = calc().total;
  cart.pays[0].amount = total > 0 ? String(total) : '';
  if (payInput0) payInput0.value = cart.pays[0].amount;
}
function updateTotals() {
  autoFill();
  const c = calc();
  totalsEls.sub && (totalsEls.sub.textContent = money(c.subtotal));
  totalsEls.total && (totalsEls.total.textContent = money(c.total));
  totalsEls.due && (totalsEls.due.textContent = money(c.due));
  totalsEls.dueRow && (totalsEls.dueRow.style.display = c.due > 0 ? '' : 'none');
  totalsEls.chg && (totalsEls.chg.textContent = money(c.change));
  totalsEls.chgRow && (totalsEls.chgRow.style.display = c.change > 0 ? '' : 'none');
  totalsEls.dateRow && (totalsEls.dateRow.style.display = c.due > 0 ? '' : 'none');
  totalsEls.go && (totalsEls.go.disabled = !cart.lines.length);
  totalsEls.go && (totalsEls.go.textContent = `${t('charge')} ${money(c.total)}`);
  const n = sum(cart.lines, l => l.qty);
  clear(barEl, h('span', {}, `🛒 ${n}`), h('b', {}, money(c.total)), h('span', {}, t('view_cart')));
  barEl.style.display = n ? '' : 'none';
}

function renderCart() {
  const canPrice = S.can('price_edit');
  const lines = cart.lines.length ? cart.lines.map(l => h('div', { class: 'cline' },
    h('div', { class: 'grow' }, h('div', { class: 'pname' }, l.name), l.imei ? h('div', { class: 'mono muted' }, l.imei) : null,
      h('div', { class: 'row' },
        canPrice ? h('input', { class: 'input sm', type: 'number', min: 0, value: l.price, 'aria-label': t('price'), oninput: e => { l.price = Math.max(0, +e.target.value || 0); updateTotals(); amt.textContent = ''; } }) : h('span', {}, money(l.price)),
        l.imei ? null : h('div', { class: 'stepper' },
          h('button', { type: 'button', class: 'btn', onclick: () => { l.qty = Math.max(1, l.qty - 1); renderCart(); } }, '−'),
          h('input', { class: 'input sm', type: 'number', min: 1, value: l.qty, onchange: e => { l.qty = Math.max(1, Math.floor(+e.target.value || 1)); renderCart(); } }),
          h('button', { type: 'button', class: 'btn', onclick: () => { l.qty++; renderCart(); } }, '+')))),
    h('div', { class: 'r' }, h('b', {}, money(l.qty * l.price)), h('button', { class: 'btn ghost', type: 'button', 'aria-label': t('delete'), onclick: () => { cart.lines = cart.lines.filter(x => x !== l); renderCart(); } }, '✕'))
  )) : [h('div', { class: 'empty' }, t('cart_empty'))];
  const amt = { textContent: '' };

  totalsEls = {};
  const sub = totalsEls.sub = h('b', {}), tot = totalsEls.total = h('b', { class: 'big' });
  const due = totalsEls.due = h('b', {}), chg = totalsEls.chg = h('b', {});
  payInput0 = null;
  const payRows = h('div', {}, cart.pays.map((p, i) => h('div', { class: 'row pay' },
    h('select', { class: 'input', onchange: e => p.method = e.target.value }, S.METHODS.map(m => h('option', { value: m, selected: p.method === m }, t('pay_' + m)))),
    (() => { const inp = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric', placeholder: t('amount'), value: p.amount, oninput: e => { p.amount = e.target.value; cart.payTouched = true; updateTotals(); } }); if (i === 0) payInput0 = inp; return inp; })(),
    h('button', { class: 'btn', type: 'button', title: t('fill_remaining'), onclick: () => { const c = calc(); p.amount = String(+p.amount + Math.max(0, c.total - c.paid)); cart.payTouched = true; renderCart(); } }, '＝'),
    cart.pays.length > 1 ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { cart.pays.splice(i, 1); if (cart.pays.length === 1) cart.payTouched = false; renderCart(); } }, '✕') : null)));
  const go = totalsEls.go = h('button', { class: 'btn primary xl', type: 'button', onclick: checkout }, t('charge'));

  clear(cartEl,
    h('div', { class: 'cart-h' }, h('h3', {}, t('cart')), h('button', { class: 'btn ghost cart-x', type: 'button', onclick: () => { cart.open = false; rootEl.classList.remove('cart-open'); } }, '✕'),
      cart.lines.length ? h('button', { class: 'btn ghost', type: 'button', onclick: async () => { if (await confirmBox(t('clear_cart'), { danger: true })) { resetCart(); renderCart(); } } }, t('clear')) : null),
    h('div', { class: 'cart-lines' }, lines),
    h('div', { class: 'cart-foot' },
      h('div', { class: 'row' },
        h('button', { class: 'btn grow', type: 'button', onclick: () => pickCustomer(c => { cart.customer = c; renderCart(); }) }, '👤 ' + (cart.customer ? cart.customer.name : t('walk_in'))),
        cart.customer ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { cart.customer = null; renderCart(); } }, '✕') : null),
      h('div', { class: 'row between' }, h('span', {}, t('subtotal')), sub),
      h('div', { class: 'row between' }, h('span', {}, t('discount')),
        h('div', { class: 'row' },
          h('input', { class: 'input sm', type: 'number', min: 0, value: cart.disc || '', placeholder: '0', oninput: e => { cart.disc = e.target.value; updateTotals(); } }),
          h('button', { class: 'btn', type: 'button', onclick: () => { cart.discMode = cart.discMode === '%' ? 'ks' : '%'; renderCart(); } }, cart.discMode === '%' ? '%' : 'Ks'))),
      h('div', { class: 'row between total' }, h('span', {}, t('total')), tot),
      payRows,
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { cart.payTouched = true; cart.pays.push({ method: 'cash', amount: '' }); renderCart(); } }, '+ ' + t('add_payment')),
      totalsEls.chgRow = h('div', { class: 'row between ok-text' }, h('span', {}, t('change')), chg),
      totalsEls.dueRow = h('div', { class: 'row between bad-text' }, h('b', {}, t('balance_due')), due),
      totalsEls.dateRow = h('div', { class: 'row' }, h('span', { class: 'grow' }, t('due_date')),
        h('input', { class: 'input', type: 'date', value: cart.dueDate, onchange: e => cart.dueDate = e.target.value })),
      h('input', { class: 'input', placeholder: t('note'), value: cart.note, oninput: e => cart.note = e.target.value }),
      go));
  updateTotals();
}

function resetCart() {
  Object.assign(cart, { lines: [], customer: null, disc: 0, discMode: 'ks', pays: [{ method: 'cash', amount: '' }], payTouched: false, dueDate: '', note: '', open: false });
  rootEl && rootEl.classList.remove('cart-open');
}

let busy = false;
async function checkout() {
  if (busy || !cart.lines.length) return;
  const c = calc(), sh = S.shop();
  if (cart.lines.some(l => !(l.price >= 0) || !(l.qty >= 1))) return toast(t('err_invalid'), 'bad');
  if (S.state.user.role === 'cashier' && c.discount > c.subtotal * (sh.cashier_max_discount_pct ?? 10) / 100)
    return toast(t('err_discount_limit', { pct: sh.cashier_max_discount_pct ?? 10 }), 'bad');
  if (c.due > 0 && !cart.customer) return toast(t('err_need_customer'), 'bad');
  if (c.change > 0 && sum(cart.pays.filter(p => p.method === 'cash'), p => +p.amount) < c.change) return toast(t('err_overpay'), 'bad');
  const short = cart.lines.filter(l => l.tracked && !l.imei && S.stockQty(S.state.branchId, l.product_id) < l.qty);
  if (short.length && !await confirmBox(t('low_stock_confirm', { names: short.map(l => l.name).join(', ') }), { okText: t('sell_anyway') })) return;
  busy = true;
  try {
    const id = uid(), ts = Date.now(), no = await S.nextNo('S');
    // cash returned as change is not income: take it off the cash rows
    let chg = c.change;
    const payments = cart.pays.filter(p => +p.amount > 0).map(p => ({ method: p.method, amount: +p.amount }));
    for (let i = payments.length - 1; i >= 0 && chg > 0; i--) if (payments[i].method === 'cash') { const d = Math.min(chg, payments[i].amount); payments[i].amount -= d; chg -= d; }
    const lines = cart.lines.map(l => ({ product_id: l.product_id, name: l.name, category: l.category, qty: l.qty, price: l.price, imei: l.imei || '',
      tracked: l.tracked, warranty_months: l.warranty_months, warranty_until: l.warranty_months ? addMonths(ts, l.warranty_months) : 0 }));
    const sale = { id, receipt_no: no, branch_id: S.state.branchId, ts, user_id: S.state.user.id, user_name: S.state.user.name,
      customer_id: cart.customer?.id || '', customer_name: cart.customer?.name || '', lines, subtotal: c.subtotal, discount: c.discount, total: c.total,
      payments: payments.filter(p => p.amount > 0), tendered: c.paid, change: c.change, due: c.due,
      due_date: c.due > 0 && cart.dueDate ? parseDate(cart.dueDate) : 0, note: cart.note.trim() };
    const moves = lines.map((l, i) => l.tracked && { id: `sm:${id}:${i}`, branch_id: S.state.branchId, product_id: l.product_id, qty: -l.qty, imei: l.imei, reason: 'sale', ref: id, ts }).filter(Boolean);
    await S.commit([['sales', sale], ...moves.map(m => ['stock_moves', m])]);
    resetCart(); renderCart(); renderList();
    showReceipt(sale);
    if (localStorage.getItem('autoprint') === '1') printHTML(saleHTML(sale));
  } catch (e) { console.error(e); toast(t('err_save') + ': ' + e.message, 'bad'); }
  finally { busy = false; }
}

export function showReceipt(sale) {
  const m = modal(t('receipt') + ' ' + sale.receipt_no, h('div', { class: 'paper', innerHTML: saleHTML(sale) }), {
    actions: [
      h('button', { class: 'btn', type: 'button', onclick: async () => { const r = await shareText(saleText(sale)); if (r === 'copied') toast(t('copied')); } }, t('share')),
      h('button', { class: 'btn', type: 'button', onclick: () => printHTML(saleHTML(sale)) }, '🖨 ' + t('print')),
      h('button', { class: 'btn primary', type: 'button', onclick: () => m.close() }, t('new_sale'))],
  });
}
