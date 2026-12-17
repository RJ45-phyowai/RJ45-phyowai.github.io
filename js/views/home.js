// Home: today at a glance (sales, repairs waiting for pickup, low stock, customers who owe money)
import { h, clear, money, startOfDay, endOfDay } from '../util.js';
import * as S from '../store.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { totalOwed } from './suppliers.js';
import * as sync from '../sync.js';
import { openWarranty } from './warranty.js';
import { openShift, openShiftDialog, closeShiftDialog, expectedCash } from './shifts.js';

export const title = () => t('nav_home');
let box, bk = null, bkAt = 0;
// owner only: is the nightly backup really happening (and also copied off this PC)?
function backupWarnings() {
  if (!S.isOwner() || !bk || bk.cloud) return [];
  const w = [], day = 26 * 3600 * 1000;
  if (!bk.last || Date.now() - bk.last > day) w.push(t('bk_warn_old'));
  if (bk.error) w.push(t('bk_warn_error') + ': ' + bk.error);
  if (!bk.dir) w.push(t('bk_warn_nofolder'));
  else if (!bk.last_copy || Date.now() - bk.last_copy > day * 2) w.push(t('bk_warn_copy'));
  return w;
}
async function loadBackup() {
  if (!S.isOwner() || Date.now() - bkAt < 300000) return;
  bkAt = Date.now();
  try { bk = await sync.api('/api/admin/backup'); box?.isConnected && draw(); } catch { bkAt = 0; }
}

export function render(root) {
  box = h('div', { class: 'page' });
  clear(root, box);
  draw(); loadBackup();
}
export const onData = () => box?.isConnected && draw();

function draw() {
  const own = S.isOwner(), bid = S.state.branchId, now = Date.now();
  const inScope = x => own || x.branch_id === bid;
  const todays = S.sales().filter(s => s.ts >= startOfDay(now) && s.ts <= endOfDay(now) && inScope(s) && !S.isVoided(s));
  const revenue = todays.reduce((a, s) => a + s.total, 0);
  const open = S.tickets().filter(x => inScope(x)).map(x => [x, S.ticketState(x)]).filter(([, st]) => st.open);
  const ready = open.filter(([, st]) => st.status === 'done');
  const low = S.activeProducts().filter(p => S.tracksStock(p) && (p.min_stock || 0) > 0).map(p => [p, S.state.branchId ? (p.track_imei ? S.imeisInStock(bid, p.id).length : S.stockQty(bid, p.id)) : 0]).filter(([p, q]) => q <= p.min_stock);
  const owing = S.can('reports') ? S.customers().map(c => [c, S.customerBalance(c.id)]).filter(([, b]) => b > 0).sort((a, b) => b[1] - a[1]) : [];
  const stat = (ic, label, value, sub, cls = '') => h('div', { class: 'stat tile ' + cls }, h('div', { class: 'tile-ic' }, icon(ic, 22)), h('div', { class: 'tile-v' }, value), h('div', { class: 'tile-l' }, label), sub ? h('div', { class: 'muted tile-s' }, sub) : null);
  const hour = new Date().getHours();
  clear(box,
    h('div', { class: 'hello' }, h('h2', {}, `${t(hour < 12 ? 'hi_morning' : hour < 18 ? 'hi_afternoon' : 'hi_evening')}, ${S.state.user.name}`), h('div', { class: 'muted' }, own ? t('all_branches') : S.branchName())),
    backupWarnings().length ? h('div', { class: 'blk bad-box' }, h('b', {}, '⚠ ' + t('bk_warn_title')), h('ul', {}, backupWarnings().map(x => h('li', {}, x))), h('a', { class: 'btn', href: '#settings' }, t('bk_open_settings'))) : null,
    h('div', { class: 'stats' },
      stat('cash', t('home_sales_today'), money(revenue), `${todays.length} ${t('home_receipts')}`, 'accent'),
      stat('ticket', t('home_open_repairs'), open.length, ready.length ? `${ready.length} ${t('home_ready')}` : ''),
      stat('box', t('home_low_stock'), low.length, '', low.length ? 'warn' : ''),
      stat('customers', t('home_owing'), money(owing.reduce((a, [, b]) => a + b, 0)), `${owing.length} ${t('home_people')}`),
      S.can('stock_in') ? stat('cash', t('home_payables'), money(totalOwed()), t('home_to_suppliers'), totalOwed() > 0 ? 'warn' : '') : null),
    h('div', { class: 'row wrap' },
      S.can('sell') ? h('a', { class: 'btn primary', href: '#sell' }, icon('sell', 18), t('nav_sell')) : null,
      S.can('repairs') ? h('a', { class: 'btn', href: '#repairs' }, icon('repairs', 18), t('nav_repairs')) : null,
      h('button', { class: 'btn', type: 'button', onclick: () => openWarranty() }, '🛡 ' + t('warranty_check'))),
    S.can('sell') ? (() => { const sh = openShift(bid); return h('div', { class: 'blk row between wrap' },
      h('div', {}, h('b', {}, sh ? '● ' + t('shift_since') + ': ' + new Date(sh.ts).toLocaleString() : t('shift_none')), sh ? h('div', { class: 'muted' }, `${sh.user_name} · ${t('shift_expected')}: ${money(expectedCash(sh).expected)}`) : null),
      h('button', { class: 'btn ' + (sh ? '' : 'primary'), type: 'button', onclick: () => sh ? closeShiftDialog(sh, draw) : openShiftDialog(draw) }, sh ? t('shift_close') : t('shift_open'))); })() : null,
    ready.length ? h('div', { class: 'blk' }, h('h4', { style: { margin: '0 0 6px' } }, t('home_ready_title')),
      ready.slice(0, 6).map(([x]) => h('a', { class: 'li', href: '#repairs' }, h('b', {}, x.brand_model || x.no || ''), h('span', { class: 'muted grow' }, x.customer_name || '')))) : null,
    low.length ? h('div', { class: 'blk' }, h('h4', { style: { margin: '0 0 6px' } }, t('home_low_title')),
      low.slice(0, 8).map(([p, q]) => h('a', { class: 'li', href: '#stock' }, h('span', { class: 'grow' }, p.name), h('span', { class: 'badge ' + (q <= 0 ? 'bad' : 'warn') }, q)))) : null);
}
