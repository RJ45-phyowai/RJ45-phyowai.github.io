// Sales history (reprint / void / refund note) and reports: revenue, profit, payment methods, top items, branch comparison, daily close
import { h, clear, field, modal, toast, confirmBox, money, num, fmtDT, fmtDate, tabs, sum, by, csv, download, startOfDay, endOfDay, parseDate } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';
import { showReceipt } from './sell.js';
import { voidSale } from './stock.js';
import { openReturn, hasReturnable } from './returns.js';
import { drawShifts } from './shifts.js';
import { printHTML, handoverSlipHTML } from '../receipt.js';

export const title = () => t('nav_reports');
let tab = 'sales', from = Date.now(), to = Date.now(), branchSel = '', body;

export function render(root) {
  if (!S.can('reports') && tab !== 'sales') tab = 'sales';
  const f = h('input', { class: 'input', type: 'date', value: fmtDate(from), onchange: e => { from = parseDate(e.target.value); draw(); } });
  const tt = h('input', { class: 'input', type: 'date', value: fmtDate(to), onchange: e => { to = parseDate(e.target.value); draw(); } });
  const quick = (label, a, b) => h('button', { class: 'btn', type: 'button', onclick: () => { from = a; to = b; f.value = fmtDate(a); tt.value = fmtDate(b); draw(); } }, label);
  const now = Date.now(), d = new Date(now), monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const bsel = S.isOwner() ? h('select', { class: 'input', onchange: e => { branchSel = e.target.value; draw(); } }, h('option', { value: '' }, t('all_branches')), S.branches().map(b => h('option', { value: b.id, selected: b.id === branchSel }, b.name))) : null;
  body = h('div', {});
  const tabsEl = h('div', {});
  const dt = () => clear(tabsEl, tabs([['sales', t('nav_sales')], ...(S.can('reports') ? [['summary', t('summary')], ['items', t('top_items')], ['expenses', t('expenses')], ['close', t('daily_close')], ['shifts', t('shifts')], ...(S.isOwner() && S.branches().length > 1 ? [['branches', t('compare_branches')]] : [])] : [])], tab, k => { tab = k; dt(); draw(); }));
  dt();
  clear(root, h('div', { class: 'page' }, h('div', { class: 'row wrap' }, f, tt, quick(t('today'), startOfDay(now), endOfDay(now)), quick(t('last7'), startOfDay(now - 6 * 86400000), endOfDay(now)), quick(t('this_month'), monthStart, endOfDay(now)), bsel), tabsEl, body));
  draw();
}
export const onData = () => body?.isConnected && draw();

function scope() {
  const a = startOfDay(from), b = endOfDay(to);
  const inBranch = x => S.isOwner() ? (!branchSel || x.branch_id === branchSel) : x.branch_id === S.state.branchId;
  const sales = S.sales().filter(s => s.ts >= a && s.ts <= b && inBranch(s)).sort((x, y) => y.ts - x.ts);
  return { a, b, sales, live: sales.filter(s => !S.isVoided(s)), inBranch };
}
function draw() {
  if (tab === 'sales') return drawSales();
  if (tab === 'summary') return drawSummary();
  if (tab === 'items') return drawItems();
  if (tab === 'expenses') return drawExpenses();
  if (tab === 'branches') return drawBranches();
  if (tab === 'shifts') return drawShifts(body, S.isOwner() ? branchSel : null);
  return drawClose();
}

function returnsIn(a, b) { return [...S.col.sale_returns.values()].filter(r => r.ts >= a && r.ts <= b && scope().inBranch(r) && !S.idx.voided.has(r.sale_id)); }

