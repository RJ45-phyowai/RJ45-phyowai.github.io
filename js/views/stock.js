// Stock: products, per-branch quantities, IMEI lists, receiving, adjustments, inter-branch transfers, conflict alerts
import { openLabels } from './labels.js';
import { suppliers, drawSuppliers } from './suppliers.js';
import { h, clear, field, modal, toast, confirmBox, money, num, fmtDT, fmtDate, uid, tabs, debounce, csv, download } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';
import * as sync from '../sync.js';
import { openScanner, scanSupported } from '../scan.js';
import { printHTML } from '../receipt.js';
import { openImport } from './import.js';

export const title = () => t('nav_stock');
let tab = 'products', q = '', cat = 'all', body;

export function render(root) {
  body = h('div', {});
  clear(root, h('div', { class: 'page' }, h('div', { id: 'stock-tabs' }), body));
  draw();
}
export const onData = () => body?.isConnected && draw(false); // background data changes repaint from cache; never re-fetch (that looped)

function tabBar() {
  const inc = S.incomingTransfers().length, al = alertCount();
  const items = [['products', t('products')], ['transfers', t('transfers'), inc || ''],
    ...(S.can('alerts') ? [['alerts', t('alerts'), al || '']] : []), ...(S.can('stock_in') ? [['suppliers', t('suppliers')]] : []), ...(S.can('adjust') ? [['count', t('stock_count')]] : []), ...(S.can('stock_in') ? [['history', t('history')]] : [])];
  return tabs(items, tab, k => { tab = k; draw(); });
}
function alertCount() {
  const srv = (S.state.alerts?.list || []).length;
  return srv || S.localAlerts().length;
}

function draw(fresh = true) {
  const tb = document.getElementById('stock-tabs');
  if (tb) clear(tb, tabBar());
  if (tab === 'products') drawProducts();
  else if (tab === 'transfers') drawTransfers();
  else if (tab === 'alerts') fresh ? drawAlerts() : paintAlerts();
  else if (tab === 'count') drawCount(fresh);
  else if (tab === 'suppliers') drawSuppliers(body);
  else drawHistory();
}

// ---------- products ----------
function qtyAt(b, p) { return p.track_imei ? S.imeisInStock(b, p.id).length : S.stockQty(b, p.id); }

let keepFocus = false;
function drawProducts() {
  const bs = S.isOwner() ? S.branches() : [S.branch()];
  const ql = q.trim().toLowerCase();
  let ps = S.products().filter(p => (cat === 'all' || p.category === cat) && (!ql || [p.name, p.sku, p.barcode].some(x => (x || '').toLowerCase().includes(ql)) ||
    (p.track_imei && bs.some(b => S.imeisInStock(b.id, p.id).some(i => i.toLowerCase().includes(ql))))));
  ps.sort((a, b) => a.name.localeCompare(b.name));
  const search = h('input', { class: 'input', type: 'search', placeholder: t('search_scan'), value: q, autofocus: true, oninput: debounce(e => { q = e.target.value; keepFocus = true; drawProducts(); }, 120) });
  const catSel = h('select', { class: 'input', onchange: e => { cat = e.target.value; drawProducts(); } }, ['all', ...S.CATEGORIES].map(c => h('option', { value: c, selected: c === cat }, c === 'all' ? t('all') : t('cat_' + c))));
  const showCost = S.can('cost_view');
  clear(body,
    h('div', { class: 'row wrap' }, search, catSel,
      S.can('products_edit') ? h('button', { class: 'btn primary', type: 'button', onclick: () => editProduct() }, '+ ' + t('add_product')) : null,
      S.can('stock_in') ? h('button', { class: 'btn', type: 'button', onclick: () => receiveStock() }, '⬇ ' + t('receive_stock')) : null,
      S.can('products_edit') ? h('button', { class: 'btn', type: 'button', onclick: openImport }, '⬆ ' + t('imp_title')) : null,
      S.can('transfer') ? h('button', { class: 'btn', type: 'button', onclick: () => newTransfer() }, '⇄ ' + t('new_transfer')) : null,
      S.can('products_edit') || S.can('stock_in') ? h('button', { class: 'btn', type: 'button', onclick: () => openLabels() }, '🏷 ' + t('print_labels')) : null,
      S.can('reports') ? h('button', { class: 'btn', type: 'button', onclick: exportStock }, t('export_csv')) : null),
    ps.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, h('th', {}, t('name')), h('th', { class: 'r' }, t('price')), showCost ? h('th', { class: 'r' }, t('cost')) : null, bs.map(b => h('th', { class: 'r' }, b.code)))),
      h('tbody', {}, ps.slice(0, 300).map(p => h('tr', { class: 'click' + (p.active === false ? ' off' : ''), onclick: () => openProduct(p) },
        h('td', {}, p.name, p.track_imei ? h('span', { class: 'badge' }, 'IMEI') : null, p.active === false ? h('span', { class: 'badge' }, t('inactive')) : null, h('div', { class: 'muted' }, [p.sku, p.barcode].filter(Boolean).join(' · '))),
        h('td', { class: 'r' }, money(p.price)), showCost ? h('td', { class: 'r muted' }, money(p.cost)) : null,
        bs.map(b => { const n = S.tracksStock(p) ? qtyAt(b.id, p) : '—'; return h('td', { class: 'r' + (n < 0 ? ' bad-text' : n === 0 ? ' muted' : n <= (p.min_stock || 0) ? ' warn-text' : '') }, n); })))))) :
      h('div', { class: 'empty' }, S.products().length ? t('no_results') : t('no_products_hint')));
  if (keepFocus) { keepFocus = false; search.focus(); try { const n = search.value.length; search.setSelectionRange(n, n); } catch {} }
}

