// Repair / service tickets: receive -> diagnose -> (approval) -> parts -> repair -> done -> delivered. Event-sourced.
import { h, clear, field, modal, toast, confirmBox, money, fmtDT, fmtDate, uid, tabs, addMonths, debounce } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';
import { printHTML, ticketSlipHTML, ticketInvoiceHTML } from '../receipt.js';
import { pickCustomer, editCustomer } from './customers.js';
import { openScanner, scanSupported } from '../scan.js';
import * as sync from '../sync.js';
import { openWarranty, messageDialog } from './warranty.js';

export const title = () => t('nav_repairs');
let listEl, filter = 'open', q = '';

export function render(root) {
  const search = h('input', { class: 'input', type: 'search', placeholder: t('search_ticket'), value: q, oninput: debounce(e => { q = e.target.value; draw(); }, 120) });
  listEl = h('div', {});
  const tabsEl = h('div', {});
  const drawTabs = () => clear(tabsEl, tabs([['open', t('open')], ['ready', t('st_done')], ['all', t('all')]], filter, k => { filter = k; drawTabs(); draw(); }));
  drawTabs();
  clear(root, h('div', { class: 'page' }, h('div', { class: 'row wrap' }, search,
    S.can('repairs') ? h('button', { class: 'btn primary', type: 'button', onclick: () => newTicket() }, '+ ' + t('new_repair')) : null,
    h('button', { class: 'btn', type: 'button', onclick: () => openWarranty() }, '🛡 ' + t('warranty_check'))), tabsEl, listEl));
  draw();
}
export const onData = () => listEl?.isConnected && draw();

function draw() {
  const ql = q.trim().toLowerCase();
  let rows = S.tickets().filter(x => x.branch_id === S.state.branchId || S.isOwner()).map(x => [x, S.ticketState(x)]);
  rows = rows.filter(([x, st]) => (filter === 'all' || (filter === 'open' ? st.open : st.status === 'done')) &&
    (!ql || [x.ticket_no, x.customer_name, x.customer_phone, x.brand_model, x.serial].some(v => (v || '').toLowerCase().includes(ql))));
  rows.sort((a, b) => b[1].updated - a[1].updated);
  clear(listEl, rows.length ? h('div', { class: 'cards' }, rows.slice(0, 100).map(([x, st]) => h('button', { type: 'button', class: 'tcard', onclick: () => openTicket(x.id) },
    h('div', { class: 'row between' }, h('b', {}, x.ticket_no), h('span', { class: 'badge st-' + st.status }, t('st_' + st.status))),
    h('div', {}, x.brand_model, x.warranty_claim ? h('span', { class: 'badge warn' }, t('warranty_claim')) : null),
    h('div', { class: 'muted' }, `${x.customer_name || t('walk_in')} ${x.customer_phone || ''}`),
    h('div', { class: 'row between muted' }, h('span', {}, fmtDate(x.ts) + (S.isOwner() ? ' · ' + S.branchName(x.branch_id) : '')), st.total ? h('b', {}, money(st.total)) : null)))) : h('div', { class: 'empty' }, t('no_results')));
}

