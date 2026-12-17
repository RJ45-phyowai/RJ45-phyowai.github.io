// Light / dark / follow-the-system. Remembered per device. Applied as <html data-theme="light|dark">.
const KEY = 'theme';
const mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
export function pref() { try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; } }
export function resolved() { const p = pref(); return p === 'auto' ? (mq && mq.matches ? 'dark' : 'light') : p; }
export function apply() {
  const r = resolved();
  document.documentElement.dataset.theme = r;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', r === 'dark' ? '#0f1715' : '#0e6b55');
}
export function setPref(p) { try { localStorage.setItem(KEY, p); } catch { } apply(); }
export function toggle() { setPref(resolved() === 'dark' ? 'light' : 'dark'); }
mq?.addEventListener?.('change', () => pref() === 'auto' && apply());
apply();
