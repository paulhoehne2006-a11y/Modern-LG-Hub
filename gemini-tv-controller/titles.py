"""
Titles: what the streaming apps show today, for the home screen of the launcher.

The big picture on the home screen belongs to the app in focus and shows something that really
runs there: a still, the lettering of the title, one sentence. Everything comes from the public
start pages of the providers, without an account or a key, once or twice a day:

    netflix     the weekly top ten for Germany (series and films in turn) and each title's page
    prime       the hero of the Prime Video storefront, titles that are included first
    appletv     the top shelf of tv.apple.com
    ard, zdf    the stage of the Mediatheken, without live programmes and news
    photo       Bing's photos of the last days with their captions, for apps without titles of their own

A background thread fetches the pages, downloads the pictures into titles-cache/ next to this
file and keeps the list in titles.json there. The launcher only ever talks to this backend. Every
source stands alone: one that fails or changed its page keeps its last good titles for a week and
then disappears; the launcher shows a photo (or the logo of the app) instead.

Nothing about the owner is sent: the requests carry a generic client name and no cookies.
GEMINI_TITLES=off (environment or .env) switches the whole thing off.
"""

import hashlib
import html
import itertools
import json
import os
import re
import shutil
import sys
import threading
import time
import urllib.request
import zlib
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

HERE = os.path.dirname(os.path.abspath(__file__))
FOLDER = os.path.join(HERE, "titles-cache")

PER_APP = 6                  # titles per app
TEXT_MAX = 170               # characters under the lettering: two lines, three at most
REFRESH = 12 * 3600          # s; a source that answered is asked again after this long
RETRY = 5 * 60               # s; one that failed after 5, 10, 20, 40, 60, 60 ... min
RETRY_MAX = 3600
KEEP = 7 * 24 * 3600         # s; the last good titles of a source live this long
START_DELAY = 45             # s after the start: the TV is busy with itself first
CHECK_EVERY = 60
TIMEOUT = 20
PAGE_MAX = 6 * 1024 * 1024   # bytes of an unpacked page
PICTURE_MAX = 4 * 1024 * 1024
MIN_FREE = 64 * 1024 * 1024  # bytes that must stay free on the disk
USER_AGENT = "tv-launcher/1.0"

Title = Dict[str, Any]       # title, text, note, image, logo, focus, open


# ---- small helpers -------------------------------------------------------------

def _walk(node: Any) -> Iterator[dict]:
    """Every dict inside a JSON value, outer ones first, in the order of the document."""
    if isinstance(node, dict):
        yield node
        node = list(node.values())
    if isinstance(node, list):
        for child in node:
            yield from _walk(child)


def _get(node: Any, *path) -> Any:
    """node[a][b][c], or None as soon as something is missing."""
    for key in path:
        if isinstance(node, dict):
            node = node.get(key)
        elif isinstance(node, list) and isinstance(key, int) and key < len(node):
            node = node[key]
        else:
            return None
    return node


def _clean(text: Any) -> str:
    return re.sub(r"\s+", " ", text).strip() if isinstance(text, str) else ""


def shorten(text: Any, limit: int = TEXT_MAX) -> str:
    """At most `limit` characters: whole sentences if that leaves enough, otherwise whole words and an
    ellipsis. The same for a text its page already cut off ("... nach dem Ro...")."""
    text = _clean(text)
    torn = re.search(r"\s*(?:\.\.\.|…)$", text)
    if len(text) <= limit and not torn:
        return text
    text = text[:torn.start()] if torn and torn.start() < limit else text[:limit]
    ends = [m.end() for m in re.finditer(r"[.!?](?=\s)", text)]
    if ends and ends[-1] >= min(limit * 0.4, len(text) * 0.6):
        return text[:ends[-1]]
    return re.sub(r"[\s,;:–-]+\S*$", "", text) + "…"


def _note(*parts: Any) -> str:
    out: List[str] = []
    for p in map(_clean, parts):
        if p and p not in out:
            out.append(p)
    return " · ".join(out)


def _script(page: str, script_id: str) -> Any:
    """The JSON inside <script id="...">, or None."""
    m = re.search(r'<script[^>]*\bid="%s"[^>]*>(.*?)</script>' % re.escape(script_id), page, re.S)
    try:
        return json.loads(m.group(1)) if m else None
    except ValueError:
        return None


_JS_ESCAPE = re.compile(r"\\(?:x([0-9A-Fa-f]{2})|u([0-9A-Fa-f]{4})|(.))", re.S)
_JS_CHARS = {"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f", "v": "\v", "0": "\0"}


