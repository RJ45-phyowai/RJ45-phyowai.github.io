// Warranty lookup (by IMEI/serial, receipt no., customer name or phone) + ready-for-pickup message to the customer.
import { h, clear, modal, toast, fmtDate, debounce } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';
import { newTicket } from './repairs.js';

const DAY = 86400000;
const phoneOf = id => S.customers().find(c => c.id === id)?.phone || '';

// every warranty we gave: product warranty from sales + repair warranty from delivered tickets
export function warranties() {
  const out = [];
  for (const s of S.sales()) {
    if (S.isVoided(s)) continue;
    for (const l of s.lines || []) out.push({ kind: 'sale', dev: ['phone', 'computer'].includes(l.category) ? l.category : 'other', what: l.name, imei: l.imei || '', ref: s.receipt_no, ts: s.ts, until: l.warranty_until || 0, customer_id: s.customer_id || '', customer: s.customer_name || '', phone: phoneOf(s.customer_id), branch: s.branch_id });
  }
  for (const tk of S.tickets()) {
    const st = S.ticketState(tk);
    if (st.status === 'delivered' && st.warrantyDays > 0) out.push({ kind: 'repair', dev: tk.kind || 'other', what: tk.brand_model, imei: tk.serial || '', ref: tk.ticket_no, ts: st.deliveredAt, until: st.deliveredAt + st.warrantyDays * DAY, customer_id: tk.customer_id || '', customer: tk.customer_name || '', phone: tk.customer_phone || '', branch: tk.branch_id, tk });
  }
  return out.sort((a, b) => b.ts - a.ts);
}
export const matchWarranty = (list, q) => {
  q = q.trim().toLowerCase(); if (!q) return [];
  return list.filter(w => [w.imei, w.ref, w.customer, w.phone, w.what].some(v => (v || '').toLowerCase().includes(q)));
};

export function openWarranty(prefill = '') {
  const all = warranties();
  const q = h('input', { class: 'input', type: 'search', placeholder: t('warranty_search_hint'), value: prefill, autofocus: true });
  const res = h('div', { class: 'list' });
  const paint = () => {
    const v = q.value.trim(), list = matchWarranty(all, v).slice(0, 30), now = Date.now();
    clear(res, !v ? h('div', { class: 'muted' }, t('warranty_type_hint')) : list.length ? list.map(w => {
      const none = !w.until, left = Math.ceil((w.until - now) / DAY), ok = !none && left >= 0;
      return h('div', { class: 'blk' }, h('div', { class: 'row between wrap' }, h('b', {}, w.what), h('span', { class: 'badge ' + (none ? '' : ok ? 'ok' : 'bad') }, none ? t('warranty_no_warranty') : ok ? `${t('warranty_valid')} · ${left} ${t('days')}` : t('warranty_expired'))),
        h('div', { class: 'muted' }, `${w.kind === 'repair' ? t('warranty_repair') : t('warranty_product')} · ${w.ref} · ${fmtDate(w.ts)}${none ? '' : ' → ' + fmtDate(w.until)}`),
        w.imei ? h('div', { class: 'mono muted' }, w.imei) : null, h('div', { class: 'muted' }, `${w.customer || t('walk_in')} ${w.phone || ''}`),
        ok && S.can('repairs') ? h('button', { class: 'btn', type: 'button', onclick: () => { m.close(); newTicket({ brand_model: w.what, serial: w.imei, kind: w.dev, customer: S.customers().find(c => c.id === w.customer_id) || null, warranty_claim: true }); } }, '🔧 ' + t('warranty_open_claim')) : null);
    }) : h('div', { class: 'empty' }, t('warranty_none')));
  };
  q.oninput = debounce(paint, 120);
  const m = modal(t('warranty_check'), h('div', {}, q, res), { wide: true });
  paint();
}

// "your device is ready" text to copy / send by SMS or Viber
export function messageDialog(tk, st) {
  const shop = S.shop().name || '';
  const text = t('msg_ready', { shop, no: tk.ticket_no, device: tk.brand_model, balance: st.balance > 0 ? t('msg_balance', { amount: Math.round(st.balance).toLocaleString('en-US') }) : '' }).replace(/\s+$/, '');
  const area = h('textarea', { class: 'input', rows: 5 }, text);
  const ph = String(tk.customer_phone || '').replace(/[^\d+]/g, '');
  const intl = ph.startsWith('+') ? ph : ph.startsWith('0') ? '+95' + ph.slice(1) : ph;
  const m = modal(t('msg_customer'), h('div', { class: 'form' }, h('div', { class: 'muted' }, `${tk.customer_name || ''} ${tk.customer_phone || t('msg_no_phone')}`), area,
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn primary', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(area.value); toast(t('copied'), 'ok'); } catch { area.select(); document.execCommand?.('copy'); toast(t('copied'), 'ok'); } } }, t('copy')),
      ph ? h('a', { class: 'btn', href: 'sms:' + ph + '?body=' + encodeURIComponent(area.value), onclick: e => { e.currentTarget.href = 'sms:' + ph + '?body=' + encodeURIComponent(area.value); } }, 'SMS') : null,
      ph ? h('a', { class: 'btn', href: 'viber://chat?number=' + encodeURIComponent(intl) }, 'Viber') : null)), {});
}