// ---------- new ticket ----------
export function newTicket(prefill = {}) {
  let cust = prefill.customer || null;
  const custBtn = h('button', { class: 'btn', type: 'button', onclick: () => pickCustomer(c => { cust = c; custBtn.textContent = '👤 ' + c.name; }) }, cust ? '👤 ' + cust.name : '👤 ' + t('choose_customer'));
  const kind = h('select', { class: 'input' }, ['phone', 'computer', 'other'].map(k => h('option', { value: k }, t('cat_' + k))));
  if (prefill.kind) kind.value = prefill.kind;
  const model = h('input', { class: 'input', placeholder: 'Samsung A54 / Dell Latitude', value: prefill.brand_model || '' });
  const serial = h('input', { class: 'input', placeholder: 'IMEI / SN', value: prefill.serial || '' });
  const problem = h('textarea', { class: 'input', rows: 3, placeholder: t('problem_ph') }, prefill.problem || '');
  const acc = h('input', { class: 'input', placeholder: t('accessories_ph') });
  const lock = h('input', { class: 'input', placeholder: t('passcode') });
  const est = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric' });
  const dep = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric' });
  const depM = h('select', { class: 'input' }, S.METHODS.map(x => h('option', { value: x }, t('pay_' + x))));
  const exp = h('input', { class: 'input', type: 'date' });
  const claim = h('input', { type: 'checkbox', checked: !!prefill.warranty_claim });
  const techSel = h('select', { class: 'input' }, h('option', { value: '' }, '—'), S.technicians().map(u => h('option', { value: u.id, selected: S.state.user.role === 'technician' && u.id === S.state.user.id }, u.name)));
  const body = h('div', { class: 'form two' },
    h('div', { class: 'span2' }, custBtn), field(t('device_type'), kind), field(t('device'), model), field('IMEI / SN', serial, scanSupported() ? null : null),
    field(t('technician'), techSel), h('div', { class: 'span2' }, field(t('problem'), problem)), field(t('accessories'), acc), field(t('passcode'), lock),
    field(t('estimate'), est), field(t('expected_date'), exp), field(t('deposit'), dep), field(t('method'), depM),
    h('label', { class: 'row chk span2' }, claim, t('warranty_claim')));
  const m = modal(t('new_repair'), body, { wide: true, actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    if (!model.value.trim() || !problem.value.trim()) return toast(t('err_invalid'), 'bad');
    const id = uid(), ts = Date.now(), no = await S.nextNo('R');
    const tk = { id, ticket_no: no, branch_id: S.state.branchId, ts, kind: kind.value, customer_id: cust?.id || '', customer_name: cust?.name || '', customer_phone: cust?.phone || '',
      brand_model: model.value.trim(), serial: serial.value.trim().toUpperCase(), problem: problem.value.trim(), accessories: acc.value.trim(), passcode: lock.value.trim(),
      estimate: +est.value || 0, expected_date: exp.value, technician_id: techSel.value, warranty_claim: claim.checked, user_name: S.state.user.name };
    const ev = [['ticket_events', { id: uid(), ticket_id: id, type: 'status', status: 'received', ts, user_name: S.state.user.name }]];
    if (+dep.value > 0) ev.push(['ticket_events', { id: uid(), ticket_id: id, type: 'payment', kind: 'deposit', amount: +dep.value, method: depM.value, ts, user_name: S.state.user.name }]);
    await S.commit([['tickets', tk], ...ev]);
    m.close(); toast(no, 'ok');
    const sl = h('div', { class: 'paper', innerHTML: ticketSlipHTML(tk) });
    const mm = modal(t('repair_slip') + ' ' + no, sl, { actions: [h('button', { class: 'btn', type: 'button', onclick: () => mm.close() }, t('close')), h('button', { class: 'btn primary', type: 'button', onclick: () => printHTML(ticketSlipHTML(tk)) }, '🖨 ' + t('print'))] });
  } }, t('save'))] });
}

// ---------- ticket detail ----------
const NEXT = { received: ['diagnosing', 'repairing'], diagnosing: ['waiting_approval', 'waiting_parts', 'repairing', 'unrepairable'], waiting_approval: ['repairing', 'cancelled'],
  waiting_parts: ['repairing'], repairing: ['done', 'waiting_parts', 'unrepairable'], done: ['delivered', 'repairing'], unrepairable: ['delivered'], delivered: [], cancelled: [] };

