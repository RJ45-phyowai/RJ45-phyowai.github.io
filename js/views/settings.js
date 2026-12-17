// Settings: device (printer, language), shop info, branches, staff, backup, sync problems
import * as theme from '../theme.js';
import { h, clear, field, modal, toast, confirmBox, fmtDT, money, tabs } from '../util.js';
import * as S from '../store.js';
import * as sync from '../sync.js';
import * as db from '../db.js';
import { t, lang, setLang } from '../i18n.js';
import { getWidth, setWidth, printHTML } from '../receipt.js';

export const title = () => t('nav_settings');
let tab = 'device', body;

export function render(root) {
  body = h('div', {});
  const tabsEl = h('div', {});
  const dt = () => clear(tabsEl, tabs([['device', t('this_device')], ...(S.isOwner() ? [['shop', t('shop')], ['branches', t('branches')], ['staff', t('staff')], ['backup', t('backup')], ['license', t('license')]] : [])], tab, k => { tab = k; dt(); draw(); }));
  dt();
  clear(root, h('div', { class: 'page narrow' }, tabsEl, body));
  draw();
}
export const onData = () => { };

function draw() { ({ device, shop, branches, staff, backup, license })[tab](); }

async function device() {
  const rej = await db.rejectedAll();
  const sel = h('select', { class: 'input', onchange: e => setWidth(+e.target.value) }, [[58, '58 mm'], [80, '80 mm'], [210, 'A4']].map(([w, l]) => h('option', { value: w, selected: getWidth() === w }, l)));
  const lg = h('select', { class: 'input', onchange: e => { setLang(e.target.value); location.reload(); } }, [['my', 'မြန်မာ'], ['en', 'English']].map(([k, l]) => h('option', { value: k, selected: lang() === k }, l)));
  const auto = h('input', { type: 'checkbox', checked: localStorage.getItem('autoprint') === '1', onchange: e => localStorage.setItem('autoprint', e.target.checked ? '1' : '0') });
  const th = h('select', { class: 'input', onchange: e => theme.setPref(e.target.value) }, [['auto', t('theme_auto')], ['light', t('theme_light')], ['dark', t('theme_dark')]].map(([k, l]) => h('option', { value: k, selected: theme.pref() === k }, l)));
  const st = sync.status;
  let ver = '';
  try { ver = (await sync.serverStatus())?.version || ''; } catch {}
  clear(body, h('div', { class: 'form' }, field(t('language'), lg), field(t('theme'), th), field(t('paper'), sel), h('label', { class: 'row chk' }, auto, t('autoprint')),
    h('button', { class: 'btn', type: 'button', onclick: () => printHTML(`<h1>${S.shop().name || 'Test'}</h1><div class="c">${t('test_print')}</div><hr><div class="c">မြန်မာစာ ABC 123</div>`) }, '🖨 ' + t('test_print')),
    h('div', { class: 'note' }, h('div', {}, `${t('user')}: ${S.state.user.name} (${t('role_' + S.state.user.role)})`), h('div', {}, `${t('branch')}: ${S.branchName()}`), h('div', {}, `${t('device')}: ${S.state.deviceCode}`), ver ? h('div', {}, `${t('app_version')}: ${ver}`) : null,
      h('div', {}, `${t('pending_sync')}: ${st.pending}`), h('div', {}, `${t('last_sync')}: ${st.lastOk ? fmtDT(st.lastOk) : '—'}`),
      Math.abs(st.skew) > 120000 ? h('div', { class: 'bad-text' }, t('clock_warn')) : null),
    h('button', { class: 'btn', type: 'button', onclick: () => sync.syncNow().then(() => toast(t('synced'), 'ok')) }, '⟳ ' + t('sync_now')),
    S.isOwner() ? h('button', { class: 'btn', type: 'button', onclick: serverCheck }, '🔍 ' + t('server_check')) : null,
    S.isOwner() ? h('button', { class: 'btn', type: 'button', onclick: async () => { if (!(await confirmBox(t('resend_confirm')))) return; const n = await S.resendAll(); sync.kick(); toast(t('resend_done', { n }), 'ok'); } }, '⬆ ' + t('resend_all')) : null,
    h('button', { class: 'btn', type: 'button', onclick: changeMyPassword }, '🔑 ' + t('change_password')),
    rej.length ? h('div', { class: 'blk bad-box' }, h('b', {}, `${t('rejected_items')}: ${rej.length}`), h('ul', {}, rej.slice(0, 10).map(r => h('li', {}, `${r.collection} — ${r.reason}`))),
      h('button', { class: 'btn', type: 'button', onclick: async () => { await sync.clearRejected(); draw(); } }, t('dismiss'))) : null));
}