function exportStock() {
  const bs = S.branches();
  download('stock.csv', csv([[t('name'), 'SKU', t('cat'), t('price'), t('cost'), ...bs.map(b => b.code)],
    ...S.products().map(p => [p.name, p.sku, p.category, p.price, S.can('cost_view') ? p.cost : '', ...bs.map(b => S.tracksStock(p) ? qtyAt(b.id, p) : '')])]));
}

const parseImeis = s => [...new Set(s.split(/[\s,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean))];

export function editProduct(p, done) {
  const v = (k, d = '') => p?.[k] ?? d;
  const name = h('input', { class: 'input', value: v('name') }), sku = h('input', { class: 'input', value: v('sku') }), bc = h('input', { class: 'input', value: v('barcode') });
  const catS = h('select', { class: 'input' }, S.CATEGORIES.map(c => h('option', { value: c, selected: v('category', 'accessory') === c }, t('cat_' + c))));
  const price = h('input', { class: 'input', type: 'number', min: 0, value: v('price', 0), inputMode: 'numeric' }), cost = h('input', { class: 'input', type: 'number', min: 0, value: v('cost', 0), inputMode: 'numeric' });
  const trackStock = h('input', { type: 'checkbox', checked: p ? S.tracksStock(p) : true }), imei = h('input', { type: 'checkbox', checked: !!p?.track_imei });
  const warr = h('input', { class: 'input', type: 'number', min: 0, value: v('warranty_months', 0) }), min = h('input', { class: 'input', type: 'number', min: 0, value: v('min_stock', 0) });
  const act = h('input', { type: 'checkbox', checked: p?.active !== false });
  const hasMoves = p && [...S.col.stock_moves.values()].some(m => m.product_id === p.id);
  // opening stock: only when creating a product (existing products use "Receive stock")
  const canOpen = !p && S.can('stock_in');
  const openQty = h('input', { class: 'input', type: 'number', min: 0, value: '', inputMode: 'numeric', placeholder: '0' });
  const openImei = h('textarea', { class: 'input mono', rows: 4, placeholder: '3574…\n3574…' });
  const openCount = h('b', {}, '0');
  openImei.oninput = () => { openCount.textContent = parseImeis(openImei.value).length; };
  const qtyField = field(t('opening_qty'), openQty), imeiField = h('div', { class: 'span2' }, field(t('imei_paste'), openImei), h('div', { class: 'muted' }, t('count') + ': ', openCount));
  const syncOpen = () => {
    const on = canOpen && trackStock.checked;
    qtyField.style.display = on && !imei.checked ? '' : 'none';
    imeiField.style.display = on && imei.checked ? '' : 'none';
  };
  trackStock.onchange = imei.onchange = syncOpen;
  setTimeout(syncOpen, 0);
  const m = modal(p ? t('edit') : t('add_product'), h('div', { class: 'form two' }, h('div', { class: 'span2' }, field(t('name'), name)), field('SKU', sku), field(t('barcode'), bc, scanSupported() ? '' : ''),
    field(t('cat'), catS), field(t('price'), price), S.can('cost_view') ? field(t('cost'), cost) : null, field(t('warranty_months'), warr), field(t('min_stock'), min),
    h('label', { class: 'row chk' }, trackStock, t('track_stock')), h('label', { class: 'row chk' }, imei, t('track_imei'), hasMoves ? h('small', { class: 'muted' }, ' ' + t('imei_locked')) : null),
    p ? h('label', { class: 'row chk' }, act, t('active')) : null, canOpen ? qtyField : null, canOpen ? imeiField : null), { wide: true, actions: [p && S.isOwner() ? h('button', { class: 'btn danger', type: 'button', onclick: async () => {
      if (S.branches().some(b => qtyAt(b.id, p) !== 0)) return toast(t('cannot_delete_stock'), 'bad');
      if (!await confirmBox(t('delete_product_q', { name: p.name }), { danger: true, okText: t('delete') })) return;
      await S.commit([['products', { ...p, deleted: true }]]); document.querySelectorAll('.modal-back').forEach(x => x.remove()); toast(t('saved'), 'ok');
    } }, t('delete')) : null, h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    if (!name.value.trim()) return toast(t('err_invalid'), 'bad');
    const code = bc.value.trim(), sk = sku.value.trim();
    const dup = S.products().find(x => x.id !== p?.id && ((code && x.barcode === code) || (sk && x.sku === sk)));
    if (dup) return toast(t('err_dup_code', { name: dup.name }), 'bad');
    const doc = { ...(p || {}), id: p?.id || uid(), name: name.value.trim(), sku: sk, barcode: code, category: catS.value, price: +price.value || 0,
      warranty_months: +warr.value || 0, min_stock: +min.value || 0, track_stock: trackStock.checked, track_imei: trackStock.checked && (hasMoves ? !!p.track_imei : imei.checked), active: p ? act.checked : true };
    if (S.can('cost_view')) doc.cost = +cost.value || 0; else if (!p) doc.cost = 0;
    const entries = [['products', doc]];
    if (canOpen && doc.track_stock) {
      const ts = Date.now(), ref = uid(), mk = (k, qty, im) => ['stock_moves', { id: `sm:op:${ref}:${k}`, branch_id: S.state.branchId, product_id: doc.id, qty, imei: im, reason: 'purchase', ref, unit_cost: doc.cost || 0, ts }];
      if (doc.track_imei) {
        const list = parseImeis(openImei.value);
        const clash = list.find(i => Object.values(S.idx.imei.get(i)?.nets || {}).some(n => n > 0));
        if (clash) return toast(t('err_imei_exists', { imei: clash }), 'bad');
        list.forEach((i, k) => entries.push(mk(k, 1, i)));
      } else if (Math.floor(+openQty.value) > 0) entries.push(mk(0, Math.floor(+openQty.value), ''));
    }
    await S.commit(entries); m.close(); toast(t('saved'), 'ok'); done && done(doc);
  } }, t('save'))] });
}

