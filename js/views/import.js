// Bulk product import: paste rows copied from Excel, or choose a .csv file. Shows a preview before anything is saved.
import { h, clear, modal, toast, uid, csv, download, num } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';

const COLS = ['name', 'category', 'price', 'cost', 'sku', 'barcode', 'warranty_months', 'min_stock', 'track_imei', 'qty', 'imeis'];
const ALIAS = { product: 'name', item: 'name', 'product name': 'name', type: 'category', cat: 'category', sell: 'price', 'sell price': 'price', 'selling price': 'price', buy: 'cost', 'cost price': 'cost',
  code: 'sku', warranty: 'warranty_months', 'warranty months': 'warranty_months', 'min stock': 'min_stock', imei: 'imeis', 'imei list': 'imeis', serial: 'imeis', quantity: 'qty', stock: 'qty', 'track imei': 'track_imei' };
const YES = new Set(['yes', 'y', 'true', '1', 'imei', 'x']);

export function parseTable(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const delim = [['\t', first.split('\t').length], [',', first.split(',').length], [';', first.split(';').length]].sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows;
}

const toNum = v => { const n = Number(String(v ?? '').replace(/[,\s]/g, '')); return Number.isFinite(n) ? n : NaN; };
const CATS = new Set(S.CATEGORIES);

// Turn parsed rows into {adds, skipped, errors}. Pure logic over the store, no writes.
export function plan(rows, canCost, canStock) {
  if (!rows.length) return { adds: [], skipped: [], errors: [{ line: 0, msg: t('imp_empty') }], headerOk: false };
  const head = rows[0].map(x => { const k = x.trim().toLowerCase(); return ALIAS[k] || k; });
  if (!head.includes('name')) return { adds: [], skipped: [], errors: [{ line: 1, msg: t('imp_no_name') }], headerOk: false };
  const at = k => head.indexOf(k);
  const existing = S.products();
  const byBar = new Map(existing.filter(p => p.barcode).map(p => [p.barcode.toLowerCase(), p])), bySku = new Map(existing.filter(p => p.sku).map(p => [p.sku.toLowerCase(), p])), byName = new Map(existing.map(p => [p.name.toLowerCase(), p]));
  const seenBar = new Set(), seenSku = new Set(), seenName = new Set(), seenImei = new Set();
  const adds = [], skipped = [], errors = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2, g = k => (at(k) >= 0 ? (r[at(k)] ?? '').trim() : '');
    const name = g('name'); if (!name) return errors.push({ line, msg: t('imp_err_name') });
    const price = g('price') === '' ? 0 : toNum(g('price')), cost = g('cost') === '' ? 0 : toNum(g('cost'));
    if (!(price >= 0) || !(cost >= 0)) return errors.push({ line, name, msg: t('imp_err_number') });
    const bar = g('barcode'), sku = g('sku');
    const dup = (bar && (byBar.get(bar.toLowerCase()) || seenBar.has(bar.toLowerCase()))) || (sku && (bySku.get(sku.toLowerCase()) || seenSku.has(sku.toLowerCase()))) ||
      (!bar && !sku && (byName.get(name.toLowerCase()) || seenName.has(name.toLowerCase())));
    if (dup) return skipped.push({ line, name, msg: t('imp_dup') });
    let cat = g('category').toLowerCase(); if (!CATS.has(cat)) cat = 'other';
    const trackImei = YES.has(g('track_imei').toLowerCase());
    const prod = { id: uid(), name, category: cat, price, cost: canCost ? cost : 0, sku, barcode: bar, warranty_months: Math.max(0, Math.floor(toNum(g('warranty_months')) || 0)),
      min_stock: Math.max(0, Math.floor(toNum(g('min_stock')) || 0)), track_stock: cat !== 'service', track_imei: trackImei && cat !== 'service', active: true };
    const moves = []; const warn = [];
    if (prod.track_stock && canStock) {
      if (prod.track_imei) {
        const list = [...new Set(g('imeis').split(/[\s,;|]+/).map(x => x.trim().toUpperCase()).filter(Boolean))];
        for (const im of list) {
          if (seenImei.has(im) || Object.values(S.idx.imei.get(im)?.nets || {}).some(n => n > 0)) { warn.push(im); continue; }
          seenImei.add(im); moves.push({ qty: 1, imei: im });
        }
      } else { const q = Math.floor(toNum(g('qty'))); if (q > 0) moves.push({ qty: q, imei: '' }); }
    }
    if (bar) seenBar.add(bar.toLowerCase()); if (sku) seenSku.add(sku.toLowerCase()); seenName.add(name.toLowerCase());
    adds.push({ line, prod, moves, warn });
  });
  return { adds, skipped, errors, headerOk: true };
}