export function openTicket(id) {
  const tk = S.col.tickets.get(id); if (!tk) return;
  const body = h('div', {});
  const m = modal(tk.ticket_no, body, { wide: true });
  const evAdd = async (ev, extra = []) => { await S.commit([['ticket_events', { id: uid(), ticket_id: id, ts: Date.now(), user_name: S.state.user.name, ...ev }], ...extra]); draw(); };
  const setStatus = async (status) => {
    const st = S.ticketState(tk);
    if (status === 'delivered') return deliver(tk, st, draw);
    if (status === 'cancelled' && !await confirmBox(t('confirm_cancel'), { danger: true })) return;
    await evAdd({ type: 'status', status });
  };
  function draw() {
    const st = S.ticketState(tk);
    const work = S.can('repair_work'), same = tk.branch_id === S.state.branchId;
    clear(body,
      h('div', { class: 'row between wrap' }, h('div', {}, h('b', { class: 'big' }, tk.brand_model), tk.warranty_claim ? h('span', { class: 'badge warn' }, t('warranty_claim')) : null,
        h('div', { class: 'muted' }, `${tk.customer_name || t('walk_in')} ${tk.customer_phone || ''}`), tk.serial ? h('div', { class: 'mono muted' }, tk.serial) : null),
        h('span', { class: 'badge lg st-' + st.status }, t('st_' + st.status))),
      h('div', { class: 'note' }, h('b', {}, t('problem') + ': '), tk.problem, tk.accessories ? h('div', { class: 'muted' }, t('accessories') + ': ' + tk.accessories) : null,
        tk.passcode ? h('div', { class: 'muted' }, t('passcode') + ': ' + tk.passcode) : null,
        h('div', { class: 'muted' }, `${fmtDT(tk.ts)} · ${S.userName(st.technician_id) || t('unassigned')}` + (tk.expected_date ? ` · ${t('expected_date')} ${tk.expected_date}` : ''))),
      same && st.open && work ? h('div', { class: 'row wrap' }, (NEXT[st.status] || []).map(s => h('button', { class: 'btn' + (s === 'done' ? ' primary' : ''), type: 'button', onclick: () => setStatus(s) }, '→ ' + t('st_' + s)))) : null,
      same && st.status === 'done' && !work ? h('button', { class: 'btn primary', type: 'button', onclick: () => setStatus('delivered') }, '→ ' + t('st_delivered')) : null,
      h('h4', {}, t('parts_charges')),
      h('table', { class: 'tbl' }, h('tbody', {},
        st.parts.map(p => h('tr', {}, h('td', {}, p.name, p.imei ? h('div', { class: 'mono muted' }, p.imei) : null), h('td', {}, `${p.qty} × ${money(p.price)}`), h('td', { class: 'r' }, money(p.qty * p.price)))),
        st.charges.map(c => h('tr', {}, h('td', { colspan: 2 }, c.desc), h('td', { class: 'r' }, money(c.amount)))),
        h('tr', { class: 'b' }, h('td', { colspan: 2 }, t('total')), h('td', { class: 'r' }, money(st.total))),
        h('tr', {}, h('td', { colspan: 2 }, t('paid')), h('td', { class: 'r' }, money(st.paid))),
        st.balance !== 0 ? h('tr', { class: 'b ' + (st.balance > 0 ? 'bad-text' : '') }, h('td', { colspan: 2 }, t('balance_due')), h('td', { class: 'r' }, money(st.balance))) : null)),
      same && st.open && work ? h('div', { class: 'row wrap' },
        h('button', { class: 'btn', type: 'button', onclick: () => addPart(tk, evAdd) }, '+ ' + t('add_part')),
        h('button', { class: 'btn', type: 'button', onclick: () => addCharge(evAdd) }, '+ ' + t('add_charge')),
        h('button', { class: 'btn', type: 'button', onclick: () => setEstimate(st, evAdd) }, t('estimate') + ': ' + money(st.estimate)),
        S.isOwner() || S.state.user.role === 'manager' ? h('button', { class: 'btn', type: 'button', onclick: () => assign(tk, evAdd) }, t('assign')) : null) : null,
      same && st.status !== 'cancelled' ? h('div', { class: 'row wrap' }, st.balance > 0 && S.can('repairs') ? h('button', { class: 'btn', type: 'button', onclick: () => addPayment(st, evAdd) }, '+ ' + t('take_payment')) : null) : null,
      h('div', { class: 'row wrap' }, h('button', { class: 'btn', type: 'button', onclick: () => printHTML(ticketSlipHTML(tk)) }, '🖨 ' + t('repair_slip')),
        st.total ? h('button', { class: 'btn', type: 'button', onclick: () => printHTML(ticketInvoiceHTML(tk)) }, '🖨 ' + t('repair_invoice')) : null),
      st.status === 'done' ? h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => messageDialog(tk, st) }, '✉ ' + t('msg_customer'))) : null,
      S.isOwner() ? h('div', { class: 'row' }, h('button', { class: 'btn danger', type: 'button', onclick: () => deleteTicket(tk, m) }, '🗑 ' + t('delete_ticket'))) : null,
      h('h4', {}, t('history')),
      h('ul', { class: 'timeline' }, [...st.events].reverse().map(e => h('li', {}, h('span', { class: 'muted' }, fmtDT(e.ts) + ' '), describe(e), h('span', { class: 'muted' }, e.user_name ? ' — ' + e.user_name : '')))));
  }
  draw();
  return m;
}

