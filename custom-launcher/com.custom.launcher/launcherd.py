#!/usr/bin/env python3
"""Root helper for the custom home screen (com.custom.launcher) on LG webOS.

Runs on the TV as root, started at boot by /var/lib/webosbrew/init.d/99-custom-launcher.

What it does (event driven, no polling):
  * Replaces LG's home screen: whenever com.webos.app.home is launched or comes
    to the front, the custom launcher is put in front instead.
  * Keeps <app dir>/data/apps.json and data/icons/ up to date. The launcher is a
    sandboxed web app: it may not list apps or read other apps' files itself.
  * Counts how often each app is brought to the front (also via the remote's
    Netflix button etc.) and publishes it as data/usage.json; the launcher sorts
    its app grid by it. Master copy: /var/lib/webosbrew/custom-launcher-usage.json

Commands:
  launcherd.py start [--boot]   start in the background (no-op if already running);
                                --boot also brings the launcher to the front
  launcherd.py stop             stop the background process
  launcherd.py status           show whether it is running
  launcherd.py refresh          rewrite data/apps.json + icons once and exit
  launcherd.py run [--boot]     run in the foreground (debugging)

Switches:
  touch /var/lib/webosbrew/custom-launcher.off   LG home behaves as stock again (immediately)
  rm    /var/lib/webosbrew/custom-launcher.off   custom launcher takes over again
  touch /tmp/custom-launcher.pass                let LG home through once (next 20 s)
"""
import codecs
import fcntl
import json
import os
import select
import shutil
import signal
import subprocess
import sys
import time
import traceback

APP_ID = 'com.custom.launcher'
LG_HOME = 'com.webos.app.home'
APP_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(APP_DIR, 'data')
ICON_DIR = os.path.join(DATA_DIR, 'icons')
OFF_FLAG = '/var/lib/webosbrew/custom-launcher.off'
PASS_FLAG = '/tmp/custom-launcher.pass'
PASS_SECONDS = 20
LOCK_FILE = '/tmp/custom-launcher.lock'
LOG_FILE = '/tmp/custom-launcher.log'          # tmpfs: no flash wear, cleared on reboot
LOG_MAX = 256 * 1024
REFRESH_LOCK = '/tmp/custom-launcher.refresh.lock'
REFRESH_RETRY = 60           # s; a failed app-list refresh is retried after 60, 120, 180 s
REFRESH_RETRIES = 3
REPRESS_AFTER = 1.5          # a 'launch' of LG home this long after the pass = HOME pressed again
ALLOW_MAX = 600              # LG home opened on purpose is given back to the launcher after this long
WATCHDOG_SECONDS = 30        # safety net: poll the foreground app (also detects a restarted app manager)
GUARD_SECONDS = 300          # how often defaultApps.home is checked (see guard_default_home)
# Background apps closed to free memory (owner's choice 2026-11-14). Netflix, YouTube, Spotify,
# Prime Video, AirPlay and LG home are deliberately NOT in this list.
TRIM_APPS = ('com.webos.app.lgchannels', 'com.webos.app.browser', 'amazon.alexapr', 'com.webos.app.hdmi2')
TRIM_SECONDS = 120           # how often to trim while the launcher is in front
TRIM_RELAUNCH_WINDOW = 600   # back again within 10 min after closing = the system wants it running
TRIM_BACKOFF = 3600          # then leave that app alone for an hour
SAM = 'luna://com.webos.applicationManager/'
SYSLOG = '/var/log/messages'
VOICE_DEBOUNCE = 0.6         # one mic press can be logged more than once
# Hidden system apps the launcher still wants artwork/metadata for.
EXTRA_IDS = ('com.webos.app.hdmi1', 'com.webos.app.hdmi2', 'com.webos.app.hdmi3',
             'com.webos.app.hdmi4', 'com.webos.app.livetv', 'com.palm.app.settings')
ICON_KEYS = ('extraLargeIcon', 'largeIcon', 'mediumLargeIcon', 'icon')   # best first
# Re-raise the launcher this long after LG home's "launch" event: its card shows up ~0.25 s
# after the launch (measured), so retries before that only add load.
BURST = (0.0, 0.25, 0.45)
MEMMGR_KEEPALIVE = 'com.webos.memorymanager.KeepAlive'   # memchute's own list (see ensure_memchute_keep_alive)
MEMCHUTE_RESTART_TIMEOUT = 30       # s; systemctl normally returns in ~1 s
# Home key straight to the launcher (see set_home_key): the compositor's key filters come from
# configd, and their Home handler is patched in a copy generated from the TV's own file.
KEYFILTER_CFG = 'com.webos.surfacemanager.keyFilters'
KEYFILTER_ORIG = ('/usr/lib/qt5/qml/KeyFilters/systemUi.js', '/usr/lib/qml/KeyFilters/systemUi.js')
KEYFILTER_COPY = '/var/lib/webosbrew/custom-launcher-keyfilter/systemUi.js'
KEYFILTER_OLD = ('applicationManager.launchDefaultApp(JSON.stringify({"category": "home", "params": '
                 '{"activateType": getActivateType(key), "launchType": "homeKey"}}));')
KEYFILTER_NEW = 'applicationManager.launch("%s", JSON.stringify({"reason": "home"}));' % APP_ID
USAGE_PERSIST = '/var/lib/webosbrew/custom-launcher-usage.json'   # survives reinstalling the app
USAGE_HALF_LIFE = 45 * 86400        # a launch counts half as much after 45 days
USAGE_FLUSH_DELAY = 5.0             # seconds; batches writes, keeps the order fresh when returning home
BOOT_QUIET = 150                    # ignore app switches this long after a boot start (TV starts Live TV itself)
# Switching the TV on usually only ends standby: no boot, no Home key, and webOS shows the last input.
POWER_STATE = 'luna://com.webos.service.tvpower/power/getPowerState'
POWER_OFF_STATES = ('active standby', 'suspend', 'power off')
WAKE_INPUTS = ('com.webos.app.hdmi1', 'com.webos.app.hdmi2', 'com.webos.app.hdmi3',
               'com.webos.app.hdmi4', 'com.webos.app.livetv')
