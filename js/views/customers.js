// Customers: list, credit balances (ကြွေးကျန်), take payments against credit, history
import { confirmBox, h, clear, field, modal, toast, money, fmtDT, fmtDate, uid, sum, debounce, csv, download } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';
import { showReceipt } from './sell.js';

export const title = () => t('nav_customers');
let listEl, q = '', onlyDebt = false;

export function render(root) {
  const search = h('input', { class: 'input', type: 'search', placeholder: t('search'), value: q, oninput: debounce(e => { q = e.target.value; draw(); }, 120) });
  listEl = h('div', { class: 'table-wrap' });
  clear(root, h('div', { class: 'page' },
    h('div', { class: 'row wrap' }, search,
      h('label', { class: 'row chk' }, h('input', { type: 'checkbox', checked: onlyDebt, onchange: e => { onlyDebt = e.target.checked; draw(); } }), t('only_debt')),
      S.can('customers_edit') ? h('button', { class: 'btn primary', type: 'button', onclick: () => editCustomer() }, '+ ' + t('add_customer')) : null,
      S.can('reports') ? h('button', { class: 'btn', type: 'button', onclick: exportDebts }, t('export_csv')) : null),
    listEl));
  draw();
}
export const onData = () => listEl?.isConnected && draw();

function rows() {
  const ql = q.trim().toLowerCase();
  return S.customers().filter(c => !ql || [c.name, c.phone].some(x => (x || '').toLowerCase().includes(ql)))
    .map(c => ({ c, bal: S.customerBalance(c.id) })).filter(r => !onlyDebt || r.bal > 0).sort((a, b) => b.bal - a.bal || a.c.name.localeCompare(b.c.name));
}
function draw() {
  const rs = rows();
  clear(listEl, rs.length ? h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('name')), h('th', {}, t('phone')), h('th', { class: 'r' }, t('owed')))),
    h('tbody', {}, rs.slice(0, 200).map(({ c, bal }) => h('tr', { class: 'click', onclick: () => openCustomer(c) },
      h('td', {}, c.name), h('td', {}, c.phone || ''), h('td', { class: 'r' + (bal > 0 ? ' bad-text' : '') }, bal > 0 ? money(bal) : '—'))))) : h('div', { class: 'empty' }, t('no_results')));
}

export function editCustomer(c, done) {
  const n = h('input', { class: 'input', value: c?.name || '', required: true }), p = h('input', { class: 'input', type: 'tel', value: c?.phone || '' });
  const a = h('input', { class: 'input', value: c?.address || '' }), note = h('input', { class: 'input', value: c?.note || '' });
  const m = modal(c ? t('edit') : t('add_customer'), h('div', { class: 'form' }, field(t('name'), n), field(t('phone'), p), field(t('address'), a), field(t('note'), note)), {
    actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (!n.value.trim()) return toast(t('err_invalid'), 'bad');
      const doc = { ...(c || {}), id: c?.id || uid(), name: n.value.trim(), phone: p.value.trim(), address: a.value.trim(), note: note.value.trim() };
      await S.commit([['customers', doc]]); m.close(); done && done(doc);
    } }, t('save')),
    c && S.isOwner() ? h('button', { class: 'btn danger', type: 'button', onclick: async () => {
      if (S.customerBalance(c.id) > 0) return toast(t('cannot_delete_owing'), 'bad');
      if (!await confirmBox(t('delete_customer_q', { name: c.name }), { danger: true, okText: t('delete') })) return;
      await S.commit([['customers', { ...c, deleted: true }]]);
      document.querySelectorAll('.modal-back').forEach(x => x.remove()); toast(t('saved'), 'ok');
    } }, t('delete')) : null],
  });
}

// quick picker used by Sell and Repairs
export function pickCustomer(cb) {
  let ql = '';
  const list = h('div', { class: 'list' });
  const f = h('input', { class: 'input', type: 'search', placeholder: t('search_customer'), oninput: e => { ql = e.target.value.trim().toLowerCase(); draw(); } });
  const draw = () => {
    const m = S.customers().filter(c => !ql || [c.name, c.phone].some(x => (x || '').toLowerCase().includes(ql))).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 50);
    clear(list, m.map(c => h('button', { type: 'button', class: 'li click', onclick: () => { mm.close(); cb(c); } }, h('b', {}, c.name), h('span', { class: 'muted' }, ' ' + (c.phone || '')))),
      !m.length ? h('div', { class: 'empty' }, t('no_results')) : null);
  };
  const mm = modal(t('customer'), h('div', {}, f, list), { actions: [h('button', { class: 'btn', type: 'button', onclick: () => { mm.close(); editCustomer(null, cb); } }, '+ ' + t('add_customer'))] });
  draw();
}