def _unescape_js(text: str) -> str:
    """The value of a JavaScript string literal (without its quotes)."""
    def one(m):
        code = m.group(1) or m.group(2)
        return chr(int(code, 16)) if code else _JS_CHARS.get(m.group(3), m.group(3))
    return _JS_ESCAPE.sub(one, text)


def _title(title: Any, text: Any, note: str, image: Optional[str], logo: Optional[str] = None,
           focus: Optional[List[float]] = None, open_: Optional[dict] = None) -> Title:
    """focus: the point of the picture that has to stay visible; open: launch parameters for the app."""
    return {"title": _clean(title), "text": shorten(text), "note": note, "image": image, "logo": logo or None,
            "focus": focus or [0.5, 0.35], "open": open_}


# ---- Netflix -------------------------------------------------------------------

NETFLIX_LISTS = (("Serien", "https://www.netflix.com/tudum/top10/germany/tv"),
                 ("Filmen", "https://www.netflix.com/tudum/top10/germany/films"))
NETFLIX_TITLE = "https://www.netflix.com/title/%s"


def netflix_ranks(page: str) -> List[Tuple[int, str]]:
    """(rank, video id) of a top ten page, best first."""
    m = re.search(r"netflix\.reactContext\.models\.graphql\s*=\s*JSON\.parse\('((?:[^'\\]|\\.)*)'\)", page, re.S)
    try:
        data = json.loads(_unescape_js(m.group(1))) if m else None
    except ValueError:
        return []
    found = {}
    for node in _walk(data):
        top = node.get("top10")
        if node.get("__typename") == "PulseTop10ItemEntity" and isinstance(top, dict) and top.get("videoId"):
            found.setdefault(str(top["videoId"]), int(top.get("weeklyRank") or 99))
    return sorted((rank, video) for video, rank in found.items())


def _netflix_field(page: str, name: str) -> str:
    """A string value from the inline scripts: the "url" of an image object, or the value itself."""
    m = re.search(r'"%s":(?:\{[^{}]*?(?:\{[^{}]*\})?[^{}]*?"url":)?"((?:[^"\\]|\\.)*)"' % name, page)
    return _unescape_js(m.group(1)) if m else ""


