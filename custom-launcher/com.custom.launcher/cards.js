/* The card rows: the chosen app is folded out into a wide picture, the others stand beside it, narrow.
 *
 * Every card is a door. Its picture lies still on the track, as wide as an open card; what moves is where the card
 * begins. One step to the right moves a single edge: the next card slides to the left over the picture that was open
 * and uncovers its own. So a key press moves a handful of finished layers. Nothing is painted, measured or laid out,
 * and no picture is scaled while it moves.
 *
 *   card       stands at its edge, cuts its content off there
 *     box      moved back by the same amount: what is inside stands still on the track
 *       pic    the picture (a canvas, finished with round corners: pictures.js) or the plain plate
 *       face   the narrow card: the app's colour and icon; fades away when the card opens
 *     seam     the black gap before the edge and the round corners on both sides of it; only there while it moves
 *
 * All edges follow the same damped spring and keep their speed when the target changes. That makes a held key run
 * smoothly, and no edge can ever overtake the next one (tests/test_launcher_cards.js).
 */
(root => {
  'use strict';

  /* ---------- motion ---------- */
  const OMEGA = 17;               // 1/s, how tight the spring is: 95 % of the way after 280 ms
  const MS = 600;                 // by then less than half a pixel is left
  const POINTS = 30;

  // where a motion { from, to, v } is after `ms` and how fast it is (px/s): a critically damped spring
  function motion(m, ms) {
    if (ms >= MS) return { x: m.to, v: 0 };
    const t = Math.max(0, ms) / 1000, a = m.from - m.to, b = m.v + OMEGA * a, e = Math.exp(-OMEGA * t);
    return { x: m.to + (a + b * t) * e, v: (b - OMEGA * (a + b * t)) * e };
  }

  // the same curve for the browser, so that it runs on the graphics thread
  let fromRest = '';
  function easing(m) {
    if (!m.v && fromRest) return fromRest;
    const p = [];
    for (let i = 0; i < POINTS; i++) p.push(Number(((motion(m, MS * i / POINTS).x - m.from) / (m.to - m.from)).toFixed(5)));
    const curve = 'linear(' + p.join(', ') + ', 1)';
    if (!m.v) fromRest = curve;
    return curve;
  }

  /* ---------- where everything stands ---------- */
  // d: { w: narrow, W: open, gap, side: margin of the screen, view: its width }. Positions count from the first card.
  function geometry(d) {
    const step = d.w + d.gap, grow = d.W - d.w;
    const shift = (k, open) => (open != null && k > open ? grow : 0);
    const left = (k, open) => k * step + shift(k, open);
    const length = (n, open) => (n ? n * step - d.gap + (open != null ? grow : 0) : 0);
    const clamp = (x, n, open) => Math.max(0, Math.min(length(n, open) + 2 * d.side - d.view, x));
    return {
      step, shift, left, length,
      // how far the row is moved: the open card stays at the left margin until the end of the row is reached
      offset: (n, open, now) => clamp(open == null ? now : open * step, n, open),
      // under the pointer nothing moves, unless the card is cut off
      reveal(n, open, k, now) {
        const x = d.side + left(k, open) - now, over = x + (k === open ? d.W : d.w) - d.view;
        return clamp(x < 0 ? now + x - d.side : over > 0 ? now + over + d.side : now, n, open);
      }
    };
  }

  /* ---------- one moving number ---------- */
  const tx = x => 'translate3d(' + Math.round(x * 100) / 100 + 'px, 0, 0)';

  // outs: [element, x => transform], all of them show the same number
  function mover(x, outs) {
    let m = { from: x, to: x, v: 0 }, running = [];
    const now = () => (running.length ? motion(m, Number(running[0].currentTime) || 0) : { x: m.to, v: 0 });
    const settleOn = (to, els) => { for (const [el, css] of els) el.style.transform = css(to); };
    const stop = () => { for (const a of running) a.cancel(); running = []; };
    return {
      now,
      get to() { return m.to; },
      get busy() { return running.length > 0 && (Number(running[0].currentTime) || 0) < MS; },
      jump(to, els) { stop(); outs = els || outs; m = { from: to, to, v: 0 }; settleOn(to, outs); },
      // start: where it is now, if that is not where the last motion says
      go(to, els, start) {
        const at = now(), old = running;
        outs = els || outs;
        m = { from: start == null ? at.x : start, to, v: at.v };
        settleOn(to, outs);
        running = [];
        if (Math.abs(to - m.from) > 0.4 || Math.abs(m.v) > 40) {
          if (m.from === to) m.from += 0.01;
          const how = { duration: MS, easing: easing(m) };
          running = outs.map(([el, css]) => el.animate([{ transform: css(m.from) }, { transform: css(to) }], how));
        }
        for (const a of old) a.cancel();
      }
    };
  }

  function div(cls, parent) {
    const el = document.createElement('div');
    el.className = cls;
    if (parent) parent.appendChild(el);
    return el;
  }

  /* ---------- the focus ring ---------- */
  // Two caps and two lines, so that it can grow with a card that opens without its corners being stretched.
  function createRing(host, h, radius) {
    const GAP = 5, LINE = 4, PAD = GAP + LINE, CAP = radius + PAD + 2, FROM = CAP - PAD - 1;
    const el = div('ring', host);
    const part = (cls, css) => { const p = div(cls, el); Object.assign(p.style, css); return p; };
    const cap = { top: -PAD + 'px', height: h + 2 * PAD + 'px', width: CAP + 'px', left: -PAD + 'px' }, r = radius + PAD + 'px';
    part('ring-cap', Object.assign({}, cap, { borderRight: '0', borderRadius: r + ' 0 0 ' + r }));
    const right = part('ring-cap', Object.assign({}, cap, { borderLeft: '0', borderRadius: '0 ' + r + ' ' + r + ' 0' }));
    const line = top => part('ring-line', { left: FROM + 'px', top: top + 'px' });
    const lines = [line(-PAD), line(h + GAP)];
    const long = s => 'scaleX(' + Math.max(0, (s - 2 * FROM) / 100).toFixed(4) + ')';
    const x = mover(0, [[el, tx]]);
    const size = mover(100, [[right, s => tx(s + 2 * PAD - CAP)], [lines[0], long], [lines[1], long]]);
    let on = false;
    return {
      // from: { x, w } where it starts if it was not there before
      show(to, from) {
        if (!on) { x.jump(from ? from.x : to.x); size.jump(from ? from.w : to.w); }
        on = true;
        el.classList.add('on');
        if (x.to !== to.x) x.go(to.x);
        if (size.to !== to.w) size.go(to.w);
      },
      jump(to) { x.jump(to.x); size.jump(to.w); on = true; el.classList.add('on'); },
      hide() { on = false; el.classList.remove('on'); },
      get on() { return on; }
    };
  }

  function nudge(el, dir) {                   // the end of a row: a small push in the pressed direction
    const by = { left: '-10px 0', right: '10px 0', up: '0 -10px', down: '0 10px' }[dir];
    el.animate([{ translate: '0 0' }, { translate: by }, { translate: '0 0' }], { duration: 260, easing: 'ease' });
  }

  /* ---------- a row of cards ---------- */
  // host: an element of height d.h. d: see geometry(), and { h, radius }. dress(card): fills a new card.
  function createRow(host, d, dress) {
    const g = geometry(d);
    const track = div('track', host), ring = createRing(host, d.h, d.radius);
    const offset = mover(0, [[track, x => tx(-x)]]);
    let cards = [], open = null, pointed = null, timer = 0;

    function make(key, cls) {
      const el = div('card ' + cls, null), clip = div('clip', el), box = div('box', clip);
      const c = { key, el, box, pic: div('pic', box), face: div('face', box), logo: null, caption: div('caption', null), base: 0, faceAt: 0, tied: false };
      c.logo = div('logo', c.face);
      div('seam', el);
      c.edge = mover(0, [[el, x => tx(c.base + x)]]);
      c.glide = mover(0, [[c.logo, x => (x ? tx(x) : 'none')]]);      // a layer of its own only where it has to move
      c.under = mover(0, [[c.caption, tx]]);
      return c;
    }
    const end = make('', 'end');             // black, behind the last card: that one opens and closes like any other
    track.appendChild(end.el);

    const edgeOnly = c => [[c.el, x => tx(c.base + x)]];
    const edgeAndBox = c => [[c.el, x => tx(c.base + x)], [c.box, x => tx(-x)]];     // the picture stands still while the edge moves
    function standFace(c, x) { c.faceAt = x; c.face.style.transform = tx(x); }
    function stand(c, x) { c.box.style.transform = tx(-x); standFace(c, x); }        // a narrow card shows its face at its edge

    function slide(c, to) {
      c.el.classList.add('moving');
      c.edge.go(to, c.tied ? edgeAndBox(c) : edgeOnly(c));
    }

    function unfold(c, to) {
      const loose = !c.tied;
      if (loose) stand(c, c.edge.now().x);
      c.tied = true;
      c.el.classList.add('open', 'lit');
      if (to !== c.edge.to || (loose && c.edge.busy)) slide(c, to);
      c.glide.go(c.el.classList.contains('plain') ? (d.W - d.w) / 2 - c.faceAt : 0);  // without a picture the icon goes to the middle
    }

    function fold(c, to) {
      const was = c.faceAt;
      c.tied = true;
      c.el.classList.remove('open');
      standFace(c, to);
      if (c.el.classList.contains('plain')) c.glide.go(0, null, c.glide.now().x + was - to); else c.glide.jump(0);
      if (to !== c.edge.to) slide(c, to);
    }

    function carry(c, to) {                   // a narrow card makes room
      if (c.tied) { stand(c, c.edge.now().x); c.tied = false; }
      slide(c, to);
    }

    function settle() {                       // everything has come to rest: drop what only the motion needed
      timer = 0;
      for (const c of [...cards, end]) c.el.classList.remove('moving');
      cards.forEach((c, k) => { if (k !== open) { c.tied = false; c.el.classList.remove('lit'); } });
      if (api.onrest) api.onrest();
    }

    const at = k => ({ x: d.side + g.left(k, open) - offset.to, w: k === open ? d.W : d.w });
    function caption(k, glide) {              // the text under the open (or pointed at) card
      cards.forEach((c, i) => {
        const x = g.left(i, open);
        if (i === k && c.under.to !== x) c.under[glide ? 'go' : 'jump'](x);
        c.caption.classList.toggle('on', i === k);
      });
    }

    const api = {
      onrest: null,
      get keys() { return cards.map(c => c.key); },
      get cards() { return cards; },
      get open() { return open; },
      get moving() { return timer !== 0; },
      get offset() { return offset.to; },
      card: key => cards.find(c => c.key === key) || null,

      // Which cards there are and which one is open. animate: the ones that stay glide to their new places.
      set(keys, j, animate) {
        const old = new Map(cards.map(c => [c.key, c]));
        const next = keys.map(key => old.get(key) || make(key, 'plain plate'));
        for (const c of cards) if (!keys.includes(c.key)) { c.el.remove(); c.caption.remove(); }
        const fresh = next.filter(c => !old.has(c.key));
        const same = !animate && !fresh.length && next.length === cards.length && j === open && next.every((c, k) => c === cards[k]);
        cards = next;
        if (same) return;
        open = j;
        next.forEach((c, k) => {
          const from = c.base + c.edge.now().x;
          if (track.children[k] !== c.el) track.insertBefore(c.el, track.children[k] || null);
          if (!c.caption.parentNode) track.appendChild(c.caption);
          c.base = k * g.step;
          c.el.classList.toggle('open', k === j);
          const to = g.shift(k, j);
          if (animate && old.has(c.key)) { stand(c, 0); c.tied = false; c.el.classList.add('moving'); c.edge.go(to, edgeOnly(c), from - c.base); return; }
          c.tied = false;
          c.edge.jump(to, edgeOnly(c));
          stand(c, 0);
          c.glide.jump(k === j && c.el.classList.contains('plain') ? (d.W - d.w) / 2 : 0);
          c.el.classList.toggle('lit', k === j);
          c.el.classList.remove('moving');
        });
        track.insertBefore(end.el, track.children[next.length] || null);
        end.base = next.length * g.step;
        end.edge.jump(g.shift(next.length, j));
        const x = g.offset(next.length, j, offset.to);
        if (animate) { if (x !== offset.to) offset.go(x); clearTimeout(timer); timer = setTimeout(settle, MS + 40); } else offset.jump(x);
        if (ring.on && j != null) { if (animate) ring.show(at(j)); else ring.jump(at(j)); }
        for (const c of fresh) dress(c);
        caption(j, animate && j != null && old.has(keys[j]));
      },

      // Open card j (null: all of them narrow). ring: this row has the focus.
      go(j, withRing) {
        const was = open, from = j == null ? null : { x: d.side + g.left(j, was) - offset.to, w: j === was ? d.W : d.w };
        open = j;
        pointed = null;
        if (j !== was) {
          cards.forEach((c, k) => {
            const to = g.shift(k, j);
            if (k === j) unfold(c, to); else if (k === was) fold(c, to); else if (to !== c.edge.to) carry(c, to);
          });
          const last = g.shift(cards.length, j);
          if (last !== end.edge.to) { end.el.classList.add('moving'); end.edge.go(last); }
          clearTimeout(timer);
          timer = setTimeout(settle, MS + 40);
        }
        const x = g.offset(cards.length, j, offset.to);
        if (x !== offset.to) { offset.go(x); if (!timer) timer = setTimeout(settle, MS + 40); }
        if (withRing && j != null) ring.show(at(j), from); else ring.hide();
        caption(j);
      },

      // The pointer rests on card k: only the ring goes there. Opening it would push the cards along under the pointer.
      point(k) {
        const x = g.reveal(cards.length, open, k, offset.to);
        if (x !== offset.to) offset.go(x);
        pointed = k;
        ring.jump(at(k));
        caption(k === open || open == null ? k : open);
      },
      leave() { pointed = null; ring.hide(); if (open == null) caption(null); },
      home() { if (open == null && offset.to) offset.go(0); },   // a row without the focus goes back to its beginning

      at,                                      // where card k stands once everything rests: { x, w }
      get pointed() { return pointed; },
      arm(on) { host.classList.toggle('armed', on); },          // layers of its own for every card, before they are needed
      bump: dir => nudge(track, dir),

      // A finished picture for a card. It fades in over the old one if the card is open right now.
      paint(c, bitmap, fade) {
        const cv = document.createElement('canvas'), before = [...c.pic.children];
        cv.width = bitmap.width;
        cv.height = bitmap.height;
        cv.getContext('bitmaprenderer', { alpha: false }).transferFromImageBitmap(bitmap);      // black corners: nothing behind it has to be drawn
        c.pic.appendChild(cv);
        c.el.classList.remove('plain');
        const done = () => { for (const old of before) old.remove(); c.el.classList.remove('plate'); };
        if (fade && c.el.classList.contains('open')) cv.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: 'ease-in-out' }).onfinish = done; else done();
      },
      bare(c) {                                // no picture (any more): plain plate with the icon
        c.pic.textContent = '';
        c.el.classList.add('plain', 'plate');
        if (c.key === (cards[open] || {}).key) c.glide.jump((d.W - d.w) / 2 - c.faceAt);
      }
    };
    return api;
  }

  /* ---------- a row of tiles, all of one size: the ring glides from one to the next ---------- */
  // d: { w, h, gap, side, view, radius, still: this many tiles from the left the row starts to slide along }
  function createShelf(host, d) {
    const track = div('track', host), ring = createRing(host, d.h, d.radius);
    const offset = mover(0, [[track, x => tx(-x)]]), step = d.w + d.gap;
    let n = 0;
    const most = () => Math.max(0, n * step - d.gap + 2 * d.side - d.view);
    const at = k => ({ x: d.side + k * step - offset.to, w: d.w });
    return {
      track, at,
      count(count) { n = count; if (offset.to > most()) offset.jump(most()); },
      go(k, instant) {
        const x = Math.max(0, Math.min(most(), (k - d.still) * step));
        if (x !== offset.to) { if (instant) offset.jump(x); else offset.go(x); }
        if (instant) ring.jump(at(k)); else ring.show(at(k));
      },
      point(k) {                               // under the pointer only a tile that is cut off moves the row
        const x = d.side + k * step - offset.to;
        if (x < 0 || x + d.w > d.view) offset.go(Math.max(0, Math.min(most(), x < 0 ? offset.to + x - d.side : offset.to + x + d.w + d.side - d.view)));
        ring.jump(at(k));
      },
      home() { if (offset.to) offset.go(0); },
      leave() { ring.hide(); },
      arm() {},
      bump: dir => nudge(track, dir)
    };
  }

  const Cards = { MS, motion, easing, geometry, mover, createRow, createShelf, nudge, tx };
  if (typeof module === 'object') module.exports = Cards; else root.Cards = Cards;
})(typeof window === 'object' ? window : globalThis);
