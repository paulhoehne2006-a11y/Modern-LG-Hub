"""Tests for gemini-tv-controller/titles.py: what the streaming apps show today.

The pages below are small copies of the structure of the real ones with invented titles and
example.org addresses. Nothing here touches the network.

Run: python3 -m unittest discover -s tests -p 'test_hub_*.py'   (or: pytest tests)
"""
import gzip
import io
import json
import os
import re
import shutil
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND = os.path.join(ROOT, "gemini-tv-controller")
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

import titles  # noqa: E402

IMG = "https://img.example.org/"


def js_string(text):
    """Text the way Netflix puts it into its inline scripts: all but letters and digits as \\xNN / \\uNNNN."""
    return "".join(c if c.isalnum() and ord(c) < 128 or c in "-_.,"
                   else "\\x%02X" % ord(c) if ord(c) < 256 else "\\u%04X" % ord(c) for c in text)


# ---- Netflix -------------------------------------------------------------------

def top10_page(*entries):
    data = {"PulseCustomEntity:x": {"__typename": "PulseCustomEntity", "id": "x"}}
    for i, (category, rank, video) in enumerate(entries):
        data[f"PulseTop10ItemEntity:top10-{i}-{video}"] = {
            "__typename": "PulseTop10ItemEntity",
            "top10": {"category": category, "weeklyRank": rank, "videoId": video, "note": 'a "quoted" word'}}
    text = json.dumps({"data": data}).replace("\\", "\\\\").replace("'", "\\x27").replace("<", "\\x3C")
    return ("<html><script>netflix.reactContext = {};netflix.reactContext.models = {};"
            f"netflix.reactContext.models.graphql = JSON.parse('{text}');</script></html>")


def netflix_page(name="Der Leuchtturm", kind="TVSeries", seasons="2 Staffeln", logo=True, hero=True, genre="Drama",
                 text="Eine Wärterin findet im Nebel ein Schiff, das es nicht geben dürfte."):
    ld = {"@context": "http://schema.org", "@type": kind, "name": name, "description": text, "genre": genre}
    out = ['<html><head><title data-rh="true">x</title>']
    if hero:
        out.append(f'<link rel="preload" as="image" imageSrcSet="{IMG}hero-960.jpg?r=1 960w, {IMG}hero-1280.jpg?r=1 1280w, '
                   f'{IMG}hero-1920.jpg?r=1&amp;b=2 1920w" imageSizes="100vw"/>')
    out.append(f'<script data-rh="true" type="application/ld+json">{json.dumps(ld)}</script></head><script>')
    out.append('{"brandLogoCropped48h":{"__typename":"Image","url":"' + js_string(IMG + "badge.png") + '","width":164},')
    if logo:
        out.append('"logoStackCropped350":{"__typename":"Image","focalPoint":null,"height":46,"url":"'
                   + js_string(IMG + "logo.png?r=65d") + '","width":867},')
    if seasons:
        out.append('"numSeasonsLabel":"' + js_string(seasons) + '",')
    out.append('"eclipseBillboardRedux1920":{"__typename":"Image","available":true,"focalPoint":{"__typename":"Point","x":0.61,"y":0.35},'
               '"height":878,"url":"' + js_string(IMG + "hero-1920.jpg?r=1&b=2") + '"}}</script></html>')
    return "".join(out)