export function openImport() {
  const canCost = S.can('cost_view'), canStock = S.can('stock_in');
  let result = null;
  const ta = h('textarea', { class: 'input mono', rows: 6, placeholder: t('imp_paste_ph'), oninput: () => run(ta.value) });
  const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt', class: 'input', onchange: async e => {
    const f = e.target.files[0]; if (!f) return;
    if (/\.xlsx?$/i.test(f.name)) { out.replaceChildren(h('div', { class: 'blk bad-box' }, t('imp_xlsx_hint'))); return; }
    const txt = await f.text(); ta.value = txt; run(txt);
  } });
  const out = h('div', {});
  const go = h('button', { class: 'btn primary', type: 'button', disabled: true, onclick: save }, t('imp_do'));
  function run(txt) {
    if (!txt.trim()) { clear(out); go.disabled = true; return; }
    result = plan(parseTable(txt), canCost, canStock);
    const { adds, skipped, errors } = result, units = adds.reduce((a, x) => a + x.moves.reduce((s, m) => s + m.qty, 0), 0);
    clear(out,
      txt.includes('�') ? h('div', { class: 'blk warn-box' }, t('imp_encoding')) : null,
      h('div', { class: 'row wrap' }, h('span', { class: 'badge ok' }, `${t('imp_new')}: ${adds.length}`), h('span', { class: 'badge' }, `${t('imp_stock_units')}: ${num(units)}`),
        skipped.length ? h('span', { class: 'badge warn' }, `${t('imp_skipped')}: ${skipped.length}`) : null, errors.length ? h('span', { class: 'badge bad' }, `${t('imp_errors')}: ${errors.length}`) : null),
      !canStock ? h('div', { class: 'muted' }, t('imp_no_stock_perm')) : null,
      adds.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('name')), h('th', {}, t('cat')), h('th', { class: 'r' }, t('price')), h('th', { class: 'r' }, t('qty')))),
        h('tbody', {}, adds.slice(0, 8).map(a => h('tr', {}, h('td', {}, a.prod.name, a.prod.track_imei ? h('span', { class: 'badge' }, 'IMEI') : null), h('td', {}, t('cat_' + a.prod.category)), h('td', { class: 'r' }, num(a.prod.price)),
          h('td', { class: 'r' }, a.moves.reduce((s, m) => s + m.qty, 0) || '—'))), adds.length > 8 ? h('tr', {}, h('td', { colspan: 4, class: 'muted' }, `… +${adds.length - 8}`)) : null))) : null,
      [...errors, ...skipped.map(x => ({ ...x, skip: true })), ...adds.flatMap(a => a.warn.map(im => ({ line: a.line, name: a.prod.name, msg: t('imp_imei_skip', { imei: im }), skip: true })))].slice(0, 15)
        .map(e => h('div', { class: e.skip ? 'muted' : 'bad-text' }, `${t('imp_line')} ${e.line}${e.name ? ' (' + e.name + ')' : ''}: ${e.msg}`)));
    go.disabled = !adds.length;
  }
  async function save() {
    if (!result?.adds.length) return;
    go.disabled = true;
    const ts = Date.now(), batch = uid(), docs = [];
    result.adds.forEach((a, i) => {
      docs.push(['products', a.prod]);
      a.moves.forEach((m, k) => docs.push(['stock_moves', { id: `sm:imp:${batch}:${i}:${k}`, branch_id: S.state.branchId, product_id: a.prod.id, qty: m.qty, imei: m.imei, reason: 'purchase', ref: 'import', unit_cost: a.prod.cost || 0, ts }]));
    });
    try {
      for (let i = 0; i < docs.length; i += 800) await S.commit(docs.slice(i, i + 800));
      toast(t('imp_done', { n: result.adds.length }), 'ok'); mm.close();
    } catch (e) { console.error(e); toast(t('err_save') + ': ' + e.message, 'bad'); go.disabled = false; }
  }
  const mm = modal(t('imp_title'), h('div', { class: 'form' },
    h('p', { class: 'muted', style: { margin: 0 } }, t('imp_help')),
    h('div', { class: 'row wrap' }, h('button', { class: 'btn', type: 'button', onclick: template }, '⬇ ' + t('imp_template'))),
    h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('imp_file')), file), ta, out), { wide: true, actions: [go] });
}

function template() {
  download('products-template.csv', csv([COLS,
    ['Samsung Galaxy A54', 'phone', 650000, 560000, 'SAM-A54', '8806094000001', 12, 1, 'yes', '', '356938035643809; 356938035643817'],
    ['USB-C Cable 1m', 'accessory', 3500, 1500, 'CBL-USBC', '', 0, 10, 'no', 40, ''],
    ['Laptop Repair Service', 'service', 25000, 0, '', '', 0, 0, 'no', '', '']]));
}