function describe(e) {
  switch (e.type) {
    case 'status': return t('st_' + e.status);
    case 'part': return `${t('part')}: ${e.name} ×${e.qty}`;
    case 'charge': return `${t('add_charge')}: ${e.desc} ${money(e.amount)}`;
    case 'payment': return `${t(e.kind === 'deposit' ? 'deposit' : 'paid')}: ${money(e.amount)} (${t('pay_' + e.method)})`;
    case 'estimate': return `${t('estimate')}: ${money(e.amount)}`;
    case 'assign': return `${t('assign')}: ${S.userName(e.technician_id)}`;
    default: return e.type;
  }
}

function addPart(tk, evAdd) {
  let ql = '';
  const list = h('div', { class: 'list' });
  const f = h('input', { class: 'input', type: 'search', placeholder: t('search_parts'), oninput: e => { ql = e.target.value.trim().toLowerCase(); draw(); } });
  const draw = () => {
    const ps = S.activeProducts().filter(p => p.category === 'part' || p.category === 'accessory' || ql).filter(p => !ql || [p.name, p.sku, p.barcode].some(x => (x || '').toLowerCase().includes(ql))).slice(0, 40);
    clear(list, ps.map(p => h('button', { type: 'button', class: 'li click', onclick: () => qty(p) }, h('b', {}, p.name), h('span', { class: 'muted' }, ` ${t('stock')} ${S.stockQty(S.state.branchId, p.id)} · ${money(p.price)}`))), !ps.length ? h('div', { class: 'empty' }, t('no_results')) : null);
  };
  const mm = modal(t('add_part'), h('div', {}, f, list));
  draw();
  function qty(p) {
    mm.close();
    const n = h('input', { class: 'input', type: 'number', min: 1, value: 1 }), pr = h('input', { class: 'input', type: 'number', min: 0, value: p.price, disabled: !S.can('price_edit') && p.price > 0 });
    const imei = p.track_imei ? h('select', { class: 'input' }, S.imeisInStock(S.state.branchId, p.id).map(i => h('option', { value: i }, i))) : null;
    const m2 = modal(p.name, h('div', { class: 'form' }, imei ? field('IMEI / SN', imei) : field(t('qty'), n), field(t('price'), pr)), { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      const q = imei ? 1 : Math.max(1, Math.floor(+n.value || 1)); if (imei && !imei.value) return toast(t('no_imei_stock'), 'bad');
      const ts = Date.now(), pid = uid();
      const mv = S.tracksStock(p) ? [['stock_moves', { id: `sm:tp:${pid}`, branch_id: S.state.branchId, product_id: p.id, qty: -q, imei: imei?.value || '', reason: 'repair_part', ref: tk.id, ts }]] : [];
      await evAdd({ type: 'part', product_id: p.id, name: p.name, qty: q, price: +pr.value || 0, imei: imei?.value || '' }, mv); m2.close();
    } }, t('add'))] });
  }
}
function addCharge(evAdd) {
  const d = h('input', { class: 'input', placeholder: t('labor_ph'), value: t('labor') }), a = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric' });
  const m = modal(t('add_charge'), h('div', { class: 'form' }, field(t('description'), d), field(t('amount'), a)), { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    if (!d.value.trim() || !(+a.value >= 0) || a.value === '') return toast(t('err_invalid'), 'bad');
    await evAdd({ type: 'charge', desc: d.value.trim(), amount: +a.value }); m.close(); } }, t('add'))] });
}
function setEstimate(st, evAdd) {
  const a = h('input', { class: 'input', type: 'number', min: 0, value: st.estimate });
  const m = modal(t('estimate'), field(t('amount'), a), { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => { await evAdd({ type: 'estimate', amount: +a.value || 0 }); m.close(); } }, t('save'))] });
}
function assign(tk, evAdd) {
  const s = h('select', { class: 'input' }, S.technicians(tk.branch_id).map(u => h('option', { value: u.id }, u.name)));
  const m = modal(t('assign'), s, { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => { await evAdd({ type: 'assign', technician_id: s.value }); m.close(); } }, t('save'))] });
}
function addPayment(st, evAdd) {
  const a = h('input', { class: 'input', type: 'number', min: 1, max: st.balance, value: st.balance }), mt = h('select', { class: 'input' }, S.METHODS.map(x => h('option', { value: x }, t('pay_' + x))));
  const m = modal(t('take_payment'), h('div', { class: 'form' }, field(t('amount'), a), field(t('method'), mt)), { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    const v = Math.floor(+a.value); if (!(v > 0) || v > st.balance) return toast(t('err_invalid'), 'bad');
    await evAdd({ type: 'payment', kind: 'payment', amount: v, method: mt.value }); m.close(); } }, t('save'))] });
}

