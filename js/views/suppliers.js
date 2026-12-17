// Suppliers: what we still owe for stock bought on credit, payments made, purchase history.
import { h, clear, field, modal, toast, money, fmtDT, uid } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';

const keyOf = n => String(n || '').trim().toLowerCase();
// purchases saved before this feature have no 'paid' field: they count as paid in full
export const purchasePaid = p => p.paid ?? p.total ?? 0;

export function suppliers() {
  const m = new Map();
  const get = name => { const k = keyOf(name); if (!m.has(k)) m.set(k, { key: k, name: String(name || '').trim(), purchases: [], payments: [], owed: 0, bought: 0 }); return m.get(k); };
  for (const p of S.col.purchases.values()) { if (!keyOf(p.supplier)) continue; const s = get(p.supplier); s.purchases.push(p); s.bought += p.total || 0; s.owed += (p.total || 0) - purchasePaid(p); }
  for (const p of S.col.supplier_payments.values()) { const s = get(p.supplier); s.payments.push(p); s.owed -= p.amount; }
  return [...m.values()].sort((a, b) => b.owed - a.owed || a.name.localeCompare(b.name));
}
export const totalOwed = () => suppliers().reduce((a, s) => a + Math.max(0, s.owed), 0);

export function drawSuppliers(body) {
  const list = suppliers();
  clear(body, list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('supplier')), h('th', { class: 'r' }, t('bought')), h('th', { class: 'r' }, t('we_owe')))),
    h('tbody', {}, list.map(s => h('tr', { class: 'click', onclick: () => openSupplier(s.key) }, h('td', {}, s.name), h('td', { class: 'r' }, money(s.bought)), h('td', { class: 'r' + (s.owed > 0 ? ' bad-text' : '') }, s.owed > 0 ? money(s.owed) : '—')))))) : h('div', { class: 'empty' }, t('no_suppliers')));
}

function openSupplier(key) {
  const body = h('div', {});
  const m = modal('', body, { wide: true });
  const draw = () => {
    const s = suppliers().find(x => x.key === key); if (!s) return m.close();
    m.el.querySelector('.modal-h h3').textContent = s.name;
    const hist = [...s.purchases.map(p => ({ ts: p.ts, kind: 'buy', p })), ...s.payments.map(p => ({ ts: p.ts, kind: 'pay', p }))].sort((a, b) => b.ts - a.ts);
    clear(body, h('div', { class: 'row between wrap' }, h('div', { class: 'muted' }, `${t('bought')}: ${money(s.bought)}`), h('div', { class: 'r' }, h('div', { class: 'muted' }, t('we_owe')), h('b', { class: 'big' + (s.owed > 0 ? ' bad-text' : '') }, money(Math.max(0, s.owed))))),
      s.owed > 0 ? h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: () => payDialog(s, draw) }, t('pay_supplier'))) : null,
      h('h4', {}, t('history')),
      hist.length ? h('table', { class: 'tbl' }, h('tbody', {}, hist.slice(0, 60).map(x => x.kind === 'buy'
        ? h('tr', {}, h('td', {}, fmtDT(x.ts)), h('td', {}, `${t('mv_purchase')}${x.p.ref ? ' · ' + x.p.ref : ''}`), h('td', { class: 'r' }, money(x.p.total || 0)), h('td', { class: 'r' + ((x.p.total || 0) - purchasePaid(x.p) > 0 ? ' bad-text' : '') }, (x.p.total || 0) - purchasePaid(x.p) > 0 ? `${t('we_owe')} ${money((x.p.total || 0) - purchasePaid(x.p))}` : ''))
        : h('tr', {}, h('td', {}, fmtDT(x.ts)), h('td', {}, `${t('supplier_payment')} · ${t('pay_' + (x.p.method || 'cash'))}${x.p.note ? ' · ' + x.p.note : ''}`), h('td', { class: 'r ok-text' }, '− ' + money(x.p.amount)), h('td', {}))))) : h('div', { class: 'empty' }, '—'));
  };
  draw();
}

function payDialog(s, done) {
  const amt = h('input', { class: 'input big-input', type: 'number', min: 1, max: s.owed, value: s.owed, inputMode: 'numeric' });
  const method = h('select', { class: 'input' }, S.METHODS.map(x => h('option', { value: x }, t('pay_' + x)))), note = h('input', { class: 'input', placeholder: t('note') });
  const m = modal(t('pay_supplier') + ' — ' + s.name, h('div', { class: 'form' }, h('div', {}, `${t('we_owe')}: `, h('b', {}, money(s.owed))), field(t('amount'), amt), field(t('method'), method), field(t('note'), note)), { actions: [
    h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('cancel')),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      const v = Math.round(+amt.value || 0);
      if (v <= 0 || v > s.owed) return toast(t('err_invalid'), 'bad');
      await S.commit([['supplier_payments', { id: uid(), branch_id: S.state.branchId, supplier: s.name, amount: v, method: method.value, note: note.value.trim(), ts: Date.now(), user_name: S.state.user.name }]]);
      m.close(); toast(t('saved'), 'ok'); done();
    } }, t('save'))] });
}