function openProduct(p) {
  const bs = S.isOwner() ? S.branches() : [S.branch()];
  const rows = bs.map(b => {
    const imeis = p.track_imei ? S.imeisInStock(b.id, p.id) : null;
    return h('div', { class: 'blk' }, h('div', { class: 'row between' }, h('b', {}, b.name), h('b', {}, qtyAt(b.id, p))),
      imeis ? h('div', { class: 'imei-list' }, imeis.length ? imeis.map(i => h('span', { class: 'mono tag', onclick: () => showImei(i) }, i)) : h('span', { class: 'muted' }, '—')) : null);
  });
  const m = modal(p.name, h('div', {}, h('div', { class: 'row between' }, h('span', { class: 'muted' }, [p.sku, p.barcode].filter(Boolean).join(' · ')), h('b', {}, money(p.price))), rows,
    h('div', { class: 'row wrap' },
      S.can('products_edit') ? h('button', { class: 'btn', type: 'button', onclick: () => { m.close(); editProduct(p); } }, t('edit')) : null,
      S.can('stock_in') ? h('button', { class: 'btn', type: 'button', onclick: () => { m.close(); receiveStock(p); } }, '⬇ ' + t('receive_stock')) : null,
      S.can('products_edit') || S.can('stock_in') ? h('button', { class: 'btn', type: 'button', onclick: () => { m.close(); openLabels(p); } }, '🏷 ' + t('print_labels')) : null,
      S.can('adjust') && S.tracksStock(p) ? h('button', { class: 'btn', type: 'button', onclick: () => { m.close(); adjust(p); } }, t('adjust')) : null)), { wide: true });
}

