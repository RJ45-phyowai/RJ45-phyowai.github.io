// IndexedDB wrapper: one store per synced collection + outbox/rejected/kv
export const COLS = ['products', 'customers', 'sales', 'sale_voids', 'stock_moves', 'payments', 'tickets',
  'ticket_events', 'transfers', 'transfer_receipts', 'purchases', 'ticket_deletes', 'sale_returns', 'expenses', 'supplier_payments', 'shifts'];
let _db;

export function open() {
  return _db ||= new Promise((res, rej) => {
    const r = indexedDB.open('pos-db', 5);
    r.onupgradeneeded = () => {
      const d = r.result, has = n => d.objectStoreNames.contains(n);
      COLS.forEach(c => { if (!has(c)) d.createObjectStore(c, { keyPath: 'id' }); });
      if (!has('outbox')) d.createObjectStore('outbox', { keyPath: 'oid', autoIncrement: true });
      if (!has('rejected')) d.createObjectStore('rejected', { keyPath: 'oid' });
      if (!has('kv')) d.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

const wrap = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function getAll(store) {
  const d = await open();
  return wrap(d.transaction(store).objectStore(store).getAll());
}
export async function kvGet(k) {
  const d = await open();
  return wrap(d.transaction('kv').objectStore('kv').get(k));
}
export async function kvSet(k, v) {
  const d = await open();
  return new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); });
}
// atomic counter (used for receipt numbers)
export async function kvIncr(k) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction('kv', 'readwrite'), s = t.objectStore('kv');
    let n = 1;
    s.get(k).onsuccess = e => { n = (e.target.result || 0) + 1; s.put(n, k); };
    t.oncomplete = () => res(n); t.onerror = () => rej(t.error);
  });
}
// one atomic transaction: documents + outbox entries (+ optional kv)
export async function writeBatch(puts, outbox = [], kv = []) {
  const d = await open();
  const stores = [...new Set([...puts.map(p => p[0]), ...(outbox.length ? ['outbox'] : []), ...(kv.length ? ['kv'] : [])])];
  if (!stores.length) return;
  return new Promise((res, rej) => {
    const t = d.transaction(stores, 'readwrite');
    puts.forEach(([s, v]) => t.objectStore(s).put(v));
    outbox.forEach(o => t.objectStore('outbox').add(o));
    kv.forEach(([k, v]) => t.objectStore('kv').put(v, k));
    t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
export async function outboxAll(limit = 200) {
  const d = await open();
  return new Promise((res, rej) => {
    const out = [], r = d.transaction('outbox').objectStore('outbox').openCursor();
    r.onsuccess = () => { const c = r.result; if (c && out.length < limit) { out.push(c.value); c.continue(); } else res(out); };
    r.onerror = () => rej(r.error);
  });
}
export async function outboxCount() {
  const d = await open();
  return wrap(d.transaction('outbox').objectStore('outbox').count());
}
export async function outboxRemove(oids) {
  if (!oids.length) return;
  const d = await open();
  return new Promise((res, rej) => { const t = d.transaction('outbox', 'readwrite'); oids.forEach(o => t.objectStore('outbox').delete(o)); t.oncomplete = res; t.onerror = () => rej(t.error); });
}
export async function rejectedAdd(items) {
  if (!items.length) return;
  const d = await open();
  return new Promise((res, rej) => { const t = d.transaction('rejected', 'readwrite'); items.forEach(i => t.objectStore('rejected').put(i)); t.oncomplete = res; t.onerror = () => rej(t.error); });
}
export const rejectedAll = () => getAll('rejected');
export async function rejectedClear() {
  const d = await open();
  return new Promise((res, rej) => { const t = d.transaction('rejected', 'readwrite'); t.objectStore('rejected').clear(); t.oncomplete = res; t.onerror = () => rej(t.error); });
}