class NetflixTest(unittest.TestCase):
    def test_top_ten_is_read_in_the_order_of_the_ranks(self):
        page = top10_page(("SERIES", 2, 22), ("SERIES", 1, 11), ("SERIES", 3, 33))
        self.assertEqual(titles.netflix_ranks(page), [(1, "11"), (2, "22"), (3, "33")])

    def test_top_ten_without_data_is_empty(self):
        self.assertEqual(titles.netflix_ranks("<html>Wartungsarbeiten</html>"), [])

    def test_title_page_gives_name_text_picture_and_logo(self):
        t = titles.netflix_title(netflix_page(), "81", "Platz 1 bei Serien")
        self.assertEqual(t["title"], "Der Leuchtturm")
        self.assertEqual(t["text"], "Eine Wärterin findet im Nebel ein Schiff, das es nicht geben dürfte.")
        self.assertEqual(t["image"], IMG + "hero-1920.jpg?r=1&b=2")
        self.assertEqual(t["logo"], IMG + "logo.png?r=65d")
        self.assertEqual(t["focus"], [0.61, 0.35])
        self.assertEqual(t["note"], "Platz 1 bei Serien · 2 Staffeln · Drama")

    def test_the_badge_all_series_share_is_never_the_logo(self):
        self.assertIsNone(titles.netflix_title(netflix_page(logo=False), "81", "")["logo"])

    def test_a_film_says_film(self):
        t = titles.netflix_title(netflix_page(kind="Movie", seasons=None, genre="Thriller"), "81", "Platz 2 bei Filmen")
        self.assertEqual(t["note"], "Platz 2 bei Filmen · Film · Thriller")

    def test_ok_opens_this_very_title(self):
        t = titles.netflix_title(netflix_page(), "81234567", "")
        self.assertIn("81234567", t["open"]["contentTarget"])

    def test_a_page_without_a_picture_is_no_title(self):
        self.assertIsNone(titles.netflix_title(netflix_page(hero=False), "81", ""))


# ---- Prime Video ---------------------------------------------------------------

def prime_entry(title, synopsis="Ein Text.", included="Entitled", offer="Kostenlos ansehen", news="", kind="Movie", year="2026", hero=True):
    e = {"displayTitle": title, "title": title, "entityType": kind, "releaseYear": year, "synopsis": synopsis,
         "gti": "amzn1.dv.gti." + title.lower().replace(" ", "-"),
         "entitlementCues": {"entitlementType": included, "focusMessage": {"message": offer}, "highValueMessage": {"message": news}},
         "images": {"titleLogo": {"url": f"{IMG}{title}.png"}}}
    if hero:
        e["images"]["hero"] = {"url": f"{IMG}{title}._UR3840,1440_.jpeg", "width": 3840, "height": 1440}
    return e


def prime_page(*entries):
    data = {"init": {"preparations": {"body": {"containers": [
        {"containerType": "StandardHero", "entities": list(entries)},
        {"containerType": "StandardCarousel", "title": "Mehr", "entities": [prime_entry("Aus der Reihe")]}]}}}}
    return f'<html><script type="text/template" id="dv-web-page-hydration-data">{json.dumps(data)}</script></html>'


class PrimeTest(unittest.TestCase):
    def test_hero_entries_become_titles(self):
        t = titles.prime_titles(prime_page(prime_entry("Nachtzug", "Staffel 3・Elf Fremde, ein Abteil.", kind="TV Show",
                                                       news="Neue Folge am Mittwoch")))
        self.assertEqual([x["title"] for x in t], ["Nachtzug"])
        self.assertEqual(t[0]["text"], "Elf Fremde, ein Abteil.")
        self.assertEqual(t[0]["note"], "Neue Folge am Mittwoch · Staffel 3")
        self.assertEqual(t[0]["logo"], IMG + "Nachtzug.png")

    def test_the_picture_is_asked_for_in_the_size_of_the_screen(self):
        t = titles.prime_titles(prime_page(prime_entry("Nachtzug")))
        self.assertEqual(t[0]["image"], IMG + "Nachtzug._UR2347,880_.jpeg")

    def test_advertising_without_a_text_is_left_out(self):
        self.assertEqual(titles.prime_titles(prime_page(prime_entry("Bis zu 50 % Rabatt", synopsis=""))), [])

    def test_included_titles_come_first_and_purchases_last(self):
        t = titles.prime_titles(prime_page(
            prime_entry("Kaufen", included="Unentitled", offer="Kaufen oder leihen"),
            prime_entry("Probe", included="Unentitled", offer="Gratiszeitraum, oder Titel kaufen oder leihen"),
            prime_entry("Dabei")))
        self.assertEqual([x["title"] for x in t], ["Dabei", "Probe", "Kaufen"])

    def test_language_marks_are_not_part_of_the_title(self):
        t = titles.prime_titles(prime_page(prime_entry("Der Sprung [dt./OV]", news="", year="2017")))
        self.assertEqual((t[0]["title"], t[0]["note"]), ("Der Sprung", "Film · 2017"))