const EXP_CATS = ['rent', 'salary', 'utilities', 'transport', 'supplies', 'other'];
function expensesIn(a, b) { return S.expenses().filter(e => e.ts >= a && e.ts <= b && scope().inBranch(e)); }
function drawExpenses() {
  const { a, b } = scope(), list = expensesIn(a, b).sort((x, y) => y.ts - x.ts), total = sum(list, e => e.amount);
  const del = e => S.isOwner() ? h('button', { class: 'btn danger sm', type: 'button', onclick: async () => { if (await confirmBox(t('delete_expense_q'), { danger: true, okText: t('delete') })) { await S.commit([['expenses', { ...e, deleted: true }]]); toast(t('saved'), 'ok'); } } }, '✕') : null;
  clear(body, h('div', { class: 'row between wrap' }, h('b', { class: 'big' }, `${t('expenses')}: ${money(total)}`), h('button', { class: 'btn primary', type: 'button', onclick: () => editExpense() }, '+ ' + t('add_expense'))),
    list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('date')), h('th', {}, t('category')), h('th', {}, t('note')), S.isOwner() ? h('th', {}, t('branch')) : null, h('th', { class: 'r' }, t('amount')), h('th', {}))),
      h('tbody', {}, list.map(e => h('tr', {}, h('td', {}, fmtDate(e.ts)), h('td', {}, t('exp_' + e.category)), h('td', {}, e.note || ''), S.isOwner() ? h('td', {}, S.branchName(e.branch_id)) : null, h('td', { class: 'r' }, money(e.amount)), h('td', { class: 'r' }, del(e))))))) : h('div', { class: 'empty' }, t('no_results')));
}
function editExpense() {
  const date = h('input', { class: 'input', type: 'date', value: fmtDate(Date.now()) });
  const cat = h('select', { class: 'input' }, EXP_CATS.map(c => h('option', { value: c }, t('exp_' + c))));
  const amt = h('input', { class: 'input', type: 'number', min: 1, inputMode: 'numeric' }), note = h('input', { class: 'input' });
  const br = S.isOwner() ? h('select', { class: 'input' }, S.branches().map(x => h('option', { value: x.id, selected: x.id === S.state.branchId }, x.name))) : null;
  const m = modal(t('add_expense'), h('div', { class: 'form' }, field(t('date'), date), field(t('category'), cat), field(t('amount'), amt), field(t('note'), note), br ? field(t('branch'), br) : null), { actions: [
    h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('cancel')),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      const v = Math.round(+amt.value || 0); if (v <= 0) return toast(t('enter_amount'), 'bad');
      await S.commit([['expenses', { branch_id: br ? br.value : S.state.branchId, category: cat.value, amount: v, note: note.value.trim(), ts: parseDate(date.value) + 12 * 3600000, user_name: S.state.user.name }]]);
      m.close(); toast(t('saved'), 'ok'); draw();
    } }, t('save'))] });
}

function drawSales() {
  const { sales } = scope();
  clear(body, sales.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('receipt_no')), h('th', {}, t('date')), h('th', {}, t('customer')), h('th', { class: 'r' }, t('total')), h('th', { class: 'r' }, t('owed')))),
    h('tbody', {}, sales.slice(0, 300).map(s => { const v = S.isVoided(s), bal = S.saleBalance(s); return h('tr', { class: 'click' + (v ? ' off' : ''), onclick: () => saleDetail(s) },
      h('td', {}, s.receipt_no, v ? h('span', { class: 'badge bad' }, t('void')) : null, S.saleReturns(s).length ? h('span', { class: 'badge warn' }, t('returned')) : null), h('td', {}, fmtDT(s.ts)), h('td', {}, s.customer_name || ''), h('td', { class: 'r' }, money(s.total)), h('td', { class: 'r' + (bal ? ' bad-text' : '') }, bal ? money(bal) : '')); })))) : h('div', { class: 'empty' }, t('no_results')));
}
function saleDetail(s) {
  showReceipt(s);
  // extra actions are added next to the receipt dialog via a small bar
  const rets = S.saleReturns(s);
  const bar = h('div', { class: 'row wrap detail-actions' },
    S.can('returns') && hasReturnable(s) ? h('button', { class: 'btn', type: 'button', onclick: () => { document.querySelectorAll('.modal-back').forEach(m => m.remove()); openReturn(s, () => draw()); } }, '↩ ' + t('return_items')) : null,
    S.can('void') && !S.isVoided(s) ? h('button', { class: 'btn danger', type: 'button', onclick: async () => { document.querySelectorAll('.modal-back').forEach(m => m.remove()); await voidSale(s); } }, t('void_sale')) : null,
    S.isVoided(s) ? h('span', { class: 'badge bad' }, t('void')) : null);
  document.querySelector('.modal-b')?.append(bar, ...rets.map(r => h('div', { class: 'note' }, `↩ ${fmtDT(r.ts)} · ${r.lines.map(l => `${l.name} x${l.qty}`).join(', ')} · ${t('refund_amount')}: ${money(r.refund?.amount || 0)} (${t('pay_' + (r.refund?.method || 'cash'))})${r.reason ? ' · ' + r.reason : ''}`)));
}

