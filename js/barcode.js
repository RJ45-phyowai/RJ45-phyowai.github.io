// Code 128 (subset B, covers all printable ASCII incl. letters, digits, '-', '/') -> inline SVG. Works offline, no libraries.
const PAT = ['212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212','112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131','311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321','112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121','313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111','314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114','122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212','124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113','114311','411113','411311','113141','114131','311141','411131','211412','211214','211232','2331112'];
const START_B = 104, STOP = 106;

export function code128Values(text) {
  text = String(text);
  const vals = [];
  if (/^\d{4,}$/.test(text)) {                           // all digits (IMEI, EAN...): subset C packs two digits per symbol -> half as wide
    let i = 0;
    if (text.length % 2) { vals.push(START_B, text.charCodeAt(0) - 32, 99); i = 1; } else vals.push(105);
    for (; i < text.length; i += 2) vals.push(+text.slice(i, i + 2));
  } else {
    vals.push(START_B);
    for (const ch of text) { const c = ch.charCodeAt(0); vals.push(c >= 32 && c <= 126 ? c - 32 : 0); }
  }
  let sum = vals[0]; for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103, STOP);
  return vals;
}
export const _PAT = PAT;

// returns an <svg> string; `module` = width of the thinnest bar in px, `height` in px
export function code128SVG(text, { module = 1.6, height = 40 } = {}) {
  let x = 10 * module, bars = '';                       // 10 modules of quiet zone on each side
  for (const v of code128Values(text)) {
    const p = PAT[v]; let bar = true;
    for (const d of p) { const w = +d * module; if (bar) bars += `<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${height}"/>`; x += w; bar = !bar; }
  }
  const width = x + 10 * module;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width.toFixed(2)} ${height}" width="${width.toFixed(0)}" height="${height}" preserveAspectRatio="none" shape-rendering="crispEdges" fill="#000">${bars}</svg>`;
}
