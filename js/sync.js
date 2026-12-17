// Login (online + offline), and the sync engine: push outbox, pull changes, keep going when the network drops.
import * as db from './db.js';
import * as S from './store.js';
import { uid } from './util.js';

export const status = { licenseBlocked: false, online: false, syncing: false, pending: 0, lastOk: 0, error: '', skew: 0, authExpired: false, rejected: 0, firstSyncDone: false };
const subs = new Set();
export const onStatus = fn => (subs.add(fn), () => subs.delete(fn));
function set(p) { Object.assign(status, p); subs.forEach(f => f(status)); }

let token = null, cursor = 0, running = false, again = false, timer = null, metaVer = null;

// ---- cloud mode: every call goes to ONE Supabase function (mm_api); classic mode talks to the shop PC server
const CLOUD = window.MMKPOS_CLOUD || null;
export const isCloud = !!CLOUD;
export const shopCode = () => { try { return (localStorage.getItem('shop_code') || '').trim().toLowerCase(); } catch { return ''; } };
export const setShopCode = c => { try { localStorage.setItem('shop_code', String(c || '').trim().toLowerCase()); } catch { } };
async function cloudCall(path, method, body, signal) {
  const r = await fetch(CLOUD.url + '/rest/v1/rpc/mm_api', {
    method: 'POST', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', apikey: CLOUD.anon, ...(String(CLOUD.anon).startsWith('eyJ') ? { Authorization: 'Bearer ' + CLOUD.anon } : {}) },  // new-style publishable keys are not JWTs
    body: JSON.stringify({ p_path: path.split('?')[0], p_method: method, p_token: token || '', p_shop: shopCode(), p_body: body || {} }),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);                // gateway / network trouble: no .status -> treated as offline
  const env = await r.json();
  return { ok: env.status >= 200 && env.status < 300, status: env.status, json: env.body || {} };
}

export async function api(path, { method, body, timeout = 15000 } = {}) {
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), timeout);
  try {
    let r, j;
    if (CLOUD) { const c = await cloudCall(path, method || (body ? 'POST' : 'GET'), body, ctl.signal); r = c; j = c.json; }
    else {
      r = await fetch(path, {
        method: method || (body ? 'POST' : 'GET'), cache: 'no-store', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      j = await r.json().catch(() => ({}));
    }
    if (!r.ok) {
      if (r.status === 401 && token) set({ authExpired: true });
      if (r.status === 402) set({ licenseBlocked: true });
      throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status, body: j });
    }
    return j;
  } finally { clearTimeout(tm); }
}
export const isNetworkError = e => !e.status;

// ---- offline-capable password check (PBKDF2 via WebCrypto, stored per user on this device)
const b64e = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function derive(pw, saltB64) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64e(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: b64d(saltB64), iterations: 100000, hash: 'SHA-256' }, key, 256));
}
async function makeVerifier(pw) {
  if (!crypto.subtle) return null;
  const salt = b64e(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await derive(pw, salt) };
}

export async function init() {
  S.state.deviceId = await db.kvGet('device_id');
  if (!S.state.deviceId) { S.state.deviceId = uid(); await db.kvSet('device_id', S.state.deviceId); }
  S.state.deviceCode = (await db.kvGet('device_code')) || '';
  cursor = (await db.kvGet('cursor')) || 0;
  const meta = await db.kvGet('meta'); if (meta) S.setMeta(meta);
  metaVer = (await db.kvGet('meta_ver')) ?? null;
  S.state.alerts = (await db.kvGet('alerts')) || null;
  S.state.hooks.afterCommit = () => { refreshPending(); schedule(1200); };
  addEventListener('online', () => kick());
  addEventListener('offline', () => set({ online: false }));
  await refreshPending();
}

export async function serverStatus() {
  try { return await api('/api/status', { timeout: 6000 }); } catch (e) { return null; }
}

export async function setupShop(form) { return api('/api/setup', { method: 'POST', body: form }); }

export async function login(username, password) {
  username = username.trim();
  const lk = (CLOUD ? shopCode() + ':' : '') + username.toLowerCase();
  const auth = (await db.kvGet('auth')) || { verifiers: {}, tokens: {} };
  try {
    const r = await api('/api/login', { method: 'POST', body: { username, password, device_id: S.state.deviceId } });
    token = r.token;
    S.state.deviceCode = r.device_code; await db.kvSet('device_code', r.device_code);
    S.setMeta(r.meta); metaVer = r.meta_ver ?? null; await db.kvSet('meta_ver', metaVer);
    auth.verifiers[lk] = { ...(await makeVerifier(password)), user: r.user };
    auth.tokens[lk] = r.token;
    auth.current = lk;
    await db.kvSet('auth', auth);
    set({ authExpired: false, online: true });
    return { user: r.user, online: true };
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    const v = auth.verifiers[lk];
    if (!v || !v.hash) throw Object.assign(new Error('offline_first_login'), { offline: true });
    if (await derive(password, v.salt) !== v.hash) throw Object.assign(new Error('bad_credentials'), { status: 401 });
    token = auth.tokens[lk] || null;
    auth.current = lk; await db.kvSet('auth', auth);
    return { user: v.user, online: false };
  }
}

