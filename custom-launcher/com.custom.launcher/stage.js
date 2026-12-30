/* The page behind everything. It belongs to whatever is focused: the still of a film or a photo with soft edges, or the
 * light of an icon, a cover, a lamp in its real colour. That light reaches over the whole page, down to the rows.
 *
 * Every page is painted once, in a worker, as one finished opaque picture. So nothing has to be blended, scaled or
 * masked while the cards move, and text, picture and colour can change in the same moment: the page is there before it
 * is needed. Pages that were on screen, and the ones next to them, stay ready.
 *
 *   light    a coarse grid (96x54, linear light), enlarged smoothly. Noise below one step hides the bands an OLED
 *            shows in dark gradients
 *   colour   the main hue of the picture. Where it gets dark, warm colours sink into red and cold ones into blue:
 *            a dark orange would be brown, a dark yellow olive
 */
(root => {
  'use strict';

  /* ---------- runs in the worker (as source text) or, should there be none, in the page ---------- */
  function createPainter() {
    const W = 1920, H = 1080, GW = 96, GH = 54, CELL = W / GW, SMALL = { w: 64, h: 36 };
    const TEXT_END = 860;                        // the billboard writes up to here
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
    const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const smoother = t => { t = clamp(t, 0, 1); return t * t * t * (t * (6 * t - 15) + 10); };
    const canvas = (w, h) => (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }));
    // Everything is painted by the processor: on the graphics chip one page takes as long as twenty frames, and all that
    // moves would wait for it. This way it only keeps a core busy that has nothing else to do.
    const pen = (c, opaque) => c.getContext('2d', { willReadFrequently: true, alpha: !opaque });
    // Canvases and arrays are given back at once. Waiting to be collected, what a few pages were painted with takes a
    // hundred megabytes.
    const free = (...used) => { for (const u of used) if (!u.buffer) u.width = u.height = 0; else if (u.length && u.buffer.transfer) u.buffer.transfer(0); };

    // Finished: now it goes to the graphics chip, and is there when it is shown. As pixels, not drawn from canvas to canvas:
    // the chip keeps a copy of what it is given to draw, and every page would be there twice. In strips, so that the
    // pixels of a whole page never lie about. fill(strip, y, n) writes n rows from y on into the strip, as RGBA.
    const STRIP = 128;
    let sheet = new Uint8ClampedArray(0);        // one strip, the same for all pages
    async function handOver(w, h, opaque, fill) {
      const out = canvas(w, h), x = out.getContext('2d', { alpha: !opaque });
      if (sheet.length < w * STRIP * 4) sheet = new Uint8ClampedArray(w * STRIP * 4);
      for (let y = 0; y < h; y += STRIP) {
        const n = Math.min(STRIP, h - y), strip = sheet.subarray(0, w * n * 4);
        fill(strip, y, n);
        x.putImageData(new ImageData(strip, w, n), 0, y);
      }
      const bitmap = out.transferToImageBitmap ? out.transferToImageBitmap() : await createImageBitmap(out);
      free(out);
      return bitmap;
    }
    async function bitmapOf(c, opaque) {
      const x = c.getContext('2d'), bitmap = await handOver(c.width, c.height, opaque, (strip, y, n) => { const { data } = x.getImageData(0, y, c.width, n); strip.set(data); free(data); });
      free(c);
      return bitmap;
    }

    /* ---- where a picture lies ---- */
    // Flush right, and so that what matters in it (focus: 0..1 of its size) stands between the top bar and the rows.
    function place(w, h, focus) {
      const fy = focus ? focus[1] : 0.4, high = w / h > 1.9 ? 630 : 690, wide = high * w / h;
      return { x: W - wide, y: Math.round(clamp(262 - fy * high, -70, 110)), w: wide, h: high };
    }
    // how much of the picture shows at a point of the page: soft towards the text and towards the rows
    const across = (x, at) => smoother((x - Math.max(at.x, TEXT_END - 300)) / 762), down = (y, at) => 1 - smoother((y - 300) / (at.y + at.h - 300));
    const opacityAt = (x, y, at) => across(x, at) * down(y, at);
    const calm = y => { const t = clamp(y / 230, 0, 1); return 1 - 0.62 * (1 - t) * (1 - t); };          // it is darker behind the top bar

    // Fills the strips of a finished page: the light, twice as large (it changes so slowly that no pixel shows), and over it
    // the picture with its soft edges. shot(y, n): rows of the picture as RGBA, from its left edge to that of the page.
    function filmRows(light, at, px, shot) {
      const w = Math.round(W * px), left = Math.round(Math.max(0, Math.floor(at.x)) * px), high = Math.round((at.y + at.h) * px), under = new Uint32Array(light.buffer);
      const column = Int32Array.from({ length: w }, (_, x) => x / px / 2), shown = Float32Array.from({ length: w - left }, (_, x) => across((left + x + 0.5) / px, at));
      return (strip, from, n) => {
        const out = new Uint32Array(strip.buffer), rows = Math.min(high, from + n) - from, data = rows > 0 ? shot(from, rows) : null;
        for (let y = from, p = 0, s = 0; y < from + n; y++) {
          const row = Math.floor(y / px / 2) * W / 2, end = y < high ? left : w;
          for (let x = 0; x < end; x++) out[p++] = under[row + column[x]];
          if (y >= high) continue;
          const here = down((y + 0.5) / px, at), bright = calm((y + 0.5) / px);
          for (let x = left; x < w; x++, s += 4) {
            const a = shown[x - left] * here, b = 1 - a, k = a * bright, l = under[row + column[x]];           // l: 0xAABBGGRR
            out[p++] = -16777216 | (((l >> 16 & 255) * b + data[s + 2] * k + 0.5) << 16) | (((l >> 8 & 255) * b + data[s + 1] * k + 0.5) << 8) | ((l & 255) * b + data[s] * k + 0.5);
          }
        }
        if (data) free(data);
      };
    }

    /* ---- colour ---- */
    // how bright a colour (linear light) looks: blue and red count for more than their luminance
    const seen = (r, g, b) => 0.4 * Math.max(r, g, b) + 0.6 * (0.2126 * r + 0.7152 * g + 0.0722 * b);

    function hueSat(r, g, b) {                   // 0..255 -> hue in degrees, saturation (HSL) 0..1
      const max = Math.max(r, g, b), min = Math.min(r, g, b), c = max - min, sum = max + min;
      if (!c) return [0, 0];
      const h = max === r ? (g - b) / c + 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
      return [(h % 6) * 60, c / Math.max(1, sum > 255 ? 510 - sum : sum)];
    }
    function pure(h, s) {                        // hue and saturation at medium lightness, as linear light with seen() = 1
      const f = n => { const k = (n + h / 30) % 12; return Math.pow(0.5 - s * 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)), 2.2); };
      const c = [f(0), f(8), f(4)], v = seen(c[0], c[1], c[2]);
      return c.map(x => x / v);
    }

    // hue where the light is, and hue where it fades: [hue of the picture, lit, deep]
    const HUES = [[0, 0, -12], [20, 20, 4], [34, 34, 11], [60, 44, 24], [70, 55, 30], [70.01, 55, 112], [80, 66, 118], [100, 100, 130], [120, 120, 142],
      [150, 150, 165], [180, 180, 198], [200, 200, 216], [220, 220, 232], [240, 240, 246], [260, 260, 262], [280, 280, 270], [300, 300, 282], [320, 320, 300], [340, 340, 322], [360, 360, 348]];
    // rgb: any brightness. vivid: 0..1, how colourful the whole picture is. gain: a grey room would only lift the black
    // of the screen, so it gets less light.
    function shades(rgb, vivid) {
      const [h, s0] = hueSat(rgb[0], rgb[1], rgb[2]), s = 0.94 * smooth(0, 0.72, s0) * (vivid == null ? 1 : 0.45 + 0.55 * vivid);
      let i = 1;
      while (h > HUES[i][0]) i++;
      const a = HUES[i - 1], b = HUES[i], t = (h - a[0]) / (b[0] - a[0]), at = k => (a[k] + (b[k] - a[k]) * t + 360) % 360;
      return { lit: pure(at(1), s), deep: pure(at(2), s), gain: 0.34 + 0.66 * smooth(0.05, 0.6, s) };
    }

    const shade = (s, t, q) => s.deep[q] * (1 - t) + s.lit[q] * t;                 // t: 0 deep .. 1 lit

    // the ground of a dialog on this page: dark, in the colour of the room (sRGB)
    function dialog(rgb, vivid) {
      const s = shades(rgb, vivid), k = 0.0125;
      return [0, 1, 2].map(q => Math.round(255 * Math.pow(k * (0.55 + 0.45 * s.gain) * shade(s, 0.35, q), 1 / 2.2)));
    }

    // The colour a picture gives to the room: its most frequent hue, not the mean of everything, which is brown for most
    // pictures. data: RGBA. Returns [r, g, b] and, as .vivid, how colourful the picture is (0..1).
    function roomColour(data) {
      const N = 24, bins = Array.from({ length: N }, () => [0, 0, 0, 0]), mean = [0, 0, 0], count = data.length / 4;
      let colour = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2], max = Math.max(r, g, b), c = max - Math.min(r, g, b);
        mean[0] += r / count; mean[1] += g / count; mean[2] += b / count;
        if (c < 14) continue;
        const bin = bins[Math.floor(hueSat(r, g, b)[0] / 360 * N) % N], w = c / 255 * (0.35 + max / 255);
        colour += w;
        bin[0] += w; bin[1] += r * w; bin[2] += g * w; bin[3] += b * w;
      }
      const vivid = smooth(0.02, 0.24, colour / count);
      if (!vivid) return Object.assign(mean, { vivid });
      let base = mean, best = 0;
      for (let k = 0; k < N; k++) {
        const near = [bins[(k + N - 1) % N], bins[k], bins[(k + 1) % N]], w = near[0][0] + 1.5 * near[1][0] + near[2][0];
        if (w > best) { best = w; base = [1, 2, 3].map(j => near.reduce((t, x) => t + x[j], 0) / near.reduce((t, x) => t + x[0], 0)); }
      }
      return Object.assign(base, { vivid });
    }

    /* ---- light on the coarse grid ---- */
    const falloff = (x, y, cx, cy, rx, ry, p) => 1 / Math.pow(1 + ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2, p);
    const DARK = 0.0027;                         // the darkest part of a page: not black, it has the colour of the room
    // How far the light is from its deep shade (0) to its lit one (1) at a brightness. In steps of the eye, so that the
    // colour turns all the way from the lamp to the dark, not in one ring.
    const LO = Math.log(0.006), HI = Math.log(0.24);
    const glow = level => smooth(LO, HI, Math.log(level + 1e-5));
    function blur(src, r) {                      // in place: box, both ways, edges repeated
      const out = new Float32Array(src.length), n = 2 * r + 1;
      const pass = (from, to, len, count, step, next) => {
        for (let l = 0; l < count; l++) for (let c = 0; c < 3; c++) {
          const o = l * next + c, at = k => from[o + clamp(k, 0, len - 1) * step];
          let s = 0;
          for (let k = -r; k <= r; k++) s += at(k);
          for (let k = 0; k < len; k++) { to[o + k * step] = s / n; s += at(k + r + 1) - at(k - r); }
        }
      };
      pass(src, out, GW, GH, 3, GW * 3);
      pass(out, src, GH, GW, GW * 3, 3);
      free(out);
      return src;
    }

    const FIELD = {
      scene: (x, y) => DARK + 0.088 * falloff(x, y, 1640, 250, 620, 390, 1.8) + 0.008 * falloff(x, y, 1560, 900, 760, 380, 1.5),
      object: (x, y) => DARK + 0.26 * falloff(x, y, 1610, 326, 250, 250, 1.8) + 0.062 * falloff(x, y, 1700, 270, 580, 440, 1.9) + 0.008 * falloff(x, y, 1560, 860, 760, 380, 1.5)
    };

    // The light of a picture that lies at `at`. data: the picture as SMALL.w x SMALL.h RGBA. Close to the picture the
    // light has the colours of the part beside it, further away the colour of the room. kind: 'scene' | 'object'.
    function pictureLight(data, at, kind) {
      const main = roomColour(data), room = shades(main, kind === 'scene' ? main.vivid : Math.max(0.75, main.vivid)), field = FIELD[kind], w = SMALL.w, h = SMALL.h;
      let g = new Float32Array(GW * GH * 3);
      for (let y = 0, j = 0; y < GH; y++) {
        for (let x = 0; x < GW; x++, j += 3) {
          const X = (x + 0.5) * CELL, Y = (y + 0.5) * CELL, u = (X - at.x) / at.w, v = (Y - at.y) / at.h, inside = u >= 0 && u < 1 && v >= 0 && v < 1;
          const i = (Math.floor((inside ? v : Y / H) * h) * w + Math.floor((inside ? u : X / W) * w)) * 4;
          for (let q = 0; q < 3; q++) g[j + q] = Math.pow(data[i + q] / 255, 2.2);
        }
      }
      for (let i = 0; i < 3; i++) g = blur(g, kind === 'scene' ? 6 : 4);
      let bright = 0, n = 0;
      for (let y = 0, j = 0; y < GH; y++) for (let x = 0; x < GW; x++, j += 3) if ((x + 0.5) * CELL > at.x && (y + 0.5) * CELL < at.y + at.h) { bright += seen(g[j], g[j + 1], g[j + 2]); n++; }
      bright = Math.max(0.004, bright / Math.max(1, n));
      for (let y = 0, j = 0; y < GH; y++) {
        for (let x = 0; x < GW; x++, j += 3) {
          const X = (x + 0.5) * CELL, Y = (y + 0.5) * CELL, level = field(X, Y);
          const near = 0.8 * smooth(at.x - 200, at.x + at.w * 0.5, X) * (1 - smooth(at.y + at.h * 0.75, at.y + at.h * 1.45, Y));
          const v = Math.max(1e-4, seen(g[j], g[j + 1], g[j + 2])), grey = 0.2126 * g[j] + 0.7152 * g[j + 1] + 0.0722 * g[j + 2];
          const swing = 1 + (clamp(v / bright, 0.45, 1.8) - 1) * near;          // light and dark parts of the picture stay noticeable
          const t = glow(level), dull = 0.55 + 0.45 * smooth(0, 0.35, 1 - Math.min(g[j], g[j + 1], g[j + 2]) / Math.max(1e-4, g[j], g[j + 1], g[j + 2]));      // white and grey only fog the page
          for (let q = 0; q < 3; q++) {
            const own = Math.max(0, grey + (g[j + q] - grey) * 1.45) / v * dull;
            g[j + q] = level * swing * (shade(room, t, q) * room.gain * (1 - near) + own * near);
          }
        }
      }
      return g;
    }

    // The light of things that shine: an icon, one lamp or several. sources: [{ x, y, rgb, second, power, spread }]; second
    // is the other colour of an icon, power 0..1 the brightness of a lamp, spread how far its light reaches (1: a lamp).
    function colourLight(sources) {
      const g = new Float32Array(GW * GH * 3), share = 1 / Math.sqrt(sources.length);
      const all = sources.map(s => ({ x: s.x, y: s.y, main: shades(s.rgb), other: s.second ? shades(s.second) : null, k: (s.power == null ? 1 : s.power) * share, f: s.spread || 1 }));
      const total = all.reduce((t, s) => t + s.k, 0) || 1;
      for (let y = 0, j = 0; y < GH; y++) {
        for (let x = 0; x < GW; x++, j += 3) {
          const X = (x + 0.5) * CELL, Y = (y + 0.5) * CELL;
          for (const s of all) {
            const level = s.k * (0.26 * falloff(X, Y, s.x + 20, s.y, 250 * s.f, 250 * s.f, 1.8) + 0.062 * falloff(X, Y, s.x + 110, s.y - 56, 580 * s.f, 440 * s.f, 1.9) + 0.008 * falloff(X, Y, s.x - 30, s.y + 534, 760, 380, 1.5)) + DARK * (0.35 + 0.65 * Math.min(1, total)) * s.k / total;
            const side = s.other ? 0.75 * smooth(s.x - 420, s.x + 320, X) * (1 - smooth(60, 640, Y)) : 0, t = glow(level);
            for (let q = 0; q < 3; q++) g[j + q] += level * (shade(s.main, t, q) * s.main.gain * (1 - side) + (side ? shade(s.other, t, q) * s.other.gain * side : 0));
          }
        }
      }
      return g;
    }

    // the grid enlarged to w x h: B-splines, so that no corner or edge of a cell shows, and noise of one step
    let noise = null;
    function develop(grid, w, h) {
      const out = new Uint8ClampedArray(w * h * 4), line = new Float32Array((GW + 4) * 3), tone = new Float32Array(grid.length);
      for (let i = 0; i < grid.length; i++) tone[i] = Math.pow(Math.max(0, grid[i]), 1 / 2.2) * 255;
      if (!noise) { noise = new Float32Array(65536); for (let i = 0; i < noise.length; i++) noise[i] = (Math.random() + Math.random() - 1) * 0.9; }
      const spline = t => { const u = 1 - t; return [u * u * u / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6, t * t * t / 6]; };
      const first = new Int32Array(w), weight = new Float32Array(w * 4);
      for (let x = 0; x < w; x++) { const g = (x + 0.5) / w * GW - 0.5, b = Math.floor(g); first[x] = (b + 1) * 3; weight.set(spline(g - b), x * 4); }
      for (let y = 0, p = 0; y < h; y++) {
        const g = (y + 0.5) / h * GH - 0.5, b = Math.floor(g), k = spline(g - b), r = [-1, 0, 1, 2].map(d => clamp(b + d, 0, GH - 1) * GW * 3);
        for (let x = 0; x < GW + 4; x++) {       // one row of the grid with repeated columns: two at the left, two at the right
          const c = clamp(x - 2, 0, GW - 1) * 3;
          for (let q = 0; q < 3; q++) line[x * 3 + q] = tone[r[0] + c + q] * k[0] + tone[r[1] + c + q] * k[1] + tone[r[2] + c + q] * k[2] + tone[r[3] + c + q] * k[3];
        }
        let n = Math.random() * 65536 | 0;
        for (let x = 0; x < w; x++, p += 4) {
          const f = first[x], a = weight[x * 4], c = weight[x * 4 + 1], d = weight[x * 4 + 2], e = weight[x * 4 + 3], z = noise[n = (n + 1) & 65535];
          out[p] = line[f] * a + line[f + 3] * c + line[f + 6] * d + line[f + 9] * e + z;
          out[p + 1] = line[f + 1] * a + line[f + 4] * c + line[f + 7] * d + line[f + 10] * e + z;
          out[p + 2] = line[f + 2] * a + line[f + 5] * c + line[f + 8] * d + line[f + 11] * e + z;
          out[p + 3] = 255;
        }
      }
      free(line, tone, first, weight);
      return out;
    }

    /* ---- lettering of a title ---- */
    function logoSize(w, h, max) {               // letterings come in every shape: give them the same area, within the limits
      const k = Math.min(Math.sqrt(max.area / (w * h)), max.w / w, max.h / h, 2);
      return { w: w * k, h: h * k };
    }
    // The part of a picture that is written on, how light it is (0..1) and how much of it is light.
    // null: nothing is written on it, or it is a full picture.
    function inkOf(data, w, h) {
      let x0 = w, y0 = h, x1 = -1, y1 = -1, ink = 0, sum = 0, bright = 0;
      for (let y = 0, i = 3; y < h; y++) {
        for (let x = 0; x < w; x++, i += 4) {
          if (data[i] < 60) continue;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          const l = (0.2126 * data[i - 3] + 0.7152 * data[i - 2] + 0.0722 * data[i - 1]) / 255;
          ink++; sum += l;
          if (l > 0.5) bright++;
        }
      }
      return x1 < 0 || ink > w * h * 0.94 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, light: sum / ink, share: bright / ink };
    }
    // drawn without its empty border; dark letters in white, dull ones a little lighter
    async function lettering(blob, max, px) {
      const bmp = await createImageBitmap(blob), k = Math.min(1, 480 / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      const small = canvas(w, h), x = pen(small);
      x.drawImage(bmp, 0, 0, w, h);
      const { data } = x.getImageData(0, 0, w, h), ink = inkOf(data, w, h);
      free(small, data);
      if (!ink || (ink.light < 0.3 && ink.share > 0.04)) { bmp.close(); return null; }             // dark with light parts: cannot be made readable
      const size = logoSize(ink.w / k, ink.h / k, max), c = canvas(Math.ceil(size.w * px), Math.ceil(size.h * px)), y = pen(c);
      y.imageSmoothingQuality = 'high';
      y.drawImage(bmp, ink.x / k, ink.y / k, ink.w / k, ink.h / k, 0, 0, c.width, c.height);
      bmp.close();
      if (ink.light < 0.62) {
        y.globalCompositeOperation = ink.light < 0.3 ? 'source-in' : 'source-atop';
        y.fillStyle = ink.light < 0.3 ? '#fff' : 'rgba(255,255,255,' + (0.62 - ink.light).toFixed(2) + ')';
        y.fillRect(0, 0, c.width, c.height);
      }
      return { bitmap: await bitmapOf(c), w: size.w, h: size.h };
    }

    /* ---- an icon, larger than its file ---- */
    // Icons are flat artwork: simply enlarged, their edges get soft. Here every pixel lies between the darkest and the
    // brightest colour close to it, and is pushed towards one of the two: edges stay narrow, slow changes stay slow.
    function enlarge(data, w, h, W, H) {         // RGBA in and out
      const src = new Float32Array(w * h * 4), k = Math.max(W / w, H / h), steep = 1 + Math.max(0, k - 1) * 1.35;
      for (let i = 0; i < src.length; i += 4) { const a = data[i + 3] / 255; for (let q = 0; q < 3; q++) src[i + q] = data[i + q] * a; src[i + 3] = data[i + 3]; }
      const close = pick => {                    // the smallest or largest value among a pixel and those around it
        const one = new Float32Array(src.length), both = new Float32Array(src.length);
        for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w * 4; x++, i++) one[i] = pick(src[i], src[x > 3 ? i - 4 : i], src[x < w * 4 - 4 ? i + 4 : i]);
        for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w * 4; x++, i++) both[i] = pick(one[i], one[y ? i - w * 4 : i], one[y < h - 1 ? i + w * 4 : i]);
        free(one);
        return both;
      };
      const cubic = t => [-0.5 * t + t * t - 0.5 * t * t * t, 1 - 2.5 * t * t + 1.5 * t * t * t, 0.5 * t + 2 * t * t - 1.5 * t * t * t, -0.5 * t * t + 0.5 * t * t * t], linear = t => [0, 1 - t, t, 0];
      const taps = (len, LEN, kernel) => Array.from({ length: LEN }, (_, i) => { const g = (i + 0.5) / LEN * len - 0.5, b = Math.floor(g); return { at: [-1, 0, 1, 2].map(d => clamp(b + d, 0, len - 1)), k: kernel(g - b) }; });
      const scale = (from, kernel) => {
        const wide = new Float32Array(W * h * 4), out = new Float32Array(W * H * 4), tx = taps(w, W, kernel), ty = taps(h, H, kernel);
        for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < W; x++) {
          const { at: [a, b, c, d], k: [ka, kb, kc, kd] } = tx[x], r = y * w;
          for (let q = 0; q < 4; q++) wide[o++] = from[(r + a) * 4 + q] * ka + from[(r + b) * 4 + q] * kb + from[(r + c) * 4 + q] * kc + from[(r + d) * 4 + q] * kd;
        }
        for (let y = 0, o = 0; y < H; y++) {
          const { at, k: [ka, kb, kc, kd] } = ty[y], [a, b, c, d] = at.map(r => r * W * 4);
          for (let x = 0; x < W * 4; x++) out[o++] = wide[a + x] * ka + wide[b + x] * kb + wide[c + x] * kc + wide[d + x] * kd;
        }
        free(from, wide);
        return out;
      };
      const low = scale(close(Math.min), linear), high = scale(close(Math.max), linear), up = scale(src, cubic), out = new Uint8ClampedArray(W * H * 4);
      const value = i => { const span = high[i] - low[i]; if (span < 1) return up[i]; const t = clamp((clamp((up[i] - low[i]) / span, 0, 1) - 0.5) * steep + 0.5, 0, 1); return low[i] + span * t * t * (3 - 2 * t); };
      for (let i = 0; i < out.length; i += 4) {
        const a = value(i + 3);
        if (a < 1) continue;
        for (let q = 0; q < 3; q++) out[i + q] = value(i + q) * 255 / a;
        out[i + 3] = a;
      }
      free(low, high, up);
      return out;
    }

    /* ---- the logo of an icon without its ground ---- */
    // px: the icon as w x h RGBA, standing on one colour. Every pixel is a mixture of logo and ground: how much of it is
    // logo shows against the strongest colour close by, and what is left without the ground is its colour.
    // Returns { w, h, data }, cropped. null: no single ground, nothing on it, or too dark for a dark page.
    function logoOf(px, w, h) {
      const NEAR = 3, edge = [[], [], []];
      const side = i => { if (px[i + 3] > 200) for (let k = 0; k < 3; k++) edge[k].push(px[i + k]); };
      for (let x = 0; x < w; x++) { side(x * 4); side(((h - 1) * w + x) * 4); }
      for (let y = 0; y < h; y++) { side(y * w * 4); side((y * w + w - 1) * 4); }
      const count = edge[0].length;
      if (count < (w + h) * 1.6) return null;
      const ground = edge.map(l => l.slice().sort((a, b) => a - b)[count >> 1]);
      let same = 0;
      for (let i = 0; i < count; i++) if (ground.every((c, k) => Math.abs(edge[k][i] - c) < 20)) same++;
      if (same < count * 0.94) return null;

      const away = new Uint8Array(w * h);          // how far a pixel is from the ground
      for (let i = 0; i < away.length; i++) away[i] = Math.max(Math.abs(px[i * 4] - ground[0]), Math.abs(px[i * 4 + 1] - ground[1]), Math.abs(px[i * 4 + 2] - ground[2]));
      const most = (from, step, len, lines, next) => {        // the largest value close by, along one direction
        const to = new Uint8Array(from.length);
        for (let l = 0; l < lines; l++) for (let i = 0; i < len; i++) {
          let m = 0;
          for (let k = Math.max(0, i - NEAR); k <= Math.min(len - 1, i + NEAR); k++) m = Math.max(m, from[l * next + k * step]);
          to[l * next + i * step] = m;
        }
        return to;
      };
      const strong = most(most(away, 1, w, h, w), w, h, w, 1), out = new Uint8ClampedArray(w * h * 4);
      let x0 = w, y0 = h, x1 = -1, y1 = -1, ink = 0, dark = 0;
      for (let y = 0, i = 0; y < h; y++) {
        for (let x = 0; x < w; x++, i++) {
          const a = clamp((away[i] - 6) / (Math.max(60, strong[i]) * 0.94 - 6), 0, 1);
          if (a < 0.02) continue;
          const c = ground.map((g, k) => clamp((px[i * 4 + k] - (1 - a) * g) / a, 0, 255));
          out.set([c[0], c[1], c[2], a * 255], i * 4);
          if (a < 0.3) continue;
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
          ink += a;
          if (Math.max(...c) < 110) dark += a;
        }
      }
      if (x1 < 0 || dark > ink * 0.1) return null;
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1, data = new Uint8ClampedArray(cw * ch * 4);
      for (let y = 0; y < ch; y++) data.set(out.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + cw) * 4), y * cw * 4);
      free(away, strong, out);
      return { w: cw, h: ch, data };
    }

    // the whole icon in a square, as large as it fits. room: {w, h, area}: only its logo, as lettering of that size
    async function iconAt(blob, size, room, px) {
      const bmp = await createImageBitmap(blob), plain = canvas(bmp.width, bmp.height), x = pen(plain);
      x.drawImage(bmp, 0, 0);
      const all = { w: bmp.width, h: bmp.height, data: x.getImageData(0, 0, bmp.width, bmp.height).data }, from = room ? logoOf(all.data, all.w, all.h) : all;
      bmp.close();
      free(plain);
      if (!from) return { page: null };
      const full = size / Math.max(from.w, from.h), to = room ? logoSize(from.w, from.h, room) : { w: from.w * full, h: from.h * full }, w = Math.round(to.w * px), h = Math.round(to.h * px);
      const c = room ? canvas(w, h) : canvas(size * px, size * px), y = pen(c), left = (c.width - w) >> 1, top = (c.height - h) >> 1;
      if (w > from.w * 1.05) y.putImageData(new ImageData(enlarge(from.data, from.w, from.h, w, h), w, h), left, top);
      else {
        const s = canvas(from.w, from.h);
        pen(s).putImageData(new ImageData(from.data, from.w, from.h), 0, 0);
        y.imageSmoothingQuality = 'high';
        y.drawImage(s, left, top, w, h);
        free(s);
      }
      free(all.data, from.data);
      const bitmap = await bitmapOf(c);
      return room ? { page: null, letters: { bitmap, w: to.w, h: to.h } } : { page: bitmap };
    }

    /* ---- one page ---- */
    function smallOf(bmp) {
      const c = canvas(SMALL.w, SMALL.h), x = pen(c);
      x.imageSmoothingQuality = 'high';
      x.drawImage(bmp, 0, 0, SMALL.w, SMALL.h);
      const { data } = x.getImageData(0, 0, SMALL.w, SMALL.h);
      free(c);
      return data;
    }

    function lightOf(grid) {                     // half the size of a page is enough: there is no edge in it
      const light = develop(grid, W / 2, H / 2);
      free(grid);
      return light;
    }
    function lightPage(grid) {
      const light = lightOf(grid), page = handOver(W / 2, H / 2, true, (strip, y, n) => strip.set(light.subarray(y * W * 2, (y + n) * W * 2)));
      free(light);
      return page;
    }

    function shotOf(bmp, at, px) {               // the picture in the size it has on the page, down to its lower edge
      const left = Math.max(0, Math.floor(at.x)), c = canvas(Math.round(W * px) - Math.round(left * px), Math.round((at.y + at.h) * px)), y = pen(c);
      y.imageSmoothingQuality = 'high';
      y.scale(px, px);
      y.drawImage(bmp, at.x - left, at.y, at.w, at.h);
      if (at.y > 0) {                            // it starts lower: its upper part goes on as in a mirror, behind the top bar
        const part = Math.min(bmp.height, Math.ceil(at.y / at.h * bmp.height));
        y.scale(1, -1);
        y.drawImage(bmp, 0, 0, bmp.width, part, at.x - left, -at.y, at.w, part * at.h / bmp.height);
      }
      return c;
    }

    // job: { px, picture, focus, logo, letters: {w, h, area} } a film or a photo
    //      { px, cover, at: {x, y, w, h}, radius }             a song: the light of its cover, and the cover itself
    //      { px, sources }                                     an icon, lamps
    //      { px, icon, size }                                  not a page: the icon of an app, enlarged
    //      { px, icon, letters: {w, h, area} }                 only its logo; no letters come back if it has none
    async function paint(job) {
      if (job.icon) return iconAt(job.icon, job.size, job.letters, job.px);
      if (job.sources) return { page: await lightPage(colourLight(job.sources)), dialog: dialog(job.sources[0].rgb) };
      const bmp = await createImageBitmap(job.picture || job.cover), small = smallOf(bmp), main = roomColour(small), ground = dialog(main, main.vivid);
      if (job.cover) {
        const c = canvas(job.at.w * job.px, job.at.h * job.px), side = Math.min(bmp.width, bmp.height), y = pen(c, true);
        y.imageSmoothingQuality = 'high';
        y.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, c.width, c.height);
        bmp.close();
        return { page: await lightPage(pictureLight(small, job.at, 'object')), cover: await bitmapOf(c, true), dialog: ground };
      }
      const at = place(bmp.width, bmp.height, job.focus), shot = shotOf(bmp, at, job.px), x = shot.getContext('2d'), light = lightOf(pictureLight(small, at, 'scene'));
      bmp.close();
      const page = await handOver(Math.round(W * job.px), Math.round(H * job.px), true, filmRows(light, at, job.px, (y, n) => x.getImageData(0, y, shot.width, n).data));
      free(shot, light);
      return { page, letters: job.logo ? await lettering(job.logo, job.letters, job.px).catch(() => null) : null, dialog: ground };
    }

    return { GW, GH, SMALL, place, opacityAt, filmRows, seen, shades, dialog, roomColour, pictureLight, colourLight, develop, logoSize, inkOf, enlarge, logoOf, paint };
  }

  /* ---------- finished pages, the ones used last ---------- */
  // Small things, a logo or an icon, stay for good: there are only as many as there are apps.
  function createShelf(limit, drop) {            // limit: bytes; pages: { size }
    const pages = new Map();
    let kept = null;
    const out = key => { const p = pages.get(key); pages.delete(key); drop(p); };
    return {
      get(key) { const p = pages.get(key); if (p) { pages.delete(key); pages.set(key, p); } return p || null; },
      has: key => pages.has(key),
      put(key, page) {
        if (pages.has(key)) out(key);
        pages.set(key, page);
        let used = 0;
        for (const p of pages.values()) used += p.size;
        for (const k of [...pages.keys()]) { if (used <= limit) break; const { size } = pages.get(k); if (k !== kept && k !== key && size > limit / 100) { used -= size; out(k); } }
      },
      keep(key) { kept = key; },                 // on screen
      clear() { for (const k of [...pages.keys()]) if (k !== kept) out(k); }
    };
  }

  /* ---------- one job at a time ---------- */
  // want(): somebody waits for it. Only the latest wish counts, an overtaken one is answered with undefined. null: it
  // cannot be had. prepare(): what may be needed next, painted while nobody waits; replaces the list given before.
  function createQueue(run) {
    let current = null, waiting = null, later = [];
    async function work() {
      while (waiting || later.length) {
        const wish = waiting || { job: later.shift(), answer: [] };
        waiting = null;
        current = wish;
        let made = null;
        try { made = await run(wish.job); } catch (e) { /* cannot be had */ }
        for (const answer of wish.answer) answer(made === undefined ? null : made);
        await null;                              // whoever waited gets its turn before the next one starts
      }
      current = null;
    }
    const start = () => { if (!current) work(); };
    return {
      want(job) {
        return new Promise(resolve => {
          if (waiting) { for (const answer of waiting.answer) answer(undefined); waiting = null; }
          if (current && current.job.key === job.key) { current.answer.push(resolve); return; }
          waiting = { job, answer: [resolve] };
          start();
        });
      },
      prepare(jobs) { later = jobs.slice(); start(); },
      get busy() { return !!current; }
    };
  }

  /* ---------- the page's side ---------- */
  // a file as a blob; null if it cannot be had. fetch() does not read file:// URLs, XMLHttpRequest does.
  function load(url, ms) {
    if (/^(https?|data|blob):/.test(url)) {
      const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), ms || 8000);
      return fetch(url, { signal: ctrl.signal }).then(r => (r.ok ? r.blob() : null)).then(b => (b && b.size ? b : null)).catch(() => null).finally(() => clearTimeout(timer));
    }
    return new Promise(resolve => {
      const xhr = new XMLHttpRequest();
      xhr.responseType = 'blob';
      xhr.onload = () => resolve(xhr.response && xhr.response.size ? xhr.response : null);
      xhr.onerror = () => resolve(null);
      xhr.open('GET', url);
      xhr.send();
    });
  }

  // A new page comes up over the old one and glides into its place. Two pages on top of each other are the most the
  // graphics chip ever has to draw, so it covers the old one before it has arrived, and nothing goes on moving by
  // less than a pixel.
  const FADE = { duration: 340, easing: 'cubic-bezier(.3, .6, .4, 1)' }, GLIDE = { duration: 420, easing: 'cubic-bezier(.3, .6, .4, 1)' };
  const DRIFT = 26, SWELL = 1.03;                // px the new page glides while it fades in, from where the focus went. It starts larger by enough to cover the screen all the way
  const MEMORY = 50e6;                           // finished pages kept ready: 6 pictures (the one on screen, its four neighbours, its next title) or 24 plain lights, at one pixel per CSS pixel

  const IDLE = 20000;                            // ms without a job, then the painter goes

  // host: the element behind everything. px: pixels per CSS pixel.
  function createStage(host, px) {
    // The painter works beside the page, in a worker. It goes when an app comes to the front, or when there was nothing to
    // paint for a while, and with it all it was painting with. The next job calls a new one.
    let worker = null, able = true, leaving = false, idle = 0, script = '', painter = null, sent = 0, silent = 0;
    const open = new Map();                      // number of a job in the worker -> { resolve, reject, timer }
    function answer(id, made, error) {
      const job = open.get(id);
      if (!job) return;
      open.delete(id);
      clearTimeout(job.timer);
      if (error) job.reject(error); else job.resolve(made);
      if (leaving) leave(); else if (!open.size) idle = setTimeout(leave, IDLE);
    }
    function hire() {
      try {
        script = script || URL.createObjectURL(new Blob(['const painter = (' + createPainter + ')();' +
          'onmessage = async e => { const { id, job } = e.data; try { const t = performance.now(), made = await painter.paint(job); made.ms = Math.round(performance.now() - t);' +
          ' postMessage({ id, made }, [made.page, made.cover, made.letters && made.letters.bitmap].filter(Boolean)); } catch (err) { postMessage({ id, error: String(err) }); } };'], { type: 'text/javascript' }));
        const hired = worker = new Worker(script);
        hired.onerror = () => { if (worker === hired) dismiss(false); };                    // it could not start
        hired.onmessage = e => { silent = 0; answer(e.data.id, e.data.made, e.data.error && new Error(e.data.error)); };
      } catch (e) { able = false; }
    }
    function leave() {
      leaving = open.size > 0;                   // it finishes first
      if (leaving || !worker) return;
      worker.terminate();
      worker = null;
    }
    // The worker does not answer. The TV may have stopped the whole page while an app was in front: then the time was up
    // before the worker had any. So a new one gets the jobs. Three in a row, or one that cannot start: from now on the
    // page paints by itself.
    const GONE = new Error('no worker');
    function dismiss(again) {
      worker.terminate();
      worker = null;
      able = again && ++silent < 3;
      for (const id of [...open.keys()]) answer(id, null, GONE);
    }
    hire();

    async function paint(job) {
      leaving = false;
      clearTimeout(idle);
      while (able) {
        if (!worker) hire();
        const asked = worker;
        if (!asked) break;
        try {
          return await new Promise((resolve, reject) => {
            const id = ++sent;
            open.set(id, { resolve, reject, timer: setTimeout(() => dismiss(true), 6000) });
            asked.postMessage({ id, job });
          });
        } catch (e) { if (e !== GONE) throw e; }             // else the picture itself is the trouble
      }
      painter = painter || createPainter();
      return painter.paint(job);
    }

    function canvasOf(bitmap, cls, opaque) {
      const c = document.createElement('canvas');
      c.className = cls;
      c.width = bitmap.width;
      c.height = bitmap.height;
      c.getContext('bitmaprenderer', { alpha: !opaque }).transferFromImageBitmap(bitmap);
      return c;
    }
    // A page that is not kept keeps its place on the graphics chip until somebody clears up some time. A blank canvas gives
    // it back at once, but not one that was on screen: it has to go there once more, blank, behind the others. While the
    // cards move this waits for the next page, because each change here makes the browser go through all their layers.
    let blank = [], resting = false;
    function free(page) {
      for (const c of [page.canvas, page.cover, page.letters]) {
        if (!c || c.isConnected) continue;
        c.width = c.height = 1;
        c.getContext('bitmaprenderer').transferFromImageBitmap(null);
        if (c === page.canvas && page.seen) blank.push(c);
      }
      if (resting) wipe();
    }
    function wipe() {
      const gone = blank;
      if (!gone.length) return;
      blank = [];
      host.prepend(...gone);
      setTimeout(() => { for (const c of gone) c.remove(); }, 500);
    }

    const shelf = createShelf(MEMORY * px * px, free);
    // job: { key, picture | cover | sources | icon, ... }, pictures as URLs
    async function make(job) {
      const old = shelf.get(job.key);
      if (old) return old;
      const [picture, cover, icon, logo] = await Promise.all([job.picture, job.cover, job.icon, job.logo].map(url => (url ? load(url) : null)));
      if ((job.picture && !picture) || (job.cover && !cover) || (job.icon && !icon)) return null;
      const made = await paint(Object.assign({}, job, { px, picture, cover, icon, logo }));
      const page = { key: job.key, canvas: made.page && canvasOf(made.page, icon ? 'page-icon' : 'page-light', !icon), cover: made.cover ? canvasOf(made.cover, 'page-cover', true) : null, letters: null, dialog: made.dialog ? 'rgb(' + made.dialog.join(',') + ')' : '' };
      if (made.letters) { page.letters = canvasOf(made.letters.bitmap, 'page-letters', false); page.letters.style.width = made.letters.w.toFixed(1) + 'px'; page.letters.style.height = made.letters.h.toFixed(1) + 'px'; }
      page.size = [page.canvas, page.cover, page.letters].reduce((sum, c) => sum + (c ? c.width * c.height * 4 : 0), 0);
      api.times = { key: job.key, ms: made.ms || 0, worker: able };
      if (!job.passing) shelf.put(job.key, page);
      return page;
    }
    // A light needs no file: it does not wait behind a picture that is still on its way. An icon belongs to a light:
    // both are wanted at the same time.
    const pictures = createQueue(make), lights = createQueue(make), icons = createQueue(make), queueOf = job => (job.icon ? icons : job.sources ? lights : pictures);

    let shown = null, under = null, moves = [];
    function alone() {                           // the new page covers everything
      for (const c of [...host.children]) if (!shown || c !== shown.canvas) c.remove();
      if (under && !shelf.has(under.key)) free(under);
      under = null;
    }
    function settle() {                          // end of a change: one page is left, in its place
      for (const m of moves) { m.onfinish = null; m.cancel(); }
      moves = [];
      alone();
    }
    const api = {
      times: null,                               // of the page painted last
      lite: false,                               // no movement
      get shown() { return shown ? shown.key : ''; },
      ready: key => shelf.get(key),
      page(job) { const p = shelf.get(job.key); return p ? Promise.resolve(p) : queueOf(job).want(job); },
      prepare(jobs) {                            // none: a key was pressed, the cards move
        const open = jobs.filter(j => j && !shelf.get(j.key));             // get, not has: a page that is needed again must not be the next to go
        resting = jobs.length > 0;
        for (const q of [pictures, lights, icons]) q.prepare(open.filter(j => queueOf(j) === q));
      },
      // heading: the direction the focus went, 'stay' for a change in the same place ('' : replaced at once)
      show(page, heading) {
        if (!page || (shown && shown.canvas === page.canvas)) return;
        settle();
        const still = !shown || !heading || api.lite;                     // simply there
        under = shown;
        shown = page;
        page.seen = true;
        shelf.keep(page.key);
        host.appendChild(page.canvas);
        if (still) settle();
        wipe();
        if (still) return;
        const [dx, dy] = { left: [-DRIFT, 0], right: [DRIFT, 0], up: [0, -DRIFT / 2], down: [0, DRIFT / 2], stay: [0, 0] }[heading];
        const fade = page.canvas.animate([{ opacity: 0 }, { opacity: 1 }], FADE);
        const glide = page.canvas.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + (heading === 'stay' ? 1 : SWELL) + ')' }, { transform: 'none' }], GLIDE);
        fade.onfinish = alone;
        glide.onfinish = settle;
        moves = [fade, glide];
      },
      hurry() { for (const m of moves) m.updatePlaybackRate(5); },      // a key while fading: cards and a large fade must not run together
      clear() { settle(); api.prepare([]); shelf.clear(); wipe(); leave(); }               // an app is in front: keep only what is on screen
    };
    return api;
  }

  // How long the focus has to rest before its page is painted: soon after a single step. In a quick walk longer than its
  // keys are apart, or each of them would paint a page that nobody gets to see. late: then it is needed anyway.
  function createPatience(soon, late) {
    let last = -Infinity;
    return now => {
      const gap = now - last;
      last = now;
      return gap < late ? Math.min(late, Math.max(soon, gap * 1.5)) : soon;
    };
  }

  const Stage = { createStage, createShelf, createQueue, createPainter, createPatience };
  if (typeof module === 'object') { Stage.painter = createPainter(); module.exports = Stage; } else root.Stage = Stage;
})(typeof window === 'object' ? window : globalThis);