// IMEI / serial history + warranty (works offline from local ledger, enriched by server when online)
export async function showImei(imei) {
  const body = h('div', {}, h('div', { class: 'muted' }, '…'));
  const m = modal('IMEI ' + imei, body);
  const local = [...S.col.stock_moves.values()].filter(x => x.imei === imei).sort((a, b) => a.ts - b.ts);
  const sale = S.idx.saleByImei.get(imei);
  const remote = await sync.lookupImei(imei);
  const p = S.product(local[0]?.product_id || remote?.product?.id);
  const line = sale?.lines.find(l => l.imei === imei);
  clear(body, h('div', {}, h('b', {}, p?.name || '?')),
    sale && !S.isVoided(sale) ? h('div', { class: 'note' }, `${t('sold')}: ${sale.receipt_no} · ${fmtDate(sale.ts)} · ${sale.customer_name || t('walk_in')}`,
      line?.warranty_until ? h('div', { class: Date.now() > line.warranty_until ? 'bad-text' : 'ok-text' }, `${t('warranty_until')}: ${fmtDate(line.warranty_until)} ${Date.now() > line.warranty_until ? '(' + t('expired') + ')' : ''}`) : null) :
      remote?.sale ? h('div', { class: 'note' }, `${t('sold')}: ${remote.sale.receipt_no} · ${fmtDate(remote.sale.ts)} · ${S.branchName(remote.sale.branch_id)}`) : null,
    h('ul', { class: 'timeline' }, (remote?.moves?.length ? remote.moves : local).map(x => h('li', {}, h('span', { class: 'muted' }, fmtDT(x.ts) + ' '), `${S.branch(x.branch_id).code} ${x.qty > 0 ? '+' : ''}${x.qty} ${t('mv_' + x.reason)}`))));
}

// ---------- receive stock (purchase) ----------
export function receiveStock(prefill) {
  const paidIn = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric', placeholder: t('paid_in_full') });
  const supplier = h('input', { class: 'input', placeholder: t('supplier'), list: 'supplier-names' }), ref = h('input', { class: 'input', placeholder: t('invoice_no') });
  const lines = [];
  const list = h('div', {});
  const addLine = p => { if (p && !lines.some(l => l.p.id === p.id)) lines.push({ p, qty: 1, cost: p.cost || 0, imeis: '' }); draw(); };
  const draw = () => clear(list, lines.map(l => h('div', { class: 'blk' }, h('div', { class: 'row between' }, h('b', {}, l.p.name), h('button', { class: 'btn ghost', type: 'button', onclick: () => { lines.splice(lines.indexOf(l), 1); draw(); } }, '✕')),
    h('div', { class: 'row' }, l.p.track_imei ? null : field(t('qty'), h('input', { class: 'input sm', type: 'number', min: 1, value: l.qty, oninput: e => l.qty = Math.floor(+e.target.value) })), field(t('cost'), h('input', { class: 'input', type: 'number', min: 0, value: l.cost, oninput: e => l.cost = +e.target.value }))),
    l.p.track_imei ? field(t('imei_paste'), h('textarea', { class: 'input mono', rows: 4, placeholder: '3574…\n3574…', oninput: e => { l.imeis = e.target.value; l.count.textContent = parse(l.imeis).length; } }, l.imeis),
      '') : null,
    l.p.track_imei ? h('div', { class: 'muted' }, t('count') + ': ', l.count = h('b', {}, parse(l.imeis).length)) : null)));
  const parse = s => [...new Set(s.split(/[\s,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean))];
  const picker = h('input', { class: 'input', type: 'search', placeholder: t('receive_search_hint'), onkeydown: e => {
    if (e.key !== 'Enter') return; e.preventDefault(); const v = picker.value.trim(); const p = S.findByCode(v) || S.activeProducts().find(x => x.name.toLowerCase().includes(v.toLowerCase()));
    if (p) { addLine(p); picker.value = ''; } else toast(t('not_found'), 'bad'); } });
  const sugg = h('div', { class: 'list' });
  picker.addEventListener('input', () => {
    const v = picker.value.trim().toLowerCase(); clear(sugg);
    if (!v) return;
    S.activeProducts().filter(x => [x.name, x.sku, x.barcode].some(f => (f || '').toLowerCase().includes(v))).slice(0, 8)
      .forEach(x => sugg.append(h('button', { class: 'li', type: 'button', onclick: () => { addLine(x); picker.value = ''; clear(sugg); picker.focus(); } }, x.name, h('span', { class: 'muted' }, ' ' + [x.sku, x.barcode].filter(Boolean).join(' · ')))));
  });
  if (prefill) addLine(prefill);
  const m = modal(t('receive_stock'), h('div', {}, h('datalist', { id: 'supplier-names' }, suppliers().map(s => h('option', { value: s.name }))), h('div', { class: 'form two' }, field(t('supplier'), supplier), field(t('invoice_no'), ref), field(t('paid_now'), paidIn)), picker, sugg, list), { wide: true, actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    const typed = picker.value.trim();
    if (typed) { const p = S.findByCode(typed) || S.activeProducts().find(x => x.name.toLowerCase().includes(typed.toLowerCase())); if (p) { addLine(p); picker.value = ''; } else return toast(t('not_found') + ': ' + typed, 'bad'); }
    if (!lines.length) return toast(t('receive_add_product'), 'bad');
    for (const l of lines) { if (!l.p.track_imei && !(l.qty > 0)) return toast(t('receive_qty_needed') + ': ' + l.p.name, 'bad'); }
    const ts = Date.now(), pid = uid(), docs = [], bad = [];
    for (const l of lines) {
      if (l.p.track_imei) {
        const imeis = parse(l.imeis);
        if (!imeis.length) return toast(t('receive_imei_needed') + ': ' + l.p.name, 'bad');
        const clash = imeis.filter(i => (S.idx.imei.get(i)?.nets[S.state.branchId] || 0) > 0 || [...Object.values(S.idx.imei.get(i)?.nets || {})].some(n => n > 0));
        if (clash.length) return toast(t('err_imei_exists', { imei: clash[0] }), 'bad');
        imeis.forEach((i, k) => docs.push(['stock_moves', { id: `sm:rc:${pid}:${l.p.id}:${k}`, branch_id: S.state.branchId, product_id: l.p.id, qty: 1, imei: i, reason: 'purchase', ref: pid, unit_cost: l.cost, ts }]));
      } else if (l.qty > 0) docs.push(['stock_moves', { id: `sm:rc:${pid}:${l.p.id}`, branch_id: S.state.branchId, product_id: l.p.id, qty: l.qty, imei: '', reason: 'purchase', ref: pid, unit_cost: l.cost, ts }]);
    }
    if (bad.length || !docs.length) return toast(t('err_invalid') + ' ' + bad.join(', '), 'bad');
    const total = lines.reduce((a, l) => a + (l.p.track_imei ? parse(l.imeis).length : l.qty) * l.cost, 0);
    const paid = paidIn.value === '' ? total : Math.min(total, Math.max(0, Math.round(+paidIn.value || 0)));
    if (paid < total && !supplier.value.trim()) return toast(t('supplier_needed_for_credit'), 'bad');
    docs.push(['purchases', { id: pid, branch_id: S.state.branchId, supplier: supplier.value.trim(), ref: ref.value.trim(), ts, user_name: S.state.user.name, total, paid }]);
    await S.commit(docs); m.close(); toast(t('saved'), 'ok');
  } }, t('save'))] });
  draw();
}

