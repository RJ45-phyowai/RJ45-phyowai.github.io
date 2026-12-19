// App shell: first-run setup, login (offline capable), navigation, sync indicator
import { h, clear, field, toast, modal, fmtDate } from './util.js';
import * as S from './store.js';
import * as sync from './sync.js';
import { t, register, lang } from './i18n.js';
import './strings.js';
import * as sell from './views/sell.js';
import * as repairs from './views/repairs.js';
import * as stock from './views/stock.js';
import * as customers from './views/customers.js';
import * as reports from './views/reports.js';
import * as settings from './views/settings.js';
import * as home from './views/home.js';
import { icon } from './icons.js';
import * as theme from './theme.js';

const app = document.getElementById('app');
const VIEWS = { home, sell, repairs, stock, customers, reports, settings };
let current = null, viewEl = null, navEl = null, syncEl = null, themeBtn = null;
const drawTheme = () => themeBtn && clear(themeBtn, icon(theme.resolved() === 'dark' ? 'sun' : 'moon', 20));

async function boot() {
  try { await sync.init(); } catch (e) { return fatal(e); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { });
  const st = await sync.serverStatus();
  if (!sync.isCloud && st?.license && !st.license.ok) return activationScreen(st.license);
  if (st?.setup_needed) return setupScreen();
  const u = await sync.restoreSession();
  if (u) { await enter(u); } else loginScreen();
}

function fatal(e) {
  clear(app, h('div', { class: 'center-card' }, h('h2', {}, 'Storage error'), h('p', {}, 'This browser blocks local storage (private window?). Open the app in a normal window. ' + e.message)));
}

function shell(children) {
  return h('div', { class: 'center-card' }, h('div', { class: 'brand' }, h('div', { class: 'logo' }, '₭'), h('h1', {}, 'MMKPOS')),
    h('div', { class: 'lang' }, ['my', 'en'].map(l => h('button', { class: 'btn ghost' + (lang() === l ? ' on' : ''), type: 'button', onclick: () => { localStorage.setItem('lang', l); location.reload(); } }, l === 'my' ? 'မြန်မာ' : 'English'))), children);
}

function setupScreen() {
  const v = k => document.getElementById('su-' + k).value.trim();
  const inp = (k, label, type = 'text', val = '') => field(label, h('input', { class: 'input', id: 'su-' + k, type, value: val, autocomplete: 'off' }));
  clear(app, shell(h('form', { class: 'form', onsubmit: async e => {
    e.preventDefault();
    try {
      await sync.setupShop({ shop_name: v('shop'), branch_name: v('bname'), branch_code: v('bcode'), name: v('name'), username: v('user'), password: document.getElementById('su-pass').value });
      const r = await sync.login(v('user'), document.getElementById('su-pass').value); await enter(r.user);
    } catch (err) { toast(t('err_' + err.message) || err.message, 'bad'); }
  } }, h('p', { class: 'muted' }, t('setup_intro')), inp('shop', t('shop_name')), inp('bname', t('first_branch_name')), inp('bcode', t('branch_code') + ' (A-Z, 0-9)', 'text', 'MDY'),
    inp('name', t('your_name')), inp('user', t('username'), 'text', 'owner'), inp('pass', t('password') + ' (6+)', 'password'), h('button', { class: 'btn primary xl', type: 'submit' }, t('create_shop')))));
}

// Shown when the server has no valid license: the customer sends the machine code, we send back a key.
export function activationScreen(lic) {
  const code = h('div', { class: 'machine-code mono' }, lic.machine_id || '—');
  const key = h('textarea', { class: 'input mono', rows: 5, placeholder: 'POS1.xxxxx.xxxxx', autocomplete: 'off', spellcheck: false });
  const msg = lic.state && lic.state !== 'missing' ? h('div', { class: 'blk warn-box' }, t('lic_state_' + lic.state) + (lic.state === 'locked' && lic.expires ? ' (' + fmtDate(lic.expires) + ')' : '')) : null;
  clear(app, shell(h('div', { class: 'form' },
    h('h3', {}, t('lic_activate_title')), msg, h('p', { class: 'muted', style: { margin: 0 } }, t('lic_activate_help')),
    field(t('lic_machine'), code),
    h('button', { class: 'btn', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(lic.machine_id); toast(t('copied'), 'ok'); } catch { toast(lic.machine_id); } } }, '⧉ ' + t('lic_copy')),
    field(t('lic_key'), key),
    h('button', { class: 'btn primary xl', type: 'button', onclick: async () => {
      try { await sync.api('/api/license', { method: 'POST', body: { key: key.value } }); toast(t('lic_activated'), 'ok'); setTimeout(() => location.reload(), 600); }
      catch (e) { toast(t('err_' + e.message) || e.message, 'bad'); }
    } }, t('lic_activate')))));
}