// profit uses actual IMEI purchase cost where known, else product cost (owner/manager only)
function lineCost(l) { return l.tracked ? S.unitCost(l) * l.qty : 0; }
function drawSummary() {
  const { live, a, b } = scope();
  const showProfit = S.can('cost_view');
  const rets = returnsIn(a, b);
  const retAmt = sum(rets, r => r.amount), retCost = sum(rets, r => sum(r.lines, l => l.tracked ? S.unitCost(l) * l.qty : 0));
  const rev = sum(live, s => s.total) - retAmt, cost = sum(live, s => sum(s.lines, lineCost)) - retCost;
  const methods = {};
  for (const s of live) for (const p of s.payments || []) methods[p.method] = (methods[p.method] || 0) + p.amount;
  const debtPays = [...S.col.payments.values()].filter(p => p.ts >= a && p.ts <= b && scope().inBranch(p));
  for (const p of debtPays) methods[p.method] = (methods[p.method] || 0) + p.amount;
  for (const r of rets) if (r.refund?.amount) methods[r.refund.method] = (methods[r.refund.method] || 0) - r.refund.amount;
  const credit = sum(live, s => s.due);
  const repairs = S.tickets().filter(x => scope().inBranch(x));
  let rRev = 0, rCost = 0, rN = 0;
  for (const x of repairs) { const st = S.ticketState(x); if (st.status === 'delivered' && st.deliveredAt >= a && st.deliveredAt <= b) { rN++; rRev += st.total; rCost += sum(st.parts, p => (S.unitCost({ product_id: p.product_id, imei: p.imei }) * p.qty)); } }
  const exps = expensesIn(a, b), expTotal = sum(exps, e => e.amount);
  const byBranch = by(live, s => s.branch_id);
  clear(body, h('div', { class: 'stats' },
    stat(t('sales_total'), money(rev), `${live.length} ${t('receipts')}`), stat(t('credit_given'), money(credit), ''), rets.length ? stat(t('returns_total'), money(retAmt), `${rets.length}`) : null, showProfit ? stat(t('gross_profit'), money(rev - cost), rev ? Math.round((rev - cost) / rev * 100) + '%' : '') : null,
    stat(t('repair_income'), money(rRev), `${rN} ${t('tickets')}`), showProfit ? stat(t('repair_profit'), money(rRev - rCost), '') : null,
    stat(t('expenses'), money(expTotal), `${exps.length}`), showProfit ? stat(t('net_profit'), money(rev - cost + rRev - rCost - expTotal), t('net_profit_hint')) : null),
    h('h4', {}, t('by_method')), h('table', { class: 'tbl' }, h('tbody', {}, Object.entries(methods).map(([m, v]) => h('tr', {}, h('td', {}, t('pay_' + m)), h('td', { class: 'r' }, money(v)))))),
    S.isOwner() && !branchSel ? [h('h4', {}, t('by_branch')), h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('branch')), h('th', { class: 'r' }, t('receipts')), h('th', { class: 'r' }, t('sales_total')), h('th', { class: 'r' }, t('gross_profit')))),
      h('tbody', {}, S.branches().map(br => { const l = byBranch.get(br.id) || []; return h('tr', {}, h('td', {}, br.name), h('td', { class: 'r' }, l.length), h('td', { class: 'r' }, money(sum(l, s => s.total))), h('td', { class: 'r' }, money(sum(l, s => s.total) - sum(l, s => sum(s.lines, lineCost))))); })))] : null,
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => exportSales(live) }, t('export_csv'))));
}
const stat = (label, val, sub) => h('div', { class: 'stat' }, h('div', { class: 'muted' }, label), h('b', { class: 'big' }, val), sub ? h('div', { class: 'muted' }, sub) : null);