function shop() {
  const s = S.shop(), inputs = {};
  const f = (k, label, type = 'text') => field(label, inputs[k] = h('input', { class: 'input', type, value: s[k] ?? '' }));
  clear(body, h('div', { class: 'form' }, f('name', t('shop_name')), f('address', t('address')), f('phone', t('phone')), f('footer', t('receipt_footer')), f('currency', t('currency')), f('cashier_max_discount_pct', t('max_discount'), 'number'),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      const b = {}; for (const k in inputs) b[k] = inputs[k].type === 'number' ? +inputs[k].value : inputs[k].value;
      try { const r = await sync.api('/api/admin/shop', { body: b }); S.setMeta({ ...S.state.meta, shop: r.shop }); toast(t('saved'), 'ok'); } catch (e) { toast(t('err_offline_admin'), 'bad'); }
    } }, t('save'))));
}

function branches() {
  const rows = S.state.meta.branches.map(b => h('div', { class: 'blk row between' }, h('div', {}, h('b', {}, `${b.code} — ${b.name}`), h('div', { class: 'muted' }, `${b.address || ''} ${b.phone || ''}`)),
    h('button', { class: 'btn', type: 'button', onclick: () => editBranch(b) }, t('edit'))));
  clear(body, rows, h('button', { class: 'btn primary', type: 'button', onclick: () => editBranch() }, '+ ' + t('add_branch')));
}
function editBranch(b) {
  const code = h('input', { class: 'input', value: b?.code || '', disabled: !!b, maxLength: 6 }), name = h('input', { class: 'input', value: b?.name || '' }), addr = h('input', { class: 'input', value: b?.address || '' }), ph = h('input', { class: 'input', value: b?.phone || '' });
  const act = h('input', { type: 'checkbox', checked: b ? b.active : true });
  const m = modal(b ? t('edit') : t('add_branch'), h('div', { class: 'form' }, field(t('branch_code'), code, t('branch_code_hint')), field(t('name'), name), field(t('address'), addr), field(t('phone'), ph), b ? h('label', { class: 'row chk' }, act, t('active')) : null), { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    try { const r = await sync.api('/api/admin/branches', { body: b ? { action: 'update', id: b.id, name: name.value, address: addr.value, phone: ph.value, active: act.checked } : { action: 'create', code: code.value, name: name.value, address: addr.value, phone: ph.value } });
      S.setMeta({ ...S.state.meta, branches: r.branches }); m.close(); draw(); toast(t('saved'), 'ok'); } catch (e) { toast(errMsg(e), 'bad'); }
  } }, t('save'))] });
}
const errMsg = e => e.status ? t('err_' + e.message, {}) : t('err_offline_admin');

async function staff() {
  clear(body, h('div', { class: 'muted' }, '…'));
  let users; try { users = (await sync.api('/api/admin/users')).users; } catch { return clear(body, h('div', { class: 'empty' }, t('err_offline_admin'))); }
  S.setMeta({ ...S.state.meta, users });
  clear(body, users.map(u => h('div', { class: 'blk row between' }, h('div', {}, h('b', {}, u.name), ` (${u.username})`, !u.active ? h('span', { class: 'badge' }, t('inactive')) : null, h('div', { class: 'muted' }, `${t('role_' + u.role)} · ${S.branchName(u.branch_id)}`)),
    h('button', { class: 'btn', type: 'button', onclick: () => editUser(u) }, t('edit')))), h('button', { class: 'btn primary', type: 'button', onclick: () => editUser() }, '+ ' + t('add_staff')));
}
function editUser(u) {
  const un = h('input', { class: 'input', value: u?.username || '', disabled: !!u }), nm = h('input', { class: 'input', value: u?.name || '' }), pw = h('input', { class: 'input', type: 'text', placeholder: u ? t('leave_blank') : '', autocomplete: 'off' });
  const role = h('select', { class: 'input' }, ['cashier', 'technician', 'manager', 'owner'].map(r => h('option', { value: r, selected: u?.role === r }, t('role_' + r))));
  const br = h('select', { class: 'input' }, S.branches().map(b => h('option', { value: b.id, selected: u?.branch_id === b.id }, b.name)));
  const act = h('input', { type: 'checkbox', checked: u ? u.active : true });
  const m = modal(u ? t('edit') : t('add_staff'), h('div', { class: 'form' }, field(t('username'), un), field(t('name'), nm), field(t('role'), role), field(t('branch'), br), field(t('password'), pw, t('pw_hint')), u ? h('label', { class: 'row chk' }, act, t('active')) : null), { actions: [h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    try {
      if (!u) await sync.api('/api/admin/users', { body: { action: 'create', username: un.value, name: nm.value, role: role.value, branch_id: br.value, password: pw.value } });
      else { await sync.api('/api/admin/users', { body: { action: 'update', id: u.id, name: nm.value, role: role.value, branch_id: br.value, active: act.checked } }); if (pw.value) await sync.api('/api/admin/users', { body: { action: 'password', id: u.id, password: pw.value } }); }
      m.close(); draw(); toast(t('saved'), 'ok');
    } catch (e) { toast(errMsg(e), 'bad'); }
  } }, t('save'))] });
}