function loginScreen(msg) {
  const shopIn = sync.isCloud ? h('input', { class: 'input', autocomplete: 'organization', autocapitalize: 'none', spellcheck: false, value: sync.shopCode(), required: true }) : null;
  const user = h('input', { class: 'input', autocomplete: 'username', autocapitalize: 'none', value: localStorage.getItem('last_user') || '', required: true });
  const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', required: true });
  clear(app, shell(h('form', { class: 'form', onsubmit: async e => {
    e.preventDefault();
    try {
      if (shopIn) sync.setShopCode(shopIn.value);
      const r = await sync.login(user.value, pass.value); localStorage.setItem('last_user', user.value.trim());
      if (!r.online) toast(t('offline_login'), '');
      await enter(r.user);
    } catch (err) {
      if (err.message === 'license_required') { if (sync.isCloud) { toast(t('err_license_required'), 'bad'); return; } const s2 = await sync.serverStatus(); return activationScreen(s2?.license || {}); }
      toast(err.offline ? t('err_offline_first_login') : err.status === 429 ? t('err_too_many_attempts') : t('err_bad_credentials'), 'bad'); pass.value = ''; pass.focus(); }
  } }, msg ? h('div', { class: 'note' }, msg) : null, shopIn ? field(t('shop_code'), shopIn) : null, field(t('username'), user), field(t('password'), pass), h('button', { class: 'btn primary xl', type: 'submit' }, t('login')))));
  (shopIn && !shopIn.value ? shopIn : user.value ? pass : user).focus();
}

async function enter(user) {
  S.state.user = user; S.state.branchId = user.branch_id;
  await S.loadAll();
  S.state.ready = true;
  S.subscribe(onData);
  sync.onStatus(drawSync);
  sync.start();
  buildShell();
  go(location.hash.slice(1) || defaultView());
}
const defaultView = () => S.state.user.role === 'technician' ? 'repairs' : 'sell';

function nav() {
  const r = S.state.user.role;
  return [['home', 'home', t('nav_home'), S.can('reports')], ['sell', 'sell', t('nav_sell'), S.can('sell')], ['repairs', 'repairs', t('nav_repairs'), S.can('repairs')], ['stock', 'stock', t('nav_stock'), true],
    ['customers', 'customers', t('nav_customers'), true], ['reports', 'reports', t('nav_reports'), S.can('sales_view') || S.can('reports')], ['settings', 'settings', t('nav_settings'), true]].filter(x => x[3]);
}

function buildShell() {
  syncEl = h('button', { class: 'sync', type: 'button', onclick: () => sync.syncNow(), title: t('sync_now') });
  navEl = h('nav', { class: 'nav' }, nav().map(([k, ic, label]) => h('a', { href: '#' + k, 'data-k': k, class: 'navitem' }, h('span', { class: 'ic' }, icon(ic)), h('span', {}, label))));
  viewEl = h('main', { class: 'view', id: 'view' });
  clear(app, h('div', { class: 'layout' },
    h('header', { class: 'topbar' }, h('b', { class: 'shopname' }, S.shop().name || 'MMKPOS'), h('span', { class: 'chip-b' }, S.branchName()), h('span', { class: 'grow' }), syncEl,
      themeBtn = h('button', { class: 'btn ghost themebtn', type: 'button', title: t('theme'), onclick: () => { theme.toggle(); drawTheme(); } }),
      h('span', { class: 'who' }, S.state.user.name), h('button', { class: 'btn ghost', type: 'button', onclick: async () => { await sync.logout(); location.hash = ''; location.reload(); } }, t('logout'))),
    h('div', { class: 'banner', id: 'banner' }), navEl, viewEl));
  addEventListener('hashchange', () => go(location.hash.slice(1)));
  drawSync(sync.status); drawTheme();
}

function go(k) {
  if (!VIEWS[k] || !nav().some(n => n[0] === k)) k = defaultView();
  document.querySelectorAll('.modal-back').forEach(m => m.remove()); // leaving a screen closes its dialogs
  current = k;
  navEl.querySelectorAll('.navitem').forEach(a => a.classList.toggle('on', a.dataset.k === k));
  document.title = (S.shop().name || 'MMKPOS') + ' — ' + VIEWS[k].title();
  VIEWS[k].render(viewEl);
  viewEl.scrollTop = 0;
}

function onData() {
  const el = document.getElementById('banner');
  if (el) {
    const al = (S.state.alerts?.list || []).filter(a => a.type === 'imei').length;
    const lic = S.state.meta.license, left = lic?.enforced && lic.expires ? Math.ceil((lic.expires - Date.now()) / 86400000) : null;
    clear(el,
      al && S.can('alerts') ? h('a', { href: '#stock', class: 'bad-banner', onclick: () => setTimeout(() => document.querySelector('#stock-tabs .tab:nth-child(3)')?.click(), 50) }, `⚠ ${t('banner_alert', { n: al })}`) : null,
      left !== null && left <= 14 && S.isOwner() ? h('a', { href: '#settings', class: left < 0 ? 'bad-banner' : 'warn-banner' },
        left >= 0 ? t('lic_expiring', { n: left }) : t('lic_expired', { n: Math.max(0, lic.grace_days + left) })) : null);
  }
  if (current && VIEWS[current].onData) VIEWS[current].onData();
}

function drawSync(st) {
  if (!syncEl) return;
  const cls = st.authExpired || st.licenseBlocked ? 'bad' : st.online ? (st.pending ? 'warn' : 'ok') : 'off';
  syncEl.className = 'sync ' + cls;
  const txt = st.licenseBlocked ? t('license_problem') : st.authExpired ? t('relogin') : st.online ? (st.syncing ? t('syncing') : st.pending ? `${t('pending')} ${st.pending}` : t('online')) : (st.pending ? `${t('offline')} · ${st.pending}` : t('offline'));
  clear(syncEl, h('i', {}), h('span', { class: 'st' }, txt));
  if (st.authExpired && !document.querySelector('.relogin')) {
    modal(t('relogin'), h('div', { class: 'relogin' }, t('relogin_hint')), { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => { await sync.logout(); location.reload(); } }, t('login'))] });
  }
}

boot();