function openCustomer(c) {
  const body = h('div', {});
  const m = modal(c.name, body, { wide: true });
  const draw = () => {
    const bal = S.customerBalance(c.id);
    const sales = S.sales().filter(s => s.customer_id === c.id && !S.isVoided(s)).sort((a, b) => b.ts - a.ts);
    const tickets = S.tickets().filter(x => x.customer_id === c.id).sort((a, b) => b.ts - a.ts);
    clear(body,
      h('div', { class: 'row between wrap' }, h('div', {}, h('div', {}, c.phone || '—'), h('div', { class: 'muted' }, c.address || '')),
        h('div', { class: 'r' }, h('div', { class: 'muted' }, t('owed')), h('b', { class: 'big' + (bal > 0 ? ' bad-text' : '') }, money(bal)))),
      h('div', { class: 'row' }, S.can('customers_edit') ? h('button', { class: 'btn', type: 'button', onclick: () => editCustomer(c, d => { Object.assign(c, d); m.close(); }) }, t('edit')) : null,
        bal > 0 && S.can('customer_pay') ? h('button', { class: 'btn primary', type: 'button', onclick: () => takePayment(c, draw) }, t('take_payment')) : null),
      h('h4', {}, t('nav_sales')),
      sales.length ? h('table', { class: 'tbl' }, h('tbody', {}, sales.slice(0, 30).map(s => {
        const b = S.saleBalance(s);
        return h('tr', { class: 'click', onclick: () => showReceipt(s) }, h('td', {}, s.receipt_no), h('td', {}, fmtDate(s.ts)), h('td', { class: 'r' }, money(s.total)),
          h('td', { class: 'r' + (b > 0 ? ' bad-text' : '') }, b > 0 ? `${t('owed')} ${money(b)}` : ''));
      }))) : h('div', { class: 'empty' }, '—'),
      tickets.length ? [h('h4', {}, t('nav_repairs')), h('table', { class: 'tbl' }, h('tbody', {}, tickets.slice(0, 20).map(x => {
        const st = S.ticketState(x);
        return h('tr', {}, h('td', {}, x.ticket_no), h('td', {}, x.brand_model), h('td', {}, t('st_' + st.status)), h('td', { class: 'r' }, money(st.total)));
      })))] : null);
  };
  draw();
}

// Take a payment: oldest unpaid sales are settled first. One 'payments' ledger row per sale.
function takePayment(c, done) {
  const owing = S.sales().filter(s => s.customer_id === c.id && S.saleBalance(s) > 0).sort((a, b) => a.ts - b.ts);
  const tix = S.tickets().filter(x => x.customer_id === c.id).map(x => [x, S.ticketState(x)]).filter(([, st]) => st.status === 'delivered' && st.balance > 0);
  const total = S.customerBalance(c.id);
  const amt = h('input', { class: 'input', type: 'number', min: 1, max: total, value: total, inputMode: 'numeric' });
  const meth = h('select', { class: 'input' }, S.METHODS.map(x => h('option', { value: x }, t('pay_' + x))));
  const m = modal(t('take_payment') + ' — ' + c.name, h('div', { class: 'form' }, h('div', {}, t('owed') + ': ', h('b', {}, money(total))), field(t('amount'), amt), field(t('method'), meth)), {
    actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      let left = Math.floor(+amt.value);
      if (!(left > 0) || left > total) return toast(t('err_invalid'), 'bad');
      const ts = Date.now(), docs = [];
      for (const s of owing) {
        if (left <= 0) break;
        const pay = Math.min(left, S.saleBalance(s)); left -= pay;
        docs.push(['payments', { id: uid(), sale_id: s.id, customer_id: c.id, amount: pay, method: meth.value, ts, user_id: S.state.user.id, user_name: S.state.user.name, kind: 'debt' }]);
      }
      for (const [tk, st] of tix) {
        if (left <= 0) break;
        const pay = Math.min(left, st.balance); left -= pay;
        docs.push(['ticket_events', { id: uid(), ticket_id: tk.id, type: 'payment', amount: pay, method: meth.value, kind: 'debt', ts, user_name: S.state.user.name }]);
      }
      await S.commit(docs); m.close(); toast(t('saved'), 'ok'); done();
    } }, t('save'))],
  });
}

function exportDebts() {
  const rs = rows().filter(r => r.bal > 0);
  download('customer-debts.csv', csv([[t('name'), t('phone'), t('owed')], ...rs.map(r => [r.c.name, r.c.phone, r.bal])]));
}
