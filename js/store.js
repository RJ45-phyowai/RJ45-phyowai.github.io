// In-memory model over IndexedDB. Everything the UI reads comes from here.
// Data is stored as an append-only ledger (sales, stock_moves, payments, ticket_events ...) so offline devices
// can never overwrite each other: merging = union of records, stock = sum of ledger rows.
import * as db from './db.js';
import { uid, cfg, ymd6 } from './util.js';

export const MASTER = new Set(['products', 'customers']);
const LWW = new Set(['products', 'customers', 'expenses']); // last-write-wins; everything else is append-only
export const CATEGORIES = ['phone', 'computer', 'accessory', 'part', 'service', 'other'];
export const METHODS = ['cash', 'kbzpay', 'wavepay', 'ayapay', 'cbpay', 'bank', 'other'];
export const col = Object.fromEntries(db.COLS.map(c => [c, new Map()]));
export const idx = {
  stock: new Map(),      // 'branch|product' -> qty
  imei: new Map(),       // imei -> {pid, nets:{branch:net}}
  inStock: new Map(),    // 'branch|product' -> Set(imei)
  imeiCost: new Map(),   // imei -> unit cost
  voided: new Set(),     // sale ids
  delTickets: new Set(), // deleted repair ticket ids
  received: new Set(),   // transfer ids
  evByTicket: new Map(), // ticket id -> events[]
  payBySale: new Map(),  // sale id -> payments[]
  saleByImei: new Map(), // imei -> latest sale doc
  returnsBySale: new Map(), // sale id -> [return docs]
  returnedImei: new Set(),  // 'saleId|imei' that came back
};
export const state = {
  user: null, branchId: null, deviceId: '', deviceCode: '',
  meta: { shop: {}, branches: [], users: [] }, remoteStock: null, alerts: null, ready: false,
  hooks: { afterCommit: null },
};

// ---- change notification
const subs = new Set();
export const subscribe = fn => (subs.add(fn), () => subs.delete(fn));
let queued = false;
export function emit() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; subs.forEach(f => { try { f(); } catch (e) { console.error(e); } }); });
}

// ---- indexing
function bump(m) {
  const k = m.branch_id + '|' + m.product_id;
  idx.stock.set(k, (idx.stock.get(k) || 0) + m.qty);
  if (m.imei) {
    let e = idx.imei.get(m.imei);
    if (!e) idx.imei.set(m.imei, e = { pid: m.product_id, nets: {} });
    e.nets[m.branch_id] = (e.nets[m.branch_id] || 0) + m.qty;
    let s = idx.inStock.get(k);
    if (!s) idx.inStock.set(k, s = new Set());
    e.nets[m.branch_id] === 1 ? s.add(m.imei) : s.delete(m.imei);
    if (m.unit_cost != null && m.qty > 0) idx.imeiCost.set(m.imei, m.unit_cost);
  }
}
const push = (map, k, v) => (map.get(k) || map.set(k, []).get(k)).push(v);

function indexDoc(c, d) {
  if (c === 'stock_moves') bump(d);
  else if (c === 'sale_voids') idx.voided.add(d.id);
  else if (c === 'transfer_receipts') idx.received.add(d.id);
  else if (c === 'ticket_deletes') idx.delTickets.add(d.id);
  else if (c === 'ticket_events') push(idx.evByTicket, d.ticket_id, d);
  else if (c === 'payments') { if (d.sale_id) push(idx.payBySale, d.sale_id, d); }
  else if (c === 'sale_returns') {
    push(idx.returnsBySale, d.sale_id, d);
    for (const l of d.lines || []) if (l.imei) {
      idx.returnedImei.add(d.sale_id + '|' + l.imei);
      if (idx.saleByImei.get(l.imei)?.id === d.sale_id) idx.saleByImei.delete(l.imei);
    }
  }
  else if (c === 'sales') for (const l of d.lines || []) if (l.imei && !idx.returnedImei.has(d.id + '|' + l.imei)) {
    const cur = idx.saleByImei.get(l.imei);
    if (!cur || cur.ts <= d.ts) idx.saleByImei.set(l.imei, d);
  }
}

export function applyDoc(c, d) {
  const m = col[c], old = m.get(d.id);
  if (LWW.has(c)) {
    if (old && (old.updated_at || 0) > (d.updated_at || 0)) return false;
    m.set(d.id, d); return true;
  }
  if (old) return false;
  m.set(d.id, d); indexDoc(c, d); return true;
}