# ---- Apple TV ------------------------------------------------------------------

def apple_entry(title, line=None, meta=("TV\u2011Sendung", "Crime", "Thriller"), logo=True):
    e = {"$kind": "SuperheroLockup", "title": title, "description": "Ein Satz dazu.", "explainabilityLine": line,
         "primaryMetadata": list(meta), "artwork": {"wide": {"template": IMG + title + "/{w}x{h}{c}.{f}", "width": 4320, "height": 3240}}}
    if logo:
        e["contentLogo"] = {"template": IMG + title + "-logo/{w}x{h}.{f}", "width": 4271, "height": 598}
    return e


def apple_page(*entries):
    data = [{"data": {"shelves": [{"items": list(entries)}, {"items": [{"$kind": "PosterLockup", "title": "Nicht dabei"}]}]}}]
    return f'<html><script type="application/json" id="serialized-server-data">{json.dumps(data)}</script></html>'


class AppleTest(unittest.TestCase):
    def test_top_shelf_becomes_titles(self):
        t = titles.apple_titles(apple_page(apple_entry("Hafen"), apple_entry("Nord", line="Nr. 1 bei Serien auf Apple TV")))
        self.assertEqual([(x["title"], x["note"]) for x in t], [("Hafen", "Crime · Thriller"), ("Nord", "Nr. 1 bei Serien auf Apple TV")])
        self.assertEqual(t[0]["text"], "Ein Satz dazu.")
        self.assertRegex(t[0]["image"], r"^https://img\.example\.org/Hafen/1920x\d+sr\.jpg$")
        self.assertRegex(t[0]["logo"], r"^https://img\.example\.org/Hafen-logo/\d+x\d+\.png$")

    def test_entries_without_a_logo_are_banners_not_titles(self):
        self.assertEqual(titles.apple_titles(apple_page(apple_entry("Werbung", logo=False))), [])


# ---- ARD and ZDF ---------------------------------------------------------------

def ard_page(*teasers):
    return json.dumps({"widgets": [{"type": "stage", "teasers": list(teasers)}, {"type": "gridlist", "teasers": [
        {"longTitle": "Nicht von der Bühne", "images": {"aspect16x9": {"src": IMG + "x?w={width}"}}}]}]})


def ard_entry(long_title, short_title="", **more):
    return dict({"id": long_title, "type": "show", "longTitle": long_title, "shortTitle": short_title or long_title,
                 "images": {"aspect16x9": {"src": IMG + "ard?ch=1&w={width}"}}}, **more)


class ArdTest(unittest.TestCase):
    def test_the_line_splits_the_title_from_its_text(self):
        t = titles.ard_titles(ard_page(ard_entry("Die Bucht | Zweiteiliges Drama über zwei Familien", "Die Bucht | Dokuserie")))
        self.assertEqual((t[0]["title"], t[0]["text"], t[0]["note"]), ("Die Bucht", "Zweiteiliges Drama über zwei Familien", "Dokuserie"))
        self.assertEqual(t[0]["image"], IMG + "ard?ch=1&w=1920")
        self.assertIsNone(t[0]["logo"])

    def test_a_kind_the_text_already_names_is_not_repeated(self):
        t = titles.ard_titles(ard_page(ard_entry("Die Kommissarin | Staffel 10 mit neuen Folgen", "Die Kommissarin | Staffel 10")))
        self.assertEqual((t[0]["text"], t[0]["note"]), ("Staffel 10 mit neuen Folgen", ""))

    def test_only_the_stage_counts(self):
        self.assertEqual([x["title"] for x in titles.ard_titles(ard_page(ard_entry("Eins"), ard_entry("Zwei")))], ["Eins", "Zwei"])

    def test_live_programmes_are_left_out(self):
        self.assertEqual(titles.ard_titles(ard_page(ard_entry("Jetzt live", type="live"))), [])