def netflix_title(page: str, video: str, rank: str) -> Optional[Title]:
    """A title from its public page (German name and text, still in 1920 px, German lettering)."""
    m = re.search(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', page, re.S)
    try:
        ld = json.loads(m.group(1)) if m else {}
    except ValueError:
        ld = {}
    # the page preloads its still in several widths; the largest one fits the screen
    m = re.search(r'<link[^>]+imageSrcSet="([^"]+)"', page, re.I)
    sizes = re.findall(r"(\S+)\s+(\d+)w", html.unescape(m.group(1))) if m else []
    image = max(sizes, key=lambda s: int(s[1]))[0] if sizes else ""
    if not ld.get("name") or not image:
        return None
    m = re.search(r'"(?:eclipseBillboardRedux\d+|billboardOrStoryArt\d+)":\{[^{}]*"focalPoint":\{[^{}]*"x":([\d.]+),"y":([\d.]+)', page)
    kind = "Film" if ld.get("@type") == "Movie" else _netflix_field(page, "numSeasonsLabel") or "Serie"
    return _title(ld["name"], ld.get("description"), _note(rank, kind, ld.get("genre")), image,
                  _netflix_field(page, "logoStackCropped350"), [float(m.group(1)), float(m.group(2))] if m else None,
                  {"contentTarget": f"m=http://api.netflix.com/catalog/titles/movies/{video}&source_type=4"})


# ---- Prime Video ---------------------------------------------------------------

PRIME_PAGE = "https://www.amazon.de/gp/video/storefront"


def prime_titles(page: str) -> List[Title]:
    """The hero of the storefront. What Prime includes comes first, what has to be bought last."""
    body = _get(_script(page, "dv-web-page-hydration-data"), "init", "preparations", "body")
    out = []
    for box in _get(body, "containers") or []:
        if _get(box, "containerType") != "StandardHero":
            continue
        for e in box.get("entities") or []:
            image, text = _get(e, "images", "hero", "url"), _clean(_get(e, "synopsis"))
            if not image or not text:                # advertising
                continue
            season, sep, rest = text.partition("・")
            if not sep:
                season, rest = "", text
            cues = e.get("entitlementCues") or {}
            offer = _clean(_get(cues, "focusMessage", "message")).lower()
            order = 0 if cues.get("entitlementType") == "Entitled" else 1 if not offer or "gratis" in offer else 2
            kind = season or ("Film" if e.get("entityType") == "Movie" else "Serie")
            news = _clean(_get(cues, "highValueMessage", "message"))
            out.append((order, _title(
                re.sub(r"\s*\[[^\]]*\]\s*$", "", _clean(e.get("displayTitle") or e.get("title"))), rest,
                _note(news, None if news.lower().endswith(" film") else kind, None if news else e.get("releaseYear")),
                # the picture is wider than the screen; its left part is meant to lie behind text
                re.sub(r"\._[A-Z]{2}\d+,\d+_\.", "._UR2347,880_.", image), _get(e, "images", "titleLogo", "url"), [0.7, 0.4])))
    return [t for _, t in sorted(out, key=lambda x: x[0])]


# ---- Apple TV ------------------------------------------------------------------

APPLE_PAGE = "https://tv.apple.com/de"


def _apple_picture(art: Any, width: int, height: int, crop: str, ext: str) -> Optional[str]:
    tpl = _get(art, "template")
    return tpl.replace("{w}", str(width)).replace("{h}", str(height)).replace("{c}", crop).replace("{f}", ext) if tpl else None


def apple_titles(page: str) -> List[Title]:
    """The top shelf. Entries without lettering are banners for offers."""
    out = []
    for e in _walk(_script(page, "serialized-server-data")):
        if e.get("$kind") != "SuperheroLockup" or not e.get("contentLogo"):
            continue
        genres = [_clean(g) for g in e.get("primaryMetadata") or []]
        out.append(_title(e.get("title"), e.get("description"),
                          _clean(e.get("explainabilityLine")) or _note(*genres[1:]),
                          _apple_picture(_get(e, "artwork", "wide"), 1920, 1080, "sr", "jpg"),
                          _apple_picture(e["contentLogo"], 900, 360, "", "png")))
    return out


# ---- ARD and ZDF ---------------------------------------------------------------

ARD_PAGE = "https://api.ardmediathek.de/page-gateway/pages/ard/home?embedded=true"
ZDF_PAGE = "https://www.zdf.de/"


def ard_titles(text: str) -> List[Title]:
    """The stage of the ARD Mediathek: "Title | what it is about"."""
    try:
        widgets = json.loads(text).get("widgets") or []
    except (ValueError, AttributeError):
        return []
    out = []
    for e in next((w.get("teasers") or [] for w in widgets if w.get("type") == "stage"), []):
        image = _get(e, "images", "aspect16x9", "src")
        if not image or "live" in _clean(e.get("type")).lower():
            continue
        name, _, about = _clean(e.get("longTitle")).partition("|")
        _, _, kind = _clean(e.get("shortTitle")).partition("|")
        out.append(_title(name, about, "" if _clean(kind).lower() in about.lower() else _clean(kind), image.replace("{width}", "1920")))
    return out


ZDF_SKIP_KINDS = ("Livestream", "Magazin", "Nachrichten")
ZDF_SKIP_GENRES = ("Nachrichten", "Politik", "Sport")


def zdf_titles(page: str) -> List[Title]:
    """The stage of the ZDF Mediathek. The page carries its data as numbered JSON lines."""
    payload = "".join(json.loads('"%s"' % part) for part in re.findall(r'self\.__next_f\.push\(\[1,\s*"((?:[^"\\]|\\.)*)"\]\)', page, re.S))
    stage: List[dict] = []
    for line in payload.split("\n"):
        line = line.partition(":")[2]
        if '"heroModule"' not in line:
            continue
        try:
            stage = next((_get(e, "heroModule", "items", "nodes") for e in _walk(json.loads(line)) if e.get("heroModule")), None) or []
        except ValueError:
            continue
        if stage:
            break
    out = []
    for e in stage:
        image = _get(e, "teaser", "imageWithoutLogo", "layouts", "dim1920X1080")
        text = _get(e, "teaser", "description")
        kind = _clean(_get(e, "structuralMetadata", "publicationFormMetaCollection", "title"))
        genre = _clean(_get(e, "structuralMetadata", "genreMetaCollection", "title"))
        if not image or not _clean(text) or kind in ZDF_SKIP_KINDS or genre in ZDF_SKIP_GENRES:
            continue
        logo = _get(e, "logo", "layouts", "dim760X340") or _get(e, "smartCollection", "logo", "layouts", "dim760X340")
        out.append(_title(_get(e, "teaser", "title"), text, _note(kind, genre), image, logo))
    return out


# ---- photos of the day ---------------------------------------------------------

PHOTO_PAGE = "https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=de-DE"


def photos_of_the_day(text: str) -> List[Dict[str, Any]]:
    """Today's photo and those of the days before, each with its place and photographer."""
    try:
        entries = _get(json.loads(text), "images") or []
    except ValueError:
        return []
    out = []
    for e in entries:
        if _get(e, "urlbase"):
            place, _, credit = _clean(e.get("copyright")).partition("(©")
            out.append({"image": f"https://www.bing.com{e['urlbase']}_UHD.jpg&w=1920&h=1080&rs=1&c=4",
                        "text": place.strip(), "credit": credit.strip().rstrip(")").strip()})
    return out


# ---- sources -------------------------------------------------------------------

Page = Callable[[str], str]


def _netflix(page: Page) -> List[Title]:
    """Series and films in turn, best first. A title whose page is broken is skipped."""
    lists = [[(video, f"Platz {rank} bei {kind} in Deutschland") for rank, video in netflix_ranks(page(url))]
             for kind, url in NETFLIX_LISTS]
    out: List[Title] = []
    for video, rank in (x for pair in itertools.zip_longest(*lists) for x in pair if x):
        try:
            title = netflix_title(page(NETFLIX_TITLE % video), video, rank)
        except (OSError, ValueError):
            title = None
        if title:
            out.append(title)
        if len(out) == PER_APP:
            break
    return out


SOURCES: Dict[str, Callable[[Page], List[Title]]] = {
    "netflix": _netflix,
    "prime": lambda page: prime_titles(page(PRIME_PAGE)),
    "appletv": lambda page: apple_titles(page(APPLE_PAGE)),
    "ard": lambda page: ard_titles(page(ARD_PAGE)),
    "zdf": lambda page: zdf_titles(page(ZDF_PAGE)),
    "photo": lambda page: photos_of_the_day(page(PHOTO_PAGE)),
}


# ---- fetching and keeping ------------------------------------------------------

def fetch(url: str, limit: int) -> bytes:
    """GET over https, at most `limit` bytes after unpacking."""
    if not url.startswith("https://"):
        raise ValueError("only https: " + url[:80])
    request = urllib.request.Request(url, headers={
        "User-Agent": USER_AGENT, "Accept": "text/html,application/json,image/jpeg,image/png;q=0.9,*/*;q=0.5",
        "Accept-Language": "de-DE,de;q=0.9", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        if not response.geturl().startswith("https://"):
            raise ValueError("redirected away from https")
        data = response.read(limit + 1)
        if (response.headers.get("Content-Encoding") or "").lower() == "gzip":
            data = zlib.decompressobj(31).decompress(data, limit + 1)
    if len(data) > limit:
        raise ValueError("answer too large")
    return data


def _picture_type(data: bytes) -> Optional[str]:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    return None


def _log(msg: str) -> None:
    print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} [titles] {msg}", file=sys.stderr, flush=True)


_PICTURE_NAME = re.compile(r"[0-9a-f]{24}")


class Titles:
    """The list and its pictures on disk. refresh() runs in one thread, the rest may be called from any."""

    def __init__(self, folder: str = FOLDER, fetch: Callable[[str, int], bytes] = fetch,
                 clock: Callable[[], float] = time.time, log: Callable[[str], None] = _log):
        self.folder, self._fetch, self._clock, self._log = folder, fetch, clock, log
        self._file = os.path.join(folder, "titles.json")
        self._lock = threading.Lock()
        self._good: Dict[str, dict] = self._load()         # source -> {"at": time of the last good answer, "titles": [...]}
        self._failed: Dict[str, Tuple[int, float]] = {}    # source -> (failures in a row, time of the last one)

    def _load(self) -> Dict[str, dict]:
        try:
            with open(self._file, "r", encoding="utf-8") as f:
                sources = json.load(f)["sources"]
            return {k: v for k, v in sources.items() if k in SOURCES and isinstance(v.get("at"), (int, float)) and v.get("titles")}
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return {}

    def _save(self) -> None:
        tmp = f"{self._file}.{os.getpid()}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"sources": self._good}, f, ensure_ascii=False)
        os.replace(tmp, self._file)

    def free_space(self) -> int:
        return shutil.disk_usage(self.folder).free

    # ---- what the launcher asks for ------------------------------------------
    def snapshot(self) -> Dict[str, Any]:
        """The answer of GET /api/titles. "updated" changes whenever something in it did."""
        now = self._clock()
        with self._lock:
            live = {k: v for k, v in self._good.items() if now - v["at"] < KEEP}
        updated = int(max((v["at"] for v in live.values()), default=0))
        photos = live.pop("photo", {"titles": []})["titles"]
        return {"updated": updated, "apps": {k: v["titles"] for k, v in live.items()}, "photos": photos}

    def picture(self, name: str) -> Optional[Tuple[str, str]]:
        """(path, content type) of a picture named in the list."""
        if not _PICTURE_NAME.fullmatch(name):
            return None
        path = os.path.join(self.folder, name)
        try:
            with open(path, "rb") as f:
                kind = _picture_type(f.read(8))
        except OSError:
            return None
        return (path, kind) if kind else None

    # ---- one round ------------------------------------------------------------
    def _due(self, source: str) -> bool:
        now = self._clock()
        if source in self._failed:
            count, last = self._failed[source]
            return not 0 <= now - last < min(RETRY * 2 ** (count - 1), RETRY_MAX)
        return source not in self._good or not 0 <= now - self._good[source]["at"] < REFRESH    # also if the clock was set back

    def _page(self, url: str) -> str:
        return self._fetch(url, PAGE_MAX).decode("utf-8", "replace")

    def _keep(self, url: Optional[str]) -> Optional[str]:
        """Store a picture once and return the address the launcher uses for it."""
        if not url:
            return None
        name = hashlib.sha256(url.encode("utf-8")).hexdigest()[:24]
        path = os.path.join(self.folder, name)
        if not os.path.exists(path):
            try:
                data = self._fetch(url, PICTURE_MAX)
            except (OSError, ValueError, zlib.error) as e:
                self._log(f"picture not loaded: {type(e).__name__}")
                return None
            if not _picture_type(data):
                return None
            tmp = f"{path}.{os.getpid()}.tmp"
            with open(tmp, "wb") as f:
                f.write(data)
            os.replace(tmp, path)
        return "/api/titles/image/" + name

    def refresh(self) -> None:
        """Ask every source that is due, then drop the pictures nobody shows any more."""
        due = [s for s in SOURCES if self._due(s)]
        if not due:
            return
        os.makedirs(self.folder, exist_ok=True)
        if self.free_space() < MIN_FREE:
            self._log("not enough free space, no new titles")
            return
        for source in due:
            titles: List[Title] = []
            try:
                for t in SOURCES[source](self._page):
                    if len(titles) == PER_APP:
                        break
                    image = self._keep(t["image"])
                    if image:
                        titles.append(dict(t, image=image, **({"logo": self._keep(t["logo"])} if "logo" in t else {})))
            except Exception as e:                  # a page that changed its structure must not stop the others
                self._log(f"{source}: {type(e).__name__}: {str(e)[:120]}")
            if titles:
                self._failed.pop(source, None)
                with self._lock:
                    self._good[source] = {"at": self._clock(), "titles": titles}
            else:
                self._failed[source] = (self._failed.get(source, (0, 0.0))[0] + 1, self._clock())
                self._log(f"{source}: no titles, trying again later")
        self._save()
        self._clean_up()

    def _clean_up(self) -> None:
        used = {t[key].rsplit("/", 1)[1] for v in self._good.values() for t in v["titles"] for key in ("image", "logo") if t.get(key)}
        for name in os.listdir(self.folder):
            if name not in used and name != os.path.basename(self._file):
                try:
                    os.remove(os.path.join(self.folder, name))
                except OSError:
                    pass

    # ---- background thread ------------------------------------------------------
    def run(self) -> None:
        try:                                         # Linux: only this thread steps back behind the picture on the TV
            os.setpriority(os.PRIO_PROCESS, threading.get_native_id(), 15)
        except (AttributeError, OSError):
            pass
        time.sleep(START_DELAY)
        while True:
            try:
                self.refresh()
            except Exception as e:
                self._log(f"round failed: {type(e).__name__}: {e}")
            time.sleep(CHECK_EVERY)


_store: Optional[Titles] = None
_store_lock = threading.Lock()


def store() -> Titles:
    global _store
    with _store_lock:
        if _store is None:
            _store = Titles()
        return _store


def start() -> None:
    threading.Thread(target=store().run, name="titles", daemon=True).start()
