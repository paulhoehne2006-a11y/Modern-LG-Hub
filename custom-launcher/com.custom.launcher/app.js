/* Custom home screen for LG webOS — com.custom.launcher
 *
 * Layout (1920x1080), on plain black:
 *   top bar     Gemini · sound output · weather · clock. A small panel below it shows the forecast.
 *   first row   last used and favourites. The chosen app is folded out to a large picture of what is on there right
 *               now, the others stand beside it, narrow (cards.js, pictures.js). Below it, what the title is about.
 *   Smart Home  one tile per lamp and room; a tile that is on is white and shows the colour of its lamp
 *   below       one row per app category, built like the first one, only smaller
 *   OK starts the app: its card grows to the whole screen. Holding OK opens the menu on the right.
 *
 * Data sources
 *   data/apps.json + data/icons/   written by launcherd.py (root helper; this app is sandboxed)
 *   data/usage.json                launch statistics ({id: {n: decayed count, t: last use}})
 *   luna eim/getAllInputStatus     live HDMI names + connection state (allowed for this app)
 *   http://127.0.0.1:8080          backend on the TV: titles and pictures, smart home (WiZ/Tapo), weather, Gemini
 *   localStorage "launcher.v3"     favourites, hidden apps, main room
 */
(() => {
  'use strict';

  document.body.classList.add('booting');

  const APP_ID = 'com.custom.launcher';
  const LG_HOME = 'com.webos.app.home';
  const LIVE_TV = 'com.webos.app.livetv';
  const SETTINGS = 'com.palm.app.settings';
  const MORE = 'util:more';
  const WETTER_APP = 'app:wetteronline';
  const SPOTIFY = 'spotify-beehive';
  const DISPLAY_TILE = 'sh:display';
  const AMBIENT_TILE = 'sh:spotify';   // Spotify-Licht: a WiZ lamp takes the cover colour (backend spotify_ambient.py)
  const SAM = 'luna://com.webos.applicationManager/';
  const HB_EXEC = 'luna://org.webosbrew.hbchannel.service/exec';
  const BACKEND = 'http://127.0.0.1:8080';
  const IS_TV = typeof window.PalmServiceBridge !== 'undefined';
  const APP_DIR = decodeURIComponent(location.pathname).replace(/\/[^/]*$/, '');
  const STORE_KEY = 'launcher.v3';
  const SMART_CACHE_KEY = 'launcher.smart';
  const HALF_LIFE = 45 * 86400;    // usage counts fade by half every 45 days
  const FAVS = 7;                  // cards in the first row (last used + favourites)
  const DEFAULT_ROOM = '';                 // '' = first room in devices.json
  const HOLD_MS = 600;             // long-press OK
  const IDLE_MS = 60000;           // dim after 1 min without input
  const SCREENSAVER_MS = 240000;   // a dark clock that wanders after 4 min without input (black after half an hour)
  const SAVER_BLACK_MS = 1800000;  // the screensaver clock goes dark after 30 min
  const SHIFT_MS = 90000;          // pixel shift interval (OLED care)
  const NEXT_MS = 9000;            // the open card shows another title after this long
  const VIEW_W = 1920, VIEW_H = 1080, SIDE = 80;

  // Sizes of the rows. style.css has the same numbers.
  const BIG = { w: 222, W: 882, h: 496, gap: 20, radius: 16, side: SIDE, view: VIEW_W };
  const SMALL = { w: 144, W: 384, h: 216, gap: 18, radius: 12, side: SIDE, view: VIEW_W };
  const TILES = { w: 238, h: 100, gap: 20, radius: 12, side: SIDE, view: VIEW_W, still: 4 };
  const ROW_TOP = 138;             // the first row, and the heading of the category row that has the focus
  const HEAD = 52;                 // heading of a row and the space below it
  const BLOCK = { big: 670, tiles: HEAD + 100 + 46, small: HEAD + 216 + 88 };       // height of a row and the space to the next one

  // app categories (rows); anything unknown lands in "Weitere Apps"
  const CATEGORIES = [
    { key: 'inputs', title: 'Eingänge', kinds: ['input'] },
    { key: 'streaming', title: 'Streaming', ids: ['netflix', 'amazon', 'com.disney.disneyplus-prod', 'com.apple.appletv',
      'youtube.leanback.v4', 'com.skygo.app.de.q', 'ui30', 'dazn', 'com.wow.app', 'paramountplus'] },
    { key: 'tv', title: 'TV & Mediatheken', ids: ['ard.mediathek', 'zdf', 'com.netrtl.tvnow', 'joyn', 'de.telekom.magentatv',
      'hdp.opapp', 'com.webos.app.lgchannels', 'waipu.tv', 'zattoo'] },
    { key: 'play', title: 'Musik & Gaming', ids: ['spotify-beehive', 'com.microsoft.xbox', 'com.limelight.webos',
      'com.webos.app.mediadiscovery', 'com.nvidia.geforcenow', 'com.valvesoftware.steamlink', 'tunein', 'deezer'] },
    { key: 'tools', title: 'Werkzeuge', ids: ['com.webos.app.browser', 'com.webos.app.discovery', 'org.webosbrew.hbchannel',
      'ooo.lew.lifesgoodwithoutspying', 'amazon.alexa.view', 'com.webos.app.camera', 'com.webos.app.homeconnect',
      'com.webos.app.lifeonscreen', 'com.webos.app.multiviewsettings', 'com.webos.app.sportsteamsettings', WETTER_APP], end: [MORE] },
    { key: 'other', title: 'Weitere Apps', rest: true }
  ];
  // Apps with titles of their own, and what the backend calls them (titles.py). All others show a photo in the first row.
  const TITLE_APPS = { netflix: 'netflix', amazon: 'prime', 'com.apple.appletv': 'appletv', 'ard.mediathek': 'ard', zdf: 'zdf' };

  const DEFAULTS = {
    favorites: [],                 // pinned into the first row; the rest of the order follows usage
    // LG promotional / partner apps and unused inputs. Nothing is uninstalled; "Mehr" brings them back.
    hidden: ['com.webos.app.hdmi3', 'com.webos.app.hdmi4', LIVE_TV,
      'com.webos.app.lgchannels', 'com.webos.app.lifeonscreen', 'com.webos.app.sportsteamsettings',
      'com.webos.app.homeconnect', 'com.webos.app.camera', 'com.webos.app.multiviewsettings',
      'amazon.alexa.view', 'com.lgtravel.app', 'com.twin.app.gamingportal', 'public.value'],
    order: [],
    mainRoom: '',                  // smart home room shown device by device ('' = first room)
    saver: 'clock'                 // screensaver: 'clock' (dark, wanders) or 'black'
  };
  const INPUT_ALIAS = { 'com.webos.app.hdmi1': 'PC' };   // the owner's PC is on HDMI 1
  const FALLBACK_DEVICES = [1, 2, 3, 4].map(n => ({
    id: 'HDMI_' + n, label: 'HDMI ' + n, appId: 'com.webos.app.hdmi' + n, connected: false, unknown: true
  }));

  /* line icons, 24x24 */
  const CLOUD_HI = '<path d="M17.5 14.5H7.5a4.5 4.5 0 1 1 1.1-8.87A5.5 5.5 0 0 1 19 8a3.3 3.3 0 0 1-1.5 6.5z"/>';
  const CLOUD_LOW = '<path d="M17.3 20H9.6a3.9 3.9 0 1 1 1-7.7 4.9 4.9 0 0 1 9.3 1.9A3 3 0 0 1 17.3 20z"/>';
  const ICONS = {
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    speaker: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
    headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="7" rx="1.5"/><rect x="16.5" y="14" width="4.5" height="7" rx="1.5"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    chevron: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    // weather
    sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    night: '<path d="M19 14.2A7.5 7.5 0 1 1 9.8 5a6 6 0 0 0 9.2 9.2z"/>',
    partly: '<path d="M8.5 3.2v1.2M3.8 8H5M5.2 4.7l.8.8M11.8 4.7l-.8.8"/><path d="M5.6 11.4a3.6 3.6 0 1 1 6.6-3"/>' + CLOUD_LOW,
    nightcloud: '<path d="M5.8 11.2a4.4 4.4 0 0 1 3.4-7.7 3.6 3.6 0 0 0 4.6 5"/>' + CLOUD_LOW,
    cloud: '<path d="M17.5 19H7.5a5 5 0 1 1 1.2-9.86A6 6 0 0 1 20 11.5 3.75 3.75 0 0 1 17.5 19z"/>',
    fog: '<path d="M4 8.5h16M2.5 12.5h19M5 16.5h14"/>',
    rain: CLOUD_HI + '<path d="M8.5 17.5l-1 2.5M12.5 17.5l-1 2.5M16.5 17.5l-1 2.5"/>',
    snow: CLOUD_HI + '<path d="M8 18.5v.01M12 18v.01M16 18.5v.01M10 21v.01M14 21v.01" stroke-width="2.6"/>',
    storm: CLOUD_HI + '<path d="M12.8 15.5 10.6 19h3l-2 3"/>'
  };
  const svg = name => '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || ICONS.more) + '</svg>';

  const $ = id => document.getElementById(id);
  const scrollerEl = $('scroller');
  const BAR = [['bar:gemini', $('gemini')], ['bar:audio', $('audio')], ['bar:weather', $('weather')]];     // from left to right
  const { createRow, createShelf, mover, nudge, MS } = window.Cards;
  const pictures = window.Pictures.createPictures([
    // the same ranges as in style.css
    { url: 'fonts/google-sans-flex-latin.woff2', range: 'U+D, U+20-7E, U+A0-FF, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+300-304, U+308-309, U+323, U+329, U+1EA0-1EA1, U+1EA4-1EAD, U+1EB8-1EB9, U+1EBE-1EC7, U+1ECC-1ECD, U+1ED0-1ED9, U+2002, U+2009, U+200B, U+2013-2014, U+2018-201A, U+201C-201E, U+2022, U+2026, U+2039-203A, U+2044, U+20AC, U+2122, U+2212' },
    { url: 'fonts/google-sans-flex-latin-ext.woff2', range: 'U+100-107, U+10A-113, U+116-11B, U+11E-123, U+126-12B, U+12E-130, U+132-133, U+136-137, U+139-148, U+14C-14D, U+150-151, U+154-15B, U+15E-165, U+168-17E, U+181, U+18A, U+18F, U+198-199, U+1A0-1A1, U+1AF-1B0, U+1B3-1B4, U+1CD-1CE, U+218-21B, U+237, U+253, U+257, U+259, U+2C7, U+2DD, U+2E3, U+1E44-1E45, U+1E62-1E63, U+1E80-1E85, U+1E9E, U+1EF2-1EF9, U+20A9, U+20B9, U+20C1' }
  ]);

  /* ------------------------------------------------------------------ */
  /* Luna bus                                                            */
  /* ------------------------------------------------------------------ */
  const bridges = new Set();   // keep references so pending calls are not garbage collected

  function luna(uri, params) {
    return new Promise((resolve, reject) => {
      if (!IS_TV) { reject(new Error('not on a TV')); return; }
      const bridge = new window.PalmServiceBridge();
      bridges.add(bridge);
      const timer = setTimeout(() => {
        bridges.delete(bridge);
        try { bridge.cancel(); } catch (e) { /* ignore */ }
        reject(new Error('timeout: ' + uri));
      }, 12000);
      bridge.onservicecallback = raw => {
        clearTimeout(timer);
        bridges.delete(bridge);
        let reply;
        try { reply = JSON.parse(raw); } catch (e) { reject(new Error('bad reply from ' + uri)); return; }
        if (reply.returnValue === false) reject(Object.assign(new Error(reply.errorText || 'luna error'), { reply }));
        else resolve(reply);
      };
      bridge.call(uri, JSON.stringify(params || {}));
    });
  }

  function lunaSubscribe(uri, params, onMessage) {
    if (!IS_TV) return;
    const bridge = new window.PalmServiceBridge();
    bridges.add(bridge);
    bridge.onservicecallback = raw => {
      let msg;
      try { msg = JSON.parse(raw); } catch (e) { return; }
      onMessage(msg);
    };
    bridge.call(uri, JSON.stringify(Object.assign({ subscribe: true }, params || {})));
  }

  const rootExec = command => luna(HB_EXEC, { command });

  // backend call with a timeout; resolves to the parsed JSON (also for HTTP errors with a JSON body)
  let previewApi = null, previewNoApps = false;   // PC preview only (see the end of the file)
  function api(path, body, ms) {
    if (!IS_TV && previewApi) return previewApi(path, body, ms);
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), ms || 6000) : 0;
    const opts = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    if (ctrl) opts.signal = ctrl.signal;
    return fetch(BACKEND + path, opts).then(r => r.json()).finally(() => clearTimeout(timer));
  }

  /* ------------------------------------------------------------------ */
  /* Preferences                                                         */
  /* ------------------------------------------------------------------ */
  const clone = o => JSON.parse(JSON.stringify(o));

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(STORE_KEY));
      if (p && Array.isArray(p.favorites) && Array.isArray(p.hidden) && Array.isArray(p.order)) {
        if (typeof p.mainRoom !== 'string') p.mainRoom = '';
        delete p.smartDevices;     // old 4-tile picker (before 3.5)
        return p;
      }
    } catch (e) { /* fall through */ }
    return clone(DEFAULTS);
  }
  function savePrefs() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(prefs)); } catch (e) { /* storage full or blocked */ }
  }
  let prefs = loadPrefs();

  /* ------------------------------------------------------------------ */
  /* Model                                                               */
  /* ------------------------------------------------------------------ */
  const state = { apps: [], generatedAt: 0, devices: null, usage: {}, usageStamp: 0, smart: loadSmartCache(), ambient: null };
  let items = new Map();          // id -> item (apps, inputs, utilities)
  let recentId = null;            // the app/input used last
  let favIds = [];                // item ids of the first row
  let rows = [];                  // [{key, title, type: 'cards'|'tiles', ids, keys}]
  let tileIds = [];
  let tiles = new Map();          // id -> smart home tile item
  let smartNote = '', smartWarn = false;

  // "Spotify – Musik und Podcasts" -> "Spotify" (store titles carry slogans)
  function shortTitle(t) {
    const m = /^(.{3,}?)\s+[–—|-]\s+|^(.{3,}?):\s+/.exec(t);
    return m ? (m[1] || m[2]) : t;
  }

  // focus keys: cards are "<row>|<item id>" (an app can sit in two rows), tiles and the top bar use their own id
  const itemIdOf = key => { const i = String(key).indexOf('|'); return i < 0 ? key : key.slice(i + 1); };

  function buildItems() {
    const map = new Map();
    for (const d of (state.devices || FALLBACK_DEVICES)) {
      if (!d.appId || !/^com\.webos\.app\.hdmi\d/.test(d.appId)) continue;
      const port = String(d.id || '').replace('_', ' ') || d.label;
      const isDefaultLabel = !d.label || /^HDMI[ _-]?\d+$/i.test(d.label);
      let title = d.label || port, sub = port;
      if (isDefaultLabel && INPUT_ALIAS[d.appId]) title = INPUT_ALIAS[d.appId];
      else if (isDefaultLabel) sub = d.unknown ? 'Eingang' : (d.connected ? 'Verbunden' : 'Nicht verbunden');
      map.set(d.appId, { id: d.appId, kind: 'input', title, sub, connected: !!d.connected });
    }
    map.set(LIVE_TV, { id: LIVE_TV, kind: 'input', title: 'Live TV', sub: 'TV-Empfang', connected: false });
    for (const a of state.apps) {
      if (map.has(a.id) || a.id === APP_ID || a.id === SETTINGS) continue;
      if (a.visible === false || a.type === 'stub') continue;   // hidden system apps, store placeholders
      map.set(a.id, { id: a.id, kind: 'app', title: shortTitle(a.title || a.id), fullTitle: a.title || a.id,
        icon: a.icon ? a.icon + '?v=' + (a.iconV || 0) : null, iconColor: a.iconColor || null });
    }
    map.set(WETTER_APP, { id: WETTER_APP, kind: 'util', title: 'WetterOnline', sub: 'Wetter & Radar' });
    map.set(MORE, { id: MORE, kind: 'util', title: 'Mehr', sub: 'Einstellungen' });
    return map;
  }

  // usage score: launches counted by the root helper, fading with a 45-day half-life
  function score(id) {
    const u = state.usage[id];
    if (!u || typeof u.n !== 'number' || typeof u.t !== 'number') return 0;
    return u.n * Math.pow(0.5, Math.max(0, Date.now() / 1000 - u.t) / HALF_LIFE);
  }
  const lastUse = id => { const u = state.usage[id]; return u && typeof u.t === 'number' ? u.t : 0; };

  function byUsage(a, b) {
    const d = score(b.id) - score(a.id);
    if (Math.abs(d) > 1e-6) return d;
    return a.title.localeCompare(b.title, 'de', { sensitivity: 'base' });
  }

  // first row: last used, then pinned, then the most used; below: one row per category
  function buildRows() {
    const hidden = new Set(prefs.hidden);
    const visible = [...items.values()].filter(it => !hidden.has(it.id));
    const launchable = visible.filter(it => it.kind !== 'util');
    recentId = null;
    let best = 0;
    for (const it of launchable) { const t = lastUse(it.id); if (t > best) { best = t; recentId = it.id; } }
    const pinned = prefs.favorites.filter((id, i, arr) => items.has(id) && !hidden.has(id) && items.get(id).kind !== 'util' && arr.indexOf(id) === i);
    const usage = launchable.slice().sort(byUsage).map(it => it.id);
    favIds = [];
    for (const id of [recentId, ...pinned, ...usage]) if (id && !favIds.includes(id) && favIds.length < FAVS) favIds.push(id);

    rows = [{ key: 'favs', title: 'Zuletzt & Favoriten', type: 'cards', ids: favIds }, { key: 'smart', title: 'Smart Home', type: 'tiles', ids: [] }];
    const placed = new Set();
    for (const cat of CATEGORIES) {
      let members;
      if (cat.rest) members = visible.filter(it => it.kind === 'app' && !placed.has(it.id));
      else members = visible.filter(it => (cat.kinds && cat.kinds.includes(it.kind)) || (cat.ids && cat.ids.includes(it.id)));
      members = members.filter(it => !(cat.end || []).includes(it.id)).sort((a, b) => {
        if (a.kind === 'util' || b.kind === 'util') return (a.kind === 'util') - (b.kind === 'util');
        return byUsage(a, b);
      });
      members.forEach(it => placed.add(it.id));
      const ids = members.map(it => it.id).concat((cat.end || []).filter(id => items.has(id)));
      if (ids.length) rows.push({ key: cat.key, title: cat.title, type: 'cards', ids });
    }
    for (const r of rows) r.keys = r.ids.map(id => r.key + '|' + id);
  }

  const hiddenItems = () => prefs.hidden.filter(id => items.has(id) && !prefs.favorites.includes(id)).map(id => items.get(id));

  /* ------------------------------------------------------------------ */
  /* Smart home model                                                    */
  /* ------------------------------------------------------------------ */
  // What the row shows before the backend answered for the first time (ids are MACs, see devices.json).
  const SMART_FALLBACK = [
    ['0a0000000001', 'Deckenlampe', 'Arbeitszimmer', 'light'], ['0a0000000002', 'Fernseher Bar', 'Arbeitszimmer', 'light'],
    ['0a0000000003', 'Bett', 'Arbeitszimmer', 'plug'], ['0a0000000004', 'Kühlschrank', 'Arbeitszimmer', 'plug'],
    ['0a0000000005', 'Licht', 'Wohnzimmer', 'light'], ['0a0000000009', 'Essen', 'Esszimmer', 'light'],
    ['0a000000000a', 'Licht', 'Büro', 'light']
  ].map(([id, name, room, type]) => ({ id, name, room, type, state: 'off', online: null }));

  function loadSmartCache() {
    try {
      const c = JSON.parse(localStorage.getItem(SMART_CACHE_KEY));
      if (Array.isArray(c)) return normDevices(c).map(d => Object.assign(d, { online: null }));   // state is old: shown as "…" until fresh
    } catch (e) { /* ignore */ }
    return null;
  }
  // only entries the UI can work with (anything odd from the backend is dropped instead of breaking a render)
  function normDevices(list) {
    return list.filter(d => d && typeof d === 'object' && typeof d.id === 'string' && d.id).map(d => Object.assign({}, d, {
      name: typeof d.name === 'string' && d.name.trim() ? d.name : d.id,
      room: typeof d.room === 'string' && d.room.trim() ? d.room : 'Weitere Geräte',
      capabilities: Array.isArray(d.capabilities) ? d.capabilities : [],
      color: d.kelvin ? kelvinHex(Number(d.kelvin)) : d.color
    }));
  }

  const pending = new Map();      // mac -> {state, brightness, tone, until}: optimistic state while a command runs
  // backend health for the smart home row: 'wait' (no answer yet), 'ok', 'down' (the last 2+ polls failed)
  let smartFails = 0, smartFresh = false;
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  // null = no answer and no cache yet (show the built-in list), [] = the backend has no devices
  function smartDevices() {
    const list = state.smart ? state.smart : SMART_FALLBACK;
    const now = Date.now();
    return list.map(d => {
      const p = pending.get(d.id), draft = draftOf(d.id, 'bri');
      if (draft != null && d.online !== false) d = Object.assign({}, d, { brightness: draft });   // the slider is ahead of the lamp
      if (!p || p.until < now) return d;
      return Object.assign({}, d, { state: p.state, brightness: p.brightness != null && draft == null ? p.brightness : d.brightness, online: true },
        p.tone ? toneFields(p.tone) : null);
    });
  }

  function roomsOf(devs) {
    const rooms = [];
    for (const d of devs) if (d.room && !rooms.includes(d.room)) rooms.push(d.room);
    return rooms;
  }

  function mainRoom(devs) {
    const rooms = roomsOf(devs);
    if (prefs.mainRoom && rooms.includes(prefs.mainRoom)) return prefs.mainRoom;
    return rooms.includes(DEFAULT_ROOM) ? DEFAULT_ROOM : (rooms[0] || '');
  }

  // state of unknown freshness: "…" while waiting for the first answer, "–" while the backend is down
  const unknownState = () => (smartFails >= 2 ? '–' : '…');

  // human name of a lamp's colour: "Warmweiß", "2900 K", "Rot", "Eigene Farbe"
  function toneName(d) {
    if (!d || d.state !== 'on') return '';
    const preset = TONES.find(x => toneIs(d, x));
    if (preset) return preset.label;
    if (d.kelvin) return Math.round(d.kelvin / 100) * 100 + ' K';
    return typeof d.color === 'string' && /^#[0-9a-f]{6}$/i.test(d.color) ? 'Eigene Farbe' : '';
  }
  // one short line for a tile: "70 %", "An", "Aus", "2 von 3 an"
  function tileState(d) {
    if (d.online === false) return 'Nicht erreichbar';
    if (d.online == null && !pending.has(d.id)) return unknownState();
    if (d.state !== 'on') return 'Aus';
    return d.type === 'light' && typeof d.brightness === 'number' ? Math.round(d.brightness) + ' %' : 'An';
  }

  function buildTiles() {
    const devs = smartDevices();
    const main = mainRoom(devs);
    const map = new Map();
    for (const d of devs.filter(x => x.room === main)) {
      map.set('shd:' + d.id, { id: 'shd:' + d.id, kind: 'dev', dev: d, title: d.name, state: tileState(d),
        on: d.state === 'on' && d.online !== false, offline: d.online === false, lamp: d.color || null });
    }
    for (const room of roomsOf(devs).filter(r => r !== main)) {
      const inRoom = devs.filter(x => x.room === room);
      const on = inRoom.filter(x => x.state === 'on' && x.online !== false);
      const known = inRoom.some(x => x.online != null || pending.has(x.id));
      const reachable = inRoom.filter(x => x.online !== false);
      const lit = on.find(x => x.color);
      let st = !known ? unknownState() : inRoom.length === 1 ? tileState(inRoom[0]) : on.length ? on.length + ' von ' + inRoom.length + ' an' : 'Aus';
      if (known && !reachable.length) st = 'Nicht erreichbar';
      map.set('shr:' + room, { id: 'shr:' + room, kind: 'room', room, devs: inRoom, title: room, state: st,
        on: on.length > 0, offline: known && !reachable.length, lamp: lit ? lit.color : null });
    }
    if (state.ambient) map.set(AMBIENT_TILE, ambientTile(state.ambient));
    map.set(DISPLAY_TILE, { id: DISPLAY_TILE, kind: 'display', title: 'Display aus', state: 'Ton läuft weiter', on: false });
    tiles = map;
    tileIds = [...map.keys()];
    // next to the heading only what needs attention
    smartWarn = smartFails >= 2;
    smartNote = smartWarn ? (smartFresh ? 'Keine Verbindung, Stand von vorhin' : 'Server nicht erreichbar') : !devs.length ? 'Keine Geräte eingerichtet' : '';
  }

  /* ------------------------------------------------------------------ */
  /* What is on: titles, stills and photos of the day (backend titles.py) */
  /* ------------------------------------------------------------------ */
  let shelfOf = {}, photos = [], titlesAt = 0;       // the backend's answer: titles per app, photos, when it was made
  const turn = new Map();           // app id -> which of its titles comes next
  const broken = new Map();         // picture url -> when it could not be loaded
  const media = u => (typeof u !== 'string' || !u ? null : u.startsWith('/') ? BACKEND + u : u);
  const works = u => !!u && !(Date.now() - broken.get(u) < 120000);

  const titlesOf = id => (TITLE_APPS[id] && shelfOf[TITLE_APPS[id]] || []).filter(t => works(media(t.image)));
  function titleOf(id) {
    const list = titlesOf(id);
    return list.length ? list[(turn.get(id) || 0) % list.length] : null;
  }

  // Apps without titles show a photo, each of them another one. By name, so that a new order of the row changes nothing.
  function photoOf(id) {
    const list = photos.filter(p => works(media(p.image)));
    const without = favIds.filter(x => !titlesOf(x).length).sort(), k = without.indexOf(id);
    return list.length && k >= 0 ? list[(k + (turn.get('photos') || 0)) % list.length] : null;
  }

  async function fetchTitles() {
    let a;
    try { a = await api('/api/titles', undefined, 8000); } catch (e) { return; }
    if (!a || typeof a.apps !== 'object' || !a.apps || a.updated === titlesAt) return;     // an older backend knows no titles
    const good = list => (Array.isArray(list) ? list.filter(t => t && typeof t.image === 'string') : []);
    shelfOf = {};
    for (const k of Object.keys(a.apps)) shelfOf[k] = good(a.apps[k]).filter(t => typeof t.title === 'string' && t.title);
    photos = good(a.photos);
    titlesAt = a.updated;
    paintCards();
  }

  // the song that plays (the backend reads it for the Spotify-Licht)
  function nowPlaying() {
    const t = state.ambient && state.ambient.track;
    if (!t || typeof t.name !== 'string' || !t.name.trim()) return null;
    return { name: t.name, artist: t.artist || '', cover: typeof t.cover === 'string' && /^(https:|data:image\/|blob:)/.test(t.cover) ? t.cover : '' };
  }

  // What a card shows: { key, W, H, radius, title, still | cover, … } for pictures.js, null for its plain plate.
  // undefined: not known yet, its icon is still loading.
  function pictureFor(it, card, big) {
    if (it.kind === 'app' && !card.look && !card.noIcon) return undefined;
    const icon = big && it.icon && card.look ? { url: it.icon, color: card.look.own || card.look.color, fit: badgeFit(card.look) } : null;
    const size = big ? BIG : SMALL, base = { W: size.W, H: size.h, radius: size.radius, icon };
    const song = it.id === SPOTIFY ? nowPlaying() : null;
    if (song && works(song.cover)) return keyed(Object.assign(base, { cover: song.cover, title: song.name, artist: song.artist }));
    const t = titleOf(it.id);
    if (t) return keyed(Object.assign(base, { still: media(t.image), focus: t.focus, logo: media(t.logo), title: t.title }));
    const p = big ? photoOf(it.id) : null;
    return p ? keyed(Object.assign(base, { still: media(p.image), focus: null, logo: null, title: it.title })) : null;
  }
  const keyed = want => Object.assign(want, { key: [want.still || want.cover, want.title, want.artist || '', want.icon ? want.icon.url : ''].join('|') });

  // A description as it stands under the open card: two lines, whole sentences if possible (style.css: .c-text)
  const ruler = document.createElement('canvas').getContext('2d');
  function twoLines(text) {
    ruler.font = '420 27px "Google Sans Flex", "LG Smart UI", "Segoe UI", sans-serif';
    return window.Pictures.studio.brief(text, t => ruler.measureText(t).width, BIG.W - 6, 2);
  }

  // the lines under the open card
  function textFor(it, big) {
    if (!big) return { name: it.kind === 'input' ? '' : it.title };
    const song = it.id === SPOTIFY ? nowPlaying() : null;
    if (song && works(song.cover)) return { note: 'Läuft gerade' };                        // the card itself names the song
    const t = titleOf(it.id);
    if (t) return { text: twoLines(t.text || ''), note: [it.title, t.note].filter(Boolean).join(' · ') };
    const p = photoOf(it.id), port = it.kind === 'input' ? it.sub : '';
    if (song) return { text: twoLines([song.name, song.artist].filter(Boolean).join(' · ')), note: ['Läuft gerade', p && p.credit && 'Foto: ' + p.credit].filter(Boolean).join(' · ') };
    if (!p) return { name: port ? '' : it.title };                    // a plain card: an input says all of it itself
    return { text: twoLines(p.text || ''), note: [port, p.credit && 'Foto: ' + p.credit].filter(Boolean).join(' · ') };
  }

  /* ------------------------------------------------------------------ */
  /* Icon analysis: decide how an icon sits on its card                   */
  /*   bleed  uniform opaque edge -> card takes the icon's own colour      */
  /*   glyph  transparent icon    -> icon on a brand-coloured card         */
  /*   badge  busy opaque edge    -> icon as a rounded tile on a dark card */
  /* and how much of the icon its artwork fills                           */
  /* ------------------------------------------------------------------ */
  const looks = new Map();         // icon url -> { mode, color, box: { cw, ch }, ground, own (its real colour), black }
  const lum = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const rgb = c => 'rgb(' + c.map(Math.round).join(',') + ')';
  const GREY = [38, 38, 41], DARK = [26, 26, 28];

  function parseColor(str) {
    if (!str) return null;
    const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(str).trim());
    if (!m) return null;
    let h = m[1];
    if (h.length === 3) h = h.split('').map(ch => ch + ch).join('');
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  }
  const inkOn = c => (lum(c) > 0.36 ? '#111' : '#fff');        // writing on a coloured surface

  // bounding box (fractions of the icon) of the pixels that belong to the artwork
  function contentBox(px, N, test) {
    let x0 = N, y0 = N, x1 = -1, y1 = -1;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 4;
        if (test(px[i], px[i + 1], px[i + 2], px[i + 3])) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    // measured from the middle: an icon that is not centred must not stick out
    const reach = (a, b) => Math.max(0.12, 2 * Math.max(N / 2 - a, b + 1 - N / 2) / N);
    return x1 < 0 ? { cw: 1, ch: 1 } : { cw: Math.min(1, reach(x0, x1)), ch: Math.min(1, reach(y0, y1)) };
  }

  // An icon with a gradient keeps it on the whole card: the colours at its left and right side, from top to bottom
  // (null: one colour is enough)
  function groundOf(at, N, mean) {
    const steps = [1, 0.27 * N, 0.5 * N, 0.73 * N, N - 2].map(y => {
      const row = Math.round(y), side = [1, 2, N - 3, N - 2].map(x => at(x, row)).filter(p => p[3] > 200);
      return side.length ? [0, 1, 2].map(k => side.reduce((s, p) => s + p[k], 0) / side.length) : mean;
    });
    return steps.some(c => c.some((v, k) => Math.abs(v - steps[0][k]) > 4)) ? steps : null;
  }

  function analyze(img, iconColor) {
    const brand = parseColor(iconColor), whole = { cw: 1, ch: 1 };
    try {
      const N = 48;
      const cv = document.createElement('canvas');
      cv.width = N; cv.height = N;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, N, N);
      const px = ctx.getImageData(0, 0, N, N).data;
      const at = (x, y) => { const i = (y * N + x) * 4; return [px[i], px[i + 1], px[i + 2], px[i + 3]]; };
      const edge = [];
      for (let i = 0; i < N; i++) edge.push(at(i, 0), at(i, N - 1), at(0, i), at(N - 1, i));
      const opaqueEdge = edge.filter(p => p[3] > 200);
      if (opaqueEdge.length < edge.length * 0.5) {
        // transparent icon: pick a card colour that contrasts with the glyph
        let n = 0, sum = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) { n++; sum += lum([px[i], px[i + 1], px[i + 2]]); }
        const glyphLight = n ? sum / n > 0.55 : true;
        let color = brand || GREY;
        if (glyphLight && lum(color) > 0.7) color = GREY;
        if (!glyphLight && lum(color) < 0.3) color = [233, 233, 238];
        return { mode: 'glyph', color, box: contentBox(px, N, (r, g, b, a) => a > 64), ground: null };
      }
      const mean = [0, 1, 2].map(k => opaqueEdge.reduce((s, p) => s + p[k], 0) / opaqueEdge.length);
      const dist = opaqueEdge.map(p => Math.max(Math.abs(p[0] - mean[0]), Math.abs(p[1] - mean[1]), Math.abs(p[2] - mean[2])))
        .sort((a, b) => a - b);
      const differs = (r, g, b) => Math.max(Math.abs(r - mean[0]), Math.abs(g - mean[1]), Math.abs(b - mean[2])) > 40;
      if (dist[Math.floor(dist.length * 0.9)] < 26) {
        const box = contentBox(px, N, (r, g, b, a) => a > 128 && differs(r, g, b));
        // a black card would be lost on the black screen: it becomes a dark grey, and the black of the icon transparent
        if (lum(mean) < 0.045) return { mode: 'bleed', color: DARK, own: mean, box, ground: null, black: true };
        return { mode: 'bleed', color: mean, box, ground: groundOf(at, N, mean) };
      }
      let n = 0; const avg = [0, 0, 0];
      for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) { n++; avg[0] += px[i]; avg[1] += px[i + 1]; avg[2] += px[i + 2]; }
      return { mode: 'badge', color: avg.map(v => (v / Math.max(n, 1)) * 0.42), box: whole, ground: null };
    } catch (e) {
      return { mode: 'badge', color: brand ? brand.map(v => v * 0.5) : GREY, box: whole, ground: null };      // canvas not readable: keep a safe look
    }
  }

  // the picture of a black icon with its black taken out, so that it can stand on any colour
  function withoutBlack(img) {
    const cv = document.createElement('canvas'), x = cv.getContext('2d', { willReadFrequently: true });
    cv.width = cv.height = Math.max(img.naturalWidth, img.naturalHeight, 1);
    x.drawImage(img, 0, 0, cv.width, cv.height);
    const d = x.getImageData(0, 0, cv.width, cv.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) {
      const a = Math.max(p[i], p[i + 1], p[i + 2]) / 255;
      if (a > 0) for (let k = 0; k < 3; k++) p[i + k] = p[i + k] / a;
      p[i + 3] *= a;
    }
    x.putImageData(d, 0, 0);
    return cv;
  }

  // The (square) icon image is drawn as large as its artwork needs, so that all logos look equally big.
  function iconSize(look, size) {
    if (look.mode === 'badge') return Math.round(size.w * 0.52);
    const [w, h] = size === BIG ? [112, 92] : [84, 62];
    return Math.round(Math.min(w / look.box.cw, h / look.box.ch, size.w));
  }
  const ownColor = look => rgb(look.own || look.color);
  // the size of the small icon in the corner of a picture, as a share of its tile
  const badgeFit = look => (look.mode === 'badge' || look.ground ? 1 : Math.min(1.7, 0.66 / Math.max(look.box.cw, look.box.ch)));

  // is it dark outside? Sunrise and sunset for the middle of Germany (good to about 20 minutes, no location needed)
  let previewHour = null;          // PC preview only
  function isNight() {
    const now = new Date();
    if (previewHour != null) now.setHours(Math.floor(previewHour), previewHour % 1 * 60);
    const day = Math.round((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
    const decl = -23.44 * Math.cos((day + 10) * 2 * Math.PI / 365) * Math.PI / 180, lat = 51 * Math.PI / 180;
    const half = Math.acos(Math.max(-1, Math.min(1, (Math.sin(-0.0145) - Math.sin(lat) * Math.sin(decl)) / (Math.cos(lat) * Math.cos(decl))))) * 12 / Math.PI;
    const b = (day - 81) * 2 * Math.PI / 364;
    const noon = 12 + (-now.getTimezoneOffset() / 60 - 10 / 15) - (9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b)) / 60;
    return Math.abs(now.getHours() + now.getMinutes() / 60 - noon) > half;
  }

  /* ------------------------------------------------------------------ */
  /* Cards, tiles and rows                                                */
  /* ------------------------------------------------------------------ */
  const ui = new Map();            // row key -> { type, section, strip, title, note, top, armed }
  const tileEls = new Map();       // tile id -> element

  function h(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // The browser also reports a mouse move when the page moves under a resting pointer. That must not change the
  // focus: a row that slides away beneath the pointer would drag the focus along, card by card.
  let pointerAt = '';
  const whereIs = e => e.clientX + ',' + e.clientY;
  const pointerMoved = e => whereIs(e) !== pointerAt;      // elements ask first, then the document notes the new place
  document.addEventListener('mousemove', e => { if (pointerMoved(e)) { pointerAt = whereIs(e); wake(); } }, { passive: true });

  // pointer (Magic Remote) and long-press handling shared by all focusable elements
  let pointerHold = 0, pointerLong = false;
  function bindPointer(el) {
    const key = () => el.dataset.key;
    const point = () => { if (mode === 'home' && focusId !== key()) setFocus(key(), { fromPointer: true }); };
    el.addEventListener('mousemove', e => { if (pointerMoved(e)) point(); });
    el.addEventListener('mousedown', () => {
      point();
      clearTimeout(pointerHold);
      pointerLong = false;
      pointerHold = setTimeout(() => { pointerLong = true; if (mode === 'home') openCardMenu(key()); }, HOLD_MS);
    });
    el.addEventListener('mouseup', () => clearTimeout(pointerHold));
    el.addEventListener('mouseleave', () => clearTimeout(pointerHold));
    el.addEventListener('click', () => {
      if (pointerLong) { pointerLong = false; return; }
      if (mode === 'home') activate(key());
      else if (mode === 'move') endMove();         // the pointer has no arrow keys: a click finishes moving
    });
  }

  function dressCard(card) {
    card.el.dataset.key = card.key;
    card.el.setAttribute('role', 'button');
    card.shown = '';                               // key of the picture on it ('': plain plate)
    bindPointer(card.el);
  }

  // the colour of the narrow card and of its plate, and the size of its icon
  function wear(card, look, size) {
    const s = iconSize(look, size), st = card.el.style;
    card.el.classList.toggle('bleed', look.mode === 'bleed');
    card.el.classList.toggle('badge', look.mode === 'badge');
    st.setProperty('--c', rgb(look.color));
    st.setProperty('--ico', s + 'px');
    st.setProperty('--ground', look.ground ? wash(look.ground, s / size.h) : 'none');
  }

  // The gradient of an icon on its card: the same colours behind the icon, and above and below it goes on in the same
  // direction. share: the part of the height that the icon takes.
  function wash(ground, share) {
    const n = ground.length - 1, far = Math.min(1, (1 / share - 1) / 2) * 2.4;
    const beyond = (edge, next) => edge.map((v, k) => Math.max(0, Math.min(255, v + (v - next[k]) * far)));
    const stops = [[beyond(ground[0], ground[1]), 0], ...ground.map((c, i) => [c, 50 + share * 100 * (i / n - 0.5)]), [beyond(ground[n], ground[n - 1]), 100]];
    return 'linear-gradient(180deg, ' + stops.map(([c, y]) => rgb(c) + ' ' + y.toFixed(1) + '%').join(', ') + ')';
  }

  function nameFace(card, name, sub) {             // no icon: the name in type
    card.logo.textContent = '';
    const box = h('div', 'name');
    box.appendChild(h('b', '', name));
    if (sub) box.appendChild(h('small', '', sub));
    card.logo.appendChild(box);
  }

  function loadIcon(card, it, size) {
    if (card.iconUrl === it.icon) return;
    const brand = parseColor(it.iconColor), url = it.icon;
    card.iconUrl = url;
    card.look = null;
    card.noIcon = !url;
    wear(card, looks.get(url) || { mode: 'bleed', color: brand || GREY, box: { cw: 1, ch: 1 }, ground: null }, size);
    if (!url) { nameFace(card, it.title); return; }
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.onload = () => {
      if (card.iconUrl !== url) return;
      const look = looks.get(url) || analyze(img, it.iconColor);
      looks.set(url, look);
      card.look = look;
      wear(card, look, size);
      if (look.black && img.parentNode) img.replaceWith(withoutBlack(img));
      paintCards();
    };
    img.onerror = () => { if (card.iconUrl === url) { card.noIcon = true; nameFace(card, it.title); paintCards(); } };
    img.src = url;
    card.logo.textContent = '';
    card.logo.appendChild(img);
  }

  function updateCard(card, it, big) {
    card.el.setAttribute('aria-label', it.title);
    if (it.kind === 'app') loadIcon(card, it, big ? BIG : SMALL);
    else {
      const face = it.kind === 'input' ? it.title + '|' + it.sub : it.id === WETTER_APP ? weatherIcon() : 'more';
      if (card.faceKey !== face) {
        card.faceKey = face;
        if (it.kind === 'input') nameFace(card, it.title, it.sub); else card.logo.innerHTML = '<div class="line">' + svg(face) + '</div>';
      }
    }
    if (!card.shown) writeText(card, textFor(it, big), false);        // with a picture the text changes together with it
  }

  // The lines under a card. fade: the old ones go, the new ones come (the picture above is changing in the same moment).
  function writeText(card, t, fade) {
    const key = JSON.stringify(t);
    if (card.textKey === key) return;
    card.textKey = key;
    const old = [...card.caption.children], box = h('div', 'lines');
    for (const [k, cls] of [['name', 'c-name'], ['text', 'c-text'], ['note', 'c-note']]) if (t[k]) box.appendChild(h('div', cls, t[k]));
    card.caption.appendChild(box);
    if (!fade) { for (const o of old) o.remove(); return; }
    box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, delay: 160, easing: 'ease', fill: 'backwards' });
    for (const o of old) o.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease', fill: 'forwards' }).onfinish = () => o.remove();
  }

  function ago(t) {
    const s = Math.max(0, Date.now() / 1000 - t);
    if (s < 90) return 'gerade eben';
    if (s < 3600) return 'vor ' + Math.round(s / 60) + ' Min.';
    if (s < 86400) return 'vor ' + Math.round(s / 3600) + ' Std.';
    if (s < 2 * 86400) return 'gestern';
    return 'vor ' + Math.round(s / 86400) + ' Tagen';
  }

  /* smart home tiles */
  const lampOf = t => t.lamp || (t.kind === 'dev' && t.dev.type === 'plug' ? '#34c759' : '#ffcf8a');

  function updateTile(el, t) {
    const on = !!t.on && !t.offline;
    el.classList.toggle('on', on);
    el.classList.toggle('offline', !!t.offline);
    el.children[0].textContent = t.title;
    el.children[1].textContent = t.state;
    el.setAttribute('aria-label', t.title + ', ' + t.state);
    if (on) el.style.setProperty('--lamp', lampOf(t));             // keeps its colour while the tile goes dark
  }

  function placeTiles(u) {
    tileIds.forEach((id, i) => {
      const t = tiles.get(id);
      let el = tileEls.get(id);
      if (!el) {
        el = h('div', 'tile');
        el.dataset.key = id;
        el.setAttribute('role', 'button');
        el.appendChild(h('b', ''));
        el.appendChild(h('span', ''));
        bindPointer(el);
        tileEls.set(id, el);
      }
      updateTile(el, t);
      if (u.strip.track.children[i] !== el) u.strip.track.insertBefore(el, u.strip.track.children[i] || null);
      el.style.left = i * (TILES.w + TILES.gap) + 'px';
    });
    for (const [id, el] of tileEls) if (!tiles.has(id)) { el.remove(); tileEls.delete(id); }
    u.strip.count(tileIds.length);
    u.note.textContent = smartNote;
    u.note.classList.toggle('warn', smartWarn);
  }

  function rowUi(r) {
    let u = ui.get(r.key);
    if (u) return u;
    const type = r.type === 'tiles' ? 'tiles' : r.key === 'favs' ? 'big' : 'small';
    u = { type, section: h('section', 'row ' + type), title: h('span', 'row-title'), note: h('span', 'row-note'), top: 0, armed: type === 'big' };
    u.section.dataset.row = r.key;
    if (type !== 'big') {
      const head = h('div', 'row-head');
      head.appendChild(u.title);
      head.appendChild(u.note);
      u.section.appendChild(head);
    }
    const strip = h('div', 'strip');
    u.section.appendChild(strip);
    u.strip = type === 'tiles' ? createShelf(strip, TILES) : createRow(strip, type === 'big' ? BIG : SMALL, dressCard);
    if (type === 'big') u.strip.arm(true);
    ui.set(r.key, u);
    return u;
  }

  // re-ranking while a menu is open or a card is being moved would shuffle things under the user's hand
  let renderPending = false, pageEnd = 0;
  function requestRender() { if (mode !== 'home') renderPending = true; else render(); }
  function flushRender() { if (renderPending && mode === 'home') { renderPending = false; render(); } }

  function render(animate) {
    items = buildItems();
    buildRows();
    buildTiles();
    const smart = rows.find(r => r.key === 'smart');
    smart.ids = tileIds; smart.keys = tileIds;
    let key = focusId;
    // right after Home the focus belongs on the first card, even when the app list arrives a moment
    // later and re-sorts the row (the old first app would otherwise drag the focus to its new place)
    if (homeStartUntil > Date.now()) key = firstId();
    else if (!key || !posOf(key)) key = (key && findKey(itemIdOf(key))) || firstId();
    let y = ROW_TOP;
    rows.forEach((r, i) => {
      const u = rowUi(r);
      if (scrollerEl.children[i] !== u.section) scrollerEl.insertBefore(u.section, scrollerEl.children[i] || null);
      u.top = y;
      u.section.style.top = y + 'px';
      y += BLOCK[u.type];
      u.title.textContent = r.title;
      if (u.type === 'tiles') { placeTiles(u); return; }
      const k = r.keys.indexOf(key), was = u.strip.cards[u.strip.open];
      const open = u.type === 'small' ? (k >= 0 && !byPointer ? k : null) : k >= 0 && !byPointer ? k : Math.max(0, was ? r.keys.indexOf(was.key) : 0);
      u.strip.set(r.keys, r.keys.length ? open : null, animate && u.type === 'big');
      for (const c of u.strip.cards) updateCard(c, items.get(itemIdOf(c.key)), u.type === 'big');
    });
    pageEnd = y;
    for (const [k, u] of ui) if (!rows.some(r => r.key === k)) { u.section.remove(); ui.delete(k); }
    setFocus(key, { instant: !focusId, fromPointer: byPointer && key === focusId });
    paintCards();
  }

  function renderTiles() {
    buildTiles();
    const smart = rows.find(r => r.key === 'smart'), u = ui.get('smart');
    if (!smart || !u) return;
    smart.ids = tileIds; smart.keys = tileIds;
    placeTiles(u);
    if (focusId && !posOf(focusId)) setFocus(tileIds[0] || firstId());
  }

  // first key showing item `id` (the same app can be in two rows)
  function findKey(id) {
    for (const r of rows) { const i = r.ids.indexOf(id); if (i >= 0) return r.keys[i]; }
    return null;
  }
  const firstId = () => (rows[0] && rows[0].keys[0]) || (rows[1] && rows[1].keys[0]) || BAR[0][0];

  /* ------------------------------------------------------------------ */
  /* Focus and navigation                                                */
  /* ------------------------------------------------------------------ */
  let focusId = null;            // focus key
  let homeStartUntil = 0;        // after Home: keep the focus on the first card while the row re-sorts
  let mode = 'home';             // 'home' | 'menu' | 'move'
  let byPointer = false;         // the pointer set the focus: nothing moves under it
  let busyUntil = 0, restTimer = 0;
  const page = mover(0, [[scrollerEl, y => 'translate3d(0, ' + -Math.round(y * 100) / 100 + 'px, 0)']]);

  // navigable rows: the top bar, then the card/tile rows
  const navRows = () => [{ key: 'bar', type: 'bar', keys: BAR.map(b => b[0]) }, ...rows];

  function posOf(key) {
    const nr = navRows();
    for (let r = 0; r < nr.length; r++) { const c = nr[r].keys.indexOf(key); if (c >= 0) return { r, c, row: nr[r] }; }
    return null;
  }

  function elOf(key) {
    const bar = BAR.find(b => b[0] === key);
    if (bar) return bar[1];
    if (tileEls.has(key)) return tileEls.get(key);
    const card = cardOf(key);
    return card ? card.el : null;
  }
  function cardOf(key) {
    const u = ui.get(String(key).split('|')[0]);
    return u && u.type !== 'tiles' ? u.strip.card(key) : null;
  }

  // where the thing stands on screen once everything rests
  function rectOf(key) {
    const pos = posOf(key), u = pos && ui.get(pos.row.key);
    if (!u) return null;                                   // the top bar has no cards
    const at = u.strip.at(pos.c);
    return { left: at.x, top: u.top + (u.type === 'big' ? 0 : HEAD) - page.to, width: at.w, height: (u.type === 'tiles' ? TILES : u.type === 'big' ? BIG : SMALL).h };
  }

  function setFocus(key, opts) {
    const pos = posOf(key), el = elOf(key);
    if (!pos || !el) return;
    opts = opts || {};
    const from = focusId && posOf(focusId), old = elOf(focusId);
    byPointer = !!opts.fromPointer;
    if (byPointer) homeStartUntil = 0;
    if (old && old !== el) old.classList.remove('focused', 'pressed');
    if (from && from.row.key !== pos.row.key) leaveRow(from.row);
    focusId = key;
    el.classList.add('focused');
    const u = ui.get(pos.row.key);
    if (u && byPointer) u.strip.point(pos.c);
    else if (u) u.strip.go(pos.c, u.type === 'tiles' ? !!opts.instant : true);
    scrollToRow(u, opts.instant);
    showPanel(u ? '' : key);
    if (!opts.instant) { busyUntil = performance.now() + MS; meter(); }
    clearTimeout(nextTimer);
    clearTimeout(restTimer);
    restTimer = setTimeout(atRest, MS + 60);
  }

  function leaveRow(row) {
    const u = ui.get(row.key);
    if (!u) return;
    if (u.type === 'small') u.strip.go(null); else u.strip.leave();     // the first row keeps its card open
  }

  // The first screen shows the first row and the Smart Home. A category row slides up to the top when it gets the
  // focus, until the last ones all fit on the screen; rows that would slide under the top bar fade out.
  // Under the pointer the page stands still.
  function scrollToRow(u, instant) {
    const last = [...ui.values()].filter(x => x.type === 'small' && pageEnd - x.top <= VIEW_H - ROW_TOP).reduce((y, x) => Math.min(y, x.top), Infinity);
    const y = byPointer ? page.to : !u || u.type !== 'small' ? 0 : Math.min(u.top, last) - ROW_TOP;
    for (const x of ui.values()) x.section.classList.toggle('past', x.top - y < ROW_TOP - 20);
    if (y !== page.to) { if (instant) page.jump(y); else page.go(y); }
  }

  // Everything has come to rest: get ready what the next key press may need.
  function atRest() {
    const pos = posOf(focusId);
    rows.forEach((r, i) => {
      const u = ui.get(r.key), near = !!pos && Math.abs(i + 1 - pos.r) <= 1;
      if (u && u.type === 'small' && u.armed !== near) { u.armed = near; u.strip.arm(near); }
    });
    paintCards();
    startRound();
  }

  // Home and Back: to the first card, every row starts at its beginning again
  function goToStart() {
    const first = firstId();
    if (!first) return;
    setFocus(first);
    for (const u of ui.values()) if (u.strip.home) u.strip.home();
  }

  function bump(key, dir) {
    const pos = posOf(key), u = pos && ui.get(pos.row.key);
    if (u) u.strip.bump(dir); else if (elOf(key)) nudge(elOf(key), dir);
  }

  // left part of a card as it appears on screen: what is below or above that is next
  function xOf(row, c) {
    const u = ui.get(row.key);
    if (u) return u.strip.at(c).x + (u.type === 'big' ? BIG.w : u.type === 'small' ? SMALL.w : TILES.w) / 2;
    const b = BAR[c][1].getBoundingClientRect();
    return b.left + b.width / 2;
  }

  function move(dir) {
    homeStartUntil = 0;
    const pos = posOf(focusId);
    if (!pos) { setFocus(firstId()); return; }
    const nr = navRows();
    let target = null;
    if (dir === 'left' || dir === 'right') target = pos.row.keys[pos.c + (dir === 'left' ? -1 : 1)] || null;
    else {
      let r = pos.r + (dir === 'up' ? -1 : 1);
      while (r >= 0 && r < nr.length && !nr[r].keys.length) r += dir === 'up' ? -1 : 1;
      const row = nr[r], u = row && ui.get(row.key);
      if (row && !pos.r) target = row.keys[0];                              // down from the top bar always starts at the first card, left
      else if (u && u.type === 'big') target = row.keys[u.strip.open || 0];     // back to the card that is still open
      else if (row) {
        const x = xOf(pos.row, pos.c);
        let bd = Infinity;
        row.keys.forEach((k, c) => { const d = Math.abs(xOf(row, c) - x); if (d < bd) { bd = d; target = k; } });
      }
    }
    if (target) setFocus(target); else bump(focusId, dir);
  }

  /* ------------------------------------------------------------------ */
  /* Pictures on the cards                                                */
  /* ------------------------------------------------------------------ */
  // One at a time, and only shown while nothing moves. Where the pixels of the TV are: its graphics plane has
  // 1920x1080, so more than one pixel per px would only cost time.
  const PX = IS_TV ? 1 : Math.min(2, window.devicePixelRatio || 1);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let painting = null;

  // the cards that should show another picture than they do, the most visible first
  function nextWish() {
    let best = null;
    for (const r of rows) {
      const u = ui.get(r.key);
      if (!u || u.type === 'tiles' || (u.type === 'small' && !u.armed)) continue;
      const big = u.type === 'big', middle = u.strip.open == null ? 0 : u.strip.open;
      u.strip.cards.forEach((card, k) => {
        const it = items.get(itemIdOf(card.key)), want = it && pictureFor(it, card, big);
        if (want === undefined || !it) return;
        if ((want ? want.key : '') === card.shown) { writeText(card, textFor(it, big), false); return; }
        const far = (big ? 0 : 100) + Math.abs(k - middle);
        if (!best || far < best.far) best = { far, card, want, it, u, big };
      });
    }
    return best;
  }

  async function make(want) {
    const get = url => (url ? pictures.load(url) : null);
    const [still, cover, logo, icon] = await Promise.all([get(want.still), get(want.cover), get(want.logo), get(want.icon && want.icon.url)]);
    const main = still || cover;
    const bitmap = main && await pictures.paint({ W: want.W, H: want.H, px: PX, radius: want.radius, title: want.title, artist: want.artist,
      still, cover, focus: want.focus, logo, icon: icon ? { image: icon, color: want.icon.color, fit: want.icon.fit } : null });
    if (!bitmap) broken.set(want.still || want.cover, Date.now());        // the next title moves up
    return bitmap;
  }

  async function paintAll() {
    for (let job = nextWish(); job; job = nextWish()) {
      const { card, want, it, u, big } = job;
      const bitmap = want ? await make(want) : null;
      if (want && !bitmap) continue;
      while (performance.now() < busyUntil) await sleep(40);              // never while something moves
      const now = u.strip.card(card.key) === card && pictureFor(it, card, big);
      if (now === false || (now ? now.key : '') !== (want ? want.key : '')) { if (bitmap) bitmap.close(); continue; }      // changed meanwhile
      const seen = card.el.classList.contains('open') && !document.hidden;
      if (bitmap) u.strip.paint(card, bitmap, seen); else u.strip.bare(card);
      card.shown = want ? want.key : '';
      // where pictures.js has put the icon of the app, and on which side of it there is nothing but background
      card.badge = !want || !want.icon ? null : want.cover ? { x: 34, y: 34, size: 52, free: 1 } : { x: want.W - 92, y: want.H - 92, size: 58, free: -1 };
      writeText(card, textFor(it, big), seen);                             // text and picture change in the same moment
      await sleep(30);
    }
  }
  function paintCards() {
    if (!painting) painting = paintAll().catch(e => console.error('pictures', e)).then(() => { painting = null; });
    return painting;
  }

  // While the focus rests on the first row, the open card goes once through what else is on in that app.
  let nextTimer = 0, roundKey = '', roundLeft = 0;
  function startRound() {
    clearTimeout(nextTimer);
    const u = ui.get('favs'), list = u && u.strip.pointed == null && focusId && focusId.startsWith('favs|') ? titlesOf(itemIdOf(focusId)) : [];
    if (roundKey !== focusId) { roundKey = focusId; roundLeft = list.length - 1; }
    if (list.length < 2 || roundLeft <= 0 || (itemIdOf(focusId) === SPOTIFY && nowPlaying())) return;
    nextTimer = setTimeout(() => {
      if (document.hidden || mode !== 'home' || geminiModalOpen || document.body.classList.contains('idle')) { startRound(); return; }
      const id = itemIdOf(focusId);
      turn.set(id, (turn.get(id) || 0) + 1);
      roundLeft--;
      paintCards().then(startRound);
    }, NEXT_MS);
  }

  // Coming home again: the closed cards have something else to show the next time they are opened.
  let turnedAt = Date.now();
  function turnTitles() {
    if (Date.now() - turnedAt < 60000) return;
    turnedAt = Date.now();
    const u = ui.get('favs'), open = u && u.strip.open != null ? itemIdOf(u.strip.cards[u.strip.open].key) : '';
    for (const id of Object.keys(TITLE_APPS)) if (id !== open) turn.set(id, (turn.get(id) || 0) + 1);
    if (open && titlesOf(open).length) turn.set('photos', (turn.get('photos') || 0) + 1);
    roundKey = '';
  }

  /* ------------------------------------------------------------------ */
  /* The small panel below the top bar: forecast, sound output           */
  /* ------------------------------------------------------------------ */
  const deg = v => String(Math.round(v)).replace('-', '−') + '°';
  const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const num = v => typeof v === 'number' && isFinite(v);
  const at = (arr, i) => (Array.isArray(arr) && num(arr[i]) ? arr[i] : null);
  const panelEl = $('panel');

  // any field may be missing: open-meteo answers vary, the backend may send {error}
  function forecastDays() {
    const d = (lastWeather && lastWeather.daily) || {}, days = Array.isArray(d.time) ? d.time : [], out = [];
    for (let i = 0; i <= 5; i++) {
      const lo = at(d.temperature_2m_min, i), hi = at(d.temperature_2m_max, i);
      if (lo == null || hi == null) break;
      const date = days[i] ? new Date(days[i] + 'T12:00:00') : new Date(Date.now() + i * 86400000), rain = at(d.precipitation_probability_max, i);
      out.push({ name: i === 0 ? 'Heute' : WEEKDAY[date.getDay()] || '', icon: (WMO_MAP[at(d.weather_code, i)] || ['cloud'])[0], lo: deg(lo), hi: deg(hi),
        rain: rain != null && rain >= 30 ? Math.round(rain) + ' %' : '' });
    }
    return out;
  }

  function fillPanel(key) {
    panelEl.textContent = '';
    const line = (a, b) => { const l = h('div', 'p-line'); l.appendChild(h('b', '', a)); l.appendChild(h('span', '', b)); panelEl.appendChild(l); };
    if (key === 'bar:audio') { line($('audio').dataset.name || 'Ton', $('audio').dataset.sub || ''); return; }
    const cur = lastWeather && lastWeather.current;
    if (!cur || !num(cur.temperature_2m)) { line('Wetter', weatherFailed ? 'gerade nicht verfügbar' : 'wird geladen'); return; }
    const felt = num(cur.apparent_temperature) ? 'gefühlt ' + deg(cur.apparent_temperature) : '';
    line(placeName() || 'Wetter', [(WMO_MAP[cur.weather_code] || ['', 'Bewölkt'])[1], felt, weatherFailed ? 'Stand von vorhin' : ''].filter(Boolean).join(' · '));
    const days = h('div', 'p-days');
    for (const x of forecastDays()) {
      const c = h('div', 'p-day');
      c.appendChild(h('span', 'p-name', x.name));
      c.insertAdjacentHTML('beforeend', '<span class="p-icon">' + svg(x.icon) + '</span>');
      c.appendChild(h('b', '', x.hi));
      c.appendChild(h('span', 'p-low', x.lo));
      c.appendChild(h('span', 'p-rain', x.rain));
      days.appendChild(c);
    }
    panelEl.appendChild(days);
  }

  let panelKey = '';
  function showPanel(key) {
    const wanted = key === 'bar:weather' || key === 'bar:audio' ? key : '';
    if (wanted && wanted !== panelKey) fillPanel(wanted);
    panelKey = wanted;
    panelEl.classList.toggle('on', !!wanted);
  }
  const refreshPanel = () => { if (panelKey) fillPanel(panelKey); };

  /* ------------------------------------------------------------------ */
  /* Launching: the card grows to the whole screen and turns black on    */
  /* the way, the app's icon goes to the middle and stays there until    */
  /* the app takes over; on the way back it all shrinks into the card.   */
  /* ------------------------------------------------------------------ */
  // One layer in the size of the big card and the icon, both only scaled (a full screen layer would cost the app's memory).
  const launchEl = $('launch'), launchPic = $('launch-pic'), launchDark = $('launch-dark'), launchArt = $('launch-art');
  const ART = 200;                                 // size of the icon in the middle, see style.css
  const OVER = 1.05;                               // a little larger than the screen: the round corners stay outside
  let leaveTimer = 0, plateTimer = 0, plateUp = false, plateAnims = [];
  const at2d = (x, y, sx, sy) => 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) scale(' + sx.toFixed(4) + ',' + (sy == null ? sx : sy).toFixed(4) + ')';
  const plateAt = r => at2d(r.left, r.top, r.width / BIG.W, r.height / BIG.h);
  const FULL = at2d(-VIEW_W * (OVER - 1) / 2, -VIEW_H * (OVER - 1) / 2, VIEW_W * OVER / BIG.W, VIEW_H * OVER / BIG.h);
  const artAt = (cx, cy, size) => at2d(cx - size / 2, cy - size / 2, size / ART);
  const ART_REST = artAt(VIEW_W / 2, VIEW_H / 2, ART);

  function stopPlate() {
    clearTimeout(plateTimer);
    for (const a of plateAnims) a.cancel();
    plateAnims = [];
    plateUp = false;
    launchEl.classList.remove('on');
    launchArt.classList.remove('on');
  }

  // put the card's picture, colour and icon on the plate
  function dressPlate(card, it, face) {
    const ctx = launchPic.getContext('2d'), open = card && card.el.classList.contains('open'), shown = open && card.pic.lastElementChild;
    ctx.clearRect(0, 0, launchPic.width, launchPic.height);
    if (shown) {
      ctx.drawImage(shown, 0, 0, launchPic.width, launchPic.height);
      const b = card.badge, k = shown.width / BIG.W, s = b && b.size + 4;      // the icon leaves the picture: what is beside it fills its place
      if (b) ctx.drawImage(shown, (b.x - 2 + b.free * s) * k, (b.y - 2) * k, s * k, s * k, b.x - 2, b.y - 2, s, s);
    }
    launchEl.style.background = shown ? '#000' : card ? getComputedStyle(open ? card.pic : card.face).background : '#000';
    const look = card && card.look, img = look && it && it.icon;
    launchArt.className = img ? 'tile' : 'type';
    launchArt.style.background = img ? 'center / ' + Math.round(badgeFit(look) * 100) + '% no-repeat url("' + it.icon + '") ' + ownColor(look) : 'none';
    launchArt.innerHTML = img ? '' : face || '';
    if (!img && !face && it) launchArt.appendChild(h('b', '', it.title));
  }

  // Where the icon stands on the card: in the corner of a picture, in the middle of a plain card. A picture without an
  // icon (an input, or a small card): null, the icon only appears.
  function artFrom(card, r) {
    const b = card.badge;
    if (!card.shown || !card.el.classList.contains('open')) return artAt(r.left + r.width / 2, r.top + r.height / 2, Math.min(r.width, r.height) * 0.42);
    return b ? artAt(r.left + b.x + b.size / 2, r.top + b.y + b.size / 2, b.size) : null;
  }

  function growPlate(key, it, face) {
    stopPlate();
    const card = key && cardOf(key), r = key && rectOf(key);
    dressPlate(card, it, face);
    launchEl.classList.add('on');
    launchArt.classList.add('on');
    plateUp = true;
    const opts = { duration: 520, easing: 'cubic-bezier(.3, .7, .12, 1)', fill: 'both' };
    if (!r) {                                      // started from the top bar or a menu: a plain fade
      plateAnims = [launchEl.animate([{ transform: FULL, opacity: 0 }, { transform: FULL, opacity: 1 }], { duration: 260, easing: 'ease', fill: 'both' }),
        launchDark.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 1, fill: 'both' }),
        launchArt.animate([{ transform: artAt(VIEW_W / 2, VIEW_H / 2, ART * 0.8), opacity: 0 }, { transform: ART_REST, opacity: 1 }], opts)];
      return;
    }
    const from = artFrom(card, r), plain = !card.shown || !card.el.classList.contains('open');
    plateAnims = [launchEl.animate([{ transform: plateAt(r) }, { transform: FULL }], opts),
      // a picture stays a moment; a plain colour (often white) must not flash through the dark room
      launchDark.animate([{ opacity: 0 }, { opacity: 1 }], plain ? { duration: 220, easing: 'ease-out', fill: 'both' } : { duration: 420, delay: 60, easing: 'ease-in-out', fill: 'both' }),
      from ? launchArt.animate([{ transform: from }, { transform: ART_REST }], opts)
        : launchArt.animate([{ transform: ART_REST, opacity: 0 }, { transform: ART_REST, opacity: 1 }], { duration: 320, delay: 200, easing: 'ease', fill: 'both' })];
  }

  // Back into the card that has the focus now (Home may have moved it to the first card in the same moment).
  function shrinkPlate() {
    if (!plateUp) return;
    plateUp = false;
    const key = cardOf(focusId) ? focusId : null, card = key && cardOf(key), r = key && rectOf(key), it = key && items.get(itemIdOf(key));
    const old = plateAnims, move = { duration: 460, easing: 'cubic-bezier(.3, .7, .15, 1)', fill: 'both' };
    const fade = (delay, ms) => ({ delay, duration: ms, easing: 'ease', fill: 'both' });
    const gone = [{ opacity: 1 }, { opacity: 0 }];
    if (r) {
      dressPlate(card, it);
      launchArt.classList.add('on');
      const to = artFrom(card, r);
      plateAnims = [launchEl.animate([{ transform: FULL }, { transform: plateAt(r) }], move), launchDark.animate(gone, fade(40, 320)),
        launchArt.animate([{ transform: ART_REST }, { transform: to || ART_REST }], move), launchEl.animate(gone, fade(400, 120)), launchArt.animate(gone, to ? fade(400, 120) : fade(0, 160))];
    } else {
      plateAnims = [launchEl.animate([{ transform: FULL, opacity: 1 }, { transform: FULL, opacity: 0 }], fade(0, 260)), launchDark.animate([{ opacity: 1 }, { opacity: 1 }], fade(0, 1)),
        launchArt.animate([{ transform: ART_REST, opacity: 1 }, { transform: ART_REST, opacity: 0 }], fade(0, 200))];
    }
    for (const a of old) a.cancel();
    busyUntil = performance.now() + 540;
    clearTimeout(plateTimer);
    plateTimer = setTimeout(stopPlate, 540);
  }

  function restoreView() {
    clearTimeout(leaveTimer);
    if (plateUp) requestAnimationFrame(shrinkPlate);
  }

  // it: the item (for its icon). face: what stands in the middle instead of an icon (markup).
  function launchId(id, title, key, params, it, face) {
    growPlate(key, it, face);
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(restoreView, 7000);      // nothing took over: come back
    if (!IS_TV) { setTimeout(() => { restoreView(); toast('Starte ' + title); }, 1400); return Promise.resolve(); }
    return luna(SAM + 'launch', params ? { id, params } : { id }).catch(err => {
      restoreView();
      toast('„' + title + '“ lässt sich nicht starten' + (err && err.message ? ' (' + err.message + ')' : ''));
    });
  }

  function openSettings(params, failed) {
    if (!IS_TV) { toast('Nur auf dem TV verfügbar'); return; }
    luna(SAM + 'launch', Object.assign({ id: SETTINGS }, params ? { params } : null)).catch(() => toast(failed));
  }

  function activate(key) {
    if (key === 'bar:weather') { openWeatherApp(null); return; }
    if (key === 'bar:gemini') { openGeminiModal(); return; }
    if (key === 'bar:audio') { openAudioSettings(); return; }
    if (tiles.has(key)) { activateTile(tiles.get(key)); return; }
    const it = items.get(itemIdOf(key));
    if (!it) return;
    if (it.id === WETTER_APP) openWeatherApp(key);
    else if (it.kind === 'util') openMoreMenu();
    else launchId(it.id, it.title, key, null, it);
  }

  // Straight to the title on the open card. The app decides what it does with it; if it refuses, it opens as usual.
  function watchTitle(key, t) {
    const it = items.get(itemIdOf(key));
    if (it) launchId(it.id, it.title, key, t.open, it);
  }

  /* ------------------------------------------------------------------ */
  /* Smart home actions (optimistic: the tile switches at once)          */
  /* ------------------------------------------------------------------ */
  function popTile(id, failed) {           // a tile that was pressed gives way, one that failed shakes its head
    const el = tileEls.get(id);
    if (!el) return;
    const steps = failed ? ['0 0', '-7px 0', '7px 0', '-5px 0', '0 0'].map(translate => ({ translate })) : [1, 0.965, 1].map(scale => ({ scale }));
    el.animate(steps, { duration: failed ? 380 : 260, easing: 'ease' });
  }

  // Commands and polls can overlap (a poll started before a command answers after it; two quick presses
  // send two commands). smartEpoch changes with every command, and a poll that started under an older epoch
  // is dropped, so it can never paint a state from before the command. cmdSeq marks the newest command per
  // device: only that one may write the model or clear the optimistic state.
  let smartRefreshTimer = 0, smartEpoch = 0, pollSeq = 0, pollApplied = 0;
  const cmdSeq = new Map();       // mac -> number of the newest command

  function refreshMenu() { if (mode === 'menu' && menuRefresh) menuRefresh(); }

  async function smartSet(devs, on, brightness, tileId, tone) {   // tone: { color: "#rrggbb" } or { kelvin }
    if (!devs.length) return [];
    smartEpoch++;
    const until = Date.now() + 5000;
    const seqs = devs.map(d => {
      const n = (cmdSeq.get(d.id) || 0) + 1;
      cmdSeq.set(d.id, n);
      // a colour that was just sent stays while a second command (brightness) runs
      const before = pending.get(d.id);
      pending.set(d.id, { state: on ? 'on' : 'off', brightness: brightness != null ? brightness : null,
        tone: tone || (before && before.until > Date.now() ? before.tone : null), until, seq: n });
      return n;
    });
    renderTiles();
    if (tileId) popTile(tileId);
    refreshMenu();
    const results = await Promise.all(devs.map(d => {
      const body = { id: d.id, state: on ? 'on' : 'off' };
      if (brightness != null) body.brightness = brightness;
      if (tone) Object.assign(body, tone);
      return api('/api/smarthome/set', body).catch(() => ({ status: 'error', error: 'Smart-Home-Server nicht erreichbar' }));
    }));
    smartEpoch++;
    const failed = devs.filter((d, i) => !results[i] || results[i].status !== 'ok');
    let changed = false;
    devs.forEach((d, i) => {
      if (cmdSeq.get(d.id) !== seqs[i]) return;          // a newer command for this device owns its state
      if (failed.includes(d)) { pending.delete(d.id); return; }
      const m = state.smart && state.smart.find(x => x.id === d.id);   // keep the new state until the next poll confirms it
      if (m) {
        m.state = on ? 'on' : 'off'; m.online = true;
        if (brightness != null) m.brightness = brightness;
        if (tone) Object.assign(m, toneFields(tone));
        changed = true;
      }
    });
    if (failed.length) {
      const err = results.find(r => r && r.status !== 'ok');
      toast((failed.length === 1 ? failed[0].name : plural(failed.length, 'Gerät', 'Geräte')) + ': ' + ((err && err.error) || 'nicht erreichbar'), 3600);
      if (tileId) popTile(tileId, true);
    }
    if (changed || failed.length) { renderTiles(); refreshMenu(); }   // e.g. the new colour at once, not with the next poll
    clearTimeout(smartRefreshTimer);
    smartRefreshTimer = setTimeout(fetchSmartDevices, 1500);
    return failed;
  }

  function activateTile(t) {
    if (t.kind === 'display') { screenOff(); return; }
    if (t.kind === 'spotify') { setAmbientMode(state.ambient && state.ambient.mode !== 'off' ? 'off' : ambientOnMode()); popTile(t.id); return; }
    if (t.kind === 'dev') {
      if (t.offline) { toast(t.title + ' ist gerade nicht erreichbar'); popTile(t.id, true); fetchSmartDevices(); return; }
      smartSet([t.dev], t.dev.state !== 'on', null, t.id);
      return;
    }
    roomSet(t, !t.on);   // room: anything on -> all off, otherwise all on
  }

  function screenOff() {
    toast('Das Display geht aus, der Ton läuft weiter');
    setTimeout(() => {
      // Backend first; fall back to a direct luna call if it is down, slow or reports failure.
      api('/api/quick', { action: 'screen_off' }, 4000).then(data => {
        if (!data || data.success !== true) throw new Error('screen_off failed');
      }).catch(() => {
        if (IS_TV) luna('luna://com.webos.service.tvpower/power/turnOffScreen', {}).catch(() => toast('Display ließ sich nicht ausschalten'));
      });
    }, 600);
  }

  async function fetchSmartDevices() {
    const seq = ++pollSeq, epoch = smartEpoch;
    let devs;
    try {
      devs = await api('/api/smarthome/devices', undefined, 8000);
      if (!Array.isArray(devs)) throw new Error('bad reply');
    } catch (e) {                               // backend down: keep showing what we have, say so after 2 misses
      if (seq < pollApplied) return;
      smartFails++;
      if (smartFails === 2) { renderTiles(); refreshMenu(); }
      return;
    }
    if (seq < pollApplied || epoch !== smartEpoch) return;   // an answer from before a newer poll or a command
    pollApplied = seq;
    devs = normDevices(devs);
    const wasDown = smartFails >= 2;
    smartFails = 0;
    smartFresh = true;
    const now = Date.now();
    for (const [id, p] of pending) {        // a fresh reading that agrees ends the optimistic phase
      const d = devs.find(x => x.id === id);
      const same = d && d.state === p.state && (p.brightness == null || d.brightness == null || Math.abs(d.brightness - p.brightness) < 2) &&
        (!p.tone || (p.tone.kelvin ? d.kelvin === p.tone.kelvin : String(d.color).toLowerCase() === p.tone.color));
      if (p.until < now || same) pending.delete(id);
    }
    const changed = JSON.stringify(devs) !== JSON.stringify(state.smart);
    state.smart = devs;
    if (changed || wasDown) {
      if (changed) { try { localStorage.setItem(SMART_CACHE_KEY, JSON.stringify(devs)); } catch (e) { /* ignore */ } }
      renderTiles();
      refreshMenu();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Menu: a sheet on the right                                           */
  /* ------------------------------------------------------------------ */
  const menuEl = $('menu'), menuList = $('menu-list'), menuSwatch = $('menu-swatch');
  // Every menu is one list. Entries:
  //   action  { label, hint, action, danger, on (current choice: check mark), sub (opens a submenu: chevron), swatch }
  //   toggle  { label, hint, toggle: true|false, action }                       (a switch on the right)
  //   slider  { label, slider: { min, max, step, wrap, bar }, value(), text(v), hint(), change(v), full() }
  //           left and right move it (held/fast presses: 3 steps), OK = action or close, left never leaves the menu
  // Row heights are constants (style.css: height + 4 px gap), so scrolling and the cursor never read layout.
  // A menu with `grid: <columns>` shows its entries as colour swatches instead; the arrow keys move between them.
  const MENU_CLIP_H = 704, ROW_H = 68, SLIDER_H = 112;
  let menu = null;              // { entries, index, back, onClose, rows, tops, grid }
  let menuArmed = true;         // OK only counts after the key that opened the menu was released
  let menuRefresh = null;       // rebuilds the open menu in place (live smart home state)
  let menuCursor = null;

  function menuHead(def) {
    $('menu-title').textContent = def.title;
    $('menu-sub').textContent = def.sub || '';
    menuSwatch.hidden = !def.swatch;
  }

  function menuRow(entry, i) {
    const row = h('div', 'mi' + (entry.danger ? ' danger' : '') + (entry.on ? ' on' : '') + (entry.slider ? ' slider' : ''));
    row.setAttribute('role', entry.slider ? 'slider' : 'menuitem');
    const top = h('div', 'mi-line'), right = h('span', 'mi-right'), hint = h('span', 'mi-hint', entry.slider ? '' : (entry.hint || ''));
    top.appendChild(h('span', 'mi-label', entry.label));
    right.appendChild(hint);
    if (entry.swatch) right.appendChild(h('i', 'mi-swatch')).style.background = entry.swatch;
    if (entry.on) right.insertAdjacentHTML('beforeend', '<span class="mi-mark">' + svg('check') + '</span>');
    if (entry.sub) right.insertAdjacentHTML('beforeend', '<span class="mi-mark sub">' + svg('chevron') + '</span>');
    if (typeof entry.toggle === 'boolean') right.appendChild(h('i', 'mi-switch' + (entry.toggle ? ' on' : '')));
    top.appendChild(right);
    row.appendChild(top);
    const parts = { row, hint };
    if (entry.slider) {
      const bar = h('div', 'mi-bar ' + (entry.slider.bar || 'level'));
      bar.appendChild(h('i', 'mi-fill'));
      bar.appendChild(h('span', 'mi-knob')).appendChild(h('b', ''));
      row.appendChild(bar);
      parts.bar = bar;
      bindSliderPointer(bar, i);
    }
    row.addEventListener('mousemove', e => { if (menu && menu.index !== i && pointerMoved(e)) menuFocus(i); });
    row.addEventListener('click', e => {
      if (entry.slider && parts.bar.contains(e.target)) return;   // a click on the bar sets the value (bindSliderPointer)
      menuFocus(i); menuSelect();
    });
    return parts;
  }

  function menuCell(entry, i) {
    const row = h('div', 'mg' + (entry.on ? ' on' : '') + (entry.ring ? ' ' + entry.ring : ''));
    row.setAttribute('role', 'menuitem');
    const c = parseColor(entry.swatch);
    row.style.setProperty('--sw', entry.swatch || '');
    row.style.setProperty('--ink', c ? inkOn(c) : '#fff');
    row.appendChild(h('span', '', entry.label));
    if (entry.on) row.insertAdjacentHTML('beforeend', '<span class="mg-check">' + svg('check') + '</span>');
    row.addEventListener('mousemove', e => { if (menu && menu.index !== i && pointerMoved(e)) menuFocus(i); });
    row.addEventListener('click', () => { menuFocus(i); menuSelect(); });
    return { row };
  }

  function gridMove(dir) {
    const cols = menu.grid, i = menu.index, last = menu.entries.length - 1;
    let to = -1;
    if (dir === 'left') to = i % cols ? i - 1 : -1;
    else if (dir === 'right') to = i % cols < cols - 1 && i < last ? i + 1 : -1;
    else if (dir === 'up') to = i - cols;
    else to = i + cols <= last ? i + cols : (Math.floor(i / cols) < Math.floor(last / cols) ? last : -1);
    if (to >= 0) menuFocus(to); else nudge(menu.rows[i].row, dir);
  }

  function openMenu(def) {
    const reopen = (mode === 'menu') && menu;
    if (menu && menu.onClose && menu.onClose !== def.onClose) menu.onClose();   // e.g. the colour picker sends its last value
    menu = { entries: def.entries, index: Math.max(0, Math.min(def.index || 0, def.entries.length - 1)),
      back: def.back || null, onClose: def.onClose || null, rows: [], tops: [], grid: def.grid || 0 };
    menuRefresh = def.refresh || null;
    menuHead(def);
    $('menu-hint').textContent = def.hint || '';
    menuList.textContent = '';
    menuList.className = def.grid ? 'grid' : '';
    menuCursor = null;
    if (!def.grid) {
      menuCursor = h('div', '');
      menuCursor.id = 'menu-cursor';
      menuList.appendChild(menuCursor);
    }
    let y = 0;
    def.entries.forEach((entry, i) => {
      const parts = def.grid ? menuCell(entry, i) : menuRow(entry, i);
      menu.rows.push(parts);
      menu.tops.push(y);
      y += entry.slider ? SLIDER_H : ROW_H;
      menuList.appendChild(parts.row);
      if (entry.slider) paintSlider(i);
    });
    menu.height = y;
    menuEl.hidden = false;
    mode = 'menu';
    menuArmed = reopen ? menuArmed : !okDown;
    menuFocus(menu.index, !reopen);
    requestAnimationFrame(() => { if (menu) document.body.classList.add('menu-open'); });
  }

  function menuFocus(i, instant) {
    if (!menu || !menu.entries.length) return;
    menu.index = Math.max(0, Math.min(menu.entries.length - 1, i));
    menu.rows.forEach((p, j) => p.row.classList.toggle('focused', j === menu.index));
    if (menu.grid) { menuList.style.transform = ''; return; }
    const top = menu.tops[menu.index], hgt = (menu.entries[menu.index].slider ? SLIDER_H : ROW_H) - 4;
    if (menuCursor) {
      if (instant) menuCursor.style.transition = 'none';
      menuCursor.style.transform = 'translateY(' + top + 'px)';
      menuCursor.style.height = hgt + 'px';
      if (instant) { void menuCursor.offsetWidth; menuCursor.style.transition = ''; }
    }
    // keep the focused row near the middle of the clip
    const scroll = Math.max(0, Math.min(menu.height - 4 - MENU_CLIP_H, top - (MENU_CLIP_H - hgt) / 2));
    menuList.style.transform = scroll > 0 ? 'translateY(' + (-Math.round(scroll)) + 'px)' : '';
  }

  function menuSelect() {
    const entry = menu && menu.entries[menu.index];
    if (!entry) return;
    if (entry.action) entry.action();
    else if (entry.slider) closeMenu();          // OK on a slider: done
  }

  function closeMenu() {
    const done = menu && menu.onClose;
    menu = null;
    menuRefresh = null;
    if (done) done();
    if (mode === 'menu') mode = 'home';
    flushRender();
    document.body.classList.remove('menu-open');
    setTimeout(() => { if (!menu) menuEl.hidden = true; }, 320);
  }

  function menuBack() {
    const back = menu && menu.back;
    if (back) back(); else closeMenu();
  }

  /* sliders */
  function sliderValue(entry) {
    const s = entry.slider, v = Number(entry.value());
    return Math.max(s.min, Math.min(s.max, isFinite(v) ? v : s.min));
  }

  function paintSlider(i) {
    const entry = menu && menu.entries[i], p = menu && menu.rows[i];
    if (!entry || !p || !p.bar) return;
    const s = entry.slider, v = sliderValue(entry);
    p.bar.style.setProperty('--p', ((v - s.min) / (s.max - s.min)).toFixed(4));
    if (entry.full) p.bar.style.setProperty('--full', entry.full());
    const extra = entry.hint ? entry.hint() : '';
    p.hint.textContent = (extra ? extra + ', ' : '') + entry.text(v);
  }

  let sliderLastKey = 0;
  function sliderStep(dir, e) {
    const entry = menu.entries[menu.index], s = entry.slider;
    const now = Date.now();
    const fast = e && (e.repeat || now - sliderLastKey < 260) ? 3 : 1;   // held key, or the phone app repeating
    sliderLastKey = now;
    const cur = sliderValue(entry);
    let v = cur + dir * s.step * fast;
    if (s.wrap) v = ((v - s.min) % (s.max - s.min + s.step) + (s.max - s.min + s.step)) % (s.max - s.min + s.step) + s.min;
    else v = Math.max(s.min, Math.min(s.max, v));
    if (v === cur) { nudge(menu.rows[menu.index].bar, dir < 0 ? 'left' : 'right'); return; }
    sliderSet(menu.index, v);
  }

  function sliderSet(i, v) {
    const entry = menu.entries[i];
    entry.change(v);
    for (let j = 0; j < menu.entries.length; j++) if (menu.entries[j].slider) paintSlider(j);   // linked sliders ("aktiv")
    if (menu.paint) menu.paint();
  }

  // Magic Remote: click or drag on a slider bar
  function bindSliderPointer(bar, i) {
    const at = e => {
      if (!menu || !menu.entries[i] || !menu.entries[i].slider) return;
      const s = menu.entries[i].slider, b = bar.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (e.clientX - b.left) / Math.max(1, b.width)));
      const v = Math.round((s.min + f * (s.max - s.min)) / s.step) * s.step;
      menuFocus(i);
      sliderSet(i, Math.max(s.min, Math.min(s.max, v)));
    };
    bar.addEventListener('mousedown', e => { e.stopPropagation(); at(e); });
    bar.addEventListener('mousemove', e => { if (e.buttons & 1) at(e); });
  }

  // Sends the newest value only: while a request runs, later values wait and only the last one goes out.
  const senders = new Map();
  function sendLatest(key, fn) {
    let s = senders.get(key);
    if (!s) { s = { busy: false, next: null }; senders.set(key, s); }
    if (s.busy) { s.next = fn; return; }
    s.busy = true;
    Promise.resolve().then(fn).catch(() => {}).then(() => {
      s.busy = false;
      const n = s.next;
      s.next = null;
      if (n) sendLatest(key, n);
    });
  }

  // Brightness while it is being changed: the slider shows this, not the (older) lamp state
  const drafts = new Map();       // mac -> {value, at}
  const draftOf = (id, field) => { const x = drafts.get(id + field); return x && Date.now() - x.at < 4000 ? x.value : null; };
  let draftTimer = 0;
  function setLevel(d, v) {
    drafts.set(d.id + 'bri', { value: v, at: Date.now() });
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => sendLatest(d.id, () => smartSet([d], true, v, null).then(failed => {
      if (failed && failed.length) drafts.delete(d.id + 'bri');
    })), 160);   // the lamp follows once the value rests a moment (no request per key)
  }

  function openCardMenu(id) {
    if (id === 'bar:weather' || itemIdOf(id) === WETTER_APP) {
      openMenu({
        title: 'Wetter', sub: placeName(),
        entries: [
          { label: 'WetterOnline öffnen', action: () => { closeMenu(); openWeatherApp(cardOf(id) ? id : null); } },
          { label: 'Wetter aktualisieren', action: () => { closeMenu(); fetchWeather(true); } }
        ]
      });
      return;
    }
    if (id === 'bar:gemini') { openGeminiModal(); return; }
    if (id === 'bar:audio') {
      openMenu({
        title: 'Ton', sub: $('audio').dataset.name || '',
        entries: [{ label: 'Ton-Einstellungen öffnen', action: () => { closeMenu(); openAudioSettings(); } }]
      });
      return;
    }
    if (tiles.has(id)) { openTileMenu(id); return; }
    const itemId = itemIdOf(id);
    const it = items.get(itemId);
    if (!it) return;
    if (it.kind === 'util') { openMoreMenu(); return; }
    const pinned = prefs.favorites.includes(itemId), t = titleOf(itemId), card = cardOf(id);
    const entries = [];
    // the title that is on the card right now; only for apps that take one along (backend: "open")
    if (t && t.open && card && card.shown) entries.push({ label: '„' + t.title + '“ ansehen', action: () => { closeMenu(); watchTitle(id, t); } });
    entries.push({ label: it.kind === 'input' ? 'Umschalten' : 'App öffnen', action: () => { closeMenu(); activate(id); } });
    if (pinned) entries.push({ label: 'Nicht mehr anheften', action: () => { closeMenu(); setFavorite(itemId, false); } });
    else entries.push({ label: 'In der ersten Reihe anheften', action: () => { closeMenu(); setFavorite(itemId, true); } });
    if (pinned && favIds.includes(itemId) && prefs.favorites.filter(x => favIds.includes(x)).length > 1) {
      entries.push({ label: 'Verschieben', action: () => { closeMenu(); startMove(itemId); } });
    }
    entries.push({ label: 'Ausblenden', danger: true, action: () => { closeMenu(); setHidden(itemId, true); } });
    openMenu({ title: it.title, sub: it.kind === 'input' ? it.sub : (lastUse(itemId) ? 'Zuletzt ' + ago(lastUse(itemId)) : ''), entries });
  }

  function openTileMenu(id, index) {
    const t = tiles.get(id);
    if (!t) { closeMenu(); return; }
    const again = () => openTileMenu(id, menu ? menu.index : 0);
    if (t.kind === 'spotify') { openAmbientMenu(index || 0); return; }
    if (t.kind === 'display') {
      openMenu({
        title: 'Display aus', sub: 'Der Ton läuft weiter',
        hint: 'Nur das Bild geht aus. Jede Taste der Fernbedienung schaltet es wieder ein.',
        entries: [{ label: 'Jetzt ausschalten', action: () => { closeMenu(); screenOff(); } }]
      });
      return;
    }
    if (t.kind === 'dev') {
      const d = t.dev, caps = d.capabilities || [], light = d.type === 'light';
      const entries = [{ label: light ? 'Licht' : 'Steckdose', hint: t.offline ? 'nicht erreichbar' : '',
        toggle: d.state === 'on' && !t.offline, action: () => { activateTile(tiles.get(id) || t); } }];
      if (light) {
        entries.push({
          label: 'Helligkeit', slider: { min: 10, max: 100, step: 5, bar: 'level' },
          value: () => { const x = draftOf(d.id, 'bri'); return x != null ? x : (typeof d.brightness === 'number' ? d.brightness : 100); },
          text: v => Math.round(v) + ' %',
          hint: () => (d.state === 'on' ? '' : 'schaltet ein'),
          change: v => setLevel(d, v)
        });
      }
      if (light && (caps.includes('color') || caps.includes('white'))) {
        entries.push({ label: 'Farbe', hint: toneName(d), sub: true, swatch: d.state === 'on' && d.color ? d.color : null,
          action: () => openToneMenu(id, () => openTileMenu(id, entries.findIndex(x => x.label === 'Farbe'))) });
      }
      entries.push({ label: 'Hauptraum wechseln', hint: d.room, sub: true, action: () => openRoomPicker(again) });
      openMenu({ title: d.name, sub: d.room, entries, index, refresh: again });
      return;
    }
    // room
    const gone = t.devs.filter(d => d.online === false).length;
    const entries = [
      { label: 'Alle einschalten', action: () => roomSet(t, true) },
      { label: 'Alle ausschalten', action: () => roomSet(t, false) }
    ];
    for (const d of t.devs) {
      const off = d.online === false;
      entries.push({ label: d.name, hint: d.state === 'on' || off ? tileState(d) : '', toggle: d.state === 'on' && !off,
        action: () => { if (off) toast(d.name + ' ist gerade nicht erreichbar'); else smartSet([d], d.state !== 'on', null, id); } });
    }
    entries.push({ label: 'Als Hauptraum zeigen', action: () => { setMainRoom(t.room); closeMenu(); } });
    openMenu({ title: t.room, sub: t.state + (gone && gone < t.devs.length ? ', ' + gone + ' nicht erreichbar' : ''), entries, index, refresh: again });
  }

  function roomSet(t, on) {
    const reachable = t.devs.filter(d => d.online !== false);
    if (!reachable.length) { toast(t.room + ': kein Gerät erreichbar'); popTile(t.id, true); fetchSmartDevices(); return; }
    smartSet(reachable, on, null, t.id);
  }

  // colours and white tones for WiZ lights (white needs caps "white", colours need "color")
  const TONES = [
    { label: 'Warmweiß', hint: '2700 K', kelvin: 2700 },
    { label: 'Neutralweiß', hint: '4000 K', kelvin: 4000 },
    { label: 'Tageslicht', hint: '6500 K', kelvin: 6500 },
    { label: 'Rot', color: '#ff0000' },
    { label: 'Orange', color: '#ff6000' },
    { label: 'Gelb', color: '#ffc000' },
    { label: 'Grün', color: '#00ff20' },
    { label: 'Türkis', color: '#00ffc0' },
    { label: 'Blau', color: '#0030ff' },
    { label: 'Lila', color: '#8000ff' },
    { label: 'Pink', color: '#ff0080' }
  ];
  // a white tone as the eye sees it in a room (4000 K looks white, not peach); used wherever a lamp has a kelvin value
  function kelvinHex(k) {
    if (!k) return null;
    const steps = [[2200, [255, 158, 66]], [2700, [255, 184, 110]], [4000, [255, 228, 202]], [5000, [255, 244, 232]], [6500, [240, 246, 255]]];
    let i = 0;
    while (i < steps.length - 2 && k > steps[i + 1][0]) i++;
    const [k0, a] = steps[i], [k1, b] = steps[i + 1], t = Math.max(0, Math.min(1, (k - k0) / (k1 - k0)));
    return '#' + a.map((v, j) => Math.round(v + (b[j] - v) * t).toString(16).padStart(2, '0')).join('');
  }
  const toneFields = tone => ({ color: tone.color || kelvinHex(tone.kelvin), kelvin: tone.kelvin || null });
  function toneIs(d, x) {
    if (d.state !== 'on') return false;
    if (x.kelvin) return !!d.kelvin && Math.abs(d.kelvin - x.kelvin) < 150;
    return !d.kelvin && typeof d.color === 'string' && d.color.toLowerCase() === x.color;
  }

  function openToneMenu(id, back, index) {
    const t = tiles.get(id);
    if (!t || t.kind !== 'dev') { closeMenu(); return; }
    const d = t.dev, caps = d.capabilities || [];
    const tones = TONES.filter(x => caps.includes(x.kelvin ? 'white' : 'color'));
    const again = () => openToneMenu(id, back, menu ? menu.index : 0);
    const custom = !!toneName(d) && !TONES.some(x => toneIs(d, x));
    const entries = tones.map(x => ({ label: x.label, on: toneIs(d, x), swatch: x.color || kelvinHex(x.kelvin),
      action: () => smartSet([d], true, null, id, x.kelvin ? { kelvin: x.kelvin } : { color: x.color }) }));
    entries.push({ label: caps.includes('color') ? 'Eigene' : 'Stufenlos', on: custom, ring: caps.includes('color') ? 'hue' : 'white',
      action: () => openPicker(id, () => openToneMenu(id, back, entries.length - 1)) });
    const current = entries.findIndex(x => x.on);
    openMenu({ title: 'Farbe', sub: d.name, grid: 3, entries, index: index != null ? index : Math.max(0, current), refresh: again, back });
  }

  /* Colour picker: every colour (hue + saturation) and every white tone, live on the lamp. Three sliders in
     the same menu: up and down picks one, left and right moves it (held keys faster), OK closes, Back returns to the colours.
     The slider moved last is "aktiv" and decides whether the lamp gets a colour or a white tone. */
  const KELVIN_MIN = 2200, KELVIN_MAX = 6500;

  function hsvHex(h, s) {   // value is always full: the lamp's brightness is set separately
    const f = n => { const k = (n + h / 60) % 6; return 1 - s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return '#' + [f(5), f(3), f(1)].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  }
  function hexHsv(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return null;
    const [r, g, b] = [m[1], m[2], m[3]].map(x => parseInt(x, 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), c = max - min;
    let h = 0;
    if (c) h = max === r ? 60 * (((g - b) / c) % 6) : max === g ? 60 * ((b - r) / c + 2) : 60 * ((r - g) / c + 4);
    return { h: (h + 360) % 360, s: max ? c / max : 0 };
  }

  function openPicker(id, back) {
    const t = tiles.get(id);
    if (!t || t.kind !== 'dev') { closeMenu(); return; }
    const d = t.dev, caps = d.capabilities || [];
    const color = caps.includes('color'), white = caps.includes('white');
    if (!color && !white) { closeMenu(); return; }
    const hsv = (!d.kelvin && hexHsv(d.color)) || { h: 30, s: 1 };
    const p = {
      h: Math.round(hsv.h / 5) * 5 % 360, s: Math.round(hsv.s * 20) / 20,
      k: Math.max(KELVIN_MIN, Math.min(KELVIN_MAX, Math.round((d.kelvin || 2700) / 100) * 100)),
      white: !!d.kelvin || !color, dirty: false, timer: 0
    };
    const shown = () => (p.white ? kelvinHex(p.k) : hsvHex(p.h, p.s));
    const send = () => {
      clearTimeout(p.timer);
      if (!p.dirty) return;
      p.dirty = false;
      const tone = p.white ? { kelvin: p.k } : { color: hsvHex(p.h, p.s) };
      sendLatest(d.id, () => smartSet([d], true, null, null, tone));
    };
    const changed = () => {
      p.dirty = true;
      clearTimeout(p.timer);
      p.timer = setTimeout(send, 160);
    };
    const active = on => (on ? 'aktiv' : '');
    const entries = [];
    if (color) {
      entries.push({ label: 'Farbton', slider: { min: 0, max: 355, step: 5, wrap: true, bar: 'hue' },
        value: () => p.h, text: v => Math.round(v) + '°', hint: () => active(!p.white),
        change: v => { p.h = v; p.white = false; changed(); } });
      entries.push({ label: 'Sättigung', slider: { min: 0, max: 100, step: 5, bar: 'sat' },
        value: () => Math.round(p.s * 100), text: v => Math.round(v) + ' %', hint: () => active(!p.white), full: () => hsvHex(p.h, 1),
        change: v => { p.s = v / 100; p.white = false; changed(); } });
    }
    if (white) {
      entries.push({ label: 'Weißton', slider: { min: KELVIN_MIN, max: KELVIN_MAX, step: 100, bar: 'kelvin' },
        value: () => p.k, text: v => Math.round(v) + ' K', hint: () => (color ? active(p.white) : ''),
        change: v => { p.k = v; p.white = true; changed(); } });
    }
    openMenu({ title: color ? 'Eigene Farbe' : 'Eigener Weißton', sub: d.name, swatch: true, entries, back, onClose: send,
      index: p.white && white ? entries.length - 1 : 0,
      hint: 'Links und rechts verstellt den Regler, gedrückt halten geht schneller.' });
    menu.paint = () => { menuSwatch.style.background = shown(); };
    menu.paint();
  }

  /* ------------------------------------------------------------------ */
  /* Spotify-Licht: the backend colours a WiZ lamp with the cover of the */
  /* song that plays. The launcher only shows the state and changes the  */
  /* settings (mode, calibration); the backend does all the work.        */
  /* ------------------------------------------------------------------ */
  const AMBIENT_MODES = [
    { mode: 'off', label: 'Aus', hint: '' },
    { mode: 'spotify', label: 'Spotify', hint: 'Farbe des Songs' },
    { mode: 'ambilight', label: 'Ambilight', hint: 'Farben vom Bild' }
  ];
  const AMBIENT_SAMPLE = '#f07628';   // slider colours before any colour was seen
  const ambientDraft = {};            // calibration values being changed: key -> {value, at}
  let ambientTimer = 0, ambientModeSeq = 0;

  const ambientModeLabel = m => (AMBIENT_MODES.find(x => x.mode === m) || AMBIENT_MODES[1]).label;
  // mode OK switches on: the last one used (older versions saved 'tv' / 'all')
  const ambientOnMode = () => (AMBIENT_MODES.some(x => x.mode === prefs.ambientMode && x.mode !== 'off') ? prefs.ambientMode : 'spotify');
  const ambientLit = a => (a.state === 'active' || a.state === 'preview') && /^#[0-9a-f]{6}$/i.test(a.sent || '');
  const ambientTrouble = a => a.mode !== 'off' && a.state === 'error';

  function ambientTile(a) {
    const text = a.mode === 'off' ? 'Aus' : { active: ambientModeLabel(a.mode), preview: 'Vorschau', idle: 'Wartet auf Musik', lamp_off: 'Lampe aus',
      override: 'Pausiert', error: 'Nicht erreichbar', off: 'Aus' }[a.state] || '…';
    return { id: AMBIENT_TILE, kind: 'spotify', title: 'Spotify-Licht', state: text, on: a.mode !== 'off', offline: ambientTrouble(a), lamp: ambientLit(a) ? a.sent : '#1ed760' };
  }

  // one line saying what the lamp does right now (the backend's message is more specific when there is one)
  function ambientSentence(a) {
    if (a.mode === 'off') return 'Aus, die Lampe bleibt, wie sie ist';
    if (a.state === 'active') return a.source === 'screen' ? 'Die Lampe zeigt die Farben vom Bild' : 'Die Lampe zeigt die Farbe des Songs';
    if (a.state === 'preview') return 'Vorschau der Einstellung';
    if (a.message) return a.message;
    return a.mode === 'ambilight' ? 'Wartet auf Musik oder ein Bild' : 'Wartet auf Musik vom Fernseher';
  }

  // poll fast only while someone looks at it
  const ambientHot = () => focusId === AMBIENT_TILE || (!!focusId && itemIdOf(focusId) === SPOTIFY) || (mode === 'menu' && !!menu && !!menu.ambient);

  async function fetchAmbient() {
    const seq = ambientModeSeq;
    let a;
    try { a = await api('/api/spotify/ambient', undefined, 5000); } catch (e) { return; }   // backend down: the smart home row says so
    if (!a || typeof a.mode !== 'string' || seq !== ambientModeSeq) return;   // older backend without the feature: no tile
    applyAmbient(a);
  }

  function applyAmbient(a) {
    const before = JSON.stringify(state.ambient);
    state.ambient = a;
    if (JSON.stringify(a) === before) return;
    renderTiles();
    paintCards();                                    // another song: its cover comes onto the card, the text with it
    if (mode === 'menu' && menu && menu.ambient) {   // the open menu: header only (rebuilding it would move the sliders under the user's hand)
      $('menu-sub').textContent = ambientSentence(a);
      if (menu.paint) menu.paint();
    }
  }

  function setAmbientMode(m) {
    if (!state.ambient) return;
    if (m !== 'off') { prefs.ambientMode = m; savePrefs(); }
    const seq = ++ambientModeSeq;                // a poll that started before this must not undo it
    state.ambient = Object.assign({}, state.ambient, { mode: m });
    renderTiles();
    api('/api/spotify/ambient/mode', { mode: m }).then(a => {
      if (seq !== ambientModeSeq) return;
      if (a && a.success) applyAmbient(a); else throw new Error((a && a.error) || 'failed');
    }).catch(() => {
      toast('Spotify-Licht: Einstellung nicht gespeichert');
      popTile(AMBIENT_TILE, true);
      ambientModeSeq++;
      fetchAmbient();
    });
  }

  function ambientCal(key) {
    const d = ambientDraft[key];
    if (d && Date.now() - d.at < 4000) return d.value;
    const c = state.ambient && state.ambient.calibration;
    return c && typeof c[key] === 'number' ? c[key] : { saturation: 1.4, brightness: 35, hue_shift: 0 }[key];
  }

  // slider moved: the lamp follows once the value rests a moment (no request per key press)
  function setAmbientCal(key, value) {
    ambientDraft[key] = { value, at: Date.now() };
    clearTimeout(ambientTimer);
    ambientTimer = setTimeout(() => {
      const body = { saturation: ambientCal('saturation'), brightness: ambientCal('brightness'), hue_shift: ambientCal('hue_shift'), preview: true };
      sendLatest('ambient', () => api('/api/spotify/ambient/calibration', body).then(a => {
        if (a && a.success) applyAmbient(a); else toast('Kalibrierung nicht gespeichert');
      }).catch(() => toast('Smart-Home-Server nicht erreichbar')));
    }, 160);
  }

  // the cover colour the sliders work on, and the same after hue shift + saturation (as the backend does it)
  function ambientBase() {
    const a = state.ambient || {};
    return /^#[0-9a-f]{6}$/i.test(a.color || '') ? a.color : AMBIENT_SAMPLE;
  }
  function ambientShifted(shift, satFactor) {
    const hs = hexHsv(ambientBase()) || { h: 25, s: 0.85 };
    return hsvHex(((hs.h + shift) % 360 + 360) % 360, Math.max(0, Math.min(1, hs.s * satFactor)));
  }

  function openAmbientMenu(index) {
    if (!state.ambient) { closeMenu(); return; }
    const again = () => openAmbientMenu(menu ? menu.index : 0);
    const entries = AMBIENT_MODES.map(x => ({ label: x.label, hint: x.hint, on: state.ambient.mode === x.mode,
      action: () => { setAmbientMode(x.mode); again(); } }));
    entries.push({
      label: 'Sättigung', slider: { min: 0, max: 300, step: 10, bar: 'sat' },
      value: () => Math.round(ambientCal('saturation') * 100), text: v => Math.round(v) + ' %',
      full: () => ambientShifted(ambientCal('hue_shift'), 1), change: v => setAmbientCal('saturation', v / 100)
    });
    entries.push({
      label: 'Helligkeit', slider: { min: 10, max: 100, step: 5, bar: 'level' },
      value: () => ambientCal('brightness'), text: v => Math.round(v) + ' %', change: v => setAmbientCal('brightness', v)
    });
    entries.push({
      label: 'Farbton', slider: { min: -180, max: 180, step: 5, bar: 'shift' },
      value: () => ambientCal('hue_shift'), text: v => (v > 0 ? '+' : '') + Math.round(v) + '°',
      full: () => 'linear-gradient(90deg,' + [-180, -120, -60, 0, 60, 120, 180].map(d => ambientShifted(d, Math.max(ambientCal('saturation'), 0.6))).join(',') + ')',
      change: v => setAmbientCal('hue_shift', v)
    });
    const lamp = state.ambient.lamp && state.ambient.lamp.name;
    openMenu({ title: 'Spotify-Licht', sub: ambientSentence(state.ambient), swatch: true, entries, index,
      hint: 'Ambilight nimmt die Farbe des Songs, ohne Musik die Farben vom Bild. Die Regler wirken sofort' + (lamp ? ' auf „' + lamp + '“.' : ' auf die Lampe.') });
    menu.ambient = true;
    menu.paint = () => { menuSwatch.style.background = ambientShifted(ambientCal('hue_shift'), ambientCal('saturation')); };
    menu.paint();
  }

  function setMainRoom(room) {
    prefs.mainRoom = room === DEFAULT_ROOM ? '' : room;
    savePrefs();
    renderTiles();
    toast('Smart Home zeigt jetzt ' + room);
  }

  function openRoomPicker(back) {
    const devs = smartDevices();
    const main = mainRoom(devs);
    const rooms = roomsOf(devs);
    const goBack = back || (() => openMoreMenu(0));
    const entries = rooms.length
      ? rooms.map(r => ({ label: r, hint: plural(devs.filter(d => d.room === r).length, 'Gerät', 'Geräte'),
        on: r === main, action: () => { setMainRoom(r); closeMenu(); } }))
      : [{ label: 'Keine Geräte eingerichtet', hint: 'zurück', action: goBack }];
    openMenu({ title: 'Hauptraum', sub: 'Seine Geräte stehen einzeln in der Reihe', entries, index: Math.max(0, rooms.indexOf(main)), back: goBack });
  }

  function openMoreMenu(index) {
    const hidden = hiddenItems();
    openMenu({
      title: 'Mehr', index,
      entries: [
        { label: 'Hauptraum', hint: mainRoom(smartDevices()) || 'keiner', sub: true, action: () => openRoomPicker() },
        { label: 'Ausgeblendete Apps', hint: String(hidden.length), sub: true, action: () => openHiddenMenu(0) },
        { label: 'Uhr im Bildschirmschoner', toggle: prefs.saver !== 'black', action: () => {
          prefs.saver = prefs.saver === 'black' ? 'clock' : 'black';
          savePrefs();
          openMoreMenu(menu ? menu.index : 2);
        } },
        { label: 'TV-Einstellungen', action: () => { closeMenu(); openSettings(null, 'Die Einstellungen lassen sich nicht öffnen'); } },
        { label: 'App-Liste aktualisieren', action: () => { closeMenu(); refreshData(true).then(() => toast('App-Liste aktualisiert')); } },
        { label: 'LG-Startbildschirm öffnen', action: () => { closeMenu(); openLgHome(); } },
        { label: 'Auf Standard zurücksetzen', danger: true, sub: true, action: openResetMenu }
      ],
      hint: 'OK gedrückt halten öffnet das Menü jeder Karte und jeder Lampe.'
    });
  }

  function openHiddenMenu(index) {
    const hidden = hiddenItems().sort((a, b) => a.title.localeCompare(b.title, 'de', { sensitivity: 'base' }));
    const entries = hidden.length
      ? hidden.map(it => ({ label: it.title, hint: 'einblenden', action: () => { setHidden(it.id, false); openHiddenMenu(menu ? menu.index : 0); } }))
      : [{ label: 'Keine ausgeblendeten Apps', hint: 'zurück', action: () => openMoreMenu(1) }];
    openMenu({ title: 'Ausgeblendete Apps', sub: hidden.length ? plural(hidden.length, 'App', 'Apps') : '', entries, index, back: () => openMoreMenu(1) });
  }

  function openResetMenu() {
    openMenu({
      title: 'Zurücksetzen?', sub: 'Angeheftete und ausgeblendete Apps, Hauptraum', back: () => openMoreMenu(6), index: 1,
      entries: [
        { label: 'Ja, alles zurücksetzen', danger: true, action: () => { prefs = clone(DEFAULTS); savePrefs(); closeMenu(); render(); setFocus(firstId()); toast('Zurückgesetzt'); } },
        { label: 'Abbrechen', action: () => openMoreMenu(6) }
      ]
    });
  }

  function openLgHome() {
    if (!IS_TV) { toast('Nur auf dem TV verfügbar'); return; }
    // tell the root helper to let LG's home screen through once, then open it
    rootExec('touch /tmp/custom-launcher.pass')
      .then(() => luna(SAM + 'launch', { id: LG_HOME }))
      .catch(() => toast('LG-Startbildschirm lässt sich nicht öffnen'));
  }

  /* ------------------------------------------------------------------ */
  /* Favourites, hiding, moving                                          */
  /* ------------------------------------------------------------------ */
  function setFavorite(id, on) {
    prefs.favorites = prefs.favorites.filter(x => x !== id);
    if (on) {
      if (prefs.favorites.length >= FAVS) prefs.favorites = prefs.favorites.slice(0, FAVS - 1);
      prefs.favorites.push(id);
      prefs.hidden = prefs.hidden.filter(x => x !== id);
    }
    savePrefs();
    render();
    if (on && cardOf('favs|' + id)) setFocus('favs|' + id);              // follow the card into the first row
    toast(on ? 'In der ersten Reihe angeheftet' : 'Nicht mehr angeheftet, die Reihenfolge folgt der Nutzung');
  }

  function setHidden(id, on) {
    const it = items.get(id);
    prefs.hidden = prefs.hidden.filter(x => x !== id);
    if (on) {
      prefs.hidden.push(id);
      prefs.favorites = prefs.favorites.filter(x => x !== id);
      // keep the focus near where the card was (same row, next card)
      const pos = posOf(focusId);
      if (pos && itemIdOf(focusId) === id) {
        const rest = pos.row.keys.filter(k => itemIdOf(k) !== id);
        focusId = rest[Math.min(pos.c, rest.length - 1)] || null;
      }
    }
    savePrefs();
    render();
    if (it) toast(on ? '„' + it.title + '“ ausgeblendet, unter „Mehr“ kommt es zurück' : '„' + it.title + '“ eingeblendet');
  }

  function startMove(id) {
    const key = 'favs|' + id;
    if (!cardOf(key)) return;
    setFocus(key);
    mode = 'move';
    document.body.classList.add('moving');
    toast('Mit den Pfeiltasten verschieben, OK zum Fertigstellen', 4000);
  }

  function endMove() {
    mode = 'home';
    flushRender();
    document.body.classList.remove('moving');
  }

  function moveCard(dir) {
    const key = focusId, id = itemIdOf(key);
    const list = prefs.favorites.filter((x, i, arr) => favIds.includes(x) && arr.indexOf(x) === i);
    const from = list.indexOf(id);
    const to = from + ({ left: -1, right: 1, up: 0, down: 0 })[dir];
    if (from < 0 || to < 0 || to >= list.length || to === from) { bump(key, dir); return; }
    list.splice(to, 0, list.splice(from, 1)[0]);
    prefs.favorites = list.concat(prefs.favorites.filter(x => !list.includes(x)));
    savePrefs();
    render(true);
  }

  /* ------------------------------------------------------------------ */
  /* Keys and pointer                                                    */
  /* ------------------------------------------------------------------ */
  // INFO: "long OK" from the phone app (the network input can only press+release, never hold)
  const KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, ESC: 27, INFO: 457 };
  const DIRS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
  let okDown = false, okLong = false, okTimer = 0;
  let okBlocked = false;         // OK is still held from an action that just finished: ignore until released

  function pressed(on) {
    const el = elOf(focusId);
    if (el) el.classList.toggle('pressed', on);
  }

  document.addEventListener('keydown', e => {
    const k = e.keyCode, asleep = document.body.classList.contains('screensaver');
    wake();                        // any key counts as activity (also inside Gemini, also colour keys)
    if (asleep) {                  // there was nothing to be seen: the first key only brings the picture back
      if (k === KEY.OK && !geminiModalOpen) okBlocked = true;
      e.preventDefault();
      return;
    }
    if (geminiModalOpen) {
      if (k === KEY.BACK || k === KEY.ESC) { e.preventDefault(); closeGeminiModal(); return; }
      if (k in DIRS) { e.preventDefault(); geminiKey(k); return; }
      if (k === KEY.OK) {
        if (e.repeat) { e.preventDefault(); return; }
        if (document.activeElement && typeof document.activeElement.click === 'function') {
          e.preventDefault();
          document.activeElement.click();
        }
      }
      return;
    }
    if (!(k in DIRS) && k !== KEY.OK && k !== KEY.BACK && k !== KEY.ESC && k !== KEY.INFO) return;
    e.preventDefault();
    if (k === KEY.INFO) {
      if (e.repeat) return;
      if (mode === 'menu') closeMenu();
      else if (mode === 'home' && !okDown && focusId) { homeStartUntil = 0; openCardMenu(focusId); }
      return;
    }
    if (mode === 'menu') {
      const entry = menu && menu.entries[menu.index];
      if (menu && menu.grid && k in DIRS) gridMove(DIRS[k]);
      else if (k === KEY.UP) menuFocus(menu.index - 1);
      else if (k === KEY.DOWN) menuFocus(menu.index + 1);
      else if ((k === KEY.LEFT || k === KEY.RIGHT) && entry && entry.slider) sliderStep(k === KEY.LEFT ? -1 : 1, e);
      else if (k === KEY.OK) { if (menuArmed && !okBlocked && !e.repeat) { okBlocked = true; menuSelect(); } }
      else if (k === KEY.BACK || k === KEY.ESC || k === KEY.LEFT) menuBack();
      return;
    }
    if (mode === 'move') {
      if (k in DIRS) moveCard(DIRS[k]);
      else if (k !== KEY.OK) endMove();
      else if (!e.repeat && !okBlocked) { okBlocked = true; endMove(); }
      return;
    }
    if (k in DIRS) { if (okDown) return; move(DIRS[k]); return; }
    if (k === KEY.OK) {
      if (okDown || okBlocked || e.repeat) return;
      okDown = true; okLong = false;
      pressed(true);
      clearTimeout(okTimer);
      okTimer = setTimeout(() => { if (okDown && mode === 'home') { okLong = true; pressed(false); openCardMenu(focusId); } }, HOLD_MS);
      return;
    }
    goToStart();                   // Back: to the top (this is the home screen, there is nothing further back)
  });

  document.addEventListener('keyup', e => {
    if (e.keyCode !== KEY.OK) return;
    if (geminiModalOpen) return;
    e.preventDefault();
    menuArmed = true;
    okBlocked = false;
    if (!okDown) return;
    okDown = false;
    clearTimeout(okTimer);
    pressed(false);
    if (!okLong && mode === 'home') activate(focusId);
  });

  $('scrim').addEventListener('click', () => { if (mode === 'menu') closeMenu(); });

  let lastWheel = 0;
  document.addEventListener('wheel', e => {
    wake();
    const now = Date.now();
    if (now - lastWheel < 200 || !e.deltaY || geminiModalOpen) return;   // Gemini: the wheel scrolls the answer natively
    lastWheel = now;
    if (mode === 'menu') menuFocus(menu.index + (e.deltaY > 0 ? 1 : -1));
    else if (mode === 'home') move(e.deltaY > 0 ? 'down' : 'up');
  }, { passive: true });

  /* ------------------------------------------------------------------ */
  /* Toast, clock, OLED care                                             */
  /* ------------------------------------------------------------------ */
  const toastEl = $('toast');
  let toastTimer = 0;
  function toast(text, ms) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms || 2600);
  }
  const two = n => (n < 10 ? '0' : '') + n;
  const dateFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  let shownMinute = -1;
  function tick() {
    const d = new Date();
    if (d.getMinutes() === shownMinute) return;
    shownMinute = d.getMinutes();
    $('clock').textContent = two(d.getHours()) + ':' + two(d.getMinutes());
  }

  let lastInput = Date.now();
  function wake() {
    lastInput = Date.now();
    document.body.classList.remove('idle', 'screensaver');
    saverMinute = -1;
  }

  // Screensaver: a dark clock on black that sits somewhere else every minute, after 30 minutes nothing at all.
  let saverMinute = -1;
  function saverStep(elapsed) {
    const on = prefs.saver !== 'black' && elapsed < SAVER_BLACK_MS, box = $('saver-box');
    $('saver').classList.toggle('on', on);
    const d = new Date(), minute = d.getMinutes(), first = saverMinute < 0;
    if (!on || minute === saverMinute) return;
    saverMinute = minute;
    const place = () => {
      if (saverMinute < 0) return;
      const cur = lastWeather && lastWeather.current;
      $('saver-clock').textContent = two(d.getHours()) + ':' + two(minute);
      $('saver-line').textContent = dateFmt.format(d) + (cur && num(cur.temperature_2m) && !weatherFailed ? ', ' + deg(cur.temperature_2m) : '');
      box.style.transform = 'translate(' + Math.round(110 + Math.random() * 1240) + 'px,' + Math.round(90 + Math.random() * 690) + 'px)';
      box.classList.remove('gone');
    };
    if (first) { place(); return; }
    box.classList.add('gone');
    setTimeout(place, 1300);
  }
  setInterval(() => {
    tick();
    const elapsed = Date.now() - lastInput;
    if (!document.hidden) {
      if (elapsed > SCREENSAVER_MS) { document.body.classList.add('screensaver'); saverStep(elapsed); }
      else if (elapsed > (geminiModalOpen ? IDLE_MS * 3 : IDLE_MS)) document.body.classList.add('idle');   // reading an answer takes a while
    }
  }, 1000);
  setInterval(() => {       // pixel shift: spread wear of static elements
    const r = () => Math.round(Math.random() * 10 - 5);
    $('shift').style.transform = 'translate(' + r() + 'px,' + r() + 'px)';
  }, SHIFT_MS);

  /* ------------------------------------------------------------------ */
  /* Data loading and lifecycle                                          */
  /* ------------------------------------------------------------------ */
  function getJSON(url) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.onload = () => { try { resolve(JSON.parse(xhr.responseText)); } catch (e) { reject(e); } };
      xhr.onerror = () => reject(new Error('cannot load ' + url));
      xhr.open('GET', url);
      xhr.send();
    });
  }

  async function loadApps() {
    let changed = false;
    try {
      const data = previewNoApps ? {} : await getJSON('data/apps.json?t=' + Date.now());
      if (Array.isArray(data.apps)) {
        changed = data.generatedAt !== state.generatedAt || !state.apps.length;
        state.apps = data.apps;
        state.generatedAt = data.generatedAt;
      }
    } catch (e) { /* keep what we have */ }
    try {
      const data = await getJSON('data/usage.json?t=' + Date.now());
      if (data && data.usage && typeof data.usage === 'object') {
        if (data.updatedAt !== state.usageStamp) changed = true;
        state.usageStamp = data.updatedAt;
        state.usage = data.usage;
      }
    } catch (e) { /* no usage data yet: order falls back to alphabetical */ }
    return changed;
  }

  async function refreshData(force) {
    if (IS_TV && force) {
      // ask the root helper for a fresh app list (it also runs on its own; this is the fast path)
      try { await rootExec('python3 "' + APP_DIR + '/launcherd.py" refresh'); } catch (e) { /* helper keeps data fresh anyway */ }
    }
    if (await loadApps()) requestRender();
  }

  function activateApp() {
    try {
      if (window.PalmSystem && typeof window.PalmSystem.activate === 'function') window.PalmSystem.activate();
    } catch (_) { /* ignore */ }
  }

  function resetKeys() {            // a key-up can get lost while the app is hidden or loses focus
    okDown = false; okLong = false; okBlocked = false; menuArmed = true;
    clearTimeout(okTimer);
    for (const el of document.querySelectorAll('.pressed')) el.classList.remove('pressed');
  }

  // visibilitychange, focus and webOSRelaunch often fire together for one return to the app:
  // run the (network-heavy) refresh only once per burst.
  let lastShown = 0;
  function onShown() {
    const now = Date.now();
    if (now - lastShown < 1000) return;
    lastShown = now;
    resetKeys();
    restoreView();
    wake();
    tick();
    refreshData(false);
    fetchSmartDevices();
    fetchAmbient();
    fetchTitles();
    turnTitles();
  }

  // A relaunch means "Home was pressed" (launcherd redirects LG home here): start fresh at the top.
  // A plain return from an app (Back) keeps the focused card.
  let lastRelaunch = 0;
  function onRelaunch(e) {
    // With handlesRelaunch the app has to raise its own window, on EVERY relaunch: LG home's
    // late card can push the launcher back right after the first one, and launcherd's follow-up
    // launches are then the only way back. (Debouncing this left the TV with no app in front.)
    activateApp();
    // the focus watchdog relaunched us: only take the focus, keep the view (launchParams can be stale, hence the time window)
    if (launchParams(e).refocus && refocusUntil > Date.now()) return;
    const now = Date.now();
    if (now - lastRelaunch < 300) return;   // fired on both document and window
    lastRelaunch = now;
    onShown();
    if (handleGeminiParam(launchParams(e))) return;   // mic button: open/close Gemini, keep the page as it is
    if (mode === 'menu') closeMenu();
    if (geminiModalOpen) closeGeminiModal();
    if (mode === 'move') endMove();
    goToStart();
    homeStartUntil = Date.now() + 5000;   // until the user moves
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetKeys(); else onShown(); });
  window.addEventListener('blur', resetKeys);
  window.addEventListener('focus', onShown);
  document.addEventListener('webOSRelaunch', onRelaunch);
  window.addEventListener('webOSRelaunch', onRelaunch);

  // Focus watchdog. Seen on the TV: the launcher was on screen but did not have the key focus,
  // so the first key press only gave it focus and did nothing else ("press twice").
  // While the launcher is visible without focus and no overlay (quick settings, voice) took it
  // via a blur, ask the compositor for the focus again. activate() does not steal the focus
  // from an open overlay (checked with quick settings). Every step is kept in a small log
  // (localStorage "launcher.focuslog", also window.__launcher.focusLog) to find the trigger.
  const FOCUS_LOG_KEY = 'launcher.focuslog';
  let focusLog = [];
  try { focusLog = JSON.parse(localStorage.getItem(FOCUS_LOG_KEY)) || []; } catch (e) { focusLog = []; }
  function flog(what) {
    focusLog.push(new Date().toISOString().slice(5, 19) + ' ' + what);
    if (focusLog.length > 60) focusLog = focusLog.slice(-60);
    try { localStorage.setItem(FOCUS_LOG_KEY, JSON.stringify(focusLog)); } catch (e) { /* ignore */ }
  }
  let lastBlurAt = 0, lostSince = 0, lastShowAt = Date.now();
  window.addEventListener('blur', () => { lastBlurAt = Date.now(); flog('blur vis=' + document.visibilityState); });
  window.addEventListener('focus', () => {
    // gained without a show/relaunch just before it: most likely a key press that was swallowed
    const quiet = Date.now() - Math.max(lastShowAt, lastRelaunch) > 1500;
    flog('focus t=' + Math.round(performance.now()) + (quiet && !document.hidden ? ' (by key?)' : ''));
  });
  document.addEventListener('visibilitychange', () => { lastShowAt = Date.now(); flog('vis ' + document.visibilityState); });
  flog('start hasFocus=' + document.hasFocus() + ' t=' + Math.round(performance.now()));
  window.addEventListener('load', () => flog('load t=' + Math.round(performance.now()) + ' hasFocus=' + document.hasFocus()));
  // Seen on the TV (15.11., several minutes): activate() every 4 s did not bring the focus back,
  // only a key press did. So each episode is logged once with what the TV showed at that moment,
  // then two ways back are tried: activate() after 4 s, a relaunch of ourselves after 10 s (results logged).
  // A relaunch of ourselves does not take the focus from an open overlay either (checked).
  let lostStep = 0, refocusUntil = 0;
  function focusContext() {
    const ws = window.webOSSystem || window.PalmSystem;
    const parts = ['act=' + (ws ? ws.isActivated : '?'), 'blur ' + (lastBlurAt ? Math.round((Date.now() - lastBlurAt) / 1000) + 's ago' : 'never')];
    luna(SAM + 'getForegroundAppInfo', { extraInfo: true }).then(r => {
      const fg = (r && r.foregroundAppInfo || []).map(a => a.appId + '/' + (a.windowType || '').replace('_WEBOS_WINDOW_TYPE_', '').toLowerCase());
      flog('  context ' + parts.join(' ') + ' fg=' + fg.join(','));
    }).catch(() => flog('  context ' + parts.join(' ')));
  }
  setInterval(() => {
    if (!IS_TV || document.hidden || document.hasFocus()) {
      if (lostStep > 0) flog('focus back after step ' + lostStep);
      lostSince = 0; lostStep = 0;
      return;
    }
    const now = Date.now();
    if (!lostSince) { lostSince = now; return; }
    // an overlay that blurred us is left alone; only a focus that never came back on its own
    if (now - lastBlurAt < 60000) return;
    const waited = now - lostSince;
    const check = label => setTimeout(() => flog('watchdog ' + label + ' -> hasFocus=' + document.hasFocus()), 600);
    if (lostStep === 0 && waited >= 4000) {
      lostStep = 1;
      flog('watchdog: visible without focus');
      focusContext();
      activateApp();
      check('activate');
    } else if (lostStep === 1 && waited >= 10000) {
      // (deactivate()+activate() was tried here: deactivate sends the app to the background for minutes)
      lostStep = 2;   // same path as the Home key, which is known to bring the focus; keeps the view as it is
      refocusUntil = Date.now() + 3000;
      luna(SAM + 'launch', { id: 'com.custom.launcher', params: { refocus: true } }).catch(() => {});
      check('relaunch');
    }
  }, 2000);

  /* ------------------------------------------------------------------ */
  /* PC preview only (never runs on the TV): fonts and a fake backend    */
  /* ------------------------------------------------------------------ */
  // The fake backend answers the same endpoints as gemini-tv-controller/server.py, so the preview runs the
  // real code paths (polls, optimistic commands, failures). Query flags for testing unhappy states:
  //   backend=offline|slow   smart=none|offline|mixed   smartdelay=<ms>   weather=error   gemini=error|slow|long
  //   apps=none (no data/apps.json)   long=1 (very long names)   code=<WMO weather code>   hour=<0-23.99> (the moon in the weather icon)
  //   spotify=off|error|none (none: an older backend without the feature)   songs=<ms> (another song that often)
  //   titles=none|broken|live (none: an older backend, broken: pictures that do not load, live: the real backend on this PC)
  if (!IS_TV) {
    // LG's fonts are not in the repo (licence). The TV has them built in; on the PC the preview uses
    // "LG Smart UI" only if it is installed locally, otherwise the fallback fonts from style.css.
    state.devices = [
      { id: 'HDMI_1', label: 'HDMI 1', appId: 'com.webos.app.hdmi1', connected: true },
      { id: 'HDMI_2', label: 'HDMI 2', appId: 'com.webos.app.hdmi2', connected: false },
      { id: 'HDMI_3', label: 'HDMI 3', appId: 'com.webos.app.hdmi3', connected: false },
      { id: 'HDMI_4', label: 'HDMI 4', appId: 'com.webos.app.hdmi4', connected: false }
    ];
    const q = {};
    location.search.replace(/^\?/, '').split('&').forEach(kv => { if (kv) { const [k, v] = kv.split('='); q[decodeURIComponent(k)] = decodeURIComponent(v || '1'); } });
    const long = q.long === '1';
    let fake = SMART_FALLBACK.map((d, i) => Object.assign({}, d, {
      name: long && i === 0 ? 'Stehlampe neben dem großen Sofa am Fenster' : d.name,
      room: long && i === 4 ? 'Wintergarten und Terrasse im Erdgeschoss' : d.room,
      online: q.smart === 'offline' ? false : !(q.smart === 'mixed' && (i === 0 || i === 6)),
      state: i === 1 || i === 2 ? 'on' : 'off', brightness: d.type === 'light' ? 70 : null, kelvin: null,
      color: i === 1 ? '#ffa657' : (d.type === 'light' ? '#ffc18e' : null),
      capabilities: d.type === 'light' ? (i === 0 ? ['brightness', 'white'] : ['brightness', 'color', 'white']) : []
    }));
    if (q.smart !== 'offline') {
      for (const [id, name, room, on, color, level] of [['0a0000000011', 'Stehlampe', 'Wohnzimmer', 'on', '#ff7a2a', 90], ['0a0000000012', 'Regal', 'Wohnzimmer', 'on', '#8a3dff', 80]]) {
        fake.push({ id, name, room, type: 'light', state: on, online: true, brightness: level, kelvin: null, color, capabilities: ['brightness', 'color', 'white'] });
      }
    }
    if (q.smart === 'none') fake = [];
    const calls = [];
    window.__previewCalls = calls;
    // Own pictures, drawn here: the preview needs no network and shows nobody's artwork.
    const draw = (w, h, type, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), w, h); return c.toDataURL(type, 0.9); };
    const dice = seed => { let s = seed * 7919 + 17; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
    // record sleeves: a house front at night with some windows lit
    const cover = (seed, wall, dark, lights) => draw(640, 640, 'image/jpeg', (x, w) => {
      const rnd = dice(seed);
      x.fillStyle = wall; x.fillRect(0, 0, w, w);
      for (let i = 0; i < 80; i++) {
        const lit = rnd() < 0.3, left = 36 + (i % 8) * 73, top = 34 + Math.floor(i / 8) * 59;
        x.fillStyle = lit ? lights[Math.floor(rnd() * lights.length)] : dark; x.fillRect(left, top, 57, 40);
        x.fillStyle = wall; x.fillRect(left + 27, top, 3, 40);
        if (lit && rnd() < 0.4) x.fillRect(left, top, 57, 8 + 20 * rnd());
      }
    });
    const landscape = (seed, sky, far, near, sun) => draw(1280, 720, 'image/jpeg', (x, w, h) => {
      const rnd = dice(seed), g = x.createLinearGradient(0, 0, 0, h * 0.8);
      sky.forEach((c, i) => g.addColorStop(i / (sky.length - 1), c));
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.fillStyle = sun; x.beginPath(); x.arc(w * (0.55 + 0.3 * rnd()), h * (0.24 + 0.2 * rnd()), 44 + 40 * rnd(), 0, 7); x.fill();
      for (let k = 0; k < 5; k++) {
        const t = k / 4, base = h * (0.46 + 0.12 * k), waves = [1, 2, 4, 7, 13].map(f => [f, rnd() * 7, (0.6 + rnd()) * h * 0.075 / Math.sqrt(f)]);
        x.fillStyle = rgb(parseColor(far).map((v, i) => v + (parseColor(near)[i] - v) * t));
        x.beginPath(); x.moveTo(0, h);
        for (let i = 0; i <= w; i += 5) x.lineTo(i, base + waves.reduce((sum, [f, p, a]) => sum + a * Math.sin(i / w * 6.28 * f * 0.7 + p), 0));
        x.lineTo(w, h); x.fill();
        if (k > 2) for (let i = 0; i < 26; i++) { const px = rnd() * w, tall = (30 + 60 * rnd()) * (k - 1.6), py = base + 30 * k; x.beginPath(); x.moveTo(px, py - tall); x.lineTo(px + tall * 0.2, py + 60); x.lineTo(px - tall * 0.2, py + 60); x.fill(); }
      }
    });
    const lettering = (text, font) => draw(900, 170, 'image/png', x => { x.font = font; x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText(text, 12, 86, 870); });
    const SCENES = [[['#1a2b4c', '#d9784a', '#ffd08a'], '#8a5a63', '#140d16', '#fff2cf'], [['#04101f', '#123a55', '#2f6f7e'], '#2a5a68', '#040b10', '#e9f4ff'], [['#6c8fb0', '#c9d8df', '#f3e6cf'], '#93a9b0', '#22332c', '#ffffff'],
      [['#3a1d2e', '#a8443c', '#f0a050'], '#7d3a35', '#1a0a0c', '#ffd9a0'], [['#0c0f1d', '#2b2f55', '#7a5a86'], '#4a4370', '#0a0a14', '#f4ecff'], [['#87b5c9', '#dfe9e4', '#f6f0dc'], '#a7bfae', '#2e4a2c', '#fffdf0']];
    const FILMS = [['Nordlicht', 'Eine Wetterforscherin findet im ewigen Eis eine Station, die es auf keiner Karte gibt.', 'Platz 1 in Deutschland', '600 118px Georgia, serif'],
      ['Haus am See', 'Drei Geschwister erben ein Haus und ein Geheimnis, das älter ist als sie selbst.', 'Neue Serie', null],
      ['Die Grenzgänger', 'Vier Bergführer wagen im Winter eine Route, von der noch niemand zurückgekommen ist.', 'Neue Staffel', '800 104px Arial, sans-serif'],
      ['Neun Tage im Mai', 'Ein Dorf, eine Hochzeit und ein Gast, den niemand eingeladen hat.', 'Beliebt', 'italic 500 104px Georgia, serif']];
    let made = null;
    function previewTitles() {
      if (made) return made;
      const film = (i, k) => { const f = FILMS[(i + k) % 4], n = i * 4 + k; return { title: f[0], text: f[1], note: f[2], image: q.titles === 'broken' ? 'data:image/jpeg,x' : landscape(n + 1, ...SCENES[(n + i) % 6]), logo: f[3] ? lettering(f[0], f[3]) : null,
        focus: [0.6, 0.4], open: i === 0 ? { contentTarget: 'm=preview' } : null }; };
      made = { updated: 1, apps: {}, photos: [0, 1, 2, 3].map(k => ({ image: landscape(60 + k, ...SCENES[(k + 2) % 6]), text: 'Beispielbild ' + (k + 1), credit: 'gezeichnet' })) };
      ['netflix', 'prime', 'appletv', 'ard', 'zdf'].forEach((app, i) => { made.apps[app] = [0, 1, 2, 3].map(k => film(i, k)); });
      return made;
    }
    const TRACKS = [{ name: 'Lichter der Stadt', artist: 'Beispielband', cover: cover(5, '#3a2a24', '#1d1512', ['#ffcf7a', '#f0a04c', '#ffe6b8']) },
      { name: 'Nordwind', artist: 'Musterduo', cover: cover(9, '#23313b', '#121b22', ['#cfe4ee', '#8fb6c9', '#f3f1e2']) }];
    const fakeAmbient = { mode: q.spotify === 'off' ? 'off' : 'spotify', state: q.spotify === 'off' ? 'off' : (q.spotify === 'error' ? 'error' : 'active'),
      message: q.spotify === 'error' ? 'Spotify-App nicht lesbar' : '', calibration: { saturation: 1.4, brightness: 35, hue_shift: 0 },
      lamp: { id: '0a0000000002', name: 'Fernseher Bar' }, source: 'spotify',
      track: TRACKS[0],
      color: '#f07628', sent: '#ff5a0a', active: true, override: false };
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const day = i => new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
    const WEATHER = { place: 'Musterstadt', current: { temperature_2m: 4.3, apparent_temperature: 1.2, weather_code: 2 },
      daily: { time: [0, 1, 2, 3, 4, 5, 6].map(day), weather_code: [2, 61, 3, 0, 71, 95, 45], temperature_2m_max: [7.1, 6, 8.4, 9, 3, 5, 6],
        temperature_2m_min: [0.6, 2, 3.1, 1, -2, 0, 1], precipitation_probability_max: [10, 80, 35, 5, 60, 70, 20] } };
    if (q.code) WEATHER.current.weather_code = Number(q.code);
    previewApi = async (path, body, ms) => {
      calls.push(path + (body ? ' ' + JSON.stringify(body) : ''));
      const limit = ms || 6000;
      const answer = async (delay, fn) => {
        if (delay > limit) { await wait(limit); throw Object.assign(new Error('aborted'), { name: 'AbortError' }); }
        await wait(delay);
        return fn();
      };
      if (q.backend === 'offline') { await wait(30); throw new TypeError('Failed to fetch'); }
      const slow = q.backend === 'slow' ? 9000 : 0;
      if (path === '/api/smarthome/devices') return answer(slow || Number(q.smartdelay || 250), () => JSON.parse(JSON.stringify(fake)));
      if (path === '/api/smarthome/set') {
        return answer(slow || 220, () => {
          const d = fake.find(x => x.id === body.id);
          if (!d) return { status: 'error', error: 'Unbekanntes Gerät' };
          if (d.online === false) return { status: 'error', error: d.name + ' nicht erreichbar (timeout)' };
          d.state = body.state === 'on' ? 'on' : 'off';
          if (body.brightness != null) d.brightness = body.brightness;
          if (body.color) { d.color = body.color; d.kelvin = null; }
          if (body.kelvin) { d.kelvin = body.kelvin; d.color = kelvinHex(body.kelvin); }
          return { status: 'ok', state: d.state };
        });
      }
      if (path.startsWith('/api/spotify/ambient')) {
        return answer(slow || 120, () => {
          if (q.spotify === 'none') return { error: 'Nicht gefunden' };
          if (q.songs) fakeAmbient.track = TRACKS[Math.floor(performance.now() / Number(q.songs)) % 2];
          if (path.endsWith('/mode')) fakeAmbient.mode = body.mode;
          if (path.endsWith('/calibration')) {
            for (const k of ['saturation', 'brightness', 'hue_shift']) if (typeof body[k] === 'number') fakeAmbient.calibration[k] = body[k];
            const hs = hexHsv(fakeAmbient.color);
            fakeAmbient.sent = hsvHex(((hs.h + fakeAmbient.calibration.hue_shift) % 360 + 360) % 360, Math.min(1, hs.s * fakeAmbient.calibration.saturation));
          }
          fakeAmbient.state = fakeAmbient.mode === 'off' ? 'off' : (q.spotify === 'error' ? 'error' : 'active');
          return Object.assign(JSON.parse(JSON.stringify(fakeAmbient)), fakeAmbient.mode === 'off' ? { track: null } : null, path === '/api/spotify/ambient' ? null : { success: true });
        });
      }
      if (path === '/api/weather') return answer(slow || 120, () => (q.weather === 'error' ? { error: 'timed out' } : WEATHER));
      if (path === '/api/quick') return answer(slow || 100, () => ({ success: true, action: body.action }));
      if (path === '/api/titles') return q.titles === 'live' ? fetch(BACKEND + path).then(r => r.json()) : answer(slow || 60, () => (q.titles === 'none' ? { error: 'Nicht gefunden' } : previewTitles()));
      if (path === '/api/command') {
        if (q.gemini === 'error') { await wait(300); throw new TypeError('Failed to fetch'); }
        if (q.gemini === 'long') return answer(300, () => ({ text: '### Pfannkuchen für zwei\n\n' + ['250 g Mehl', '2 Eier', '400 ml Milch', 'eine Prise Salz', 'etwas Butter für die Pfanne'].map(x => '- ' + x).join('\n') +
          '\n\nVerrühre alles zu einem glatten Teig und lass ihn zehn Minuten ruhen. Er darf ruhig noch ein wenig dünnflüssig sein.\n\nErhitze die Butter bei mittlerer Hitze, gib eine Kelle Teig hinein und wende den Pfannkuchen, ' +
          'sobald die Oberseite nicht mehr feucht glänzt. Das dauert etwa zwei Minuten je Seite.\n\nDazu passen Apfelmus, Zimt und Zucker. **Tipp:** Der erste gelingt selten, der zweite fast immer.', suggestions: ['Ohne Ei', 'Herzhafte Füllung'] }));
        const lamp = fake.find(d => d.name === 'Fernseher Bar');
        return answer(q.gemini === 'slow' ? 60000 : 900, () => (lamp && Object.assign(lamp, { state: 'on', brightness: 30 }), {
          text: 'Hier sind drei Tipps für heute Abend:\n\n- **Dark** (Netflix) – verschachtelte Zeitreise-Serie\n- **Severance** (Apple TV) – Büro-Thriller\n' +
            '- **The Bear** (Disney+) – Küchen-Drama in hohem Tempo\n\nIch habe außerdem das Licht gedimmt.',
          actions: [{ tool: 'control_smart_device', args: { device_name: 'Fernseher Bar', brightness: 30 }, result: { success: true } }],
          suggestions: ['Mehr wie Dark', 'Etwas Lustiges', 'Nur Filme']
        }));
      }
      return answer(50, () => ({ error: 'Not found' }));
    };
    if (q.apps === 'none') previewNoApps = true;
    if (q.hour) previewHour = Number(q.hour);
  }

  /* ------------------------------------------------------------------ */
  /* Weather                                                             */
  /* ------------------------------------------------------------------ */
  // WMO weather code -> [icon, description]
  const WMO_MAP = {
    0: ['sun', 'Klarer Himmel'], 1: ['partly', 'Überwiegend klar'], 2: ['partly', 'Teilweise bewölkt'], 3: ['cloud', 'Bedeckt'],
    45: ['fog', 'Nebel'], 48: ['fog', 'Raureif-Nebel'],
    51: ['rain', 'Leichter Niesel'], 53: ['rain', 'Mäßiger Niesel'], 55: ['rain', 'Dichter Niesel'],
    56: ['rain', 'Gefrierender Niesel'], 57: ['rain', 'Gefrierender Niesel'],
    61: ['rain', 'Leichter Regen'], 63: ['rain', 'Mäßiger Regen'], 65: ['rain', 'Starker Regen'],
    66: ['rain', 'Gefrierender Regen'], 67: ['rain', 'Gefrierender Regen'],
    71: ['snow', 'Leichter Schneefall'], 73: ['snow', 'Schneefall'], 75: ['snow', 'Starker Schneefall'], 77: ['snow', 'Schneegriesel'],
    80: ['rain', 'Leichte Schauer'], 81: ['rain', 'Regenschauer'], 82: ['storm', 'Starke Schauer'],
    85: ['snow', 'Schneeschauer'], 86: ['snow', 'Starke Schneeschauer'],
    95: ['storm', 'Gewitter'], 96: ['storm', 'Gewitter mit Hagel'], 99: ['storm', 'Gewitter mit Hagel']
  };

  let lastWeather = null;          // raw forecast, also used as context for Gemini
  let weatherFailed = false;       // the last update failed (backend down or open-meteo error)
  async function fetchWeather(manual) {
    let data = null;
    try { data = await api('/api/weather', undefined, 8000); } catch (e) { data = null; }
    const ok = !!(data && data.current && num(data.current.temperature_2m));
    weatherFailed = !ok;
    if (ok) lastWeather = data;
    updateWeatherUI();
    if (manual) toast(ok ? 'Wetter aktualisiert' : 'Wetter gerade nicht verfügbar');
  }

  // Place name comes from the backend (WEATHER_PLACE in its .env), never from this file.
  function placeName() {
    const p = lastWeather && lastWeather.place;
    return typeof p === 'string' ? p.trim().slice(0, 40) : '';
  }

  function wetterOnlineUrl() {
    const slug = placeName().toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return 'https://www.wetteronline.de/' + (slug ? 'wetter/' + slug : '');
  }

  // the icon for the weather right now: at night the moon takes the place of the sun
  function weatherIcon() {
    const cur = lastWeather && lastWeather.current;
    if (!cur || !num(cur.temperature_2m)) return 'cloud';
    const icon = (WMO_MAP[cur.weather_code] || ['cloud'])[0];
    if (!isNight()) return icon;
    return icon === 'sun' || cur.weather_code === 1 ? 'night' : icon === 'partly' ? 'nightcloud' : icon;
  }

  function updateWeatherUI() {
    const cur = lastWeather && lastWeather.current, el = $('weather');
    el.textContent = cur && num(cur.temperature_2m) ? deg(cur.temperature_2m) + ' ' + (WMO_MAP[cur.weather_code] || ['', 'Bewölkt'])[1] : 'Wetter';
    el.classList.toggle('stale', weatherFailed);
    refreshPanel();
    for (const u of ui.values()) {                    // the card of the weather page wears the same icon
      const card = u.type !== 'tiles' && u.strip.cards.find(c => itemIdOf(c.key) === WETTER_APP);
      if (card) updateCard(card, items.get(WETTER_APP), u.type === 'big');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Audio output & WetterOnline                                         */
  /* ------------------------------------------------------------------ */
  function openWeatherApp(key) {                      // key: the card it was started from
    if (IS_TV) launchId('com.webos.app.browser', 'WetterOnline', key, { target: wetterOnlineUrl() }, null, svg(weatherIcon()));
    else window.open(wetterOnlineUrl(), '_blank');
  }

  const openAudioSettings = () => openSettings({ target: 'SoundOut' }, 'Die Ton-Einstellungen lassen sich nicht öffnen');

  const SOUND_OUT = {
    external_optical: ['AV-Receiver', 'optisch'],
    lgSoundSync: ['AV-Receiver', 'optisch mit Sound Sync'],   // optical with LG's control protocol
    external_arc: ['AV-Receiver', 'HDMI eARC'],
    tv_speaker: ['TV-Lautsprecher', ''],
    tv_speaker_and_external_optical: ['TV-Lautsprecher und AV-Receiver', 'optisch']
  };
  function updateSoundOutputUI(out) {
    const wireless = !SOUND_OUT[out] && /bt|bluetooth/.test(out || ''), el = $('audio');
    const [name, sub] = SOUND_OUT[out] || (wireless ? ['Bluetooth', ''] : ['Ton', out || '']);
    el.innerHTML = svg(wireless ? 'headphones' : 'speaker');
    el.dataset.name = name;
    el.dataset.sub = sub;
    el.setAttribute('aria-label', 'Ton: ' + name);
    refreshPanel();
  }

  function initSoundOutput() {
    updateSoundOutputUI(IS_TV ? '' : 'external_optical');
    if (!IS_TV) return;
    luna('luna://com.webos.service.audio/getSoundOutput', {}).then(res => {
      if (res && res.soundOutput) updateSoundOutputUI(res.soundOutput);
    }).catch(() => {});
    lunaSubscribe('luna://com.webos.service.audio/getSoundOutput', {}, msg => {
      if (msg && msg.soundOutput) updateSoundOutputUI(msg.soundOutput);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Gemini assistant: remote only (topics and follow-up questions)     */
  /* ------------------------------------------------------------------ */
  let geminiModalOpen = false;
  let gmHistory = [];          // [{role: 'user'|'model', text}] - kept until the popup closes
  let gmBusy = false;
  let gmReq = 0;               // ignores answers that arrive after the popup was closed
  const geminiModalEl = $('gemini-modal');
  const geminiChatEl = $('gemini-chat');
  const geminiChipsEl = $('gemini-chips');
  const geminiCloseBtn = $('gemini-close-btn');

  const STREAMING = ['netflix', 'amazon', 'com.disney.disneyplus-prod', 'com.apple.appletv', 'com.skygo.app.de.q',
    'joyn', 'com.netrtl.tvnow', 'de.telekom.magentatv', 'ard.mediathek', 'youtube.leanback.v4'];

  function streamingApps() {
    const names = state.apps.filter(a => STREAMING.includes(a.id)).map(a => a.title);
    return names.length ? names.join(', ') : 'Netflix, Prime Video, Disney+, Apple TV, YouTube';
  }

  function weatherContext() {
    const w = lastWeather;
    if (!w || !w.current || !num(w.current.temperature_2m)) return 'Aktuelle Wetterdaten sind gerade nicht verfügbar.';
    const desc = (WMO_MAP[w.current.weather_code] || ['', 'unbekannt'])[1];
    let s = 'Wetter jetzt: ' + Math.round(w.current.temperature_2m) + ' °C' +
      (num(w.current.apparent_temperature) ? ' (gefühlt ' + Math.round(w.current.apparent_temperature) + ' °C)' : '') + ', ' + desc + '.';
    const d = w.daily || {};
    const day = (i, n) => {
      const lo = at(d.temperature_2m_min, i), hi = at(d.temperature_2m_max, i);
      if (lo == null || hi == null) return '';
      const rain = at(d.precipitation_probability_max, i);
      return ' ' + n + ': ' + Math.round(lo) + ' bis ' + Math.round(hi) + ' °C, ' + ((WMO_MAP[at(d.weather_code, i)] || ['', ''])[1]) +
        (rain != null ? ', Regenrisiko ' + Math.round(rain) + ' %' : '') + '.';
    };
    s += day(0, 'Heute') + day(1, 'Morgen');
    if (weatherFailed) s += ' (Stand von vorhin.)';
    return s;
  }

  const timeOfDay = () => new Date().toLocaleString('de-DE', { weekday: 'long', hour: '2-digit', minute: '2-digit' });

  // Topic rows. prompt() runs on click, so it uses the current apps / weather / time.
  const GM_TOPICS = [
    { label: 'Filme und Serien', items: [
      { text: 'Was schaue ich heute?', prompt: () => 'Es ist ' + timeOfDay() + '. Empfiehl mir 3 Filme oder Serien für heute, die es auf meinen Diensten gibt: ' + streamingApps() + '. Nenne bei jedem den Dienst.' },
      { text: 'Neue Serien', prompt: () => 'Welche neuen oder gerade beliebten Serien lohnen sich auf ' + streamingApps() + '? 3 Tipps mit Dienst und je einem Satz Begründung.' },
      { text: 'Spannender Film', prompt: () => 'Empfiehl mir 3 spannende Filme (Thriller oder Action) auf ' + streamingApps() + '. Nenne jeweils den Dienst.' },
      { text: 'Was Leichtes', prompt: () => 'Ich will abschalten: 3 lustige oder entspannte Filme oder Serien auf ' + streamingApps() + ', mit Dienst.' },
      { text: 'Dokus', prompt: () => 'Empfiehl mir 3 sehenswerte Dokumentationen auf ' + streamingApps() + ', mit Dienst.' }
    ] },
    { label: 'Wetter und Tag', items: [
      { text: 'Was ziehe ich an?', prompt: () => weatherContext() + ' Was soll ich heute anziehen? Kurz und konkret.' },
      { text: 'Lohnt sich rausgehen?', prompt: () => weatherContext() + ' Es ist ' + timeOfDay() + '. Lohnt sich jetzt ein Spaziergang oder eher später? Kurz.' },
      { text: 'Heute und morgen', prompt: () => weatherContext() + ' Fasse das Wetter für heute und morgen kurz und anschaulich zusammen.' },
      { text: 'Idee für den Abend', prompt: () => weatherContext() + ' Es ist ' + timeOfDay() + '. Schlag mir 3 Ideen für den Abend vor, passend zum Wetter.' }
    ] },
    { label: 'Wissen und Rezepte', items: [
      { text: 'Fakt des Tages', prompt: () => 'Erzähle mir einen verblüffenden, wenig bekannten Fakt. Kurz und spannend erklärt.' },
      { text: 'Schnelles Rezept', prompt: () => 'Schlage ein raffiniertes Abendessen vor, das in unter 20 Minuten fertig ist. Zutaten und Schritte kurz.' },
      { text: 'Erklär mir was', prompt: () => 'Erkläre mir ein spannendes Thema aus Wissenschaft oder Technik in 5 Sätzen, so dass es jeder versteht.' },
      { text: 'Quizfrage', prompt: () => 'Stell mir eine knifflige Quizfrage mit 3 Antwortmöglichkeiten (A, B, C). Verrate die Lösung noch nicht.' }
    ] }
  ];

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Minimal, safe Markdown for answers: escape first, then **bold**, *italic*, headings, lists, paragraphs.
  function renderAnswer(text) {
    const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    let html = '', list = false, para = [];
    const flushPara = () => { if (para.length) { html += '<p>' + para.map(inline).join('<br>') + '</p>'; para = []; } };
    const flushList = () => { if (list) { html += '</ul>'; list = false; } };
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      const indented = /^\s{2,}/.test(raw);
      const bullet = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
      const head = line.match(/^#{1,4}\s+(.*)$/);
      if (!line) { flushPara(); flushList(); continue; }
      if (head) { flushPara(); flushList(); html += '<h3>' + inline(head[1]) + '</h3>'; continue; }
      if (bullet) { flushPara(); if (!list) { html += '<ul>'; list = true; } html += (indented ? '<li class="gm-sub">' : '<li>') + inline(bullet[1]) + '</li>'; continue; }
      flushList(); para.push(line);
    }
    flushPara(); flushList();
    return html;
  }

  function chip(text, onClick) {
    const b = h('button', 'gm-chip', text);
    b.tabIndex = -1;
    b.addEventListener('click', onClick);
    return b;
  }

  function chipRow(label, chips) {
    const r = h('div', 'gm-row');
    if (label) r.appendChild(h('div', 'gm-row-label', label));
    const line = r.appendChild(h('div', 'gm-row-chips'));
    chips.forEach(c => line.appendChild(c));
    geminiChipsEl.appendChild(r);
  }

  function showTopicChips() {
    geminiChipsEl.textContent = '';
    for (const t of GM_TOPICS) chipRow(t.label, t.items.map(it => chip(it.text, () => askGemini(it.prompt(), it.text))));
  }

  // after an answer: follow-up questions; after a failure: try the same question again
  function showFollowUps(suggestions, retry) {
    geminiChipsEl.textContent = '';
    const sug = (suggestions || []).filter(x => typeof x === 'string' && x.trim()).slice(0, 4).map(x => chip(x, () => askGemini(x, x)));
    if (sug.length) chipRow('Nachfragen', sug);
    const more = [];
    if (retry) more.push(chip('Erneut versuchen', () => askGemini(retry.prompt, retry.label)));
    else if (gmHistory.length) more.push(chip('Andere Vorschläge', () => askGemini('Bitte gib mir andere, neue Vorschläge dazu.', 'Andere Vorschläge')));
    more.push(chip('Neues Thema', resetGeminiChat));
    chipRow('', more);
  }

  function gmFocusables() {
    return [...geminiChipsEl.querySelectorAll('.gm-chip')];
  }

  function focusFirstChip() {
    const first = gmFocusables()[0];
    if (first) first.focus();
  }

  // An answer longer than the screen is read first: down moves it on and only then goes to the follow-up questions.
  const GM_STEP = 270;             // six lines
  let gmTo = 0;                    // where the answer is scrolled to
  const gmMost = () => geminiChatEl.scrollHeight - geminiChatEl.clientHeight;
  const gmBelow = () => gmMost() - gmTo > 4;
  function gmAt(y) { gmTo = y; geminiModalEl.classList.toggle('gm-scrolled', y > 0); }
  function gmScroll(by) {
    gmAt(Math.max(0, Math.min(gmMost(), gmTo + by)));
    geminiChatEl.scrollTo({ top: gmTo, behavior: 'smooth' });
  }
  geminiChatEl.addEventListener('scrollend', () => gmAt(geminiChatEl.scrollTop));      // the wheel scrolls it too

  function resetGeminiChat() {
    gmReq++;
    gmHistory = [];
    gmBusy = false;
    geminiModalEl.classList.add('gm-start');
    geminiChatEl.textContent = '';
    gmAt(0);
    showTopicChips();
    focusFirstChip();
  }

  function openGeminiModal() {
    if (geminiModalOpen) return;
    // a long OK on the entry in the top bar opens Gemini while OK is still down; its key-up goes to Gemini, so the
    // hub's OK state must not wait for it (it stayed "held" and swallowed every arrow key afterwards)
    okDown = false; okLong = false; clearTimeout(okTimer); pressed(false);
    geminiModalOpen = true;
    document.body.classList.add('gemini-open');
    geminiModalEl.style.display = 'flex';
    resetGeminiChat();
    requestAnimationFrame(() => geminiModalEl.classList.add('gm-in'));
  }

  function closeGeminiModal() {
    if (!geminiModalOpen) return;
    geminiModalOpen = false;
    gmReq++;                                   // drop answers still on their way
    gmHistory = [];
    gmBusy = false;
    geminiModalEl.classList.remove('gm-in');
    geminiModalEl.style.display = 'none';
    document.body.classList.remove('gemini-open');
    if (document.activeElement && document.activeElement !== document.body && geminiModalEl.contains(document.activeElement)) document.activeElement.blur();
  }

  function toggleGeminiModal() {
    if (geminiModalOpen) closeGeminiModal(); else openGeminiModal();
  }

  // what Gemini did, in words (the backend reports tool names)
  const GM_TOOLS = {
    launch_app: a => (a.app_name ? String(a.app_name) + ' geöffnet' : 'App geöffnet'),
    switch_input: a => 'Eingang ' + (a.input_name ? String(a.input_name).toUpperCase() : '') + ' gewählt',
    volume_up: () => 'Lauter', volume_down: () => 'Leiser', toggle_mute: () => 'Stumm umgeschaltet',
    screen_off: () => 'Display aus', screen_on: () => 'Display an', screensaver: () => 'Bildschirmschoner',
    media_control: a => 'Wiedergabe: ' + (a.action || ''), get_tv_status: () => 'TV-Status gelesen', show_toast: () => 'Hinweis gezeigt',
    control_smart_device: a => (a.device_name || 'Gerät') + ' ' + (typeof a.brightness === 'number' ? Math.round(a.brightness) + ' %' : (a.state === 'on' ? 'an' : a.state === 'off' ? 'aus' : 'geschaltet'))
  };
  function actionLabel(x) {
    const f = GM_TOOLS[x && x.tool];
    try { return f ? f(x.args || {}) : String((x && x.tool) || 'Aktion'); } catch (e) { return String(x.tool); }
  }
  const actionFailed = r => !!r && typeof r === 'object' && (r.success === false || r.status === 'error' || (!!r.error && r.success !== true));

  async function askGemini(promptText, label) {
    if (!promptText || gmBusy) return;
    gmBusy = true;
    const req = ++gmReq;
    geminiModalEl.classList.remove('gm-start');
    // every question gets the whole screen; what was said before stays in gmHistory
    geminiChatEl.textContent = '';
    gmAt(0);
    geminiChatEl.appendChild(h('div', 'gm-q', label || promptText));
    const thinking = geminiChatEl.appendChild(h('div', 'gm-thinking', 'Einen Moment'));
    geminiChipsEl.textContent = '';

    let data = null, failed = '';
    try {
      // a bounded wait: a hanging backend must not leave the question open for good
      data = await api('/api/command', { prompt: promptText, history: gmHistory }, 45000);
      if (!data || typeof data !== 'object') failed = 'Keine Antwort erhalten.';
      else if (typeof data.text !== 'string' && data.error) failed = String(data.error);
    } catch (e) {
      failed = e && e.name === 'AbortError' ? 'Gemini hat zu lange gebraucht. Versuch es noch einmal.' : 'Der Gemini-Dienst auf dem Fernseher ist gerade nicht erreichbar.';
    }
    if (req !== gmReq) return;                 // popup closed or reset meanwhile
    gmBusy = false;
    thinking.remove();

    const a = h('div', 'gm-a' + (failed ? ' gm-err' : ''));
    if (failed) a.textContent = failed;
    else {
      a.innerHTML = renderAnswer(data.text || 'Keine Antwort erhalten.');
      const acts = Array.isArray(data.actions) ? data.actions.filter(x => x && x.tool) : [];
      for (const x of acts) {
        const bad = actionFailed(x.result), line = h('div', 'gm-act' + (bad ? ' bad' : ''));
        line.innerHTML = svg(bad ? 'close' : 'check');
        line.appendChild(document.createTextNode(actionLabel(x)));
        a.appendChild(line);
      }
      gmHistory.push({ role: 'user', text: promptText }, { role: 'model', text: data.text || '' });
      if (acts.some(x => /smart|screen/.test(String(x.tool)))) setTimeout(fetchSmartDevices, 1200);
    }
    geminiChatEl.appendChild(a);
    showFollowUps(failed ? [] : data.suggestions, failed ? { prompt: promptText, label } : null);
    if (!gmBelow()) focusFirstChip();
  }

  // D-pad inside the popup: left/right within a row, up/down to the nearest chip of the next row.
  // Up from the first row goes back into an answer that was scrolled.
  function geminiKey(k) {
    const chips = gmFocusables(), cur = document.activeElement;
    if (!chips.includes(cur)) {                // nothing has the focus: the answer is being read
      if (k === KEY.UP) gmScroll(-GM_STEP);
      else if (k === KEY.DOWN && gmBelow()) gmScroll(GM_STEP);
      else focusFirstChip();
      return;
    }
    const rows = [...geminiChipsEl.querySelectorAll('.gm-row')]
      .map(r => [...r.querySelectorAll('.gm-chip')]).filter(r => r.length);
    const ri = rows.findIndex(r => r.includes(cur));
    const ci = rows[ri].indexOf(cur);
    if (k === KEY.LEFT && ci > 0) rows[ri][ci - 1].focus();
    else if (k === KEY.RIGHT && ci < rows[ri].length - 1) rows[ri][ci + 1].focus();
    else if (k === KEY.UP || k === KEY.DOWN) {
      const ti = ri + (k === KEY.UP ? -1 : 1);
      if (ti < 0) { if (gmTo > 0) { cur.blur(); gmScroll(-GM_STEP); } return; }
      if (ti >= rows.length) return;
      const x = cur.getBoundingClientRect().left + cur.offsetWidth / 2;
      let best = rows[ti][0], bd = Infinity;
      for (const b of rows[ti]) {
        const d = Math.abs(b.getBoundingClientRect().left + b.offsetWidth / 2 - x);
        if (d < bd) { bd = d; best = b; }
      }
      best.focus();
    }
  }

  function initGeminiUI() {
    if (geminiCloseBtn) geminiCloseBtn.addEventListener('click', closeGeminiModal);
  }

  // Launch parameters: launcherd.py starts us with {gemini: 'open'|'toggle'} for the mic button
  // and with {reason: 'home'} for Home, so old parameters never linger.
  function launchParams(e) {
    let p = e && e.detail;
    if (!p || typeof p !== 'object') {
      try { p = JSON.parse((window.PalmSystem && window.PalmSystem.launchParams) || '{}'); } catch (_) { p = {}; }
    }
    return p || {};
  }

  function handleGeminiParam(p) {
    if (!p || !p.gemini) return false;
    if (mode === 'menu') closeMenu();
    if (mode === 'move') endMove();
    if (p.gemini === 'toggle') toggleGeminiModal(); else openGeminiModal();
    return true;
  }

  async function start() {
    activateApp();
    tick();
    geminiCloseBtn.innerHTML = svg('close');
    for (const [id, el] of BAR) { el.dataset.key = id; bindPointer(el); }
    initGeminiUI();
    initSoundOutput();
    updateWeatherUI(null);
    fetchWeather();
    fetchSmartDevices();
    const song = fetchAmbient(), titles = fetchTitles();

    try {
      await loadApps();
      // The first picture belongs to the first sight. If the backend is not there yet, the plain cards come first.
      const soon = sleep(900);
      await Promise.race([Promise.all([song, titles]), soon]);
      render();
      const first = cardOf(focusId);
      while (first && !first.shown && painting && performance.now() < 2500) await Promise.race([sleep(30), painting]);
    } catch (e) {
      console.error('start failed', e);
    } finally {
      requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('booting')));
    }
    handleGeminiParam(launchParams(null));    // first start via the mic button (app was not running)
    lunaSubscribe('luna://com.webos.service.eim/getAllInputStatus', {}, msg => {
      if (Array.isArray(msg.devices)) { state.devices = msg.devices; requestRender(); }
    });
    refreshData(false);
    const every = (ms, what) => setInterval(() => { if (!document.hidden) what(); }, ms);
    every(60000, () => { loadApps().then(changed => { if (changed) requestRender(); }); if (!titlesAt) fetchTitles(); });
    every(20000, () => { fetchSmartDevices(); fetchAmbient(); });
    every(4000, () => { if (ambientHot()) fetchAmbient(); });      // tile or card in focus, or the menu open
    every(600000, fetchWeather);
    every(1800000, fetchTitles);
  }

  // whatever goes wrong, never leave the screen faded out or blank
  const unstick = () => { document.body.classList.remove('booting'); if (plateUp) stopPlate(); };
  window.addEventListener('error', unstick);
  window.addEventListener('unhandledrejection', unstick);

  // Frame times while the focus moves. Taken once after the start (the first ~20 key presses) and on request
  // (__launcher.resetFrames(), then navigate, then __launcher.frames). Not running all the time: it keeps the main
  // thread busy with every frame.
  const frameTimes = [], METER_FRAMES = 600;
  let meterUntil = 0, meterLast = 0;
  function meter() {
    if (frameTimes.length >= METER_FRAMES) return;
    meterUntil = performance.now() + 700;
    if (meterLast) return;
    meterLast = performance.now();
    const step = t => {
      if (t > meterLast) { frameTimes.push(t - meterLast); meterLast = t; }
      if (performance.now() < meterUntil && !document.hidden && frameTimes.length < METER_FRAMES) requestAnimationFrame(step); else meterLast = 0;
    };
    requestAnimationFrame(step);
  }
  function frameStats() {
    const l = frameTimes.slice().sort((a, b) => a - b), q = p => (l.length ? Math.round(l[Math.min(l.length - 1, Math.floor(l.length * p))] * 10) / 10 : 0);
    return { n: l.length, median: q(0.5), p95: q(0.95), worst: q(1), slow: l.filter(d => d > 25).length, picture: pictures.times, worker: pictures.worker };
  }

  // for tests and debugging from the web inspector
  window.__launcher = {
    get focus() { return focusId; }, get focusLog() { return focusLog.slice(); }, get mode() { return mode; }, get recent() { return recentId; },
    get rows() { return rows.map(r => r.key + ': ' + r.ids.join(', ')); }, get favs() { return favIds.slice(); }, get tiles() { return tileIds.slice(); },
    get open() { const o = {}; for (const [k, u] of ui) if (u.type !== 'tiles') o[k] = u.strip.open; return o; },
    get scroll() { return { y: page.to, x: Object.fromEntries([...ui].filter(x => x[1].type !== 'tiles').map(([k, u]) => [k, u.strip.offset])) }; },
    get shown() { return Object.fromEntries([...ui].filter(x => x[1].type !== 'tiles').flatMap(([, u]) => u.strip.cards.map(c => [c.key, c.shown && c.shown.split('|')[1]]))); },
    rect: rectOf, get painting() { return !!painting; }, get titles() { return shelfOf; },
    setUsage(u) { state.usage = u; render(); }, get prefs() { return clone(prefs); },
    get menu() { return menu ? menu.entries.map(e => e.label) : null; },
    get menuIndex() { return menu ? menu.index : -1; }, get menuTitle() { return menu ? $('menu-title').textContent : null; },
    get gemini() { return geminiModalOpen; }, get okDown() { return okDown; },
    get frames() { return frameStats(); }, resetFrames() { frameTimes.length = 0; }
  };

  start();
})();