def zdf_entry(title, kind="Serie", genre="Drama", description="Worum es geht.", logo=True, seasons=None):
    e = {"title": title, "canonical": title.lower(), "countSeasons": seasons,
         "teaser": {"title": title, "description": description,
                    "imageWithoutLogo": {"layouts": {"dim1920X1080": f"{IMG}{title}~1920x1080?cb=1", "dim768X432": f"{IMG}{title}~768x432?cb=1"}}},
         "structuralMetadata": {"publicationFormMetaCollection": {"title": kind}, "genreMetaCollection": {"title": genre}}}
    if logo:
        e["logo"] = {"layouts": {"dim760X340": f"{IMG}{title}-logo~760x340?cb=1"}}
    return e


def zdf_page(*entries):
    tree = ["$", "div", None, {"children": {"collection": {"heroModule": {"items": {"nodes": list(entries)}}}}}]
    payload = '1:"$Sreact.fragment"\n2:T1a,irgend\nein Text\n60:' + json.dumps(tree) + "\n61:null\n"
    half = len(payload) // 2
    return "<html>" + "".join(f"<script>self.__next_f.push([1,{json.dumps(p)}])</script>" for p in (payload[:half], payload[half:])) + "</html>"


class ZdfTest(unittest.TestCase):
    def test_stage_becomes_titles_with_their_logos(self):
        t = titles.zdf_titles(zdf_page(zdf_entry("Hofgut", seasons=2), zdf_entry("Der Turm", "Film", "Abenteuer", logo=False)))
        self.assertEqual([(x["title"], x["note"]) for x in t], [("Hofgut", "Serie · Drama"), ("Der Turm", "Film · Abenteuer")])
        self.assertEqual(t[0]["image"], IMG + "Hofgut~1920x1080?cb=1")
        self.assertEqual(t[0]["logo"], IMG + "Hofgut-logo~760x340?cb=1")
        self.assertIsNone(t[1]["logo"])

    def test_live_sport_and_news_are_left_out(self):
        page = zdf_page(zdf_entry("Skispringen", "Livestream", "Sport"), zdf_entry("Nachrichten um sieben", "Magazin", "Nachrichten"),
                        zdf_entry("Ohne Text", description=""))
        self.assertEqual(titles.zdf_titles(page), [])

    def test_an_episode_is_one_title_with_the_lettering_of_its_series(self):
        episode = zdf_entry("Folge über den Nebel", logo=False)
        episode["smartCollection"] = zdf_entry("Nebelzeit")
        t = titles.zdf_titles(zdf_page(episode))
        self.assertEqual([x["title"] for x in t], ["Folge über den Nebel"])
        self.assertEqual(t[0]["logo"], IMG + "Nebelzeit-logo~760x340?cb=1")


# ---- photo of the day, texts ---------------------------------------------------

def photo_page(*places):
    return json.dumps({"images": [{"urlbase": f"/th?id=OHR.Bild{i}", "title": "Ein Titel", "copyright": c} for i, c in enumerate(places)]})


class PhotoTest(unittest.TestCase):
    def test_place_and_photographer_are_separate(self):
        p = titles.photos_of_the_day(photo_page("Leuchtturm im Nebel, Nordsee (© Vorname Nachname/Agentur)"))
        self.assertEqual([(x["text"], x["credit"]) for x in p], [("Leuchtturm im Nebel, Nordsee", "Vorname Nachname/Agentur")])
        self.assertTrue(p[0]["image"].startswith("https://www.bing.com/th?id=OHR.Bild0_UHD.jpg"))
        self.assertIn("w=1920", p[0]["image"])

    def test_the_last_days_come_along(self):
        self.assertEqual([x["text"] for x in titles.photos_of_the_day(photo_page("Heute (© A)", "Gestern (© B)"))], ["Heute", "Gestern"])

    def test_no_picture_no_photo(self):
        self.assertEqual(titles.photos_of_the_day('{"images": []}'), [])
        self.assertEqual(titles.photos_of_the_day("<html>"), [])