function adjust(p) {
  const cur = qtyAt(S.state.branchId, p);
  if (p.track_imei) return toast(t('adjust_imei_hint'), 'bad');
  const n = h('input', { class: 'input', type: 'number', value: cur }), why = h('input', { class: 'input', placeholder: t('reason') });
  const m = modal(t('adjust') + ' — ' + p.name, h('div', { class: 'form' }, h('div', {}, t('system_qty') + ': ', h('b', {}, cur)), field(t('counted_qty'), n), field(t('reason'), why)), { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    const d = Math.floor(+n.value) - cur; if (!d) return m.close();
    await S.commit([['stock_moves', { id: uid(), branch_id: S.state.branchId, product_id: p.id, qty: d, imei: '', reason: 'adjust', ref: why.value.trim(), ts: Date.now() }]]); m.close(); toast(t('saved'), 'ok');
  } }, t('save'))] });
}

// ---------- transfers ----------
function newTransfer() {
  const to = h('select', { class: 'input' }, S.branches().filter(b => b.id !== S.state.branchId).map(b => h('option', { value: b.id }, b.name)));
  if (!to.options.length) return toast(t('need_two_branches'), 'bad');
  const lines = [], list = h('div', {});
  const draw = () => clear(list, lines.map(l => h('div', { class: 'blk' }, h('div', { class: 'row between' }, h('b', {}, l.p.name), h('button', { class: 'btn ghost', type: 'button', onclick: () => { lines.splice(lines.indexOf(l), 1); draw(); } }, '✕')),
    l.p.track_imei ? h('div', { class: 'imei-list' }, S.imeisInStock(S.state.branchId, l.p.id).map(i => h('label', { class: 'tag mono' }, h('input', { type: 'checkbox', checked: l.imeis.has(i), onchange: e => e.target.checked ? l.imeis.add(i) : l.imeis.delete(i) }), i))) :
      field(t('qty') + ` (${t('stock')} ${S.stockQty(S.state.branchId, l.p.id)})`, h('input', { class: 'input sm', type: 'number', min: 1, value: l.qty, oninput: e => l.qty = Math.floor(+e.target.value) })))));
  const addProduct = (p, imei) => {
    let l = lines.find(x => x.p.id === p.id); if (!l) lines.push(l = { p, qty: 1, imeis: new Set() });
    if (imei) l.imeis.add(imei); picker.value = ''; clear(sugg); draw();
  };
  // Enter (or Add on save): exact IMEI / barcode / SKU first, then name
  const addTyped = () => {
    const v = picker.value.trim().toUpperCase(); if (!v) return true; const ie = S.imeiHere(v);
    const p = ie ? S.product(ie.pid) : S.findByCode(v) || S.activeProducts().find(x => x.name.toUpperCase().includes(v));
    if (!p) { toast(t('not_found') + ': ' + picker.value.trim(), 'bad'); return false; }
    addProduct(p, ie ? v : ''); return true;
  };
  const sugg = h('div', { class: 'list' });
  const picker = h('input', { class: 'input', type: 'search', placeholder: t('receive_search_hint'), oninput: () => {
    const v = picker.value.trim().toLowerCase(); clear(sugg); if (!v) return;
    S.activeProducts().filter(x => S.tracksStock(x) && [x.name, x.sku, x.barcode].some(f => (f || '').toLowerCase().includes(v))).slice(0, 8).forEach(x => {
      const have = x.track_imei ? S.imeisInStock(S.state.branchId, x.id).length : S.stockQty(S.state.branchId, x.id);
      sugg.append(h('button', { class: 'li', type: 'button', onclick: () => { addProduct(x); picker.focus(); } }, x.name, h('span', { class: 'muted' }, ` ${t('stock')} ${have}`)));
    });
  }, onkeydown: e => { if (e.key !== 'Enter') return; e.preventDefault(); addTyped(); } });
  const m = modal(t('new_transfer'), h('div', {}, field(t('to_branch'), to), picker, sugg, list), { wide: true, actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    if (!addTyped()) return;
    const ts = Date.now(), id = uid(), docs = [], items = [];
    for (const l of lines) {
      if (l.p.track_imei) { if (!l.imeis.size) continue; for (const i of l.imeis) { items.push({ product_id: l.p.id, name: l.p.name, qty: 1, imei: i }); } }
      else { if (!(l.qty > 0)) continue; if (S.stockQty(S.state.branchId, l.p.id) < l.qty) return toast(t('err_not_enough', { name: l.p.name }), 'bad'); items.push({ product_id: l.p.id, name: l.p.name, qty: l.qty, imei: '' }); }
    }
    if (!items.length) return toast(t('err_invalid'), 'bad');
    const no = await S.nextNo('T');
    items.forEach((it, k) => docs.push(['stock_moves', { id: `sm:tro:${id}:${k}`, branch_id: S.state.branchId, product_id: it.product_id, qty: -it.qty, imei: it.imei, reason: 'transfer_out', ref: id, ts }]));
    docs.push(['transfers', { id, no, branch_id: S.state.branchId, from_branch: S.state.branchId, to_branch: to.value, items, ts, user_name: S.state.user.name }]);
    await S.commit(docs); m.close(); toast(no, 'ok'); tab = 'transfers'; draw();
  } }, t('send'))] });
  draw();
}

