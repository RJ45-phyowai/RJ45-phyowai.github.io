// Receipts: HTML for 58mm / 80mm thermal printers or A4, printed through the browser/OS print dialog.
import { esc, money, fmtDT, fmtDate } from './util.js';
import * as S from './store.js';
import { t } from './i18n.js';

export const getWidth = () => +(localStorage.getItem('receipt_width') || 80);
export const setWidth = w => localStorage.setItem('receipt_width', String(w));

function css(w) {
  const a4 = w >= 200;
  return `@page{size:${a4 ? 'A4' : w + 'mm auto'};margin:${a4 ? '14mm' : '2mm'}}*{box-sizing:border-box}
body{margin:0;${a4 ? '' : `width:${w - 4}mm;`}font:${a4 ? 14 : w < 70 ? 11 : 12.5}px/1.4 "Noto Sans Myanmar","Myanmar Text","Padauk",system-ui,sans-serif;color:#000}
h1{font-size:${a4 ? 22 : 15}px;text-align:center;margin:0}.c{text-align:center}.r{text-align:right}.b{font-weight:700}.sm{font-size:${a4 ? 12 : 10.5}px}
hr{border:0;border-top:1px dashed #000;margin:5px 0}table{width:100%;border-collapse:collapse}td,th{vertical-align:top;padding:1px 0;text-align:left}td.r,th.r{text-align:right}td.nw{white-space:nowrap;padding-left:8px}
.big{font-size:${a4 ? 18 : 15}px}.box{border:1px solid #000;padding:4px;margin:4px 0}`;
}

export function printHTML(inner) {
  const w = getWidth();
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(f);
  const d = f.contentDocument;
  d.open(); d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(t('receipt'))}</title><style>${css(w)}</style></head><body>${inner}</body></html>`); d.close();
  setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 120000); }, 300);
}

function header(branchId) {
  const sh = S.shop(), b = S.branch(branchId);
  return `<h1>${esc(sh.name || '')}</h1><div class="c sm">${esc(b.name)}${b.address ? '<br>' + esc(b.address) : sh.address ? '<br>' + esc(sh.address) : ''}${b.phone || sh.phone ? '<br>' + esc(b.phone || sh.phone) : ''}</div><hr>`;
}
const footer = () => `<hr><div class="c sm">${esc(S.shop().footer || '')}</div>`;

export function saleHTML(s) {
  const lines = (s.lines || []).map(l => `<tr><td colspan="2">${esc(l.name)}${l.imei ? `<div class="sm">IMEI/SN: ${esc(l.imei)}</div>` : ''}${l.warranty_until ? `<div class="sm">${esc(t('warranty_until'))}: ${fmtDate(l.warranty_until)}</div>` : ''}</td></tr>
<tr><td class="sm">${l.qty} × ${esc(money(l.price))}</td><td class="r">${esc(money(l.qty * l.price))}</td></tr>`).join('');
  const pays = (s.payments || []).map(p => `<tr><td>${esc(t('pay_' + p.method))}</td><td class="r">${esc(money(p.amount))}</td></tr>`).join('');
  return `${header(s.branch_id)}
<table class="sm"><tr><td>${esc(t('receipt_no'))}</td><td class="r b">${esc(s.receipt_no)}</td></tr><tr><td>${esc(t('date'))}</td><td class="r">${fmtDT(s.ts)}</td></tr>
<tr><td>${esc(t('cashier'))}</td><td class="r">${esc(s.user_name || '')}</td></tr>${s.customer_name ? `<tr><td>${esc(t('customer'))}</td><td class="r">${esc(s.customer_name)}</td></tr>` : ''}</table><hr>
<table>${lines}</table><hr>
<table>${s.discount ? `<tr><td>${esc(t('subtotal'))}</td><td class="r">${esc(money(s.subtotal))}</td></tr><tr><td>${esc(t('discount'))}</td><td class="r">-${esc(money(s.discount))}</td></tr>` : ''}
<tr class="b big"><td>${esc(t('total'))}</td><td class="r">${esc(money(s.total))}</td></tr>${pays}
${s.change ? `<tr><td>${esc(t('change'))}</td><td class="r">${esc(money(s.change))}</td></tr>` : ''}
${s.due ? `<tr class="b"><td>${esc(t('balance_due'))}</td><td class="r">${esc(money(s.due))}</td></tr>${s.due_date ? `<tr class="sm"><td>${esc(t('due_date'))}</td><td class="r">${fmtDate(s.due_date)}</td></tr>` : ''}` : ''}</table>
${s.note ? `<div class="sm">${esc(s.note)}</div>` : ''}${footer()}`;
}

function ticketHead(tk, st) {
  return `<table class="sm"><tr><td>${esc(t('ticket_no'))}</td><td class="r b">${esc(tk.ticket_no)}</td></tr><tr><td>${esc(t('date'))}</td><td class="r">${fmtDT(tk.ts)}</td></tr>