function exportSales(list) {
  download('sales.csv', csv([[t('receipt_no'), t('date'), t('branch'), t('cashier'), t('customer'), t('total'), t('discount'), t('owed'), t('items')],
    ...list.map(s => [s.receipt_no, fmtDT(s.ts), S.branchName(s.branch_id), s.user_name, s.customer_name, s.total, s.discount, S.saleBalance(s), s.lines.map(l => `${l.name}${l.imei ? ' ' + l.imei : ''} x${l.qty}`).join('; ')])]));
}

function drawItems() {
  const { live } = scope();
  const m = new Map();
  for (const s of live) for (const l of s.lines) { const e = m.get(l.product_id) || { name: l.name, qty: 0, rev: 0, cost: 0 }; e.qty += l.qty; e.rev += l.qty * l.price; e.cost += lineCost(l); m.set(l.product_id, e); }
  { const sc = scope(); for (const r of returnsIn(sc.a, sc.b)) for (const l of r.lines) { const e = m.get(l.product_id); if (e) { e.qty -= l.qty; e.rev -= l.qty * l.price; e.cost -= l.tracked ? S.unitCost(l) * l.qty : 0; } } }
  const rows = [...m.values()].sort((a, b) => b.rev - a.rev).slice(0, 50);
  clear(body, rows.length ? h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('name')), h('th', { class: 'r' }, t('qty')), h('th', { class: 'r' }, t('sales_total')), S.can('cost_view') ? h('th', { class: 'r' }, t('gross_profit')) : null)),
    h('tbody', {}, rows.map(r => h('tr', {}, h('td', {}, r.name), h('td', { class: 'r' }, r.qty), h('td', { class: 'r' }, money(r.rev)), S.can('cost_view') ? h('td', { class: 'r' }, money(r.rev - r.cost)) : null)))) : h('div', { class: 'empty' }, t('no_results')));
}

// end-of-day cash count
// everything that happened in one branch on one day (shared by the screen, the CSV and the handover slip)
function dayData(bid, day, end) {
  const inB = x => x.branch_id === bid, methods = {}, add = (m, v) => { methods[m] = (methods[m] || 0) + v; };
  const sales = S.sales().filter(x => inB(x) && x.ts >= day && x.ts <= end && !S.isVoided(x)).sort((x, y) => x.ts - y.ts);
  for (const x of sales) for (const p of x.payments || []) add(p.method, p.amount);
  for (const p of S.col.payments.values()) if (inB(p) && p.ts >= day && p.ts <= end) add(p.method, p.amount);
  for (const r of S.col.sale_returns.values()) if (inB(r) && r.ts >= day && r.ts <= end && r.refund?.amount) add(r.refund.method, -r.refund.amount);
  for (const evs of S.idx.evByTicket.values()) for (const e of evs) if (e.type === 'payment' && e.ts >= day && e.ts <= end) {
    const tk = S.col.tickets.get(e.ticket_id); if (tk && !S.idx.delTickets.has(tk.id) && inB(tk)) add(e.method, e.kind === 'refund' ? -e.amount : e.amount);
  }
  const exps = S.expenses().filter(e => inB(e) && e.ts >= day && e.ts <= end).sort((x, y) => x.ts - y.ts);
  const delivered = S.tickets().filter(inB).map(tk => ({ tk, st: S.ticketState(tk) })).filter(x => x.st.status === 'delivered' && x.st.deliveredAt >= day && x.st.deliveredAt <= end);
  return { sales, methods, exps, delivered, cash: methods.cash || 0 };
}