WAKE_WINDOW = 20.0                  # s after switching on in which an input gives way to the launcher
WAKE_CHECK = 1.0                    # s between two looks at the foreground app in that window
WAKE_SETTLED = 3.0                  # the launcher stayed in front this long: done, inputs are the owner's choice
# Starting order on a fresh install, replaced by real usage within days
USAGE_SEED = (('netflix', 3.0), ('spotify-beehive', 2.8), ('com.webos.app.hdmi1', 2.6),
              ('youtube.leanback.v4', 2.4), ('amazon', 2.2), ('com.disney.disneyplus-prod', 2.0),
              ('com.apple.appletv', 1.8), ('com.webos.app.hdmi2', 1.6), ('com.limelight.webos', 1.4))
KNOWN = set()                       # app ids the launcher shows (set by write_data)

_children = []


def log(msg):
    line = '%s %s\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), msg)
    try:
        if os.path.exists(LOG_FILE) and os.path.getsize(LOG_FILE) > LOG_MAX:
            with open(LOG_FILE, 'rb') as fh:
                fh.seek(-LOG_MAX // 2, os.SEEK_END)
                tail = fh.read()
            with open(LOG_FILE, 'wb') as fh:
                fh.write(tail)
        with open(LOG_FILE, 'a') as fh:
            fh.write(line)
    except OSError:
        pass


# --------------------------------------------------------------------------
# Luna bus access. luna-send only prints replies when stdout is a terminal,
# so every call gets a pseudo terminal.
# --------------------------------------------------------------------------
def _parse_first_json(text):
    i = text.find('{')
    if i < 0:
        raise ValueError('no JSON in reply: %r' % text[:120])
    return json.JSONDecoder().raw_decode(text[i:])[0]


def luna_call(uri, params=None, timeout=20):
    """One request, one reply. Raises on timeout or unparsable reply."""
    master, slave = os.openpty()
    try:
        proc = subprocess.Popen(['luna-send', '-n', '1', uri, json.dumps(params or {})],
                                stdin=subprocess.DEVNULL, stdout=slave, stderr=slave, close_fds=True)
    except Exception:
        os.close(master)
        raise
    finally:
        os.close(slave)
    buf = b''
    deadline = time.monotonic() + timeout
    try:
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                raise TimeoutError('luna call timed out: ' + uri)
            ready, _, _ = select.select([master], [], [], min(left, 0.5))
            if ready:
                try:
                    chunk = os.read(master, 65536)
                except OSError:          # EIO: the other end is closed = end of output
                    chunk = b''
                if not chunk:
                    break
                buf += chunk
            elif proc.poll() is not None:
                break
    finally:
        os.close(master)
        if proc.poll() is None:
            proc.kill()
        try:
            proc.wait(timeout=3)
        except Exception:
            pass
    return _parse_first_json(buf.decode('utf-8', 'replace'))


def luna_fire(uri, params):
    """Send a request without waiting for the reply (fast path for redirects)."""
    try:
        # close_fds=False lets Python use posix_spawn (half the spawn cost, measured on the TV).
        # Safe: Python creates all its descriptors (pipes, sockets) non-inheritable anyway.
        _children.append((subprocess.Popen(['luna-send', '-n', '1', uri, json.dumps(params)],
                                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                           stderr=subprocess.DEVNULL, close_fds=False), time.monotonic()))
    except OSError as e:
        log('luna_fire failed: %s' % e)


def reap_children():
    now = time.monotonic()
    keep = []
    for proc, started in _children:
        if proc.poll() is None:
            if now - started > 20:         # hung luna-send: kill it, it is collected on the next pass
                try:
                    proc.kill()
                except OSError:
                    pass
            keep.append((proc, started))
    _children[:] = keep


class Subscription:
    """A long-lived `luna-send -i` whose JSON replies are read incrementally."""

    def __init__(self, uri, params):
        self.uri, self.params = uri, params
        self.proc = None
        self.fd = None
        self.buf = ''
        self.decoder = None
        self.retry_at = 0.0
        self.backoff = 1.0

    def start(self):
        master, slave = os.openpty()
        try:
            self.proc = subprocess.Popen(['luna-send', '-i', self.uri, json.dumps(self.params)],
                                         stdin=subprocess.DEVNULL, stdout=slave, stderr=slave,
                                         preexec_fn=os.setsid, close_fds=True)
        except Exception:
            os.close(master)
            raise
        finally:
            os.close(slave)
        self.fd = master
        self.buf = ''
        self.decoder = codecs.getincrementaldecoder('utf-8')('replace')

    def stop(self):
        if self.proc is not None:
            try:
                os.killpg(os.getpgid(self.proc.pid), signal.SIGKILL)
            except OSError:
                pass
            try:
                self.proc.wait(timeout=3)
            except Exception:
                pass
            self.proc = None
        if self.fd is not None:
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = None

    def failed(self):
        """Schedule a restart with exponential backoff (1 s .. 30 s)."""
        self.stop()
        self.retry_at = time.monotonic() + self.backoff
        self.backoff = min(self.backoff * 2, 30.0)

    def read(self):
        """Return the list of complete JSON objects available, or None at end of stream."""
        try:
            chunk = os.read(self.fd, 65536)
        except OSError:
            chunk = b''
        if not chunk:
            return None
        self.buf += self.decoder.decode(chunk)
        out = []
        dec = json.JSONDecoder()
        while True:
            i = self.buf.find('{')
            if i < 0:
                self.buf = ''
                break
            try:
                obj, end = dec.raw_decode(self.buf[i:])
            except ValueError:
                self.buf = self.buf[i:]      # incomplete object: wait for more data
                break
            self.buf = self.buf[i + end:]
            out.append(obj)
        if len(self.buf) > 262144:           # garbage that never turns into JSON: drop it
            self.buf = ''
        return out


# --------------------------------------------------------------------------
# App list + icons for the launcher
# --------------------------------------------------------------------------
def _best_icon(app):
    folder = app.get('folderPath') or ''
    for key in ICON_KEYS:
        name = app.get(key)
        if not name or not isinstance(name, str):
            continue
        if name.startswith('/'):
            path = name
        else:
            path = os.path.join(folder, name[2:] if name.startswith('./') else name)
        if os.path.isfile(path):
            return path
    return None


def write_data(apps):
    """Write data/apps.json and data/icons/. Returns True if anything changed."""
    os.makedirs(ICON_DIR, exist_ok=True)
    os.chmod(DATA_DIR, 0o755)
    os.chmod(ICON_DIR, 0o755)
    entries, keep, changed = [], set(), False
    for app in apps:
        app_id = app.get('id')
        if not app_id or app_id == APP_ID:
            continue
        if app.get('visible') is False and app_id not in EXTRA_IDS:
            continue
        entry = {'id': app_id, 'title': app.get('title') or app_id, 'type': app.get('type'),
                 'visible': app.get('visible') is not False, 'removable': bool(app.get('removable')),
                 'systemApp': bool(app.get('systemApp')), 'iconColor': app.get('iconColor') or None}
        src = _best_icon(app)
        if src:
            ext = os.path.splitext(src)[1].lower() or '.png'
            name = app_id + ext
            dst = os.path.join(ICON_DIR, name)
            try:
                st = os.stat(src)
                if (not os.path.exists(dst) or os.path.getsize(dst) != st.st_size
                        or os.path.getmtime(dst) < st.st_mtime):
                    tmp = '%s.%d.tmp' % (dst, os.getpid())
                    shutil.copyfile(src, tmp)
                    os.chmod(tmp, 0o644)
                    os.replace(tmp, dst)
                    changed = True
                entry['icon'] = 'data/icons/' + name
                entry['iconV'] = int(st.st_mtime)
                keep.add(name)
            except OSError as e:
                log('icon copy failed for %s: %s' % (app_id, e))
        entries.append(entry)
    entries.sort(key=lambda e: e['id'])
    KNOWN.clear()
    KNOWN.update(e['id'] for e in entries)
    for name in os.listdir(ICON_DIR):
        if name not in keep:
            try:
                os.remove(os.path.join(ICON_DIR, name))
                changed = True
            except OSError:
                pass
    target = os.path.join(DATA_DIR, 'apps.json')
    try:
        with open(target) as fh:
            old = json.load(fh).get('apps')
    except (OSError, ValueError):
        old = None
    if old != entries:
        tmp = '%s.%d.tmp' % (target, os.getpid())
        with open(tmp, 'w') as fh:
            json.dump({'generatedAt': int(time.time()), 'apps': entries}, fh)
        os.chmod(tmp, 0o644)
        os.replace(tmp, target)
        changed = True
    return changed


_shrink_seen = False


def load_known():
    """KNOWN from the last data/apps.json, so usage is counted even if the first refresh fails."""
    try:
        with open(os.path.join(DATA_DIR, 'apps.json')) as fh:
            ids = [a.get('id') for a in json.load(fh).get('apps') or [] if isinstance(a, dict)]
    except (OSError, ValueError, TypeError, AttributeError):
        return
    if not KNOWN:
        KNOWN.update(i for i in ids if isinstance(i, str) and i)


def _stored_count():
    try:
        with open(os.path.join(DATA_DIR, 'apps.json')) as fh:
            return len(json.load(fh).get('apps') or [])
    except (OSError, ValueError, TypeError, AttributeError):
        return 0


def refresh(apps=None, timeout=40, wait=True):
    """Rewrite data/apps.json + icons. Returns True, False (failed) or 'retry' (busy / suspicious list)."""
    global _shrink_seen
    lock = None
    try:
        lock = open(REFRESH_LOCK, 'a+')
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        except BlockingIOError:
            return 'retry'                         # another refresh is running
        if apps is None:
            reply = luna_call(SAM + 'listApps', {}, timeout=timeout)
            if not reply.get('returnValue') or not isinstance(reply.get('apps'), list):
                raise ValueError('listApps failed: %s' % reply.get('errorText'))
            apps = reply['apps']
        if not apps:
            raise ValueError('empty app list')
        new_n = sum(1 for a in apps if isinstance(a, dict) and a.get('id') and a['id'] != APP_ID
                    and not (a.get('visible') is False and a['id'] not in EXTRA_IDS))
        old_n = _stored_count()
        if old_n >= 10 and new_n < old_n * 0.6 and not _shrink_seen:
            _shrink_seen = True                    # needs a second, equally small answer before we believe it
            log('refresh: list shrank from %d to %d apps, re-checking' % (old_n, new_n))
            return 'retry'
        _shrink_seen = False
        changed = write_data(apps)
        log('refresh: %d apps%s' % (len(apps), ' (data updated)' if changed else ''))
        return True
    except Exception as e:                         # never let a refresh kill the daemon
        log('refresh failed: %r' % (e,))
        return False
    finally:
        if lock is not None:
            lock.close()


# --------------------------------------------------------------------------
# Usage statistics
# --------------------------------------------------------------------------
def _write_json_atomic(path, obj, mode=0o644):
    tmp = '%s.%d.tmp' % (path, os.getpid())
    with open(tmp, 'w') as fh:
        json.dump(obj, fh)
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def usage_load():
    try:
        with open(USAGE_PERSIST) as fh:
            raw = json.load(fh).get('usage')
        if isinstance(raw, dict):
            clean = {k: {'n': float(v['n']), 't': int(v['t'])} for k, v in raw.items()
                     if isinstance(v, dict) and isinstance(v.get('n'), (int, float))
                     and isinstance(v.get('t'), (int, float))}
            return clean
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    now = int(time.time())
    return {app: {'n': n, 't': now} for app, n in USAGE_SEED}


def usage_record(usage, app, now):
    prev = usage.get(app)
    n = 1.0
    if prev:
        n += prev['n'] * 0.5 ** (max(0.0, now - prev['t']) / USAGE_HALF_LIFE)
    usage[app] = {'n': round(n, 4), 't': int(now)}


def usage_flush(usage):
    payload = {'updatedAt': int(time.time() * 1000), 'usage': usage}
    for path in (USAGE_PERSIST, os.path.join(DATA_DIR, 'usage.json')):
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            _write_json_atomic(path, payload)
        except OSError as e:
            log('usage write failed (%s): %s' % (path, e))


# --------------------------------------------------------------------------
# The daemon
# --------------------------------------------------------------------------
class State:
    home_front = False     # LG home is the foreground app
    allow_home = False     # owner asked for LG home on purpose (pass flag)
    allow_since = 0.0
    burst = []             # times at which to (re)launch the launcher
    nag_left = 0           # safety net: retries while LG home stays in front
    nag_at = 0.0
    stop = False
    usage = None           # {app id: {'n': decayed count, 't': last use}}
    usage_dirty_at = 0.0   # when to write the statistics (0 = nothing pending)
    last_fg = None         # app that was in front before the current event
    started = 0.0
    quiet = 0.0
    tv_off = False            # the TV is in standby (on_power_event)
    wake_until = 0.0          # just switched on: watch the foreground app until then (0 = not watching)
    wake_at = 0.0             # next look
    wake_hub_since = 0.0      # since when the launcher has been in front after switching on
    home_key_direct = False   # compositor's Home key opens the launcher itself (set_home_key)

    def __init__(self):
        self.trim_closed_at = {}     # app id -> monotonic time we last closed it
        self.trim_skip_until = {}    # app id -> monotonic time until which we leave it alone


def paused():
    # off switch, or the app was uninstalled (then redirecting would lead nowhere)
    return os.path.exists(OFF_FLAG) or not os.path.exists(os.path.join(APP_DIR, 'appinfo.json'))


def redirect_wanted(st):
    return not paused() and not st.allow_home


def nag_due(st):
    return st.home_front and st.nag_left > 0 and not st.burst and redirect_wanted(st)


def take_pass():
    try:
        fresh = time.time() - os.path.getmtime(PASS_FLAG) < PASS_SECONDS
        os.remove(PASS_FLAG)
        return fresh
    except OSError:
        return False


def launch_launcher(close_home=True):
    """Bring the launcher to the front (and close LG home).

    Every call spawns luna-send processes; under memory pressure a burst of them (it used to
    be 18 at once) stalls for ~0.6 s, exactly the window in which LG home's own card pops up
    over the launcher. So: as few processes as possible, and closing LG home only once its
    window exists (foreground event), not on its 'launch' event.
    """
    # explicit params, so a mic button's {'gemini': ...} never lingers in PalmSystem.launchParams
    luna_fire(SAM + 'launch', {'id': APP_ID, 'params': {'reason': 'home'}})
    if close_home:
        luna_fire(SAM + 'closeByAppId', {'id': LG_HOME})


def on_life_event(st, ev):
    app, event = ev.get('appId'), ev.get('event')
    if not app or not event:
        return
    now, wall = time.monotonic(), time.time()
    if event == 'foreground':
        by_wake = app in WAKE_INPUTS and (st.tv_off or st.wake_until)      # shown by the TV, not chosen
        if app in KNOWN and not by_wake and app != st.last_fg and wall - st.started >= st.quiet and st.usage is not None:
            usage_record(st.usage, app, wall)
            st.usage_dirty_at = st.usage_dirty_at or now + USAGE_FLUSH_DELAY
        st.last_fg = app
    if app == LG_HOME:
        if event in ('launch', 'foreground'):
            if event == 'foreground':
                st.home_front = True
            if paused():
                return
            if st.allow_home:
                if event == 'launch' and now - st.allow_since > REPRESS_AFTER:
                    st.allow_home = False          # HOME pressed again while LG home is up: back to the launcher
                    log('HOME pressed on LG home: back to the launcher')
                else:
                    return
            elif take_pass():
                st.allow_home, st.allow_since = True, now
                st.burst, st.nag_left = [], 0
                log('LG home allowed once (pass flag)')
                return
            log('intercept: LG home %s -> redirecting to %s' % (event, APP_ID))
            if event == 'launch':
                launch_launcher(close_home=False)      # LG home has no window yet: nothing to close
                st.burst = [now + d for d in BURST if d > 0]
            else:
                launch_launcher()
                st.burst = [now + 0.15]
            st.nag_left, st.nag_at = 5, now + 0.8
        elif event in ('background', 'stop', 'close'):
            st.home_front = False
            st.allow_home = False
            st.burst, st.nag_left = [], 0
    elif event == 'foreground':
        st.home_front = False
        st.allow_home = False
        st.nag_left = 0
        if app == APP_ID:
            st.burst = []


def wake_begin(st):
    now = time.monotonic()
    st.wake_until, st.wake_at, st.wake_hub_since = now + WAKE_WINDOW, now, 0.0


def on_power_event(st, ev):
    """Notice that the TV was switched on (remote, phone, Echo Show: all look the same here)."""
    state = str(ev.get('state') or '').lower()
    if state in POWER_OFF_STATES:
        if not st.tv_off:
            log('TV off (%s)' % state)
        st.tv_off, st.wake_until = True, 0.0
    elif state == 'active' and not ev.get('processing') and st.tv_off:     # processing = still on its way
        st.tv_off = False
        log('TV switched on')
        wake_begin(st)


def wake_tick(st):
    """One look at the foreground app after switching on: an input gives way to the launcher.

    Any other app stays: then the TV was switched on with its button (Netflix) or by a cast.
    The TV may bring the input up late, so this goes on until the launcher has stayed in front.
    """
    now = time.monotonic()
    st.wake_at = now + WAKE_CHECK
    if not redirect_wanted(st):
        st.wake_until = 0.0
        return
    try:
        app = luna_call(SAM + 'getForegroundAppInfo', {}, timeout=3).get('appId') or ''
    except Exception as e:
        log('wake: foreground app unknown: %r' % (e,))
        app = ''
    last_look = now + WAKE_CHECK >= st.wake_until
    if app == APP_ID:
        st.wake_hub_since = st.wake_hub_since or now
        if now - st.wake_hub_since >= WAKE_SETTLED:
            st.wake_until = 0.0
            return
    else:
        st.wake_hub_since = 0.0
        # nothing in front, LG's start cover or LG home (on_life_event redirects it): wait and see
        undecided = app in ('', 'com.webos.coverUI', LG_HOME)
        if app in WAKE_INPUTS or (undecided and last_look):
            log('wake: %s in front -> %s' % (app or 'nothing', APP_ID))
            launch_launcher(close_home=(app == LG_HOME))
        elif not undecided:
            log('wake: %s stays in front' % app)
            st.wake_until = 0.0
            return
    if last_look:
        st.wake_until = 0.0


class VoiceKeyWatch:
    """Follows the system log for the remote's mic button (lginput2 logs KEY_VOICE).

    LG's own voice app is stubbed on this TV, so the button would do nothing; we use it
    to open the Gemini popup in the launcher instead. `tail` exits by itself (SIGPIPE)
    on the next log line if this daemon dies, so no orphan survives for long.
    """
    def __init__(self):
        self.proc = None
        self.fd = None
        self.buf = b''
        self.retry_at = 0.0
        self.last = 0.0

    def start(self):
        if not os.path.exists(SYSLOG):
            raise OSError('%s missing' % SYSLOG)
        self.proc = subprocess.Popen(['tail', '-n', '0', '-F', SYSLOG], stdin=subprocess.DEVNULL,
                                     stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, close_fds=True)
        self.fd = self.proc.stdout.fileno()
        os.set_blocking(self.fd, False)
        self.buf = b''

    def failed(self):
        self.stop()
        self.retry_at = time.monotonic() + 10

    def stop(self):
        if self.proc:
            try:
                self.proc.kill()
                self.proc.wait(timeout=2)
            except Exception:
                pass
        self.proc, self.fd = None, None

    def read_presses(self):
        """Returns the number of mic presses seen, or None if tail ended."""
        try:
            chunk = os.read(self.fd, 65536)
        except BlockingIOError:
            return 0
        except OSError:
            return None
        if not chunk:
            return None
        self.buf += chunk
        lines = self.buf.split(b'\n')
        self.buf = lines.pop()[-4096:]
        return sum(1 for ln in lines if b'"button_type":"KEY_VOICE"' in ln)


def on_voice_key(st, watch):
    now = time.monotonic()
    if now - watch.last < VOICE_DEBOUNCE or paused():
        return
    watch.last = now
    mode = 'toggle' if st.last_fg == APP_ID else 'open'
    log('mic button -> gemini %s (front: %s)' % (mode, st.last_fg))
    luna_fire(SAM + 'launch', {'id': APP_ID, 'params': {'gemini': mode}})


def wait_for_sam(st, seconds=180):
    deadline = time.time() + seconds
    while time.time() < deadline and not st.stop:
        try:
            if luna_call(SAM + 'getForegroundAppInfo', {}, timeout=8).get('returnValue'):
                return True
        except Exception:
            pass
        time.sleep(2)
    return False


def guard_default_home():
    """Undo general.defaultApps.home = <anything>.

    With that setting webOS stops launching LG home on the Home key and tries to show the
    configured app as its home window instead, which fails for this launcher: the Home key
    then does nothing at all (seen twice). Our redirect needs LG home to be launched.
    """
    try:
        reply = luna_call('luna://com.webos.settingsservice/getSystemSettings',
                          {'category': 'general', 'keys': ['defaultApps']}, timeout=6)
        apps = (reply.get('settings') or {}).get('defaultApps')
        if isinstance(apps, dict) and 'home' in apps:
            fixed = dict((k, v) for k, v in apps.items() if k != 'home')
            luna_call('luna://com.webos.settingsservice/setSystemSettings',
                      {'category': 'general', 'settings': {'defaultApps': fixed}}, timeout=6)
            log('removed defaultApps.home=%s (it disables the Home key)' % apps.get('home'))
    except Exception as e:
        log('defaultApps check failed: %r' % (e,))


def ensure_keep_alive():
    """Put the launcher into SAM's keepAliveApps (runtime config via configd).

    Without it webOS drops the launcher's web process under memory pressure while another
    app is open; returning home then cold-starts it (~4.8 s instead of ~0.2 s, measured).
    configd's setConfigs is in-memory only, so this runs at every daemon start and is
    re-checked periodically (configd or a reboot reset it). SAM subscribes to configd.
    """
    for key in ('com.webos.applicationManager.keepAliveApps', MEMMGR_KEEPALIVE):
        try:
            reply = luna_call('luna://com.webos.service.config/getConfigs', {'configNames': [key]}, timeout=6)
            apps = (reply.get('configs') or {}).get(key)
            if isinstance(apps, list) and APP_ID not in apps:
                res = luna_call('luna://com.webos.service.config/setConfigs',
                                {'configs': {key: apps + [APP_ID]}}, timeout=6)
                log('%s += %s: %s' % (key, APP_ID, 'ok' if res.get('returnValue') else res))
        except Exception as e:
            log('keepAlive check failed (%s): %r' % (key, e))
    ensure_memchute_keep_alive()


_keyfilter_warned = False


def _read_text(path):
    with open(path, encoding='utf-8') as fh:
        return fh.read()


def set_home_key(st, direct):
    """Let the Home key open the launcher itself (direct=True) or LG home again (False).

    The compositor (surface-manager) runs the key filters listed in configd
    com.webos.surfacemanager.keyFilters and reloads them live when that config changes. Its
    Home handler calls launchDefaultApp(home) = LG home, which the redirect then had to close:
    LG home flashed up for ~0.1 s on every press. We point those entries at a copy of the TV's
    own systemUi.js in which only that one call is replaced. The config change is in-memory
    (a reboot restores LG's original) and is undone on pause or a clean daemon stop.
    If a firmware update changes the line, nothing is patched and the redirect still works.
    """
    global _keyfilter_warned
    try:
        reply = luna_call('luna://com.webos.service.config/getConfigs', {'configNames': [KEYFILTER_CFG]}, timeout=6)
        cfg = (reply.get('configs') or {}).get(KEYFILTER_CFG)
        if not isinstance(cfg, list):
            return
        orig = next((p for p in KEYFILTER_ORIG if os.path.exists(p)), None)
        uses_orig = any(isinstance(f, dict) and f.get('file') in KEYFILTER_ORIG for f in cfg)
        uses_copy = any(isinstance(f, dict) and f.get('file') == KEYFILTER_COPY for f in cfg)
        if direct:
            src = _read_text(orig) if orig else ''
            if src.count(KEYFILTER_OLD) != 1:
                if not _keyfilter_warned:
                    _keyfilter_warned = True
                    log('home key: compositor key filter not recognised, keeping the LG home redirect')
                direct = False                       # fall through: undo an older patch if present
            else:
                patched = src.replace(KEYFILTER_OLD, KEYFILTER_NEW)
                try:
                    current = _read_text(KEYFILTER_COPY)
                except OSError:
                    current = None
                if current != patched:
                    os.makedirs(os.path.dirname(KEYFILTER_COPY), exist_ok=True)
                    tmp = KEYFILTER_COPY + '.tmp'
                    with open(tmp, 'w', encoding='utf-8') as f:
                        f.write(patched)
                    os.replace(tmp, KEYFILTER_COPY)
                if uses_orig:
                    new = [dict(f, file=KEYFILTER_COPY) if isinstance(f, dict) and f.get('file') in KEYFILTER_ORIG
                           else f for f in cfg]
                    res = luna_call('luna://com.webos.service.config/setConfigs', {'configs': {KEYFILTER_CFG: new}}, timeout=6)
                    log('home key -> %s: %s' % (APP_ID, 'ok' if res.get('returnValue') else res))
                st.home_key_direct = True
                return
        if not direct and uses_copy:
            back = orig or KEYFILTER_ORIG[0]
            new = [dict(f, file=back) if isinstance(f, dict) and f.get('file') == KEYFILTER_COPY else f for f in cfg]
            res = luna_call('luna://com.webos.service.config/setConfigs', {'configs': {KEYFILTER_CFG: new}}, timeout=6)
            log('home key -> LG home (original): %s' % ('ok' if res.get('returnValue') else res))
        st.home_key_direct = False
    except Exception as e:
        log('home key setup failed: %r' % (e,))


_memchute_restarted = False


def ensure_memchute_keep_alive():
    """Make LG's memory manager (memchute) spare the launcher.

    memchute kills background web apps under memory pressure by priority group, and it has
    its own keep-alive list (configd com.webos.memorymanager.KeepAlive), separate from SAM's.
    Without it the launcher's renderer was killed while Spotify was open and Home showed a
    spinner for ~3 s (cold start). memchute reads that list only when it starts, so after
    adding us to configd it needs one restart (it rebuilds its app list from SAM; tested).
    Only once per daemon run, so a memchute that ignores the list cannot cause a loop.
    """
    global _memchute_restarted
    try:
        live = luna_call('luna://com.webos.memorymanager/getConfigs', {}, timeout=6).get('KeepAlive')
    except Exception as e:
        log('memchute check failed: %r' % (e,))
        return
    if not isinstance(live, list) or APP_ID in live or _memchute_restarted:
        return
    _memchute_restarted = True
    try:
        # bounded: a systemctl stuck on a job would otherwise freeze the whole daemon (no redirect)
        rc = subprocess.call(['systemctl', 'restart', 'memchute'], stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=MEMCHUTE_RESTART_TIMEOUT)
    except subprocess.TimeoutExpired:
        rc = 'timeout'
    except OSError as e:
        rc = e
    log('memchute restarted to load its keep-alive list (rc=%s)' % rc)


def guard_tick(st):
    """Soon after start, then every GUARD_SECONDS: re-assert the settings configd may have lost.

    While paused it instead makes sure the Home key belongs to LG again. That matters after a
    daemon that had patched the key filter was killed (OOM, kill -9): the patch lives on in
    configd, and the new daemon starts with home_key_direct=False, so the "undo on pause" check
    in the main loop would never fire and the .off switch would not give Home back to LG.
    """
    if not paused():
        guard_default_home()
        ensure_keep_alive()
        set_home_key(st, True)
    else:
        set_home_key(st, False)


def trim_background(st):
    """Close rarely used background apps (owner's choice) to leave memory for the launcher.

    Only while the launcher is in front. An app the system brings straight back (preload
    manager, keep-alive) is left alone for an hour instead of fighting over it.
    """
    if st.last_fg != APP_ID or paused():
        return
    try:
        reply = luna_call(SAM + 'running', {}, timeout=6)
    except Exception as e:
        log('trim: running failed: %r' % (e,))
        return
    now = time.monotonic()
    running = set(a.get('id') for a in reply.get('running', []) if isinstance(a, dict))
    closed = []
    for app in TRIM_APPS:
        if app not in running or app == st.last_fg:
            continue
        if now < st.trim_skip_until.get(app, 0.0):
            continue
        if now - st.trim_closed_at.get(app, -1e9) < TRIM_RELAUNCH_WINDOW:
            st.trim_skip_until[app] = now + TRIM_BACKOFF
            log('trim: %s came back right away, leaving it for %d min' % (app, TRIM_BACKOFF // 60))
            continue
        luna_fire(SAM + 'closeByAppId', {'id': app})
        st.trim_closed_at[app] = now
        closed.append(app)
    if closed:
        log('trim: closed %s' % ', '.join(closed))


def watchdog(st, subs):
    """Cheap safety net: catches missed events and an application manager that restarted."""
    try:
        reply = luna_call(SAM + 'getForegroundAppInfo', {}, timeout=6)
        if not reply.get('returnValue'):
            raise ValueError(reply.get('errorText') or 'returnValue false')
    except Exception as e:
        log('watchdog: application manager not answering (%r), resubscribing' % (e,))
        for sub in subs:
            sub.failed()
        return
    app = reply.get('appId')
    st.home_front = (app == LG_HOME)
    if app == LG_HOME and redirect_wanted(st) and not os.path.exists(PASS_FLAG):
        log('watchdog: LG home in front, redirecting')
        launch_launcher()


def kill_stale_subscriptions():
    """luna-send children survive a kill -9 of the daemon: remove them before subscribing again."""
    wanted = (SAM + 'getAppLifeEvents', SAM + 'listApps', POWER_STATE)
    for name in os.listdir('/proc'):
        if not name.isdigit() or int(name) == os.getpid():
            continue
        try:
            with open('/proc/%s/cmdline' % name, 'rb') as fh:
                argv = fh.read().split(b'\0')
        except OSError:
            continue
        if (len(argv) > 3 and argv[0].endswith(b'luna-send') and argv[1] == b'-i'
                and argv[2].decode('utf-8', 'replace') in wanted):
            try:
                os.kill(int(name), signal.SIGKILL)
                log('killed stale subscription process %s' % name)
            except OSError:
                pass


def daemon(boot):
    lock = open(LOCK_FILE, 'a+')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return 0                              # already running
    lock.seek(0)
    lock.truncate()
    lock.write(str(os.getpid()))
    lock.flush()
    kill_stale_subscriptions()

    st = State()
    st.started = time.time()
    st.quiet = BOOT_QUIET if boot else 0.0
    st.usage = usage_load()
    load_known()

    # SIGTERM must wake the select() at once (Python restarts interrupted calls otherwise)
    wake_r, wake_w = os.pipe()
    os.set_blocking(wake_r, False)
    os.set_blocking(wake_w, False)
    signal.set_wakeup_fd(wake_w)

    def on_signal(_sig, _frm):
        st.stop = True
    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)

    log('daemon start pid=%d boot=%s' % (os.getpid(), boot))
    if not wait_for_sam(st):
        log('application manager not reachable, continuing anyway')
    first = refresh(timeout=15, wait=False)
    usage_flush(st.usage)                  # (re)publish for the launcher, creates the file on first run
    if boot and not paused():
        launch_launcher()
        log('launcher brought to front (boot)')
        wake_begin(st)                     # the TV may still put its last input on top

    life = Subscription(SAM + 'getAppLifeEvents', {'subscribe': True})
    applist = Subscription(SAM + 'listApps', {'subscribe': True})
    power = Subscription(POWER_STATE, {'subscribe': True})
    subs = (life, applist, power)
    voice = VoiceKeyWatch()
    mono = time.monotonic()
    refresh_at = mono + 60 if boot else 0.0          # store apps can be mounted late at boot
    if first == 'retry':
        refresh_at = mono + 10 if not refresh_at else min(refresh_at, mono + 10)
    elif first is False and not refresh_at:
        refresh_at = mono + REFRESH_RETRY             # listApps failed (busy TV): try again later
    refresh_fails = 0 if first is not False else 1
    watch_at = mono + 1.0
    guard_at = mono + 2.0                             # defaultApps + keepAlive: soon after start, then every 5 min
    trim_at = mono + (BOOT_QUIET if boot else 20.0)   # never trim while the TV is still booting
    first_applist = True
    last_err, last_err_at = None, 0.0

    while not st.stop:
        try:
            now = time.monotonic()
            for sub in subs:
                if sub.fd is None and now >= sub.retry_at:
                    try:
                        sub.start()
                        watch_at = min(watch_at, now + 1.0)      # re-check the state right after (re)subscribing
                    except OSError as e:
                        log('subscribe failed (%s): %s' % (sub.uri, e))
                        sub.failed()
            if voice.fd is None and now >= voice.retry_at:
                try:
                    voice.start()
                except OSError as e:
                    log('mic button watch failed: %s' % e)
                    voice.failed()
            # timers
            while st.burst and st.burst[0] <= now:
                st.burst.pop(0)
                # only while something else (typically LG home's late card) is in front
                if redirect_wanted(st) and (st.home_front or st.last_fg != APP_ID):
                    launch_launcher(close_home=st.home_front)
            if st.allow_home and now - st.allow_since > ALLOW_MAX:
                st.allow_home = False
                log('LG home pass expired')
                if st.home_front and not paused():
                    launch_launcher()
            if nag_due(st) and now >= st.nag_at:
                st.nag_left -= 1
                st.nag_at = now + 0.8
                launch_launcher()
            if st.wake_until and now >= st.wake_at:
                wake_tick(st)
            if st.usage_dirty_at and now >= st.usage_dirty_at:
                st.usage_dirty_at = 0.0
                usage_flush(st.usage)
            if refresh_at and now >= refresh_at:
                refresh_at = 0.0
                res = refresh(timeout=15, wait=False)
                if res == 'retry':
                    refresh_at = time.monotonic() + 10
                elif res is False:
                    refresh_fails += 1
                    if refresh_fails <= REFRESH_RETRIES:     # bounded: a broken SAM can't keep us busy
                        refresh_at = time.monotonic() + REFRESH_RETRY * refresh_fails
                else:
                    refresh_fails = 0
            if now >= watch_at:
                watch_at = now + WATCHDOG_SECONDS
                watchdog(st, (life, applist))
            if now >= guard_at:
                guard_at = now + GUARD_SECONDS
                guard_tick(st)
            if st.home_key_direct and paused():           # off switch / uninstall: give Home back to LG at once
                set_home_key(st, False)
            if now >= trim_at:
                trim_at = now + TRIM_SECONDS
                trim_background(st)
            reap_children()

            now = time.monotonic()
            waits = [5.0, max(watch_at - now, 0.05)]
            if st.burst:
                waits.append(max(st.burst[0] - now, 0.0))
            if nag_due(st):
                waits.append(max(st.nag_at - now, 0.0))
            if st.allow_home:
                waits.append(max(st.allow_since + ALLOW_MAX - now, 0.0))
            if st.wake_until:
                waits.append(max(st.wake_at - now, 0.0))
            if refresh_at:
                waits.append(max(refresh_at - now, 0.0))
            if st.usage_dirty_at:
                waits.append(max(st.usage_dirty_at - now, 0.0))
            for sub in subs:
                if sub.fd is None:
                    waits.append(max(sub.retry_at - now, 0.05))
            if voice.fd is None:
                waits.append(max(voice.retry_at - now, 0.05))
            fds = [s.fd for s in subs if s.fd is not None] + [wake_r]
            if voice.fd is not None:
                fds.append(voice.fd)
            try:
                ready, _, _ = select.select(fds, [], [], min(waits))
            except (OSError, ValueError):
                ready = []
            if wake_r in ready:
                try:
                    os.read(wake_r, 64)
                except OSError:
                    pass
            if voice.fd is not None and voice.fd in ready:
                presses = voice.read_presses()
                if presses is None:
                    log('mic button watch ended, restarting')
                    voice.failed()
                elif presses:
                    on_voice_key(st, voice)
            for sub in subs:
                if sub.fd is None or sub.fd not in ready:
                    continue
                objs = sub.read()
                if objs is None:
                    log('subscription ended: %s' % sub.uri)
                    sub.failed()
                    continue
                for obj in objs:
                    if obj.get('returnValue') is False:      # luna-send stays alive after an error reply
                        log('subscription error (%s): %s' % (sub.uri, obj.get('errorText')))
                        sub.failed()
                        break
                    sub.backoff = 1.0
                    if sub is life:
                        on_life_event(st, obj)
                    elif sub is power:
                        on_power_event(st, obj)
                    elif first_applist:                      # the initial reply is the current state
                        first_applist = False
                    else:                                    # an app was installed/removed/updated: refresh soon
                        refresh_at = time.monotonic() + 3
        except Exception:
            err = traceback.format_exc().replace('\n', ' | ')[-700:]
            mono_now = time.monotonic()
            if err != last_err or mono_now - last_err_at > 60:   # same error at most once a minute
                log('loop error: ' + err)
                last_err, last_err_at = err, mono_now
            time.sleep(1)

    for sub in subs:
        sub.stop()
    voice.stop()
    if st.home_key_direct:
        set_home_key(st, False)          # without the daemon nobody re-checks the patch: LG's original
    if st.usage_dirty_at:
        usage_flush(st.usage)
    log('daemon stop')
    lock.close()
    return 0


def daemonize():
    if os.fork() > 0:
        os._exit(0)
    os.setsid()
    if os.fork() > 0:
        os._exit(0)
    os.chdir('/')
    devnull = os.open(os.devnull, os.O_RDWR)
    for fd in (0, 1, 2):
        os.dup2(devnull, fd)
    os.closerange(3, 1024)                    # drop every inherited descriptor (pipes, locks)


def running_pid():
    try:
        with open(LOCK_FILE) as fh:
            pid = int(fh.read().strip() or '0')
        with open('/proc/%d/cmdline' % pid, 'rb') as fh:
            if b'launcherd.py' in fh.read():
                return pid
    except (OSError, ValueError):
        pass
    return 0


def main(argv):
    cmd = argv[1] if len(argv) > 1 else 'status'
    boot = '--boot' in argv
    if cmd == 'start':
        if running_pid():
            print('already running (pid %d)' % running_pid())
            return 0
        daemonize()
        return daemon(boot)
    if cmd == 'run':
        return daemon(boot)
    if cmd == 'stop':
        pid = running_pid()
        if not pid:
            print('not running')
            return 0
        os.kill(pid, signal.SIGTERM)
        for _ in range(50):
            if not running_pid():
                break
            time.sleep(0.1)
        print('stopped' if not running_pid() else 'still running (pid %d)' % pid)
        return 0
    if cmd == 'refresh':
        ok = refresh()
        print('ok' if ok is True else 'failed (see %s)' % LOG_FILE)
        return 0 if ok is True else 1
    if cmd == 'status':
        pid = running_pid()
        print(('running (pid %d)' % pid) if pid else 'not running')
        if not pid:
            print('redirect: inactive (daemon not running)')
        else:
            print('redirect: %s' % ('PAUSED (%s exists)' % OFF_FLAG if paused() else 'active'))
        top = sorted(usage_load().items(), key=lambda kv: -kv[1]['n'])[:8]
        print('usage (top, undecayed): ' + ', '.join('%s=%.1f' % (k, v['n']) for k, v in top))
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