class ShortenTest(unittest.TestCase):
    def test_short_texts_stay(self):
        self.assertEqual(titles.shorten("Ein  kurzer\nSatz.", 60), "Ein kurzer Satz.")

    def test_long_texts_end_with_a_whole_sentence(self):
        text = "Eine Frau zieht an die Küste und findet dort einen Brief. Danach ist nichts mehr, wie es war, und alle wissen es."
        self.assertEqual(titles.shorten(text, 80), "Eine Frau zieht an die Küste und findet dort einen Brief.")

    def test_a_text_the_page_itself_cut_off_loses_its_torn_end(self):
        self.assertEqual(titles.shorten("Vier Freunde hängen in der Stadt fest. Drama nach dem Ro...", 170),
                         "Vier Freunde hängen in der Stadt fest.")
        self.assertEqual(titles.shorten("Vier Freunde hängen in der Stadt fest und wol...", 170), "Vier Freunde hängen in der Stadt fest und…")

    def test_one_long_sentence_ends_at_a_word(self):
        out = titles.shorten("Ein einziger sehr langer Satz ohne Punkt der einfach immer weiter geht und geht", 40)
        self.assertLessEqual(len(out), 40)
        self.assertTrue(out.endswith("…"))
        self.assertNotIn(" …", out)


# ---- fetching and keeping ------------------------------------------------------

JPEG = b"\xff\xd8\xff\xe0" + b"j" * 60
PNG = b"\x89PNG\r\n\x1a\n" + b"p" * 60
HOUR = 3600


class Net:
    """A small internet: address -> bytes, text or an exception. Anything else is not reachable."""

    def __init__(self, pages=None):
        self.pages = pages or {}
        self.asked = []

    def __call__(self, url, limit):
        self.asked.append(url)
        for start, answer in self.pages.items():
            if url.startswith(start):
                if isinstance(answer, Exception):
                    raise answer
                return answer.encode("utf-8") if isinstance(answer, str) else answer
        raise OSError("not reachable: " + url)