function dayLines(d, counted) {
  const lines = [[`${t('sales_total')} (${d.sales.length})`, sum(d.sales, x => x.total)]];
  const credit = sum(d.sales, x => x.due); if (credit) lines.push([t('credit_given'), credit]);
  if (d.delivered.length) lines.push([`${t('repair_income')} (${d.delivered.length})`, sum(d.delivered, x => x.st.total)]);
  for (const [m, v] of Object.entries(d.methods)) if (v && m !== 'cash') lines.push([t('pay_' + m), v]);
  if (d.exps.length) lines.push([t('expenses'), sum(d.exps, e => e.amount)]);
  lines.push([t('expected_cash'), d.cash, true]);
  if (counted !== '' && counted != null) { lines.push([t('counted_cash'), +counted || 0]); lines.push([t('difference'), (+counted || 0) - d.cash, true]); }
  return lines;
}

function exportDay(bid, day, end) {
  const d = dayData(bid, day, end), br = S.branch(bid) || {};
  const paid = x => sum(x.payments || [], p => p.amount);
  const rows = [[S.shop().name, S.branchName(bid), fmtDate(day)], [], [t('csv_section_summary')], ...dayLines(d, ''),
    [], [t('csv_section_sales')], [t('receipt_no'), t('date'), t('cashier'), t('customer'), t('total'), t('paid'), t('owed')],
    ...d.sales.map(x => [x.receipt_no, fmtDT(x.ts), x.user_name, x.customer_name, x.total, paid(x), S.saleBalance(x)]),
    [], [t('expenses')], [t('category'), t('note'), t('amount')], ...d.exps.map(e => [t('exp_' + e.category), e.note || '', e.amount]),
    [], [t('nav_repairs')], [t('ticket_no'), t('brand_model'), t('total')], ...d.delivered.map(x => [x.tk.ticket_no, x.tk.brand_model, x.st.total])];
  download(`day-${fmtDate(day)}-${br.code || 'shop'}.csv`, csv(rows));
}

function drawClose() {
  const day = startOfDay(from), end = endOfDay(from);
  const bid = S.isOwner() ? (branchSel || S.state.branchId) : S.state.branchId;
  const d = dayData(bid, day, end), counted = h('input', { class: 'input', type: 'number', min: 0, inputMode: 'numeric' }), diff = h('b', {});
  const repairCash = d.cash - sum(d.sales, x => sum((x.payments || []).filter(p => p.method === 'cash'), p => p.amount)) - sum([...S.col.payments.values()].filter(p => p.branch_id === bid && p.ts >= day && p.ts <= end && p.method === 'cash'), p => p.amount)
    + sum([...S.col.sale_returns.values()].filter(r => r.branch_id === bid && r.ts >= day && r.ts <= end && r.refund?.method === 'cash'), r => r.refund.amount);
  const saleCash = d.cash - repairCash;
  counted.oninput = () => { const x = (+counted.value || 0) - d.cash; diff.textContent = counted.value === '' ? '' : (x > 0 ? '+' : '') + money(x); diff.className = x === 0 ? 'ok-text' : 'bad-text'; };
  const slip = () => printHTML(handoverSlipHTML({ branch_id: bid, period: fmtDate(day), who: S.state.user.name, lines: dayLines(d, counted.value) }));
  clear(body, h('div', { class: 'stats' }, stat(S.branchName(bid) + ' · ' + fmtDate(day), '', ''), stat(t('cash_sales'), money(saleCash), `${d.sales.length} ${t('receipts')}`), stat(t('cash_repairs'), money(repairCash), ''), stat(t('expected_cash'), money(d.cash), '')),
    h('div', { class: 'form' }, field(t('counted_cash'), counted), h('div', {}, t('difference') + ': ', diff)),
    h('div', { class: 'row wrap' }, h('button', { class: 'btn', type: 'button', onclick: () => window.print() }, '🖨 ' + t('print')), h('button', { class: 'btn', type: 'button', onclick: slip }, '🧾 ' + t('handover_slip')),
      h('button', { class: 'btn', type: 'button', onclick: () => exportDay(bid, day, end) }, '⬇ ' + t('daily_csv'))));
}