function drawTransfers() {
  const inc = S.incomingTransfers(), out = S.outgoingTransfers().sort((a, b) => b.ts - a.ts).slice(0, 30);
  const card = (tr, incoming) => h('div', { class: 'blk' }, h('div', { class: 'row between' }, h('b', {}, tr.no), h('span', { class: 'muted' }, fmtDT(tr.ts))),
    h('div', { class: 'muted' }, `${S.branchName(tr.from_branch)} → ${S.branchName(tr.to_branch)}`),
    h('ul', {}, tr.items.map(i => h('li', {}, `${i.name} × ${i.qty}`, i.imei ? h('span', { class: 'mono muted' }, ' ' + i.imei) : null))),
    incoming ? (S.can('transfer') ? h('button', { class: 'btn primary', type: 'button', onclick: () => receiveTransfer(tr) }, t('receive_transfer')) : h('span', { class: 'muted' }, t('ask_manager')))
      : h('span', { class: 'badge ' + (S.idx.received.has(tr.id) ? 'ok' : 'warn') }, S.idx.received.has(tr.id) ? t('received') : t('in_transit')));
  clear(body, h('h4', {}, t('incoming')), inc.length ? inc.map(x => card(x, true)) : h('div', { class: 'empty' }, '—'), h('h4', {}, t('outgoing')), out.length ? out.map(x => card(x, false)) : h('div', { class: 'empty' }, '—'));
}

