// Barcode / price labels: Code 128 stickers for products (or one per IMEI), printed on label rolls or an A4 sticker sheet.
import { h, clear, field, modal, toast, money, uid, esc, debounce } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';
import { code128SVG } from '../barcode.js';

const SIZES = {
  '40x30': { label: '40 × 30 mm', w: 40, h: 30, page: '40mm 30mm', margin: '0', cols: 1 },
  '50x30': { label: '50 × 30 mm', w: 50, h: 30, page: '50mm 30mm', margin: '0', cols: 1 },
  '58x40': { label: '58 × 40 mm', w: 58, h: 40, page: '58mm 40mm', margin: '0', cols: 1 },
  'a4': { label: 'A4 sheet (3 × 8)', w: 64, h: 34, page: 'A4', margin: '12mm 4mm', cols: 3 },
};

// a code the scanner can read back at the till: barcode, else SKU, else a new unique 8-digit number saved on the product
function newCode() {
  for (;;) { const c = '2' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0'); if (!S.products().some(p => p.barcode === c || p.sku === c)) return c; }
}

function labelHTML(sz, name, price, code, sub) {
  const bh = Math.round(sz.h * 0.36 * 3.78);   // barcode height in px (96dpi)
  return `<div class="lb"><div class="nm">${esc(name)}</div>${sub ? `<div class="sb">${esc(sub)}</div>` : ''}<div class="pr">${esc(price)}</div>
<div class="bc">${code128SVG(code, { module: sz.w >= 50 ? 1.3 : 1.1, height: bh })}</div><div class="cd">${esc(code)}</div></div>`;
}

function printLabels(inner, sz) {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(f);
  const css = `@page{size:${sz.page};margin:${sz.margin}}*{box-sizing:border-box}body{margin:0;font-family:"Noto Sans Myanmar","Myanmar Text",system-ui,sans-serif;color:#000}
.sheet{display:grid;grid-template-columns:repeat(${sz.cols},${sz.w}mm);grid-auto-rows:${sz.h}mm}
.lb{width:${sz.w}mm;height:${sz.h}mm;padding:1.2mm 1.6mm;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;page-break-inside:avoid;${sz.cols === 1 ? 'page-break-after:always;' : ''}}
.nm{font-size:8.5pt;font-weight:700;line-height:1.15;max-height:2.4em;overflow:hidden}.sb{font-size:7pt}.pr{font-size:10pt;font-weight:800}
.bc{display:flex;justify-content:center;overflow:hidden}.bc svg{max-width:100%;height:auto}.cd{font:7pt ui-monospace,Consolas,monospace;text-align:center}`;
  const d = f.contentDocument; d.open(); d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(t('labels'))}</title><style>${css}</style></head><body><div class="sheet">${inner}</div></body></html>`); d.close();
  setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 120000); }, 300);
}

export function openLabels(pre) {
  const bid = S.state.branchId;
  const picked = new Map();                                   // product id -> {p, copies, perImei}
  const qtyOf = p => p.track_imei ? S.imeisInStock(bid, p.id).length : Math.max(1, S.stockQty(bid, p.id));
  const add = p => { if (!picked.has(p.id)) picked.set(p.id, { p, copies: Math.min(qtyOf(p), 50) || 1, perImei: !!p.track_imei }); drawList(); };
  const sizeKey = localStorage.getItem('label_size') in SIZES ? localStorage.getItem('label_size') : '50x30';
  const size = h('select', { class: 'input', onchange: e => localStorage.setItem('label_size', e.target.value) }, Object.entries(SIZES).map(([k, v]) => h('option', { value: k, selected: k === sizeKey }, v.label)));
  const list = h('div', {}), found = h('div', { class: 'list' });
  const q = h('input', { class: 'input', type: 'search', placeholder: t('search_scan'), oninput: debounce(() => drawFound(), 150) });
  const drawFound = () => {
    const ql = q.value.trim().toLowerCase();
    const ps = ql ? S.activeProducts().filter(p => [p.name, p.sku, p.barcode].some(x => (x || '').toLowerCase().includes(ql))).slice(0, 8) : [];
    clear(found, ps.map(p => h('button', { class: 'li', type: 'button', onclick: () => { add(p); q.value = ''; drawFound(); } }, h('span', { class: 'grow' }, p.name), h('span', { class: 'muted' }, money(p.price)))));
  };
  function drawList() {
    clear(list, picked.size ? [...picked.values()].map(e => h('div', { class: 'blk' }, h('div', { class: 'row between' }, h('b', {}, e.p.name), h('button', { class: 'btn ghost', type: 'button', onclick: () => { picked.delete(e.p.id); drawList(); } }, '✕')),
      e.p.track_imei ? h('label', { class: 'row chk' }, h('input', { type: 'checkbox', checked: e.perImei, onchange: ev => { e.perImei = ev.target.checked; drawList(); } }), t('label_per_imei', { n: S.imeisInStock(bid, e.p.id).length })) : null,
      !e.perImei ? field(t('label_copies'), h('input', { class: 'input sm', type: 'number', min: 1, max: 500, value: e.copies, oninput: ev => { e.copies = Math.max(1, Math.min(500, Math.floor(+ev.target.value) || 1)); } })) : null)) : h('div', { class: 'empty' }, t('label_pick_hint')));
  }
  if (pre) add(pre); else drawList();
  const m = modal(t('print_labels'), h('div', { class: 'form' }, field(t('label_size'), size), q, found, list), { wide: true, actions: [
    h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('cancel')),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (!picked.size) return toast(t('label_pick_hint'), 'bad');
      const sz = SIZES[size.value]; let html = '', n = 0;
      for (const e of picked.values()) {
        let p = e.p;
        if (e.perImei) {
          for (const imei of S.imeisInStock(bid, p.id)) { html += labelHTML(sz, p.name, money(p.price), imei, 'IMEI'); n++; }
          continue;
        }
        let code = p.barcode || p.sku;
        if (!code) {
          if (!S.can('products_edit')) { toast(t('label_no_code', { name: p.name }), 'bad'); continue; }
          code = newCode(); await S.commit([['products', { ...p, barcode: code }]]);
        }
        for (let i = 0; i < e.copies; i++) { html += labelHTML(sz, p.name, money(p.price), code); n++; }
      }
      if (!n) return;
      m.close(); printLabels(html, sz);
    } }, '🖨 ' + t('print'))] });
}