export async function loadAll() {
  const lists = await Promise.all(db.COLS.map(c => db.getAll(c)));
  db.COLS.forEach((c, i) => lists[i].forEach(d => applyDoc(c, d)));
}

export async function applyRemote(changes) {
  const puts = [];
  for (const ch of changes) if (col[ch.collection] && applyDoc(ch.collection, ch.data)) puts.push([ch.collection, ch.data]);
  if (puts.length) { await db.writeBatch(puts); emit(); }
  return puts.length;
}

// Recovery: queue every document this device holds so the server gets anything it lost
// (e.g. the server data folder was replaced by an older copy). The server ignores what it already has.
export async function resendAll() {
  const now = Date.now(), outbox = [];
  for (const c of db.COLS) for (const d of col[c].values()) outbox.push({ collection: c, id: d.id, data: d, updated_at: d.updated_at || d.ts || now });
  for (let i = 0; i < outbox.length; i += 500) await db.writeBatch([], outbox.slice(i, i + 500));
  return outbox.length;
}
// Write docs locally (one atomic IndexedDB transaction) and queue them for sync.
export async function commit(entries) {
  const now = Date.now(), puts = [], outbox = [];
  for (const [c, d] of entries) {
    d.id ||= uid();
    d.updated_at = now;
    if (!MASTER.has(c)) { d.branch_id ||= state.branchId; d.ts ||= now; }
    puts.push([c, d]);
    outbox.push({ collection: c, id: d.id, data: d, updated_at: now });
  }
  await db.writeBatch(puts, outbox);
  for (const [c, d] of puts) applyDoc(c, d);
  emit();
  state.hooks.afterCommit && state.hooks.afterCommit();
}

export function setMeta(meta) {
  if (!meta) return;
  state.meta = meta;
  cfg.currency = meta.shop?.currency || 'Ks';
  db.kvSet('meta', meta);
}

// ---- permissions
const ROLE_ACTIONS = {
  owner: ['*'],
  manager: ['sell', 'sales_view', 'void', 'returns', 'price_edit', 'products_edit', 'cost_view', 'stock_in', 'adjust', 'transfer', 'repairs', 'repair_work',
    'customers_edit', 'customer_pay', 'reports', 'alerts'],
  cashier: ['sell', 'sales_view', 'repairs', 'customers_edit', 'customer_pay'],
  technician: ['repairs', 'repair_work', 'customers_edit'],
};
export const can = a => { const r = ROLE_ACTIONS[state.user?.role] || []; return r.includes('*') || r.includes(a); };
export const isOwner = () => state.user?.role === 'owner';

// ---- branches / people
export const branches = () => state.meta.branches.filter(b => b.active);
export const branch = id => state.meta.branches.find(b => b.id === (id || state.branchId)) || { id, code: '??', name: '?' };
export const branchName = id => branch(id).name;
export const userName = id => state.meta.users.find(u => u.id === id)?.name || '';
export const technicians = bid => state.meta.users.filter(u => u.active && ['technician', 'manager', 'owner'].includes(u.role) && (u.role === 'owner' || u.branch_id === (bid || state.branchId)));
export const shop = () => state.meta.shop || {};

// ---- stock selectors
export const stockQty = (b, p) => idx.stock.get(b + '|' + p) || 0;
export const imeisInStock = (b, p) => [...(idx.inStock.get(b + '|' + p) || [])].sort();
export const products = () => [...col.products.values()].filter(p => !p.deleted);
export const customers = () => [...col.customers.values()].filter(c => !c.deleted);
export const expenses = () => [...col.expenses.values()].filter(e => !e.deleted);
export const activeProducts = () => products().filter(p => p.active !== false);
export const product = id => col.products.get(id);
export const tracksStock = p => p && p.track_stock !== false;
export function findByCode(q) {
  q = q.trim().toLowerCase();
  if (!q) return null;
  return products().find(p => p.active !== false && ((p.barcode || '').toLowerCase() === q || (p.sku || '').toLowerCase() === q)) || null;
}
// where is an IMEI in stock right now at this branch?
export function imeiHere(imei, b = state.branchId) {
  const e = idx.imei.get(imei);
  return e && e.nets[b] === 1 ? e : null;
}
export const unitCost = (line) => {
  if (line.imei && idx.imeiCost.has(line.imei)) return idx.imeiCost.get(line.imei);
  return product(line.product_id)?.cost || 0;
};

