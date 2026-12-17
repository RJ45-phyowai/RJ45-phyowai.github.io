// Returning goods from a sale: pick lines + quantities, give money back (cash / wallet), put items back in stock.
// Stored as an append-only 'sale_returns' record (+ stock_moves), so offline devices can never lose or overwrite it.
import { h, clear, field, modal, toast, money, uid } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';

export const hasReturnable = s => !S.isVoided(s) && s.lines.some((l, i) => l.qty - S.returnedQty(s, i) > 0);

export function openReturn(s, onDone) {
  const subtotal = s.lines.reduce((a, l) => a + l.qty * l.price, 0), ratio = subtotal > 0 ? s.total / subtotal : 1;
  const netPaid = Math.max(0, S.salePaid(s) - S.refundedCash(s));
  const rows = s.lines.map((l, i) => ({ l, i, left: l.qty - S.returnedQty(s, i) })).filter(r => r.left > 0);
  const qtys = rows.map(r => h('input', { class: 'input sm', type: 'number', min: 0, max: r.left, value: 0, inputMode: 'numeric', 'aria-label': r.l.name }));
  const amount = h('b', { class: 'big' }, money(0));
  const method = h('select', { class: 'input' }, S.METHODS.map(m => h('option', { value: m }, t('pay_' + m))));
  const refund = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric', value: 0 });
  const restock = h('input', { type: 'checkbox', checked: true });
  const reason = h('input', { class: 'input', placeholder: t('reason') });
  let touched = false;
  const calc = () => Math.round(rows.reduce((a, r, k) => a + Math.min(r.left, Math.max(0, +qtys[k].value || 0)) * r.l.price * ratio, 0));
  const upd = () => {
    const a = calc(); amount.textContent = money(a);
    if (!touched) refund.value = Math.min(a, netPaid);
  };
  qtys.forEach(q => q.addEventListener('input', upd));
  refund.addEventListener('input', () => { touched = true; });
  const m = modal(t('return_items') + ' · ' + s.receipt_no, h('div', { class: 'form' },
    h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('name')), h('th', { class: 'r' }, t('price')), h('th', { class: 'r' }, t('return_qty')))),
      h('tbody', {}, rows.map((r, k) => h('tr', {}, h('td', {}, r.l.name, r.l.imei ? h('div', { class: 'mono muted' }, r.l.imei) : null, h('div', { class: 'muted' }, `${t('sold')}: ${r.l.qty} · ${t('can_return')}: ${r.left}`)),
        h('td', { class: 'r' }, money(r.l.price)), h('td', { class: 'r' }, qtys[k])))))),
    h('div', { class: 'row between' }, h('span', {}, t('return_value')), amount),
    h('div', { class: 'muted' }, `${t('paid_so_far')}: ${money(netPaid)}`),
    h('div', { class: 'form two' }, field(t('refund_method'), method), field(t('refund_amount'), refund)),
    h('label', { class: 'row chk' }, restock, t('put_back_in_stock')), field(t('reason'), reason)), {
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('cancel')),
      h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        const picked = rows.map((r, k) => ({ r, q: Math.min(r.left, Math.max(0, Math.floor(+qtys[k].value || 0))) })).filter(x => x.q > 0);
        if (!picked.length) return toast(t('return_pick_something'), 'bad');
        const amt = calc(), rf = Math.max(0, Math.round(+refund.value || 0));
        if (rf > netPaid) return toast(t('refund_too_much'), 'bad');
        const id = uid(), ts = Date.now();
        const doc = { id, branch_id: S.state.branchId, sale_id: s.id, receipt_no: s.receipt_no, customer_id: s.customer_id || '', customer_name: s.customer_name || '',
          lines: picked.map(x => ({ idx: x.r.i, product_id: x.r.l.product_id, name: x.r.l.name, qty: x.q, price: x.r.l.price, imei: x.r.l.imei || '', tracked: !!x.r.l.tracked })),
          amount: amt, refund: { method: method.value, amount: rf }, restock: restock.checked, reason: reason.value.trim(), ts, user_name: S.state.user.name };
        const docs = [['sale_returns', doc]];
        if (restock.checked) picked.forEach((x, i) => x.r.l.tracked && docs.push(['stock_moves', { id: `rt:${id}:${i}`, branch_id: S.state.branchId, product_id: x.r.l.product_id, qty: x.q, imei: x.r.l.imei || '', reason: 'sale_return', ref: s.id, ts }]));
        await S.commit(docs); m.close(); toast(t('return_done'), 'ok'); onDone && onDone();
      } }, t('confirm_return'))],
  });
}
