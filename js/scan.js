// Camera barcode scanning via the browser's BarcodeDetector (Chrome on Android; some desktop builds).
// USB / Bluetooth scanners need no code: they type into the focused input and press Enter.
import { h, modal } from './util.js';
import { t } from './i18n.js';

export const scanSupported = () => 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

// onCode(code) -> return true to keep scanning (multi-scan), anything else closes the scanner
export async function openScanner(onCode) {
  if (!scanSupported()) { alert(t('scan_unsupported')); return; }
  const video = h('video', { autoplay: true, playsInline: true, muted: true, class: 'scan-video' });
  const info = h('div', { class: 'muted' }, t('scan_hint'));
  let stream, stop = false, last = '', lastAt = 0;
  const m = modal(t('scan'), h('div', {}, video, info), { onClose: () => { stop = true; stream && stream.getTracks().forEach(x => x.stop()); } });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = stream; await video.play();
    const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'itf', 'codabar', 'qr_code'] });
    const tick = async () => {
      if (stop) return;
      try {
        const r = await det.detect(video);
        if (r.length) {
          const code = r[0].rawValue, now = Date.now();
          if (code !== last || now - lastAt > 2500) {
            last = code; lastAt = now;
            navigator.vibrate && navigator.vibrate(60);
            const keep = await onCode(code);
            if (keep !== true) { m.close(); return; }
            info.textContent = code + ' ✓';
          }
        }
      } catch { }
      setTimeout(tick, 180);
    };
    tick();
  } catch (e) { info.textContent = t('scan_denied'); }
}