// ---- sales / customers
export const sales = () => [...col.sales.values()];
export const isVoided = s => idx.voided.has(s.id);
export const salePaid = s => (s.payments || []).reduce((a, p) => a + p.amount, 0) + (idx.payBySale.get(s.id) || []).reduce((a, p) => a + p.amount, 0);
// returns: value given back for returned goods, and cash actually refunded
export const saleReturns = s => idx.returnsBySale.get(s.id) || [];
export const returnedValue = s => saleReturns(s).reduce((a, r) => a + (r.amount || 0), 0);
export const refundedCash = s => saleReturns(s).reduce((a, r) => a + (r.refund?.amount || 0), 0);
export const returnedQty = (s, i) => saleReturns(s).reduce((a, r) => a + (r.lines || []).filter(l => l.idx === i).reduce((q, l) => q + l.qty, 0), 0);
export const saleBalance = s => isVoided(s) ? 0 : Math.max(0, s.total - returnedValue(s) - (salePaid(s) - refundedCash(s)));

// ---- tickets (repairs) derived from events
export const STATUSES = ['received', 'diagnosing', 'waiting_approval', 'waiting_parts', 'repairing', 'done', 'delivered', 'unrepairable', 'cancelled'];
export function ticketState(t) {
  const ev = [...(idx.evByTicket.get(t.id) || [])].sort((a, b) => a.ts - b.ts);
  const st = { status: 'received', events: ev, parts: [], charges: [], payments: [], estimate: t.estimate || 0, technician_id: t.technician_id, deliveredAt: 0, warrantyDays: 0, updated: t.ts };
  for (const e of ev) {
    st.updated = Math.max(st.updated, e.ts);
    if (e.type === 'status') { st.status = e.status; if (e.status === 'delivered') { st.deliveredAt = e.ts; st.warrantyDays = e.warranty_days || 0; } }
    else if (e.type === 'part') st.parts.push(e);
    else if (e.type === 'charge') st.charges.push(e);
    else if (e.type === 'payment') st.payments.push(e);
    else if (e.type === 'estimate') st.estimate = e.amount;
    else if (e.type === 'assign') st.technician_id = e.technician_id;
  }
  st.partsTotal = st.parts.reduce((a, p) => a + p.qty * p.price, 0);
  st.chargesTotal = st.charges.reduce((a, c) => a + c.amount, 0);
  st.total = st.partsTotal + st.chargesTotal;
  st.paid = st.payments.reduce((a, p) => a + (p.kind === 'refund' ? -p.amount : p.amount), 0);
  st.balance = st.total - st.paid;
  st.open = !['delivered', 'cancelled', 'unrepairable'].includes(st.status);
  return st;
}
export const tickets = () => [...col.tickets.values()].filter(x => !idx.delTickets.has(x.id));

export function customerBalance(cid) {
  let b = 0;
  for (const s of sales()) if (s.customer_id === cid) b += saleBalance(s);
  for (const t of tickets()) if (t.customer_id === cid) { const st = ticketState(t); if (st.status === 'delivered' && st.balance > 0) b += st.balance; }
  return b;
}

// ---- transfers
export const incomingTransfers = (b = state.branchId) => [...col.transfers.values()].filter(t => t.to_branch === b && !idx.received.has(t.id));
export const outgoingTransfers = (b = state.branchId) => [...col.transfers.values()].filter(t => t.from_branch === b);

// ---- numbering (unique per branch + device + day, works offline)
export async function nextNo(kind = 'S') {
  const b = branch(), d = ymd6(Date.now());
  const n = await db.kvIncr(`cnt:${kind}:${d}`);
  return `${kind === 'R' ? 'R-' : kind === 'T' ? 'T-' : ''}${b.code}-${d}-${state.deviceCode}${String(n).padStart(3, '0')}`;
}

// ---- local sanity checks (fast, offline); the server computes the authoritative cross-branch alerts
export function localAlerts() {
  const out = [];
  for (const [k, q] of idx.stock) if (q < 0) { const [b, p] = k.split('|'); out.push({ kind: 'negative', branch_id: b, product_id: p, qty: q }); }
  return out;
}