async function backup() {
  clear(body, h('div', { class: 'muted' }, '…'));
  let cfg = null; try { cfg = await sync.api('/api/admin/backup'); } catch { }
  if (!cfg) return clear(body, h('div', { class: 'empty' }, t('err_offline_admin')));
  if (cfg.cloud) return cloudBackup();
  const dir = h('input', { class: 'input', value: cfg.dir || '', placeholder: 'G:\\My Drive\\POS-Backups', autocomplete: 'off' });
  const call = async (body_) => { try { const r = await sync.api('/api/admin/backup', { body: body_ }); toast(t(body_.action === 'now' ? 'backup_done' : 'saved'), 'ok'); return r; } catch (e) { toast(errMsg(e), 'bad'); return null; } };
  clear(body, h('div', { class: 'form' }, h('p', { style: { margin: 0 } }, t('backup_info')),
    h('div', { class: 'note' }, h('div', {}, `${t('last_backup')}: ${cfg.last ? fmtDT(cfg.last) : t('never')}`), h('div', {}, `${t('last_copy')}: ${cfg.last_copy ? fmtDT(cfg.last_copy) : t('never')}`), cfg.integrity ? h('div', { class: cfg.integrity === 'ok' ? '' : 'bad-text' }, `${t('bk_integrity')}: ${cfg.integrity === 'ok' ? 'OK ✓' : cfg.integrity}`) : null, cfg.error ? h('div', { class: 'bad-text' }, cfg.error) : null),
    field(t('backup_folder'), dir, t('backup_folder_hint')),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn primary', type: 'button', onclick: async () => { if (await call({ action: 'save', dir: dir.value.trim() })) backup(); } }, t('save_folder')),
      h('button', { class: 'btn', type: 'button', onclick: async () => { if (await call({ action: 'now' })) backup(); } }, '⟳ ' + t('backup_now')),
      h('button', { class: 'btn', type: 'button', onclick: async () => {
        try {
          const auth = await db.kvGet('auth'), token = auth.tokens[auth.current];
          const r = await fetch('/api/backup', { headers: { Authorization: 'Bearer ' + token } });
          if (!r.ok) throw new Error();
          const a = h('a', { href: URL.createObjectURL(await r.blob()), download: `pos-backup-${new Date().toISOString().slice(0, 10)}.db` }); document.body.append(a); a.click(); a.remove();
        } catch { toast(t('err_offline_admin'), 'bad'); }
      } }, '⬇ ' + t('download_backup')))));
}

// cloud: the data lives in Supabase; the owner can download a full copy any time (JSON, paged so it never times out)
async function cloudBackup() {
  const btn = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    btn.disabled = true; btn.textContent = '…';
    try {
      const out = { app: 'MMKPOS', exported_at: Date.now(), records: [] }; let since = 0;
      for (let i = 0; i < 400; i++) {
        const r = await sync.api('/api/admin/export', { body: { since, limit: 3000 } });
        if (!since) Object.assign(out, { shop: r.shop, branches: r.branches, users: r.users });
        out.records.push(...r.records); since = r.next; if (!r.more) break;
      }
      const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' })), download: `mmkpos-backup-${new Date().toISOString().slice(0, 10)}.json` });
      document.body.append(a); a.click(); a.remove(); toast(t('backup_done'), 'ok');
    } catch { toast(t('err_offline_admin'), 'bad'); }
    btn.disabled = false; btn.textContent = '⬇ ' + t('download_backup');
  } }, '⬇ ' + t('download_backup'));
  clear(body, h('div', { class: 'form' }, h('div', { class: 'note' }, t('cloud_backup_info')), btn));
}