def whole_net():
    tv, films = (url for _, url in titles.NETFLIX_LISTS)
    return Net({
        tv: top10_page(("SERIES", 1, 11), ("SERIES", 2, 12)),
        films: top10_page(("FILMS", 1, 21), ("FILMS", 2, 22)),
        titles.NETFLIX_TITLE % "11": netflix_page("Serie eins"), titles.NETFLIX_TITLE % "12": netflix_page("Serie zwei"),
        titles.NETFLIX_TITLE % "21": netflix_page("Film eins", "Movie"), titles.NETFLIX_TITLE % "22": netflix_page("Film zwei", "Movie"),
        titles.PRIME_PAGE: prime_page(prime_entry("Nachtzug")),
        titles.APPLE_PAGE: apple_page(apple_entry("Hafen")),
        titles.ARD_PAGE: ard_page(ard_entry("Die Bucht | Drama")),
        titles.ZDF_PAGE: zdf_page(zdf_entry("Hofgut")),
        titles.PHOTO_PAGE: photo_page("Ein Ort (© Jemand)"),
        "https://www.bing.com/th?id=OHR.Bild": JPEG,
        IMG + "Nachtzug.png": PNG, IMG + "Hafen-logo": PNG, IMG + "Hofgut-logo": PNG, IMG + "logo.png": PNG,
        IMG: JPEG,
    })


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="titles-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.now = 1_800_000_000.0
        self.net = whole_net()

    def store(self):
        return titles.Titles(os.path.join(self.dir, "cache"), fetch=self.net, clock=lambda: self.now, log=lambda msg: None)

    def names(self, store, app):
        return [t["title"] for t in store.snapshot()["apps"].get(app, [])]

    def test_a_round_fills_every_app_and_the_photos(self):
        st = self.store()
        st.refresh()
        snap = st.snapshot()
        self.assertEqual(sorted(snap["apps"]), ["appletv", "ard", "netflix", "prime", "zdf"])
        self.assertEqual(self.names(st, "netflix"), ["Serie eins", "Film eins", "Serie zwei", "Film zwei"])
        self.assertEqual(snap["apps"]["netflix"][1]["note"], "Platz 1 bei Filmen in Deutschland · Film · Drama")
        self.assertEqual([(p["text"], p["credit"]) for p in snap["photos"]], [("Ein Ort", "Jemand")])
        self.assertEqual(snap["updated"], int(self.now))

    def test_pictures_are_served_from_here_not_from_the_provider(self):
        st = self.store()
        st.refresh()
        t = st.snapshot()["apps"]["prime"][0]
        for key, content in (("image", JPEG), ("logo", PNG)):
            m = re.fullmatch(r"/api/titles/image/([0-9a-f]{24})", t[key])
            self.assertIsNotNone(m, t[key])
            path, ctype = st.picture(m.group(1))
            with open(path, "rb") as f:
                self.assertEqual(f.read(), content)
            self.assertEqual(ctype, "image/jpeg" if key == "image" else "image/png")

    def test_a_picture_that_is_no_picture_is_not_kept(self):
        self.net.pages = dict({IMG + "Nachtzug._UR": "<html>Fehler</html>"}, **self.net.pages)
        st = self.store()
        st.refresh()
        self.assertNotIn("prime", st.snapshot()["apps"])

    def test_a_title_without_a_picture_makes_room_for_the_next_one(self):
        names = [f"Film {c}" for c in "ABCDEFGH"]
        self.net.pages = dict({IMG + "Film B._UR": OSError("404")}, **self.net.pages)
        self.net.pages[titles.PRIME_PAGE] = prime_page(*(prime_entry(n) for n in names))
        st = self.store()
        st.refresh()
        self.assertEqual(self.names(st, "prime"), ["Film A"] + names[2:7])

    def test_a_missing_logo_leaves_the_title_as_text(self):
        self.net.pages = dict({IMG + "Nachtzug.png": OSError("404")}, **{k: v for k, v in self.net.pages.items() if k != IMG + "Nachtzug.png"})
        st = self.store()
        st.refresh()
        self.assertEqual([(t["title"], t["logo"]) for t in st.snapshot()["apps"]["prime"]], [("Nachtzug", None)])

    def test_a_source_that_fails_keeps_its_last_titles_for_a_week(self):
        st = self.store()
        st.refresh()
        self.net.pages[titles.PRIME_PAGE] = "<html>Umbau</html>"
        self.now += 13 * HOUR
        st.refresh()
        self.assertEqual(self.names(st, "prime"), ["Nachtzug"])
        self.assertEqual(self.names(st, "appletv"), ["Hafen"])
        self.now += 8 * 24 * HOUR
        self.assertEqual(self.names(st, "prime"), [])

    def test_one_broken_title_page_does_not_cost_the_others(self):
        self.net.pages[titles.NETFLIX_TITLE % "21"] = OSError("500")
        st = self.store()
        st.refresh()
        self.assertEqual(self.names(st, "netflix"), ["Serie eins", "Serie zwei", "Film zwei"])

    def test_nothing_is_asked_again_before_half_a_day_has_passed(self):
        st = self.store()
        st.refresh()
        self.net.asked.clear()
        self.now += 11 * HOUR
        st.refresh()
        self.assertEqual(self.net.asked, [])
        self.now += 2 * HOUR
        st.refresh()
        self.assertIn(titles.PRIME_PAGE, self.net.asked)

    def test_known_pictures_are_not_loaded_again(self):
        st = self.store()
        st.refresh()
        self.net.asked.clear()
        self.now += 13 * HOUR
        st.refresh()
        self.assertEqual([u for u in self.net.asked if u.startswith(IMG)], [])

    def test_a_failing_source_is_tried_again_later_and_later(self):
        self.net.pages[titles.ZDF_PAGE] = OSError("offline")
        st = self.store()
        st.refresh()
        tries = []
        for minute in range(1, 200):
            self.now += 60
            self.net.asked.clear()
            st.refresh()
            if titles.ZDF_PAGE in self.net.asked:
                tries.append(minute)
        self.assertEqual(tries, [5, 15, 35, 75, 135, 195])

    def test_a_restart_keeps_list_and_pictures(self):
        self.store().refresh()
        self.net.asked.clear()
        st = self.store()
        self.assertEqual(self.names(st, "zdf"), ["Hofgut"])
        st.refresh()
        self.assertEqual(self.net.asked, [])

    def test_pictures_nobody_shows_any_more_are_deleted(self):
        st = self.store()
        st.refresh()
        before = set(os.listdir(st.folder))
        self.net.pages[titles.PRIME_PAGE] = prime_page(prime_entry("Morgenzug"))
        self.now += 13 * HOUR
        st.refresh()
        after = set(os.listdir(st.folder))
        self.assertEqual(len(before), len(after))
        self.assertEqual(len(before - after), 2)          # still and lettering of the title that is gone

    def test_a_damaged_list_starts_over(self):
        st = self.store()
        st.refresh()
        with open(os.path.join(st.folder, "titles.json"), "w") as f:
            f.write('{"sources": [')
        self.assertEqual(self.store().snapshot()["apps"], {})

    def test_only_names_of_own_pictures_are_answered(self):
        st = self.store()
        st.refresh()
        for name in ("titles.json", "../titles.json", "", "0" * 24, "%2e%2e/titles.json"):
            self.assertIsNone(st.picture(name), name)

    def test_a_full_disk_stops_the_round(self):
        st = self.store()
        st.free_space = lambda: titles.MIN_FREE - 1
        st.refresh()
        self.assertEqual(self.net.asked, [])