async function receiveTransfer(tr) {
  if (!await confirmBox(t('confirm_receive', { no: tr.no }))) return;
  const ts = Date.now(), docs = tr.items.map((it, k) => ['stock_moves', { id: `sm:tri:${tr.id}:${k}`, branch_id: S.state.branchId, product_id: it.product_id, qty: it.qty, imei: it.imei, reason: 'transfer_in', ref: tr.id, ts }]);
  docs.push(['transfer_receipts', { id: tr.id, branch_id: S.state.branchId, from_branch: tr.from_branch, to_branch: tr.to_branch, ts, user_name: S.state.user.name }]);
  await S.commit(docs); toast(t('saved'), 'ok');
}

// ---------- stock count: type what is really on the shelf, the difference is booked as an adjustment ----------
let countVals = new Map(), countQ = '';
function drawCount(fresh) {
  if (!fresh && body.querySelector('.count-input:focus')) return; // don't wipe what is being typed when background sync redraws
  if (fresh) countVals = new Map();
  const bid = S.state.branchId, ql = countQ.toLowerCase();
  const ps = S.products().filter(p => S.tracksStock(p) && !p.track_imei && (!ql || [p.name, p.sku, p.barcode].some(x => (x || '').toLowerCase().includes(ql)))).sort((a, b) => a.name.localeCompare(b.name));
  const search = h('input', { class: 'input', type: 'search', placeholder: t('search'), value: countQ, oninput: debounce(e => { countQ = e.target.value; drawCount(false); }, 250) });
  const diffs = () => [...countVals].map(([id, v]) => [S.product(id), v - S.stockQty(bid, id)]).filter(([p, d]) => p && d !== 0);
  const info = h('div', { class: 'muted' });
  const upd = () => { const n = diffs().length; info.textContent = n ? `${n} ${t('count_differences')}` : t('count_hint'); apply.disabled = !n; };
  const apply = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    const list = diffs(); if (!list.length) return;
    if (!await confirmBox(t('count_confirm', { n: list.length }), { okText: t('count_apply') })) return;
    const ts = Date.now(), ref = 'count:' + ts;
    await S.commit(list.map(([p, d], i) => ['stock_moves', { id: `ct:${ts}:${i}:${p.id}`, branch_id: bid, product_id: p.id, qty: d, reason: 'count', ref, ts, user_name: S.state.user.name }]));
    toast(t('count_done'), 'ok'); countVals = new Map(); drawCount(true);
  } }, t('count_apply'));
  const rows = ps.slice(0, 300).map(p => {
    const sys = S.stockQty(bid, p.id), d = h('td', { class: 'r' });
    const inp = h('input', { class: 'input sm count-input', type: 'number', min: 0, inputMode: 'numeric', value: countVals.has(p.id) ? countVals.get(p.id) : '', placeholder: String(sys) });
    const show = () => { const has = countVals.has(p.id), df = has ? countVals.get(p.id) - sys : 0; d.textContent = has && df ? (df > 0 ? '+' : '') + df : ''; d.className = 'r ' + (df < 0 ? 'bad-text' : 'ok-text'); };
    inp.addEventListener('input', () => { inp.value === '' ? countVals.delete(p.id) : countVals.set(p.id, Math.max(0, Math.floor(+inp.value || 0))); show(); upd(); });
    show();
    return h('tr', {}, h('td', {}, p.name), h('td', { class: 'r' }, sys), h('td', { class: 'r' }, inp), d);
  });
  clear(body, search, h('div', { class: 'note' }, t('count_note')), info,
    rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('name')), h('th', { class: 'r' }, t('count_system')), h('th', { class: 'r' }, t('count_counted')), h('th', { class: 'r' }, t('difference')))), h('tbody', {}, rows))) : h('div', { class: 'empty' }, t('no_results')),
    h('div', { class: 'row' }, apply));
  upd();
}

