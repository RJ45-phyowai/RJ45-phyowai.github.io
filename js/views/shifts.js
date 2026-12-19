// Cash drawer shifts: open with a float, close with a count; the difference is recorded.
import { h, clear, field, modal, toast, confirmBox, money, fmtDT, uid } from '../util.js';
import { printHTML, handoverSlipHTML } from '../receipt.js';
import * as S from '../store.js';
import { t } from '../i18n.js';

const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const docs = () => [...S.col.shifts.values()];

// the open shift of a branch (opened, not closed yet), newest first
export function openShift(bid) {
  const closed = new Set(docs().filter(d => d.kind === 'close').map(d => d.shift_id));
  return docs().filter(d => d.kind === 'open' && d.branch_id === bid && !closed.has(d.id)).sort((a, b) => b.ts - a.ts)[0] || null;
}

// cash that really entered/left the drawer between a and b (sales, debt payments, repair payments, refunds, supplier cash)
export function cashFlow(bid, a, b) {
  const sales = S.sales().filter(s => s.branch_id === bid && s.ts >= a && s.ts <= b && !S.isVoided(s));
  const inSales = sum(sales, s => sum((s.payments || []).filter(p => p.method === 'cash'), p => p.amount));
  const inDebt = sum([...S.col.payments.values()].filter(p => p.branch_id === bid && p.ts >= a && p.ts <= b && p.method === 'cash'), p => p.amount);
  const refunds = sum([...S.col.sale_returns.values()].filter(r => r.branch_id === bid && r.ts >= a && r.ts <= b && r.refund?.method === 'cash'), r => r.refund.amount);
  let repairs = 0;
  for (const ev of S.idx.evByTicket.values()) for (const e of ev) if (e.type === 'payment' && e.method === 'cash' && e.ts >= a && e.ts <= b) {
    const tk = S.col.tickets.get(e.ticket_id); if (tk && !S.idx.delTickets.has(tk.id) && tk.branch_id === bid) repairs += e.kind === 'refund' ? -e.amount : e.amount;
  }
  const supplier = sum([...S.col.supplier_payments.values()].filter(p => p.branch_id === bid && p.ts >= a && p.ts <= b && p.method === 'cash'), p => p.amount);
  return { sales: inSales, debt: inDebt, repairs, refunds, supplier, net: inSales + inDebt + repairs - refunds - supplier };
}

export function expectedCash(sh, now = Date.now()) { const f = cashFlow(sh.branch_id, sh.ts, now); return { ...f, expected: (sh.opening || 0) + f.net }; }

// the slip a cashier hands over together with the cash
export function shiftSlip(d) {
  const lines = [[t('shift_opening'), d.opening || 0], [t('cash_sales') + ' / ' + t('cash_repairs'), d.expected - (d.opening || 0)]];
  if (d.paid_out) lines.push([t('shift_paid_out'), -d.paid_out]);
  lines.push([t('shift_expected'), d.expected - (d.paid_out || 0), true], [t('counted_cash'), d.counted, true], [t('difference'), d.diff]);
  printHTML(handoverSlipHTML({ branch_id: d.branch_id, period: `${fmtDT(d.opened_ts)} → ${fmtDT(d.ts)}`, who: d.user_name, lines, note: d.note }));
}

export function openShiftDialog(done) {
  const bid = S.state.branchId;
  if (openShift(bid)) return toast(t('shift_already_open'), 'bad');
  const amt = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric', placeholder: '0' });
  const m = modal(t('shift_open'), h('div', { class: 'form' }, h('div', { class: 'muted' }, S.branchName(bid)), field(t('shift_opening'), amt, t('shift_opening_hint'))), { actions: [
    h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('cancel')),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (openShift(bid)) { m.close(); return; }
      await S.commit([['shifts', { id: uid(), kind: 'open', branch_id: bid, opening: Math.max(0, Math.round(+amt.value || 0)), ts: Date.now(), user_name: S.state.user.name }]]);
      m.close(); toast(t('saved'), 'ok'); done?.();
    } }, t('shift_open'))] });
}