<tr><td>${esc(t('customer'))}</td><td class="r">${esc(tk.customer_name || '')} ${esc(tk.customer_phone || '')}</td></tr>
<tr><td>${esc(t('device'))}</td><td class="r">${esc(tk.brand_model || '')}</td></tr>${tk.serial ? `<tr><td>IMEI/SN</td><td class="r">${esc(tk.serial)}</td></tr>` : ''}</table>`;
}

export function ticketSlipHTML(tk) {
  const st = S.ticketState(tk);
  return `${header(tk.branch_id)}<div class="c b">${esc(t('repair_slip'))}</div>${ticketHead(tk, st)}<hr>
<div class="sm b">${esc(t('problem'))}</div><div>${esc(tk.problem || '')}</div>
${tk.accessories ? `<div class="sm">${esc(t('accessories'))}: ${esc(tk.accessories)}</div>` : ''}
${st.estimate ? `<div>${esc(t('estimate'))}: <b>${esc(money(st.estimate))}</b></div>` : ''}
${st.paid ? `<div>${esc(t('deposit'))}: <b>${esc(money(st.paid))}</b></div>` : ''}
${tk.expected_date ? `<div>${esc(t('expected_date'))}: ${esc(tk.expected_date)}</div>` : ''}
${tk.warranty_claim ? `<div class="box c b">${esc(t('warranty_claim'))}</div>` : ''}
<hr><div class="sm">${esc(t('slip_terms'))}</div>${footer()}`;
}

export function ticketInvoiceHTML(tk) {
  const st = S.ticketState(tk);
  // one line per item: name on the left, amount on the right (qty x price in small text underneath)
  const rows = [...st.parts.map(p => [p.name + (p.imei ? ` (${p.imei})` : ''), p.qty > 1 || p.price ? `${p.qty} × ${money(p.price)}` : '', p.qty * p.price]),
    ...st.charges.map(c => [c.desc, '', c.amount])]
    .map(([n, q, a]) => `<tr><td>${esc(n)}</td><td class="r nw">${esc(money(a))}</td></tr>${q ? `<tr><td class="sm" colspan="2">${esc(q)}</td></tr>` : ''}`).join('');
  const pays = st.payments.map(p => `<tr class="sm"><td>${esc(fmtDate(p.ts))} ${esc(t(p.kind === 'deposit' ? 'deposit' : p.kind === 'refund' ? 'refunds' : 'paid'))} (${esc(t('pay_' + p.method))})</td><td class="r nw">${p.kind === 'refund' ? '-' : ''}${esc(money(p.amount))}</td></tr>`).join('');
  return `${header(tk.branch_id)}<div class="c b">${esc(t('repair_invoice'))}</div>${ticketHead(tk, st)}<hr><table>${rows}</table><hr>
<table><tr class="b big"><td>${esc(t('total'))}</td><td class="r nw">${esc(money(st.total))}</td></tr>${pays}
<tr class="b"><td>${esc(t('paid'))}</td><td class="r nw">${esc(money(st.paid))}</td></tr>
${st.balance > 0 ? `<tr class="b"><td>${esc(t('balance_due'))}</td><td class="r nw">${esc(money(st.balance))}</td></tr>` : ''}</table>
${st.warrantyDays ? `<div class="sm">${esc(t('repair_warranty'))}: ${st.warrantyDays} ${esc(t('days'))}${st.deliveredAt ? ` (${esc(fmtDate(st.deliveredAt))} → ${esc(fmtDate(st.deliveredAt + st.warrantyDays * 86400000))})` : ''}</div>` : ''}${footer()}`;
}

// cash handover slip (end of day / end of shift): lines = [[label, amount, bold?]...]
export function handoverSlipHTML({ branch_id, period, who, lines, note }) {
  const row = ([l, v, b]) => `<tr${b ? ' class="b"' : ''}><td>${esc(l)}</td><td class="r nw">${esc(money(v))}</td></tr>`;
  return `${header(branch_id)}<div class="c b big">${esc(t('handover_slip'))}</div><div class="c sm">${esc(period)}${who ? '<br>' + esc(who) : ''}</div><hr>
<table>${lines.map(row).join('')}</table>${note ? `<hr><div class="sm">${esc(note)}</div>` : ''}<hr>
<div style="margin-top:26px">${esc(t('handover_by'))}: ____________</div><div style="margin-top:26px">${esc(t('handover_recv'))}: ____________</div><div class="sm" style="margin-top:10px">${esc(fmtDT(Date.now()))}</div>`;
}

export function saleText(s) {
  const sh = S.shop();
  return [`${sh.name} - ${S.branchName(s.branch_id)}`, `${t('receipt_no')}: ${s.receipt_no}`, fmtDT(s.ts), '',
    ...(s.lines || []).map(l => `${l.name}${l.imei ? ' [' + l.imei + ']' : ''}  ${l.qty} x ${money(l.price)} = ${money(l.qty * l.price)}`), '',
    `${t('total')}: ${money(s.total)}`, s.due ? `${t('balance_due')}: ${money(s.due)}` : '', '', sh.footer || ''].filter(x => x !== null).join('\n');
}
export async function shareText(text) {
  if (navigator.share) { try { await navigator.share({ text }); return true; } catch { return false; } }
  try { await navigator.clipboard.writeText(text); return 'copied'; } catch { return false; }
}