// Deliver: collect remaining balance (or leave as customer credit), set repair warranty, print invoice.
function deliver(tk, st, done) {
  const bal = Math.max(0, st.balance);
  const wd = h('input', { class: 'input', type: 'number', min: 0, max: 3650, value: 30 });
  const amt = h('input', { class: 'input', type: 'number', min: 0, max: bal, value: bal }), mt = h('select', { class: 'input' }, S.METHODS.map(x => h('option', { value: x }, t('pay_' + x))));
  const m = modal(t('st_delivered'), h('div', { class: 'form' }, h('div', {}, t('balance_due') + ': ', h('b', {}, money(bal))),
    bal > 0 ? [field(t('pay_now'), amt, tk.customer_id ? t('rest_credit') : t('rest_needs_customer')), field(t('method'), mt)] : null, field(t('repair_warranty') + ' (' + t('days') + ')', wd)), { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    const pay = Math.floor(+amt.value || 0);
    if (bal > 0 && pay < bal && !tk.customer_id) return toast(t('err_need_customer'), 'bad');
    if (st.estimate > 0 && st.total === 0 && st.paid === 0 && !await confirmBox(t('deliver_no_charge', { est: money(st.estimate) }), { danger: true, okText: t('deliver_anyway') })) return;
    const ts = Date.now(), docs = [];
    if (pay > 0) docs.push(['ticket_events', { id: uid(), ticket_id: tk.id, type: 'payment', kind: 'payment', amount: pay, method: mt.value, ts, user_name: S.state.user.name }]);
    docs.push(['ticket_events', { id: uid(), ticket_id: tk.id, type: 'status', status: 'delivered', warranty_days: Math.min(3650, Math.max(0, Math.floor(+wd.value || 0))), ts: ts + 1, user_name: S.state.user.name }]);
    await S.commit(docs); m.close(); done(); printHTML(ticketInvoiceHTML(tk));
  } }, t('confirm'))] });
}

// Owner only. A 'ticket_deletes' record hides the ticket on every device; parts used go back into stock.
async function deleteTicket(tk, m) {
  if (!S.isOwner()) return;
  if (!await confirmBox(t('confirm_delete_ticket', { no: tk.ticket_no }), { danger: true, okText: t('delete_ticket') })) return;
  const reason = prompt(t('reason')) ?? '';
  const st = S.ticketState(tk), ts = Date.now(), docs = [];
  st.parts.forEach((p, i) => {
    if (S.tracksStock(S.product(p.product_id))) docs.push(['stock_moves', { id: `rr:${tk.id}:${i}`, branch_id: tk.branch_id, product_id: p.product_id, qty: p.qty, imei: p.imei || '', reason: 'repair_return', ref: tk.id, ts }]);
  });
  docs.push(['ticket_deletes', { id: tk.id, branch_id: tk.branch_id, ticket_no: tk.ticket_no, brand_model: tk.brand_model, total: st.total, paid: st.paid, reason, user_name: S.state.user.name, ts }]);
  await S.commit(docs);
  m.close(); toast(t('deleted'), 'ok');
}
