/* What the icon of an app says about it: the ground it stands on, so that its card can go on in it, and the light it gives
 * to the page. Colours are [r, g, b] with 0..255, pictures RGBA data: no page is needed.
 */
(root => {
  'use strict';

  /* ---------- colours ---------- */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lum = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const sat = ([r, g, b]) => (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  const rgb = c => 'rgb(' + c.map(Math.round).join(',') + ')';

  function parseColor(str) {
    if (!str) return null;
    const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(str).trim());
    if (!m) return null;
    let h = m[1];
    if (h.length === 3) h = h.split('').map(ch => ch + ch).join('');
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  }
  function hueOf([r, g, b]) {
    const max = Math.max(r, g, b), c = max - Math.min(r, g, b);
    if (!c) return 0;
    const h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
    return (h * 60 + 360) % 360;
  }
  function hsvHex(h, s) {                        // value is always full: a lamp's brightness is set separately
    const f = n => { const k = (n + h / 60) % 6; return 1 - s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return '#' + [f(5), f(3), f(1)].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  }
  function toLight(c) {                          // a colour as it would leave a lamp: full value, not too pale
    const max = Math.max(c[0], c[1], c[2]) || 1, s = (max - Math.min(c[0], c[1], c[2])) / max;
    return parseColor(hsvHex(hueOf(c), s < 0.12 ? s : Math.max(0.62, s)));
  }

  /* ---------- how an icon sits on its card ---------- */
  // bounding box of the pixels that belong to the artwork, as fractions of the icon: { cw, ch, side: what is free beside it }
  function contentBox(px, N, test) {
    let x0 = N, y0 = N, x1 = -1, y1 = -1;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 4;
        if (test(px[i], px[i + 1], px[i + 2], px[i + 3], y)) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    return x1 < 0 ? { cw: 1, ch: 1, side: 0 } : { cw: (x1 - x0 + 1) / N, ch: (y1 - y0 + 1) / N, side: Math.min(x0, N - 1 - x1) / N };
  }
  // percent of the card height the (square) icon image should get so its artwork looks equally big everywhere
  function artScale(box) {
    const H = Math.min(0.46 / Math.max(box.ch, 0.05), 1.0 / Math.max(box.cw, 0.05), 0.95);
    return Math.round(Math.max(H, 0.45) * 100);
  }

  // the one or two strongest hues of an image, as pure light: [main, second or null], or null for grey artwork
  function paletteOf(px) {
    const N = 24, bins = Array.from({ length: N }, () => ({ w: 0, c: [0, 0, 0] }));
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      const c = [px[i], px[i + 1], px[i + 2]], s = sat(c);
      if (s < 0.2) continue;
      const b = bins[Math.floor(hueOf(c) / 360 * N) % N], k = s * s;
      b.w += k;
      for (let j = 0; j < 3; j++) b.c[j] += c[j] * k;
    }
    const near = (a, b) => Math.min(Math.abs(a - b), N - Math.abs(a - b));
    const pull = i => bins.reduce((sum, b, j) => sum + (near(i, j) <= 1 ? b.w : 0), 0);
    let one = 0;
    for (let i = 1; i < N; i++) if (pull(i) > pull(one)) one = i;
    if (pull(one) < 3) return null;
    const colorAt = i => {
      const sum = [0, 0, 0]; let w = 0;
      bins.forEach((b, j) => { if (near(i, j) <= 1) { w += b.w; for (let k = 0; k < 3; k++) sum[k] += b.c[k]; } });
      return toLight(sum.map(v => v / w));
    };
    let two = -1;
    for (let i = 0; i < N; i++) if (near(i, one) >= 3 && pull(i) > pull(one) * 0.18 && (two < 0 || pull(i) > pull(two))) two = i;
    return [colorAt(one), two < 0 ? null : colorAt(two)];
  }

  // An icon whose left and right side have the same colours, row by row, goes on over the whole card: nine colours from
  // top to bottom. Only the outermost pixels count: lettering often comes very close to them. null: its edge is too busy
  function groundOf(at, N) {
    const steps = [];
    let bad = 0;
    for (let i = 0; i < N; i++) {
      const a = [0, 1, 2].map(x => at(x, i)).find(p => p[3] > 200), b = [N - 1, N - 2, N - 3].map(x => at(x, i)).find(p => p[3] > 200);
      if (!a || !b) { steps.push(null); if (i > N * 0.12 && i < N * 0.88) bad++; continue; }
      if ([0, 1, 2].some(k => Math.abs(a[k] - b[k]) > 26)) bad++;
      steps.push([0, 1, 2].map(k => (a[k] + b[k]) / 2));
    }
    if (bad > N * 0.08) return null;
    const near = i => { for (let d = 0; d < N; d++) { if (steps[i - d]) return steps[i - d]; if (steps[i + d]) return steps[i + d]; } return null; };
    return [0, 1, 2, 3, 4, 5, 6, 7, 8].map(k => near(Math.round(1 + k / 8 * (N - 3))));
  }

  // px: the icon as N x N RGBA. Its look on a card:
  //   bleed  opaque, calm edge   -> the card takes the icon's own colours
  //   glyph  transparent icon    -> icon on a brand-coloured card
  //   badge  busy opaque edge    -> icon as a rounded tile on a dark card
  // color: the card behind it, ground: its nine colours and soft: how much of the icon's width melts into them, in
  // percent (bleed), art: height of the icon in percent of the card, lights: the one or two strongest hues of the
  // artwork, null for a grey one
  function analyze(px, N, iconColor) {
    const brand = parseColor(iconColor), pure = c => (c && sat(c) > 0.25 ? [toLight(c), null] : null);
    const at = (x, y) => { const i = (y * N + x) * 4; return [px[i], px[i + 1], px[i + 2], px[i + 3]]; };
    const edge = [];
    for (let i = 0; i < N; i++) edge.push(at(i, 0), at(i, N - 1), at(0, i), at(N - 1, i));
    if (edge.filter(p => p[3] > 200).length < edge.length * 0.5) {
      // transparent icon: pick a card colour that contrasts with the glyph
      let n = 0, sum = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) { n++; sum += lum([px[i], px[i + 1], px[i + 2]]); }
      const glyphLight = n ? sum / n > 0.55 : true;
      let color = brand || [38, 40, 44];
      if (glyphLight && lum(color) > 0.7) color = [38, 40, 44];
      if (!glyphLight && lum(color) < 0.3) color = [233, 233, 238];
      return { mode: 'glyph', color, lights: paletteOf(px) || pure(color), art: artScale(contentBox(px, N, (r, g, b, a) => a > 64)) };
    }
    const ground = groundOf(at, N);
    if (ground) {                                // the artwork is what differs from its own ground
      const own = (r, g, b, a, y) => { const c = ground[Math.round(y / (N - 1) * 8)]; return a > 128 && Math.max(Math.abs(r - c[0]), Math.abs(g - c[1]), Math.abs(b - c[2])) > 42; };
      const box = contentBox(px, N, own);
      return { mode: 'bleed', color: ground[4], lights: paletteOf(px) || pure(brand), art: artScale(box), ground, soft: clamp(box.side * 80, 1.5, 8) };
    }
    let n = 0; const mean = [0, 0, 0], lights = paletteOf(px) || pure(brand);
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) { n++; for (let k = 0; k < 3; k++) mean[k] += px[i + k]; }
    return { mode: 'badge', color: lights ? lights[0].map(v => v * 0.27) : mean.map(v => v / Math.max(n, 1) * 0.42), lights };
  }

  // The light of an app: [main, second or null], null: unknown. icon: the hues of its icon, written: the ones listed for
  // it. Those are only right as long as the app still looks that way, but they know a second colour.
  function lightsOf(icon, written) {
    if (!icon || !written) return icon || written || null;
    const same = c => { const d = Math.abs(hueOf(c) - hueOf(written[0])); return Math.min(d, 360 - d) < 25; };
    return icon.some(c => c && same(c)) ? written : icon;
  }

  const Icons = { lum, sat, rgb, parseColor, hueOf, hsvHex, toLight, analyze, lightsOf };
  if (typeof module === 'object') module.exports = Icons; else root.Icons = Icons;
})(typeof window === 'object' ? window : globalThis);