export async function changePassword(oldPw, newPw) {
  await api('/api/me/password', { method: 'POST', body: { old: oldPw, new: newPw } });
  const auth = (await db.kvGet('auth')) || {};
  if (auth.current && auth.verifiers?.[auth.current]) { auth.verifiers[auth.current] = { ...(await makeVerifier(newPw)), user: auth.verifiers[auth.current].user }; await db.kvSet('auth', auth); }
}

export async function restoreSession() {
  const auth = await db.kvGet('auth');
  if (!auth?.current) return null;
  const v = auth.verifiers[auth.current];
  if (!v) return null;
  token = auth.tokens[auth.current] || null;
  return v.user;
}

export async function logout() {
  const auth = (await db.kvGet('auth')) || {};
  auth.current = null; await db.kvSet('auth', auth);
  token = null; stop();
}

// ---- sync loop
async function refreshPending() { set({ pending: await db.outboxCount(), rejected: (await db.rejectedAll()).length }); }

function schedule(ms) { clearTimeout(timer); timer = setTimeout(kick, ms); }
export function start() { stop(); kick(); }
export function stop() { clearTimeout(timer); timer = null; }
export const kick = () => syncNow().catch(() => { });

export async function syncNow() {
  if (!token) return;
  if (running) { again = true; return; }
  running = true; set({ syncing: true });
  try {
    for (let i = 0; i < 100; i++) {
      const items = await db.outboxAll(200);
      const res = await api('/api/sync', {
        method: 'POST', timeout: 30000,
        body: { device_id: S.state.deviceId, since: cursor, meta_ver: metaVer, push: items.map(o => ({ oid: o.oid, collection: o.collection, id: o.id, data: o.data, updated_at: o.updated_at })) },
      });
      if (res.rejected?.length) {
        const bad = new Map(res.rejected.map(r => [r.oid, r.reason]));
        await db.rejectedAdd(items.filter(o => bad.has(o.oid)).map(o => ({ ...o, reason: bad.get(o.oid), at: Date.now() })));
      }
      await db.outboxRemove([...(res.accepted || []), ...(res.rejected || []).map(r => r.oid)]);
      if (res.accepted?.length) lastAlerts = 0; // we just pushed something: conflict alerts may have changed
      await S.applyRemote(res.changes);
      cursor = res.cursor; await db.kvSet('cursor', cursor);
      if (res.meta) { S.setMeta(res.meta); metaVer = res.meta_ver ?? null; await db.kvSet('meta_ver', metaVer); }
      set({ licenseBlocked: false, online: true, error: '', lastOk: Date.now(), skew: Date.now() - res.server_time, authExpired: false, firstSyncDone: true });
      if (!res.more && items.length < 200) break;
    }
  } catch (e) {
    set({ online: !isNetworkError(e) ? status.online : false, error: isNetworkError(e) ? '' : e.message });
  } finally {
    running = false;
    await refreshPending();
    set({ syncing: false });
    S.emit();
    schedule(again ? 500 : status.online ? 30000 : 12000);
    again = false;
    if (status.online) loadAlertsSoon();
  }
}

// ---- server-computed data (online only; cached for offline display)
let lastAlerts = 0;
async function loadAlertsSoon() {
  if (Date.now() - lastAlerts < 60000 || !S.can('alerts')) return;
  lastAlerts = Date.now();
  try {
    const r = await api('/api/alerts');
    S.state.alerts = { at: Date.now(), list: r.alerts }; await db.kvSet('alerts', S.state.alerts); S.emit();
  } catch { }
}
export async function refreshAlerts() { lastAlerts = 0; await loadAlertsSoon(); }
export async function loadRemoteStock() {
  try { const r = await api('/api/stock-summary'); S.state.remoteStock = new Map(r.rows.map(([b, p, q]) => [b + '|' + p, q])); S.emit(); return true; }
  catch { return false; }
}
export async function lookupImei(imei) {
  try { return await api('/api/imei/' + encodeURIComponent(imei)); } catch { return null; }
}
export async function clearRejected() { await db.rejectedClear(); await refreshPending(); }