async function license() {
  clear(body, h('div', { class: 'muted' }, '…'));
  let li = null; try { li = await sync.api('/api/license'); } catch { }
  if (!li) return clear(body, h('div', { class: 'empty' }, t('err_offline_admin')));
  if (!li.enforced) return clear(body, h('div', { class: 'note' }, t('lic_not_enforced')));
  if (li.cloud) return clear(body, h('div', { class: 'note' }, h('div', {}, `${t('lic_licensee')}: `, h('b', {}, li.shop || '—')), h('div', {}, `${t('lic_valid_until')}: ${li.expires ? fmtDate(li.expires) : t('lic_unlimited')}`), h('div', {}, `${t('lic_limits')}: ${li.max_branches || t('lic_unlimited')} / ${li.max_users || t('lic_unlimited')}`), h('div', { class: 'muted' }, t('cloud_renew_hint'))));
  const key = h('textarea', { class: 'input mono', rows: 4, placeholder: 'POS1.xxxxx.xxxxx', spellcheck: false });
  const left = li.days_left, sub = left === null ? t('lic_unlimited') : left >= 0 ? `${fmtDate(li.expires)} (${left} ${t('days')})` : `${fmtDate(li.expires)} (${t('lic_expired_short')})`;
  clear(body, h('div', { class: 'form' },
    h('div', { class: 'note' }, h('div', {}, `${t('lic_licensee')}: `, h('b', {}, li.shop || '—')), h('div', {}, `${t('lic_valid_until')}: ${left === null ? t('lic_unlimited') : sub}`),
      h('div', {}, `${t('lic_limits')}: ${li.max_branches || t('lic_unlimited')} / ${li.max_users || t('lic_unlimited')}`), h('div', {}, `${t('lic_machine')}: `, h('span', { class: 'mono' }, li.machine_id))),
    field(t('lic_renew'), key),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      try { await sync.api('/api/license', { method: 'POST', body: { key: key.value } }); toast(t('lic_activated'), 'ok'); license(); }
      catch (e) { toast(t('err_' + e.message) || e.message, 'bad'); }
    } }, t('lic_activate'))));
}

function changeMyPassword() {
  const o = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' }), n1 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' }), n2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const m = modal(t('change_password'), h('div', { class: 'form' }, field(t('current_password'), o), field(t('new_password') + ' (6+)', n1), field(t('confirm_password'), n2)), { actions: [
    h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('cancel')),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (n1.value.length < 6) return toast(t('err_invalid'), 'bad');
      if (n1.value !== n2.value) return toast(t('password_mismatch'), 'bad');
      try { await sync.changePassword(o.value, n1.value); m.close(); toast(t('password_changed'), 'ok'); }
      catch (e) { toast(e.status === 401 ? t('err_bad_credentials') : e.status === 429 ? t('err_too_many_attempts') : t('err_offline_admin'), 'bad'); }
    } }, t('save'))] });
}

// owner: what does the server really hold per branch, versus what this device has? (finds "sale never arrived" problems)
async function serverCheck() {
  let d; try { d = await sync.api('/api/admin/diag'); } catch (e) { return toast(errMsg(e), 'bad'); }
  const mine = {}; for (const x of S.sales()) mine[x.branch_id] = (mine[x.branch_id] || 0) + 1;
  const sv = {}; for (const c of d.counts) if (c.collection === 'sales') sv[c.branch_id] = c.n;
  const ids = [...new Set([...Object.keys(mine), ...Object.keys(sv)])];
  modal(t('server_check'), h('div', {},
    h('div', { class: 'note mono' }, `${t('server_check_folder')}: ${d.data_dir}`, h('br'), `server v${d.version} · pid ${d.pid}`),
    h('div', { class: 'note' }, h('b', {}, t('server_check_sales')), ids.map(b => h('div', {}, `${S.branchName(b)}: ${t('server_check_server')} ${sv[b] || 0} · ${t('server_check_here')} ${mine[b] || 0}`))),
    h('h4', {}, t('server_check_recent')),
    d.recent_sales.length ? h('table', { class: 'tbl' }, h('tbody', {}, d.recent_sales.map(r => h('tr', {}, h('td', {}, r.receipt_no), h('td', {}, S.branchName(r.branch_id)), h('td', {}, r.user), h('td', { class: 'r' }, money(r.total || 0)), h('td', {}, fmtDT(r.received_at)))))) : h('div', { class: 'empty' }, '—'),
    h('div', { class: 'muted' }, t('server_check_hint'))), { wide: true });
}