class FetchTest(unittest.TestCase):
    """fetch() against a stubbed opener: what it sends and what it accepts."""

    class Response(io.BytesIO):
        def __init__(self, body, url, headers=None):
            super().__init__(body)
            self.url, self.headers = url, headers or {}

        def geturl(self):
            return self.url

    def fetch(self, url, body=b"ok", final=None, headers=None, limit=1000):
        seen = []

        def opener(request, timeout):
            seen.append(request)
            return self.Response(body, final or url, headers)
        with mock.patch("titles.urllib.request.urlopen", opener):
            return titles.fetch(url, limit), seen[0]

    def test_no_owner_and_no_cookie_in_the_request(self):
        _, req = self.fetch("https://www.example.org/")
        self.assertEqual(sorted(k.lower() for k in req.headers), ["accept", "accept-encoding", "accept-language", "user-agent"])
        self.assertEqual(req.get_header("User-agent"), "tv-launcher/1.0")

    def test_packed_answers_are_unpacked(self):
        body, _ = self.fetch("https://www.example.org/", gzip.compress(b"Seite"), headers={"Content-Encoding": "gzip"})
        self.assertEqual(body, b"Seite")

    def test_answers_that_are_too_large_are_refused(self):
        with self.assertRaises(ValueError):
            self.fetch("https://www.example.org/", b"x" * 1001)
        with self.assertRaises(ValueError):
            self.fetch("https://www.example.org/", gzip.compress(b"x" * 100_000), headers={"Content-Encoding": "gzip"})

    def test_only_https_also_after_a_redirect(self):
        with self.assertRaises(ValueError):
            self.fetch("http://www.example.org/")
        with self.assertRaises(ValueError):
            self.fetch("https://www.example.org/", final="http://192.168.0.1/")


if __name__ == "__main__":
    unittest.main()