export function closeShiftDialog(sh, done) {
  const e = expectedCash(sh), now = Date.now();
  const counted = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric' }), out = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric', placeholder: '0' }), note = h('input', { class: 'input' }), diff = h('b', {});
  const calc = () => { const d = (+counted.value || 0) - (e.expected - (+out.value || 0)); diff.textContent = counted.value === '' ? '' : (d > 0 ? '+' : '') + money(d); diff.className = counted.value === '' || d === 0 ? 'ok-text' : 'bad-text'; return d; };
  counted.oninput = out.oninput = calc;
  const row = (l, v) => h('div', { class: 'row between' }, h('span', {}, l), h('b', {}, money(v)));
  const m = modal(t('shift_close'), h('div', { class: 'form' },
    h('div', { class: 'note' }, h('div', {}, `${t('shift_opened')}: ${fmtDT(sh.ts)} · ${sh.user_name}`), row(t('shift_opening'), sh.opening || 0), row(t('cash_sales'), e.sales + e.debt), row(t('cash_repairs'), e.repairs),
      e.refunds ? row(t('refunds'), -e.refunds) : null, e.supplier ? row(t('shift_supplier_cash'), -e.supplier) : null, row(t('shift_expected'), e.expected)),
    field(t('shift_paid_out'), out, t('shift_paid_out_hint')), field(t('counted_cash'), counted), h('div', {}, t('difference') + ': ', diff), field(t('note'), note)), { actions: [
    h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('cancel')),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (counted.value === '') return toast(t('shift_count_needed'), 'bad');
      const paid = Math.max(0, Math.round(+out.value || 0)), c = Math.round(+counted.value);
      const rec = { id: sh.id + ':c', kind: 'close', shift_id: sh.id, branch_id: sh.branch_id, opened_ts: sh.ts, opening: sh.opening || 0, expected: e.expected, paid_out: paid, counted: c, diff: c - (e.expected - paid), note: note.value.trim(), ts: now, user_name: S.state.user.name, opened_by: sh.user_name };
      await S.commit([['shifts', rec]]);
      m.close(); toast(t('saved'), 'ok'); done?.();
      if (await confirmBox(t('handover_slip') + '?', { okText: t('print'), cancelText: t('close') })) shiftSlip(rec);
    } }, t('shift_close'))] });
}

// history list (Reports → Shifts)
export function drawShifts(body, bid) {
  const list = docs().filter(d => d.kind === 'close' && (S.isOwner() ? (!bid || d.branch_id === bid) : d.branch_id === S.state.branchId)).sort((a, b) => b.ts - a.ts).slice(0, 100);
  const cur = S.isOwner() ? S.branches().map(b => openShift(b.id)).filter(Boolean) : [openShift(S.state.branchId)].filter(Boolean);
  clear(body,
    cur.length ? h('div', { class: 'blk' }, cur.map(x => h('div', {}, '● ', t('shift_running'), ' — ', S.branchName(x.branch_id), ' · ', fmtDT(x.ts), ' · ', x.user_name))) : null,
    list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('shift_closed_at')), S.isOwner() ? h('th', {}, t('branch')) : null, h('th', {}, t('cashier')), h('th', { class: 'r' }, t('shift_expected')), h('th', { class: 'r' }, t('counted_cash')), h('th', { class: 'r' }, t('difference')), h('th', {}))),
      h('tbody', {}, list.map(d => h('tr', {}, h('td', {}, fmtDT(d.ts)), S.isOwner() ? h('td', {}, S.branchName(d.branch_id)) : null, h('td', {}, d.user_name), h('td', { class: 'r' }, money(d.expected - (d.paid_out || 0))), h('td', { class: 'r' }, money(d.counted)),
        h('td', { class: 'r ' + (d.diff === 0 ? 'ok-text' : 'bad-text') }, (d.diff > 0 ? '+' : '') + money(d.diff)), h('td', { class: 'r' }, h('button', { class: 'btn sm', type: 'button', title: t('handover_slip'), onclick: () => shiftSlip(d) }, '🧾'))))))) : h('div', { class: 'empty' }, t('no_results')));
}