// ---------- alerts: the offline double-sale answer ----------
let alertSeq = 0;
async function drawAlerts() {
  const my = ++alertSeq;
  clear(body, h('div', { class: 'muted' }, '…'));
  await sync.refreshAlerts();
  if (my !== alertSeq || tab !== 'alerts' || !body?.isConnected) return; // user already moved to another tab
  paintAlerts();
}
function paintAlerts() {
  const list = S.state.alerts?.list || [], local = S.localAlerts();
  clear(body, h('div', { class: 'row between wrap' }, h('div', { class: 'muted' }, S.state.alerts ? t('checked_at') + ' ' + fmtDT(S.state.alerts.at) : t('not_checked')),
      h('button', { class: 'btn', type: 'button', onclick: drawAlerts }, '⟳ ' + t('refresh'))),
    !list.length && !local.length ? h('div', { class: 'empty ok-text' }, '✓ ' + t('no_alerts')) : null,
    list.map(a => a.type === 'imei' ? imeiAlert(a) : a.type === 'stock' ? stockAlert(a) : h('div', { class: 'blk warn-box' }, `${t('transfer_not_received')}: ${a.no} ${S.branchName(a.from_branch)} → ${S.branchName(a.to_branch)}`)),
    list.length ? null : local.map(a => stockAlert({ ...a, product_name: S.product(a.product_id)?.name || a.product_id })));
}
function imeiAlert(a) {
  const p = S.product(a.product_id);
  return h('div', { class: 'blk bad-box' }, h('b', {}, `⚠ ${t(a.kind === 'oversold' ? 'alert_oversold' : 'alert_dup')} — ${a.product_name}`), h('div', { class: 'mono' }, 'IMEI ' + a.imei),
    h('div', { class: 'muted' }, t('alert_imei_explain')),
    a.sales.length ? h('ul', {}, a.sales.map(s => h('li', {}, `${s.receipt_no} · ${S.branchName(s.branch_id)} · ${fmtDT(s.ts)} · ${s.user_name || ''} · ${s.customer_name || t('walk_in')}`,
      S.can('void') && !S.idx.voided.has(s.id) ? h('button', { class: 'btn danger sm', type: 'button', onclick: () => voidSaleById(s.id) }, t('void_sale')) : null))) : null);
}
function stockAlert(a) {
  return h('div', { class: 'blk warn-box' }, h('b', {}, `${t('alert_negative')}: ${a.product_name}`), h('div', {}, `${S.branchName(a.branch_id)}: ${a.qty}`), h('div', { class: 'muted' }, t('alert_neg_explain')),
    S.can('adjust') && a.branch_id === S.state.branchId && S.product(a.product_id) && !S.product(a.product_id).track_imei ? h('button', { class: 'btn sm', type: 'button', onclick: () => adjust(S.product(a.product_id)) }, t('adjust')) : null);
}

// Void: reverses the sale's stock + marks it void. Needs the sale doc locally (it syncs to the manager's branch).
export async function voidSaleById(id) {
  const s = S.col.sales.get(id);
  if (!s) return toast(t('sale_not_synced'), 'bad');
  return voidSale(s);
}
export async function voidSale(s) {
  if (S.idx.voided.has(s.id)) return;
  if (S.saleReturns(s).length) return toast(t('void_has_returns'), 'bad');
  if (!await confirmBox(t('confirm_void', { no: s.receipt_no }), { danger: true, okText: t('void_sale') })) return;
  const reason = prompt(t('reason')) ?? ''; const ts = Date.now();
  const docs = [['sale_voids', { id: s.id, branch_id: s.branch_id, reason, ts, user_name: S.state.user.name }]];
  s.lines.forEach((l, i) => l.tracked && docs.push(['stock_moves', { id: `vd:${s.id}:${i}`, branch_id: s.branch_id, product_id: l.product_id, qty: l.qty, imei: l.imei || '', reason: 'sale_void', ref: s.id, ts }]));
  // a voided sale's debt/payments are not reversed automatically: owner refunds cash by hand
  await S.commit(docs); toast(t('voided'), 'ok'); sync.refreshAlerts();
}

// ---------- history ----------
function drawHistory() {
  const ms = [...S.col.stock_moves.values()].filter(m => S.isOwner() || m.branch_id === S.state.branchId).sort((a, b) => b.ts - a.ts).slice(0, 200);
  clear(body, h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('date')), h('th', {}, t('name')), h('th', {}, t('branch')), h('th', {}, t('type')), h('th', { class: 'r' }, t('qty')))),
    h('tbody', {}, ms.map(m => h('tr', {}, h('td', {}, fmtDT(m.ts)), h('td', {}, S.product(m.product_id)?.name || '?', m.imei ? h('div', { class: 'mono muted' }, m.imei) : null), h('td', {}, S.branch(m.branch_id).code), h('td', {}, t('mv_' + m.reason)), h('td', { class: 'r' }, (m.qty > 0 ? '+' : '') + m.qty)))))));
}