// owner: all branches side by side for the chosen period
function drawBranches() {
  const a = startOfDay(from), b = endOfDay(to), showProfit = S.can('cost_view');
  const rows = S.branches().map(br => {
    const live = S.sales().filter(x => x.branch_id === br.id && x.ts >= a && x.ts <= b && !S.isVoided(x));
    const rets = [...S.col.sale_returns.values()].filter(r => r.branch_id === br.id && r.ts >= a && r.ts <= b && !S.idx.voided.has(r.sale_id));
    const rev = sum(live, x => x.total) - sum(rets, r => r.amount), cost = sum(live, x => sum(x.lines, lineCost)) - sum(rets, r => sum(r.lines, l => l.tracked ? S.unitCost(l) * l.qty : 0));
    let rRev = 0, rCost = 0;
    for (const x of S.tickets()) if (x.branch_id === br.id) { const st = S.ticketState(x); if (st.status === 'delivered' && st.deliveredAt >= a && st.deliveredAt <= b) { rRev += st.total; rCost += sum(st.parts, p => S.unitCost({ product_id: p.product_id, imei: p.imei }) * p.qty); } }
    const exp = sum(S.expenses().filter(e => e.branch_id === br.id && e.ts >= a && e.ts <= b), e => e.amount);
    const stockVal = sum(S.products().filter(p => S.tracksStock(p)), p => (p.track_imei ? S.imeisInStock(br.id, p.id).length : Math.max(0, S.stockQty(br.id, p.id))) * (p.cost || 0));
    const owed = sum(S.sales().filter(x => x.branch_id === br.id), x => S.saleBalance(x));
    return { br, n: live.length, rev, profit: rev - cost + rRev - rCost, rRev, exp, net: rev - cost + rRev - rCost - exp, stockVal, owed };
  });
  const tot = k => sum(rows, r => r[k]), max = Math.max(1, ...rows.map(r => r.rev + r.rRev));
  const th = (l, r = true) => h('th', { class: r ? 'r' : '' }, l);
  const money0 = v => h('td', { class: 'r' }, money(v));
  clear(body, h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, th(t('branch'), false), th(t('receipts')), th(t('sales_total')), th(t('repair_income')), showProfit ? th(t('gross_profit')) : null, th(t('expenses')), showProfit ? th(t('net_profit')) : null, th(t('home_owing')), showProfit ? th(t('stock_value')) : null)),
    h('tbody', {}, rows.map(r => h('tr', {}, h('td', {}, h('b', {}, r.br.name), h('div', { class: 'bar' }, h('i', { style: { width: Math.round((r.rev + r.rRev) / max * 100) + '%' } }))), h('td', { class: 'r' }, r.n), money0(r.rev), money0(r.rRev), showProfit ? money0(r.profit) : null, money0(r.exp), showProfit ? h('td', { class: 'r ' + (r.net < 0 ? 'bad-text' : '') }, money(r.net)) : null, money0(r.owed), showProfit ? money0(r.stockVal) : null))),
    h('tfoot', {}, h('tr', {}, h('th', {}, t('total')), h('th', { class: 'r' }, tot('n')), h('th', { class: 'r' }, money(tot('rev'))), h('th', { class: 'r' }, money(tot('rRev'))), showProfit ? h('th', { class: 'r' }, money(tot('profit'))) : null, h('th', { class: 'r' }, money(tot('exp'))), showProfit ? h('th', { class: 'r' }, money(tot('net'))) : null, h('th', { class: 'r' }, money(tot('owed'))), showProfit ? h('th', { class: 'r' }, money(tot('stockVal'))) : null)))),
    h('div', { class: 'muted' }, t('compare_hint')));
}
