"""Planes and boats, live: what the Radar page asks for (app.py serves it).

Planes: open feeds of what volunteers' receivers hear (adsb.fi, then adsb.lol if it is down), asked only while somebody has
the page open and never more than once a second, which is adsb.fi's rule. Who runs a plane and where it is going: adsbdb.
A photo: Wikimedia Commons and planespotters, with the photographer's name. None of them needs a key.

Boats: Open Waters (openwaters.io), an open network of volunteers' receivers and coastguards' feeds, free for personal use with no account.
Also only while somebody is looking. aisstream.io, which everything on the web still recommends, closes on 31 December 2026,
and AISHub wants a receiver. Whoever has a key of their own for Pelyr (pelyr.com, free for what earns no money) can give it in
RADAR_PELYR_KEY: it is asked as well, for the boats the first one does not hear, and it goes to api.pelyr.com and nowhere else.

Open Waters, planespotters and Wikimedia ask a program to say in its User-Agent who to write to: an address or a page. Set RADAR_CONTACT
to yours. It goes to those three and to nobody else. Without it Wikimedia is slow, planespotters refuses, and Open Waters will from 1 February 2027.
"""
import collections, concurrent.futures, datetime, html, json, math, os, re, sqlite3, threading, time, unicodedata, urllib.error, urllib.parse, urllib.request, zoneinfo

UA = {"User-Agent": "Mozilla/5.0 (compatible; personal-radar/1.0)"}
CONTACT = re.sub(r"[^\w@.+:/ -]", "", os.environ.get("RADAR_CONTACT", ""))[:120]
NAMED_UA = {"User-Agent": f"personal-radar/1.0 ({CONTACT})"} if CONTACT else UA
NAMED_TO = ("openwaters.io", "planespotters.net", "plnspttrs.net", "wikimedia.org", "wikipedia.org", "wikidata.org")   # who asks for it, and nobody else is given it

EAR, EAR_KEY = "https://api.pelyr.com/v1/", re.sub(r"[^\w-]", "", os.environ.get("RADAR_PELYR_KEY", ""))   # the second boat feed, if there is a key for it


def _ua(url):
    host = urllib.parse.urlsplit(url).hostname or ""
    return NAMED_UA if any(host == d or host.endswith("." + d) for d in NAMED_TO) else UA


def _get(url, timeout=8, most=6_000_000, data=None):
    q = urllib.request.Request(url, data=data, headers=_ua(url))
    if EAR_KEY and url.startswith(EAR):
        q.add_unredirected_header("Authorization", "Bearer " + EAR_KEY)   # not carried along if it is sent on elsewhere
    with urllib.request.urlopen(q, timeout=timeout) as r:
        return r.read(most)


def nm(a, b):
    """Nautical miles between two (lat, lon)."""
    p, q = math.radians(a[0]), math.radians(b[0])
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 6880.13 * math.asin(min(1, math.sqrt(h)))


# ── The reference book (scripts/radar-data): airports, runways, radio, ports, how each aircraft was built ──
DATA = os.environ.get("RADAR_DATA", "/var/lib/radar") + "/"   # the one folder this can write to
BOOK = DATA + "radar.db"


def book(sql, *args):
    try:
        db = sqlite3.connect(f"file:{BOOK}?mode=ro", uri=True)
    except sqlite3.Error:
        return []
    try:
        db.row_factory = sqlite3.Row
        return [dict(x) for x in db.execute(sql, args)]
    except sqlite3.Error:
        return []
    finally:
        db.close()


def nearest(table, at, within, more="1", by=None):
    """The nearest airport or port to (lat, lon) within so many nautical miles, with `off`, how far it is."""
    dy, dx = within / 60, within / 60 / max(0.05, math.cos(math.radians(at[0])))
    got = [{**x, "off": nm(at, (x["lat"], x["lon"]))} for x in book(f"SELECT * FROM {table} WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND {more}", at[0] - dy, at[0] + dy, at[1] - dx, at[1] + dx)]
    # Of two ports a mile apart, the one with a railway and a post office as well is the one people mean: Swansea, not Landore.
    return min((x for x in got if x["off"] <= within), key=by or (lambda x: x["off"] - 1.2 * (x.get("rank") or 0)), default=None)


def place(a):
    """An airport as the page shows one end of a flight."""
    return {"code": a["iata"] or a["icao"], "icao": a["icao"], "name": a["name"], "town": (a["town"] or a["name"]).split(",")[0], "country": a["country"], "at": [a["lat"], a["lon"]]}


# ── Planes ───────────────────────────────────────────────────────────
FEEDS = {
    "adsb.fi": {"near": "https://opendata.adsb.fi/api/v3/lat/{0}/lon/{1}/dist/{2}", "callsign": "https://opendata.adsb.fi/api/v2/callsign/{0}",
                "reg": "https://opendata.adsb.fi/api/v2/registration/{0}", "hex": "https://opendata.adsb.fi/api/v2/hex/{0}", "mil": "https://opendata.adsb.fi/api/v2/mil", "squawk": "https://opendata.adsb.fi/api/v2/sqk/{0}"},
    "adsb.lol": {"near": "https://api.adsb.lol/v2/lat/{0}/lon/{1}/dist/{2}", "callsign": "https://api.adsb.lol/v2/callsign/{0}",
                 "reg": "https://api.adsb.lol/v2/reg/{0}", "hex": "https://api.adsb.lol/v2/hex/{0}", "mil": "https://api.adsb.lol/v2/mil", "squawk": "https://api.adsb.lol/v2/sqk/{0}"},
}
REACH = (25, 50, 100, 175, 250)   # how far out we ask, in nautical miles; 250 is the feeds' limit
FRESH = 4                         # seconds one answer serves everybody looking at the same place
_gate = threading.Lock()
_last, _rest = {}, {}             # feed: when it was last asked, and until when it is left alone after failing
_near = {}
TRAILS = {}                       # hex: where it has been while somebody was looking
RAW = {}                          # hex: (when, everything its transmitter said), for the card of the one picked


def _ask(what, *args):
    """One question to the first feed that answers: (aircraft, feed). Never two at once, never within a second. The first is
    told it was too quick now and then (429) all the same: that is worth a moment's wait and one more try, not a move to the
    second, which allows 500 questions a day and has to last."""
    args = [urllib.parse.quote(str(a), safe="") for a in args]
    with _gate:
        for name, urls in FEEDS.items():
            if _rest.get(name, 0) > time.time():
                continue
            for again in (False, True):
                time.sleep(max(0, _last.get(name, 0) + (2.2 if again else 1.15) - time.time()))
                try:
                    d = json.loads(_get(urls[what].format(*args)))
                    return d.get("ac") or d.get("aircraft") or [], name
                except (OSError, ValueError) as e:
                    quick = getattr(e, "code", 0) == 429
                    if quick and not again and name == "adsb.fi":
                        continue
                    _rest[name] = time.time() + (5 if quick and name == "adsb.fi" else 1800 if quick else 45)
                    break
                finally:
                    _last[name] = time.time()
    raise OSError("no plane feed answered")


_lists = {"mtime": None, "role": {}, "copters": set(), "navy": {}}


def lists():
    """What the book says an aircraft is for, {hex: (role, who)}, which type codes are helicopters, and the
    navies' ships by number, {mmsi: 'HMAS Adelaide (L01)'}; kept in hand."""
    try:
        m = os.stat(BOOK).st_mtime_ns
    except OSError:
        m = 0
    if _lists["mtime"] != m:
        _lists.update(mtime=m, role={x["hex"]: (x["role"], x["who"]) for x in book("SELECT * FROM role")}, copters={x["type"] for x in book("SELECT type FROM copters")},
                      navy={x["mmsi"]: x["name"] + (f" ({x['hull']})" if x["hull"] else "") for x in book("SELECT * FROM navy")})
    return _lists


# How British services call themselves on the radio, for an aircraft too new to be on the list.
CALLS = ((re.compile(r"(UKP|NPAS)\d"), "police", "UK police"), (re.compile(r"(HLE|HELIMED)\d"), "ambulance", "UK air ambulance"), (re.compile(r"(SRG|CG|RESCUE)\d{2}"), "rescue", "HM Coastguard"))


def job(hex_, callsign, military=False):
    """(role, who) of an aircraft: police, ambulance, rescue, fire, state, military, or nothing."""
    known = lists()["role"].get(hex_)
    if known:
        return known
    for call, role, who in CALLS:
        if call.match(callsign or "") and hex_.startswith("4"):   # 40 to 43 are British addresses
            return role, who
    return ("military", "") if military else ("", "")


def row(a, now=None):
    """[hex, callsign, registration, type, lat, lon, feet, knots, heading, feet a minute, squawk, size, marks, seconds old, role]
    marks: 1 military, 2 helicopter, 4 emergency, 8 on the ground. None if it has no position, or is not an aircraft."""
    if not isinstance(a.get("lat"), (int, float)) or not isinstance(a.get("lon"), (int, float)):
        return None
    if a.get("t") in ("GND", "TWR", "SERV") or str(a.get("category") or "")[:1] == "C":
        return None   # an airport's trucks and its tower send positions too
    alt, cat, hex_ = a.get("alt_baro"), str(a.get("category") or ""), str(a.get("hex", "")).strip("~")
    marks = (1 if int(a.get("dbFlags") or 0) & 1 else 0) | (2 if cat == "A7" or a.get("t") in lists()["copters"] else 0) | (8 if alt == "ground" else 0)
    if a.get("squawk") in ("7500", "7600", "7700") or a.get("emergency") not in (None, "none"):
        marks |= 4
    num = lambda v: round(v) if isinstance(v, (int, float)) else None
    head = next((a[k] for k in ("track", "true_heading", "mag_heading", "calc_track") if isinstance(a.get(k), (int, float))), None)
    return [hex_, str(a.get("flight") or "").strip(), a.get("r") or "", a.get("t") or "", round(a["lat"], 4), round(a["lon"], 4),
            0 if alt == "ground" else num(alt), num(a.get("gs")), num(head), num(a.get("baro_rate", a.get("geom_rate"))), a.get("squawk") or "",
            int(cat[1]) if re.fullmatch(r"A\d", cat) else 0, marks, round(a.get("seen_pos") or 0, 1), job(hex_, a.get("flight"), marks & 1)[0]]


def planes(lat, lon, reach, fresh=FRESH):
    """Every plane within `reach` nautical miles, at most `fresh` seconds old."""
    reach = next((r for r in REACH if r >= reach), REACH[-1])
    key = (round(lat, 1), round(lon, 1), reach)
    hit = _near.get(key)
    if hit and time.time() - hit["at"] < fresh:
        return hit
    try:
        ac, feed = _ask("near", *key)
    except OSError:
        if hit and time.time() - hit["at"] < 60:
            return hit   # a minute old and carried on along their headings is better than an empty sky
        raise
    now = time.time()
    out = {"at": now, "from": feed, "reach": reach, "planes": [r for r in map(row, ac) if r]}
    RAW.update((str(a.get("hex", "")).strip("~"), (now, a)) for a in ac)
    for h in [h for h, v in RAW.items() if now - v[0] > 600]:
        RAW.pop(h, None)
    for r in out["planes"]:
        t = TRAILS.setdefault(r[0], collections.deque(maxlen=400))
        if not t or (now - t[-1][0] >= 10 and (r[4], r[5]) != (t[-1][1], t[-1][2])):
            t.append((round(now), r[4], r[5], r[6]))
    for h in [h for h, t in TRAILS.items() if now - t[-1][0] > 1800]:
        TRAILS.pop(h, None)
    for k in [k for k, v in list(_near.items()) if now - v["at"] > 90]:
        _near.pop(k, None)
    _near[key] = out
    return out


BRITAIN = ((52.2, -1.6), (56.9, -4.0))   # two circles of 250 miles hold the country and the sea round it


def everywhere(role, at=None):
    """Every aircraft of one kind, wherever the map is: the military the world over, the rest over Britain and Ireland, if
    the map is anywhere near there: somebody looking at Sydney does not want Wakefield's police."""
    if role == "military":
        hit = _near.get("mil")
        if not hit or time.time() - hit["at"] > 12:
            try:
                ac, feed = _ask("mil")
            except OSError:
                if hit:
                    return hit["planes"]
                raise
            RAW.update((str(a.get("hex", "")).strip("~"), (time.time(), a)) for a in ac)
            hit = _near["mil"] = {"at": time.time(), "from": feed, "planes": [r for r in map(row, ac) if r]}
        return hit["planes"]
    if at and nm(at, (54, -3)) > 900:
        return []
    return list({p[0]: p for c in BRITAIN for p in planes(*c, 250, fresh=12)["planes"] if p[14] and (role == "all" or p[14] == role)}.values())


def where(at):
    """'Over Ledbury' or '4 miles north of Ledbury'. A big town is worth going a little further for."""
    t = nearest("towns", at, 14, by=lambda x: x["off"] - 1.5 * math.log10(1 + (x["people"] or 0) / 5000))
    if not t:
        return ""
    far = t["off"] * 1.15078
    way = math.degrees(math.atan2((at[1] - t["lon"]) * math.cos(math.radians(at[0])), at[0] - t["lat"])) % 360
    return f"Over {t['name']}" if far < 1.5 else f"{round(far)} miles {('north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west')[round(way / 45) % 8]} of {t['name']}"


_kept = collections.OrderedDict()


def _keep(key, make, good=86400, bad=1800):
    """make(), remembered: a day if it found something, half an hour if not. A look-up that failed is not remembered."""
    hit = _kept.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    try:
        v = make()
    except urllib.error.HTTPError as e:
        if e.code != 404:
            return None
        v = None
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        return None
    _kept[key] = (time.time() + (good if v else bad), v)
    while len(_kept) > 3000:
        _kept.popitem(last=False)
    return v


def route(callsign):
    """Where a flight number goes: {number, icao, airline, from, to}, or None. adsbdb knows most; the standing data and hexdb some it does not."""
    def end(p):
        known = book("SELECT * FROM airports WHERE icao = ?", p["icao_code"])
        return place(known[0]) if known else {"code": p["iata_code"], "icao": p["icao_code"], "name": p["name"], "town": p["municipality"], "country": p["country_name"], "at": [p["latitude"], p["longitude"]]}
    def make():
        f = json.loads(_get("https://api.adsbdb.com/v0/callsign/" + callsign))["response"]["flightroute"]
        return {"number": f.get("callsign_iata") or "", "icao": f.get("callsign_icao") or "", "airline": (f.get("airline") or {}).get("name", ""), "from": end(f["origin"]), "to": end(f["destination"])}
    def other():
        return _between(callsign, json.loads(_get("https://hexdb.io/api/v1/route/icao/" + callsign))["route"])
    if not re.fullmatch(r"[A-Z0-9]{3,8}", callsign or ""):
        return None
    return _keep(("route", callsign), make) or standing(callsign) or _keep(("route2", callsign), other)


# One airline's flights are flown by several, each with its own callsign: QF1548 is QantasLink's and calls itself QLK1548.
FLOWN_BY = {"QFA": ("QF", "Qantas"), "QLK": ("QF", "QantasLink"), "BAW": ("BA", "British Airways"), "SHT": ("BA", "British Airways"), "CFE": ("BA", "BA CityFlyer"),
            "KLM": ("KL", "KLM"), "KLC": ("KL", "KLM Cityhopper"), "DLH": ("LH", "Lufthansa"), "CLH": ("LH", "Lufthansa CityLine")}


def number(callsign):
    """The number on the ticket for a callsign, where the two are the same digits: QLK1548 is QF1548. '' when not known."""
    m = re.fullmatch(r"([A-Z]{3})(\d{1,4})", callsign or "")
    return FLOWN_BY[m[1]][0] + m[2] if m and m[1] in FLOWN_BY else ""


def calls(ticket):
    """The callsigns a ticket's number may fly under."""
    return [who + ticket[2:] for who, (sold, _) in FLOWN_BY.items() if ticket[:2] == sold and ticket[2:].isdigit()]


def short(ticket):
    """LH011 is LH11. An American registration keeps its noughts: N1001 is not N11."""
    return re.sub(r"^(?!N\d)([A-Z]{3}|[A-Z]{2}|[A-Z]\d|\d[A-Z])0+(?=\d)", r"\1", ticket)


def _between(callsign, ends):
    ends = ends.split("-")
    a, b = (book("SELECT * FROM airports WHERE icao = ?", ends[k]) for k in (0, -1))
    who = FLOWN_BY.get(callsign[:3], ("", ""))[1]
    return {"number": number(callsign), "icao": callsign, "airline": who, "from": place(a[0]), "to": place(b[0])} if a and b and ends[0] != ends[-1] else None


def standing(callsign):
    """The same from the standing data Virtual Radar Server's users keep up by hand: the best on the smaller airlines."""
    if not re.fullmatch(r"[A-Z]{3}[A-Z0-9]{1,5}", callsign or ""):
        return None
    return _keep(("route3", callsign), lambda: _between(callsign, json.loads(_get(f"https://vrs-standing-data.adsb.lol/routes/{callsign[:2]}/{callsign}.json"))["airport_codes"]))


# ── The days ahead: airports that put their board out for anybody to read. Sydney's gives about a week, with every number a flight is sold under ──
BOARD = "https://www.sydneyairport.com.au/_a/flights/?query=&flightType={0}&terminalType={1}&date={2}&sortColumn=scheduled_time&ascending=true&showAll=true"
AHEAD = 8


def _board(way, kind, day, today):
    """One day of the board one way. Today's is kept ten minutes and the rest three hours; each is the whole day, so one answer serves every flight."""
    def make():
        return [{"numbers": f["flightNumbers"], "airline": f["airline"], "town": ", ".join(f["destinations"]), "date": f["scheduledDate"], "time": f["scheduledTime"], "now": f["latestTime"],
                 "terminal": f["terminalNumber"], "status": f["status"], "way": way} for f in json.loads(_get(BOARD.format(way, kind, day), timeout=15))["flightData"]]
    good = 600 if day == today else 10800
    return _keep(("board", way, kind, day), make, good, good)


def timetable(ticket, r=None, now=None):
    """A flight number's coming days where a board lists it: {number, airline, also, days}, or None. Any of the numbers it is sold under will do.
    Only asked for a flight known to use Sydney, or one no route list knows."""
    if not re.fullmatch(r"(?=.*[A-Z])[A-Z0-9]{2}\d{1,4}", ticket or "") or r and "YSSY" not in (r["from"]["icao"], r["to"]["icao"]):
        return None
    first = datetime.datetime.fromtimestamp((now or time.time()) + 10 * 3600, datetime.UTC).date()   # Sydney's day, summer time aside
    days = [str(first + datetime.timedelta(n)) for n in range(AHEAD)]
    ways = ("departure", "arrival") if not r else ("departure",) if r["from"]["icao"] == "YSSY" else ("arrival",)
    kinds = ("domestic", "international") if not r else ("domestic",) if r["from"]["country"] == r["to"]["country"] else ("international",)
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        got = [f for fs in pool.map(lambda x: _board(*x, days[0]), [(w, k, d) for d in days for w in ways for k in kinds]) for f in fs or [] if ticket in f["numbers"]]
    if not got:
        return None
    main = got[0]["numbers"][0]
    return {"number": main, "airline": got[0]["airline"], "also": sorted({n for f in got for n in f["numbers"]} - {main}),
            "days": sorted(({k: f[k] for k in ("town", "date", "time", "now", "terminal", "status", "way")} for f in got), key=lambda f: (f["date"], f["time"]))}


def on_way(r, at):
    """Is a plane here plausibly on this route? Numbers are reused and the list goes stale: a flight over Wales came back as
    Charlotte to Atlanta. The way through here may be a quarter longer than straight there, plus room to go round."""
    whole = nm(r["from"]["at"], r["to"]["at"])
    return nm(r["from"]["at"], at) + nm(at, r["to"]["at"]) <= whole * 1.25 + 100


def _towards(a, b):
    """The heading to set off on from one place to another."""
    p, q, w = math.radians(a[0]), math.radians(b[0]), math.radians(b[1] - a[1])
    return math.degrees(math.atan2(math.sin(w) * math.cos(q), math.cos(p) * math.sin(q) - math.sin(p) * math.cos(q) * math.cos(w))) % 360


def disguised(r):
    """The planes that may be a flight nobody is calling by its number: [[row, when it took off or None]]. Many airlines have a flight call
    itself something with letters in it, another each day and on no list. So: the airline's planes with such a name that are on the way
    there and were seen to leave the right airport, or, where that was seen of none of them, those it was not seen of."""
    who, a, b = r["icao"][:3], r["from"]["at"], r["to"]["at"]
    if not re.fullmatch(r"[A-Z]{3}", who):
        return []
    try:
        sky = aloft()["planes"]
    except OSError:
        return []
    def off_way(p):   # one just off may be pointing anywhere
        return nm(a, p[2:4]) > 60 and p[6] is not None and abs((p[6] - _towards(p[2:4], b) + 180) % 360 - 180) > 75
    near = [p for p in sky if p[1].startswith(who) and not p[1][3:].isdigit() and on_way(r, p[2:4]) and not off_way(p)]
    near = sorted(near, key=lambda p: nm(a, p[2:4]) + nm(p[2:4], b))[:6]   # each costs one of OpenSky's hundred tracks a day
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        came = list(pool.map(lambda p: flight(p[0], p[1], p[2:4]), near))
    got = [(p, f) for p, f in zip(near, came) if (not f["sure"] or f["from"]["icao"] == r["from"]["icao"]) and (not f["to"] or f["to"]["icao"] == r["to"]["icao"])]
    got = [x for x in got if x[1]["sure"]] or got
    try:
        now = {x[0]: x for x in map(row, _ask("hex", ",".join(p[0] for p, _ in got))[0]) if x} if got else {}
    except OSError:
        now = {}
    return [[now.get(p[0]) or [p[0], p[1], "", "", p[2], p[3], p[4], p[5], p[6], None, "", 0, 0, p[8], p[7]], f["off"]] for p, f in got]


def _model(maker, kind):
    """'Boeing' and 'BOEING 737-8200' as 'Boeing 737-8200': the lists say the maker twice as often as not."""
    maker, kind = (maker or "").strip(), (kind or "").strip()
    return (maker + " " + (kind[len(maker):] if kind.upper().startswith(maker.upper()) else kind).strip()).strip()


def _aircraft(hex_):
    a = json.loads(_get(f"https://api.adsbdb.com/v0/aircraft/{hex_}"))["response"]["aircraft"]
    return {"type": _model(a.get("manufacturer"), a.get("type")), "reg": a.get("registration") or "", "owner": a.get("registered_owner") or "", "country": a.get("registered_owner_country_name") or ""}


def aircraft(hex_):
    """Who runs it, and from the book when it was built, its serial number and engines."""
    a = _keep(("aircraft", hex_), lambda: _aircraft(hex_)) or {"type": "", "reg": "", "owner": "", "country": ""}
    b = (book("SELECT * FROM craft WHERE hex = ?", hex_) or [{}])[0]
    if b.get("reg") and a["reg"] and b["reg"] != a["reg"]:
        b = {}   # the address has moved to another aircraft since the book was made
    return {**a, "type": a["type"] or b.get("model", ""), "reg": a["reg"] or b.get("reg", ""), "built": b.get("built", ""), "serial": b.get("serial", ""), "engines": b.get("engines", "")}


_spotters = {"rest": 0}


def _photo(hex_):
    """planespotters' photo of this plane. It refuses a program that does not say who to write to (403): should it refuse this one, it is left alone for a day."""
    if _spotters["rest"] > time.time():
        raise OSError("resting")
    try:
        got = json.loads(_get(f"https://api.planespotters.net/pub/photos/hex/{hex_}"))["photos"]
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            _spotters["rest"] = time.time() + (86400 if e.code == 403 else 600)
        raise
    if not got:
        return None
    src, link = got[0]["thumbnail_large"]["src"], got[0]["link"]
    if not src.startswith("https://t.plnspttrs.net/") or not link.startswith("https://www.planespotters.net/"):
        return None
    return {"src": src, "link": link, "by": str(got[0].get("photographer") or "")[:80]}


_sky = {"rest": 0}


def _track(hex_):
    """The flight in progress from its first fix: [[seconds, lat, lon, feet, on the ground]]. OpenSky gives about 100 of
    these a day without an account, so they are only asked for when a plane is picked."""
    if _sky["rest"] > time.time():
        raise OSError("resting")
    try:
        d = json.loads(_get(f"https://opensky-network.org/api/tracks/all?icao24={hex_}&time=0", timeout=12))
    except urllib.error.HTTPError as e:
        if e.code == 429:
            _sky["rest"] = time.time() + 1800
        raise
    return [[round(p[0]), round(p[1], 4), round(p[2], 4), None if p[3] is None else round(p[3] * 3.28084), bool(p[5])] for p in d["path"] if p[1] is not None and p[2] is not None]


_aloft = {"at": 0, "rest": 0, "asked": [], "planes": []}
_aloft_lock = threading.Lock()


def aloft(now=None):
    """Every plane in the air anywhere, for a map zoomed out past what one question round a place can hold: {at, planes: [[hex, callsign,
    lat, lon, feet, knots, heading, role, seconds old]]}. One answer from OpenSky costs 4 of the 400 points it gives a day without an
    account, so it is kept five minutes, asked for only while somebody looks from that far out, and at most 90 times in a day."""
    now = now or time.time()
    with _aloft_lock:
        s = _aloft
        s["asked"] = [t for t in s["asked"] if now - t < 86400]
        if now - s["at"] >= 300 and now >= s["rest"] and len(s["asked"]) < 90:
            s["asked"].append(now)
            try:
                d = json.loads(_get("https://opensky-network.org/api/states/all", timeout=25, most=8_000_000))
                ft, kt = 3.28084, 1.94384
                s.update(at=now, planes=[[a[0], (a[1] or "").strip(), round(a[6], 2), round(a[5], 2), round(a[7] * ft / 100) * 100 if a[7] is not None else None, round(a[9] * kt) if a[9] is not None else None,
                                          round(a[10]) if a[10] is not None else None, job(a[0], (a[1] or "").strip())[0], round(max(0, d["time"] - (a[3] or d["time"])))]
                                         for a in d["states"] if a[5] is not None and a[6] is not None and not a[8]])
            except (OSError, ValueError, KeyError, TypeError, IndexError) as e:
                s["rest"] = now + (3600 if getattr(e, "code", 0) == 429 else 120)
        if not s["planes"] or now - s["at"] > 1800:
            raise OSError("no picture of the whole sky")
        return {"at": s["at"], "planes": s["planes"]}


def unparked(path):
    """The path without its start when that is a parked plane still sending the height it last cruised at: high up, then by the
    ground having gone nowhere. A plane that really came down that far went some way as it did."""
    if not path or (path[0][3] or 0) < 10000:
        return path
    i = next((i for i, p in enumerate(path) if p[3] is not None and p[3] < 1500), None)
    return path[i:] if i and nm(path[0][1:3], path[i][1:3]) < 60 * max(path[i][0] - path[0][0], 1) / 3600 else path


def flight(hex_, callsign, at, now=None):
    """The whole flight as far as it is known: {path, from, to, sure, off, flown, left, done, top}. `from` is where it was
    seen to take off when that was seen, which beats any look-up; `sure` says so."""
    now = now or time.time()
    path = list(_keep(("track", hex_), lambda: _track(hex_), 90, 90) or [])
    path = unparked(path)
    last = path[-1][0] if path else 0
    path += [[t, la, lo, ft, False] for t, la, lo, ft in TRAILS.get(hex_, ()) if t > last]
    seen = None
    if path and path[0][3] is not None:
        a = nearest("airports", path[0][1:3], 6)
        if a and (path[0][4] or path[0][3] < (a["feet"] or 0) + 2500):
            seen = a
    r = route(callsign)
    if r and at and not on_way(r, at):
        r = None
    if r and seen and nm(r["from"]["at"], (seen["lat"], seen["lon"])) > 25:
        r = None   # it took off somewhere else, so the look-up is another day's flight, and its destination is no good either
    flown = sum(nm(a[1:3], b[1:3]) for a, b in zip(path, path[1:]))
    out = {"number": r and r["number"], "board": bool(r and "YSSY" in (r["from"].get("icao"), r["to"].get("icao"))), "airline": r and r["airline"], "from": r["from"] if r else place(seen) if seen else None, "to": r and r["to"], "sure": bool(seen),
           "off": next((p[0] for p in path if not p[4]), None) if seen else None, "flown": round(flown), "top": max((p[3] for p in path if p[3] is not None), default=None), "left": None, "done": None}
    if r and at:
        left, gone = nm(at, r["to"]["at"]), flown if seen else nm(r["from"]["at"], at)
        out.update(left=round(left), done=round(100 * gone / (gone + left)) if gone + left else 0)
    step = max(1, len(path) // 700)
    out["path"] = [[p[0], p[1], p[2], p[3]] for i, p in enumerate(path) if i % step == 0 or i == len(path) - 1]
    return out


def plane(hex_, callsign, at):
    """What a tapped plane's card shows. Commons' photo of it if one is kept, being the bigger, then planespotters'."""
    kept = photo_kept(hex_)
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        a, p = pool.submit(aircraft, hex_), pool.submit(lambda: None if kept else _keep(("photo", hex_), lambda: _photo(hex_)))
        f = pool.submit(flight, hex_, callsign, at)
        a, p, f = a.result(), p.result(), f.result()
    who = job(hex_, callsign)[1]
    p = {"by": p["by"], "link": p["link"], "licence": "planespotters.net", "src": hex_} if p else kept and {**kept, "src": hex_}
    return {"aircraft": {**a, "for": who}, "flight": f, "photo": p or None, "look": not p}


def cockpit(hex_):
    """What its own instruments last said, for the card: only what was sent."""
    a = RAW.get(hex_, (0, {}))[1]
    n = lambda k: a[k] if isinstance(a.get(k), (int, float)) else None
    out = {"over": where((a["lat"], a["lon"])) if n("lat") is not None and n("lon") is not None and (n("alt_baro") or 0) < 45000 else None, "mach": n("mach"), "air": n("tas"), "shown": n("ias"), "wind": [n("wd"), n("ws")] if n("ws") is not None and n("wd") is not None else None, "outside": n("oat") if (n("mach") or 0) >= 0.4 else None,   # worked out from its speed, and nonsense for a slow one
            "set": n("nav_altitude_mcp"),
           "qnh": n("nav_qnh"), "roll": n("roll"), "modes": [m for m in a.get("nav_modes") or [] if isinstance(m, str)][:6], "gps": n("alt_geom")}
    return {k: v for k, v in out.items() if v not in (None, [])}


def photo(key):
    """The picture itself, and how many days a phone may keep it: planespotters' lets nobody keep theirs longer than one."""
    try:
        with open(f"{PHOTOS}{key}.jpg", "rb") as f:
            return f.read(), 30
    except FileNotFoundError:
        p = (_kept.get(("photo", key)) or (0, None))[1]
        return (_get(p["src"], most=600_000), 1) if p else (None, 0)


def find(q, near=(51.5, -0.12)):
    """A flight number, callsign, registration, airport or boat's name: {plane, route, ships, airport, board, maybe}."""
    q = re.sub(r"\s+", " ", q.strip().upper())[:40]
    tight = short(re.sub(r"[^A-Z0-9-]", "", q))
    out = {"plane": None, "route": None, "ships": [], "airport": None, "board": None, "maybe": []}
    def field(sql, *a):
        x = (book(f"SELECT * FROM airports WHERE {sql} ORDER BY size DESC LIMIT 1", *a) or [None])[0]
        return x and [x["icao"], x["iata"], x["name"], x["lat"], x["lon"], x["size"]]
    out["ships"] = sorted((b for b in warships()["ships"] if numbered(b[1], tight)), key=lambda b: nm(near, b[3:5]))[:8]
    if out["ships"]:
        return out
    if re.fullmatch(r"[A-Z]{3,4}", tight):
        out["airport"] = field("iata = ? OR icao = ?", tight, tight)
    out["airport"] = out["airport"] or (field("size > 1 AND (upper(town) = ? OR upper(name) LIKE ?)", q, q + " %") if len(q) > 3 else None)
    if out["airport"]:
        return out
    if re.fullmatch(r"[A-Z0-9]{2,3}\d{1,4}[A-Z]{0,2}", tight):
        # BA117 flies as BAW117. The list kept by hand is asked first about an airline of several callsigns: the other has QF1513 on a way it left long ago
        out["route"] = next((r for r in map(standing, calls(tight)) if r), None) or route(tight)
        names = list(dict.fromkeys(x for x in ((out["route"] or {}).get("icao"), *calls(tight), tight) if x))
        tries = [("callsign", x) for x in names]
    else:
        tries = []
    if re.fullmatch(r"[A-Z0-9]{1,3}-?[A-Z0-9]{2,6}", tight) and re.search(r"[A-Z]", tight):
        tries.append(("reg", tight))
    def up(tries):
        return next((r for what, x in tries for r in map(row, _ask(what, x)[0]) if r), None)
    out["plane"] = up(tries[:4])
    if out["plane"]:
        return out
    ticket = number(tight) or (out["route"] or {}).get("number") or tight
    out["board"] = timetable(ticket, out["route"])
    if out["board"] and out["board"]["number"] != ticket:   # asked for by another airline's number: NZ1869 is QF1513
        out["plane"] = up([("callsign", x) for x in calls(out["board"]["number"])])
    if out["route"] and not out["plane"]:
        out["maybe"] = disguised(out["route"])
    if out["board"]:
        return out
    if len(q) >= 3 and not out["route"]:
        out["ships"] = boats_named(q, near)[:8]
        out["airport"] = None if out["ships"] or len(q) < 4 else field("upper(name) LIKE ?", "%" + q + "%")
    return out


# ── Boats ────────────────────────────────────────────────────────────
SEA = "https://ais.openwaters.io/v1/vessels"
AREA = 98          # square degrees one question may cover; their limit without an account is 100
_sea_gate, _sea = threading.Lock(), {"last": 0, "rest": 0}
_boats = {}


def kind(n):
    """An AIS ship type number in a word."""
    n = n if isinstance(n, int) else 0
    return ({30: "Fishing", 31: "Tug", 32: "Tug", 33: "Dredger", 35: "Navy or military", 36: "Sailing", 37: "Pleasure boat", 50: "Pilot", 51: "Rescue or standby", 52: "Tug", 53: "Port boat", 55: "Police or patrol", 58: "Medical"}.get(n)
            or {4: "Fast ferry", 6: "Passenger", 7: "Cargo", 8: "Tanker"}.get(n // 10, ""))


STATUS = {0: "Under way", 1: "At anchor", 2: "Not under command", 3: "Restricted", 4: "Held by her draught", 5: "Moored", 6: "Aground", 7: "Fishing", 8: "Sailing"}
_text = lambda s: re.sub(r"\s+", " ", str(s or "").replace("@", " ")).strip()[:40]


def duty(kind_, name):
    """What a boat is for, as `job` is for a plane. Most of AIS's "search and rescue" are oil rigs' standby boats, so a
    lifeboat has to say so in her name; a warship by what she sends as her type, or by a name nobody else would use."""
    n = (name or "").upper()
    if kind_ == 35 or re.search(r"\bWARSHIP\b|^(RFA|USNS|NATO) ", n):   # not HMS: HMS Justice is a New York tug
        return "military"
    if re.search(r"LIFEBOAT|\bRNLI\b|COAST ?GUARD|\bRESCUE\b", n):
        return "rescue"
    return "police" if kind_ == 55 or re.search(r"\bPOLICE\b|BORDER FORCE", n) else ""


NAVAL = re.compile(r"WARSHIP|\bNAVY\b|\bNAVAL\b|\bUS GOV|^(HMS|HMAS|HMCS|HMNZS|HNLMS|RFA|USS|USNS|USAV|NATO|FGS|ROKS|TCG|INS|SAS|ITS|JS|ADV) ")


def christen(mmsi, name, type_=None):
    """A warship's own name and number, or None: most do not send them, and 'AUSTRALIAN WARSHIP' is HMAS Adelaide (L01). One
    that a navy has sold sends another name now, and keeps it."""
    known, n = lists()["navy"].get(str(mmsi)), name.upper()
    if known and "(" not in known and type_ in (30, 36, 37, *range(60, 70)) and not NAVAL.search(n):
        return None   # a navy's once, and a museum's or a cruise line's now
    if known and (not n or re.search(r"WARSHIP|\bNAVY\b|\bGOV|^[A-Z]{0,3} ?\d+$", n) or any(w in known.upper() for w in re.findall(r"[A-Z]{4,}", n) if w not in ("HMAS", "HMCS", "HMNZS", "HNLMS", "USNS", "ROKS"))):
        return known


def boat(f):
    """[mmsi, name, kind, lat, lon, knots, course, status, going to, metres, when heard, duty], or None if it is not a boat."""
    try:
        p, (lon, lat) = f["properties"], f["geometry"]["coordinates"]
        if p.get("kind", "vessel") != "vessel":
            return None
        num = lambda k: p[k] if isinstance(p.get(k), (int, float)) else None
        way = num("cog") if num("cog") is not None else num("heading")
        name = _text(p.get("name"))
        navy = christen(p["mmsi"], name, p.get("type"))
        return [str(p["mmsi"]), navy or name, "Navy or military" if navy else "Lifeboat" if re.search(r"LIFEBOAT|\bRNLI\b", name.upper()) else kind(p.get("type")), round(lat, 5), round(lon, 5), num("sog"), None if way is None else round(way),
                STATUS.get(p.get("nav_status"), ""), _text(p.get("destination")), num("length") or 0, round(datetime.datetime.fromisoformat(p["seen"]).timestamp()), "military" if navy else duty(p.get("type"), p.get("name"))]
    except (KeyError, TypeError, ValueError):
        return None


def _sea_ask(query):
    """One area or name question. They allow 20 a minute, so never two within 3 s, and a minute's rest after a refusal."""
    with _sea_gate:
        if _sea["rest"] > time.time():
            raise OSError("resting")
        time.sleep(max(0, _sea["last"] + 3.1 - time.time()))
        try:
            return json.loads(_get(SEA + "?" + urllib.parse.urlencode(query), timeout=12))
        except (OSError, ValueError) as e:
            _sea["rest"] = time.time() + 60
            raise OSError(str(e))
        finally:
            _sea["last"] = time.time()


def fit(s, w, n, e):
    """The box to ask about: out to the nearest half degree, so people looking at the same water share an answer, and
    drawn in round its middle if it is more than one question may cover."""
    s, w, n, e = max(-85, s), max(-180, w), min(85, n), min(180, e)
    if (n - s) * (e - w) > AREA * 0.8:
        k = math.sqrt(AREA * 0.8 / ((n - s) * (e - w)))
        y, x, dy, dx = (s + n) / 2, (w + e) / 2, (n - s) / 2 * k, (e - w) / 2 * k
        s, w, n, e = y - dy, x - dx, y + dy, x + dx
    out = [math.floor(s * 2) / 2, math.floor(w * 2) / 2, math.ceil(n * 2) / 2, math.ceil(e * 2) / 2]
    return out if (out[2] - out[0]) * (out[3] - out[1]) <= AREA else [round(v, 2) for v in (s, w, n, e)]


_ear_gate, _ear, _also, _papers = threading.Lock(), {}, {}, {}   # when each kind was last asked, what it heard by box, and what each boat says of herself


def _second(what, path, **q):
    """One question to the second feed. Its free plan allows two a minute of each kind, so one within 31 s is not asked."""
    if not EAR_KEY:
        raise OSError("no second feed")
    with _ear_gate:
        if time.time() < _ear.get(what, 0):
            raise OSError("too soon")
        _ear[what] = time.time() + 31
    try:
        return json.loads(_get(EAR + path + "?" + urllib.parse.urlencode(q)))
    except (OSError, ValueError) as e:
        _ear[what] = time.time() + 90
        raise OSError(str(e))


def _as_first(v):
    """A boat of the second feed as the first one would say it. None if its place does not fit with where she was."""
    p, s = v["position"], v.get("static") or {}
    if p.get("plausibility") == "low":
        return None
    more = {k: s.get(k) for k in ("name", "type", "imo", "callsign", "draught", "beam", "length")}
    _papers[str(v["mmsi"])] = f = {"properties": {**more, "mmsi": v["mmsi"], "destination": s.get("dest"), "eta": (s.get("eta") or "").replace("T", " "), "seen": p["ts"], **{k: p.get(k) for k in ("sog", "cog", "heading", "nav_status")}},
                                   "geometry": {"coordinates": [p["lon"], p["lat"]]}}
    return boat(f)


def also(box):
    """What the second feed heard in this box in the last half hour, from an answer up to ten minutes old; asked again when it may be."""
    hit, now = _also.get(tuple(box)), time.time()
    if EAR_KEY and (not hit or now - hit["at"] > 45):
        try:
            s, w, n, e = box
            d = _second("box", "vessels", bbox=f"{w},{s},{e},{n}", max=1000)
            hit = _also[tuple(box)] = {"at": now, "ships": [b for b in map(_as_first, d.get("vessels") or []) if b]}
        except (OSError, KeyError, TypeError):
            pass
        for k in [k for k, v in _also.items() if now - v["at"] > 600]:
            _also.pop(k, None)
        while len(_papers) > 20000:
            _papers.pop(next(iter(_papers)))
    return [b for b in hit["ships"] if now - b[10] < 1800] if hit and now - hit["at"] < 600 else []


def last_heard(mmsi):
    """One boat as she is now, by whichever feed heard her last."""
    try:
        b = boat(json.loads(_get(f"{SEA}/{mmsi}")))
    except (OSError, ValueError):
        b = None
        if not EAR_KEY:
            raise
    if EAR_KEY and (not b or time.time() - b[10] > 1800):
        try:
            c = _as_first(_second("box", f"vessels/{mmsi}"))
            b = c if c and (not b or c[10] > b[10]) else b
        except (OSError, KeyError, TypeError):
            pass
    return b


def boats(s, w, n, e, most=1500):
    """Every boat heard in the last half hour in (at most) this box, moving ones first, and then the warships lying silent in it."""
    box = fit(s, w, n, e)
    key = tuple(box)
    hit = _boats.get(key)
    if not hit or time.time() - hit["at"] >= 20:
        try:
            all_ = {b[0]: b for b in map(boat, _sea_ask({"bbox": ",".join(map(str, box)), "max_age": "30m"}).get("features") or []) if b}
            more = also(box)
        except OSError:
            all_, more = {}, also(box)
            if not more:
                raise
        all_.update({b[0]: b for b in more if b[0] not in all_ or b[10] > all_[b[0]][10] + 60})
        got = sorted(all_.values(), key=lambda b: ((b[5] or 0) <= 0.5, -b[10]))
        for k in [k for k, v in _boats.items() if time.time() - v["at"] > 200]:
            _boats.pop(k, None)
        hit = _boats[key] = {"at": time.time(), "box": box, "ships": got[:most]}
        _meet(got)
    return {"box": hit["box"], "ships": hit["ships"] + quiet(hit["box"], hit["ships"])}


# ---- a yacht race: race.json holds the fleet, each boat by its number, and the course as points from the start to the finish ----
RACE = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "race.json"), encoding="utf-8"))
RACE_KEPT = DATA + "race.json"
_race, _race_gate = {"seen": None, "at": 0, "said": None}, threading.Lock()
_epoch = lambda t: datetime.datetime.fromisoformat(t).timestamp()


def race_left(at, r=RACE):
    """Nautical miles left to sail from here: straight to the next corner of the course, then along it."""
    c, (s, w, n, e) = r["course"], r["harbour"]
    lat, lon = at
    if s <= lat <= n and w <= lon <= e:
        i = 1                                     # still inside the Heads
    elif lon > c[2][1] or lat > -42.7:
        i = 2                                     # down the coast and over the strait, to the corner of Tasmania
    else:
        i = 3 if lat < c[3][0] else 4             # over Storm Bay to the river, then up it
    return round(nm(at, c[i]) + sum(nm(c[j], c[j + 1]) for j in range(i, len(c) - 1)), 1)


def race(now=None):
    """The race on now, or None: its boats as [row or None, name, sail, type, two-handed, miles left, place, trail]. A place is
    only among those heard in the last hour, after the start, and past the Heads: it is by distance left, so it is nobody's official
    result. A boat out of hearing keeps where she was last heard."""
    now, r = now or time.time(), RACE
    if not _epoch(r["from"]) <= now <= _epoch(r["until"]):
        return None
    with _race_gate:
        if _race["said"] and now - _race["at"] < 20:
            return _race["said"]
        if _race["seen"] is None:
            try:
                with open(RACE_KEPT) as f:
                    d = json.load(f)
                _race["seen"] = d["seen"] if d.get("key") == r["key"] else {}
            except (OSError, ValueError, KeyError):
                _race["seen"] = {}
        seen, start, plain_ = _race["seen"], _epoch(r["start"]), lambda t: re.sub(r"[^A-Z0-9]", "", t.upper())
        try:
            heard = boats(*r["box"], most=9999)["ships"]
        except OSError:
            if not seen:
                raise
            heard = []
        by, named = {b[0]: b for b in heard}, {}
        for b in heard:
            if b[2] in ("Sailing", "Pleasure boat", ""):
                named.setdefault(plain_(b[1]), []).append(b)
        for name, sail, _, mmsi, _ in r["boats"]:
            same = named.get(plain_(name), [])
            b = by.get(mmsi) if mmsi else same[0] if len(same) == 1 else None
            if not b or b[10] <= seen.get(sail, {"row": [0] * 11})["row"][10]:
                continue
            k = seen.setdefault(sail, {"row": b, "trail": []})
            k["row"] = b
            if b[10] >= start and (not k["trail"] or b[10] - k["trail"][-1][0] >= 240):
                k["trail"].append([b[10], round(b[3], 4), round(b[4], 4)])
        out, (s, w, n, e) = [], r["harbour"]
        for name, sail, type_, _, two in r["boats"]:
            k = seen.get(sail)
            row, t = (k["row"], k["trail"]) if k else (None, [])
            step = max(1, math.ceil(len(t) / 40))
            out.append([row and [row[0], name, *row[2:]], name, sail, type_, two, race_left(row[3:5]) if row else None, None, [p[1:] for p in t[::step]]])
        going = [b for b in out if b[0] and now >= start and now - b[0][10] < 3600 and not (s <= b[0][3] <= n and w <= b[0][4] <= e)]
        for i, b in enumerate(sorted(going, key=lambda b: b[5])):
            b[6] = i + 1
        out.sort(key=lambda b: (b[6] or 999, not b[0], -(b[0][5] or 0) if b[0] and now < start else -(b[0][10] if b[0] else 0), b[1]))
        said = {"name": r["name"], "chip": r["chip"], "start": round(start), "official": r["official"], "view": r["view"], "course": r["course"], "heard": sum(1 for b in out if b[0] and now - b[0][10] < 3600), "boats": out}
        if heard:
            _race.update(at=now, said=said)
            with open(RACE_KEPT + ".new", "w") as f:
                json.dump({"key": r["key"], "seen": seen}, f)
            os.replace(RACE_KEPT + ".new", RACE_KEPT)
        return said


def race_watch():
    """Once a minute, whether anybody is looking or not, so a trail has no holes."""
    def go():
        try:
            race()
        except (OSError, ValueError):
            pass
    threading.Thread(target=go, daemon=True).start()


def bound_for(text, at=None):
    """The port a crew typed in: 'BEANR', 'GB AVO > BE ANR', 'ANTWERP'. None if it is not plainly one place."""
    t = re.sub(r"[^A-Z >/]", " ", (text or "").upper())
    t = re.split(r">+|/| TO ", t)[-1].strip()
    code = t.replace(" ", "")
    got = book("SELECT * FROM ports WHERE code = ?", code) if len(code) == 5 else []
    got = got or (book("SELECT * FROM ports WHERE upper(name) = ? AND lat IS NOT NULL", t) if len(t) > 3 else [])
    if len(got) > 1:   # Newport, Rhode Island or Newport, Gwent: the near one, if it is much the nearer
        got.sort(key=lambda p: nm(at, (p["lat"], p["lon"])) if at else 0)
        if not at or nm(at, (got[0]["lat"], got[0]["lon"])) * 3 > nm(at, (got[1]["lat"], got[1]["lon"])):
            return None
    return got[0] if got else None


def stops(track):
    """Where a boat lay still for two hours or more: [{from, to, at, port}], newest first. `track`: [[seconds, lat, lon, knots]]."""
    out, run = [], []
    def close():
        if len(run) > 1 and run[-1][0] - run[0][0] >= 7200:
            at = run[len(run) // 2][1:3]
            p = nearest("ports", at, 8, "lat IS NOT NULL")
            out.append({"from": run[0][0], "to": run[-1][0], "at": at, "port": p and f"{p['name']}, {p['country']}"})
    for p in track:
        still = p[3] is not None and p[3] < 0.6
        if run and (not still or nm(run[0][1:3], p[1:3]) > 1.5):
            close()
            run = []
        if still:
            run.append(p)
    close()
    joined = []
    for x in out:   # shifting berth is one visit
        if joined and x["port"] and x["port"] == joined[-1]["port"] and x["from"] - joined[-1]["to"] < 6 * 3600:
            joined[-1]["to"] = x["to"]
        else:
            joined.append(x)
    return joined[::-1][:12]


# What stands before a warship's name, in the ways the navies and the boat network write it.
_PRE = re.compile(r"^(HMS|HMAS|HMCS|HMNZS|HNLMS|HNOMS|HSWMS|HDMS|KNM|NOCGV|KV|RFA|USS|USNS|USAV|USCGC|CGC|FGS|FS|ORP|NRP|ESPS|ESP|ITS|TCG|INS|ICGS|JS|JDS|ROKS|SAS|BNS|LE|L E|ROS|BGS|SLNS|KRI|KD|BRP|ARA|BAP|ARC|ARM|ADV|SVN|CG|MHV|DNK NAVY( PATROL)?|(ESP|SP|SE) ?NAVY"
                  r"|(NATO |GERMAN |DANISH |SPANISH |SWEDISH |ITALIAN |BELGIAN |POLISH |NL |LV |LTU |ESPS? |US |IDN |CDN |FRENCH |BRITISH |AUSTRALIAN )?WARSHIP|MILGEM \d|(GERMAN|SPANISH|FRENCH|BELGIAN|DUTCH|ITALIAN|POLISH) (FRIGATE|SUBMARINE|CORVETTE|SHIP|PATROL VESSEL|MINEHUNTER|DESTROYER)) ")
_HULL = re.compile(r"\b([A-Z]{1,4}[- ]?\d{1,4})\b")


def plain(s):
    """Capitals and figures only, a Rhön, a Rhoen and a Søløven alike."""
    for a, b in zip("öäüøåæłßÖÄÜØÅÆŁ", ("oe", "ae", "ue", "oe", "aa", "ae", "l", "ss") + ("OE", "AE", "UE", "OE", "AA", "AE", "L")):
        s = s.replace(a, b)
    return re.sub(r"[^A-Z0-9]+", " ", unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().upper()).strip()


def bare(name):
    """A warship's name with nothing before or after it: 'FGS RHOEN A1443' and 'Rhön (A1443)' are both RHOEN."""
    s = plain(re.sub(r"\(.*?\)", " ", name))
    s = _HULL.sub(" ", s) if re.search(r"[A-Z]{4,}", _HULL.sub(" ", _PRE.sub("", s + " "))) else s
    for _ in range(2):
        s = _PRE.sub("", s.strip() + " ")
    return re.sub(r"\s+", " ", s).strip()


_wiki, _wiki_gate, _wiki_rest, _patient, _files = collections.deque(), threading.Lock(), [0], threading.local(), {}


def _commons_ask(q, site="commons.wikimedia.org"):
    """Wikimedia takes 200 questions a minute from a program that says who to write to, and says how long to wait after too many.
    This asks for half that at most, the background a third, so a boat somebody has tapped does not queue behind it. From one that
    does not say (RADAR_CONTACT), 10."""
    most, slow = (100, 60) if CONTACT else (9, 5)
    while True:
        with _wiki_gate:
            now = time.time()
            while _wiki and _wiki[0] < now - 61:
                _wiki.popleft()
            if now >= _wiki_rest[0] and len(_wiki) < (slow if getattr(_patient, "yes", False) else most):
                _wiki.append(now)
                break
        time.sleep(1)
    try:
        return json.loads(_get(f"https://{site}/w/api.php", timeout=20, data=urllib.parse.urlencode({"format": "json", "action": "query", **q}).encode()))   # posted: fifty names are too long for an address
    except urllib.error.HTTPError as e:
        if e.code == 429:
            wait = e.headers.get("Retry-After") or ""
            _wiki_rest[0] = time.time() + (min(600, int(wait)) if wait.isdigit() else 60) + 1
        raise


def _commons(**q):
    """Photos on Wikimedia Commons: [{title, src, link, by, licence, year}]."""
    d = _commons_ask({"prop": "imageinfo", "iiprop": "url|extmetadata|mime", "iiurlwidth": 960, "iiextmetadatafilter": "Artist|LicenseShortName|DateTimeOriginal", **q}).get("query", {})
    out, was = [], {}
    for x in d.get("redirects", []) + d.get("normalized", []):   # what it was asked for, by what it calls it
        was.setdefault(x["to"], []).append(x["from"])
    for x in sorted(d.get("pages", {}).values(), key=lambda x: x.get("index", 0)):
        i = (x.get("imageinfo") or [{}])[0]
        src = i.get("thumburl", "").split("?")[0]
        if re.match(r"https://(thumb|upload)\.wikimedia\.org/", src) and i.get("mime") == "image/jpeg":
            by = lambda k: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", (i["extmetadata"].get(k) or {}).get("value", "")))).strip()[:80]
            year = re.search(r"\b(19|20)\d\d\b", by("DateTimeOriginal"))
            names = [x["title"]] + was.get(x["title"], [])
            names += [y for n in names[1:] for y in was.get(n, [])]
            out.append({"title": x["title"][5:], "asked": [n[5:] for n in names], "src": src, "link": i["descriptionurl"], "by": by("Artist"), "licence": by("LicenseShortName"), "year": int(year[0]) if year else 0})
    return out


def _file(name, also=()):
    """One file's photo, or None. Fifty go in one question, so whoever knows what is wanted next names those too."""
    want = [n for n in dict.fromkeys([name, *also]) if n and n not in _files]
    for i in range(0, len(want), 50):
        got = {n: p for p in _commons(titles="|".join("File:" + n for n in want[i:i + 50]), redirects=1) for n in p["asked"]}
        _files.update({n: got.get(n) for n in want[i:i + 50]})
    return _files.get(name)


def _imo(n):
    """An IMO number that is one: crews type in anything, and the last figure checks the rest."""
    s = str(n or "")
    return s if re.fullmatch(r"[1-9]\d{6}", s) and sum(int(d) * k for d, k in zip(s, range(7, 1, -1))) % 10 == int(s[6]) else None


_SIDE = ((r"SPANISH|ESPS?|(ESP|SP) ?NAVY", "ES"), (r"DANISH|HDMS|DNK NAVY( PATROL)?", "DK"), (r"GERMAN|FGS", "DE"), (r"SWEDISH|SE ?NAVY", "SE"), ("ITALIAN", "IT"), ("BELGIAN", "BE"), ("POLISH", "PL"),
         (r"DUTCH|NL WARSHIP", "NL"), ("LV WARSHIP", "LV"), ("LTU WARSHIP", "LT"), ("US WARSHIP", "US"), ("IDN WARSHIP", "ID"), ("CDN WARSHIP", "CA"), ("FRENCH", "FR"), ("BRITISH", "GB"), ("AUSTRALIAN", "AU"))


def _side(name):
    """The country the words before a warship's name give, or '' if they name none: 'SPANISH WARSHIP F105' is ES."""
    return next((iso for words, iso in _SIDE if re.match(rf"(?:{words}) ", name.upper().strip())), "")


def _ways(mmsi, name, a):
    """What the book has for a warship: by her number, her call sign, the number on her side, then her name. One answer a way,
    (file, joined, sister), first her own and then a sister's; two ships it could be is no answer. The country her name gives
    is used before the feed's."""
    look = lambda where, *x: book(f"SELECT DISTINCT ship, file, began, sister FROM shots WHERE {where} ORDER BY began DESC LIMIT 12", *x)
    iso, own, call = _side(name) or a.get("iso") or "", bare(name), re.sub(r"[^A-Z0-9]", "", str(a.get("call") or "").upper())
    found = [[{**x, "began": x["began"] or "now"} for x in look("mmsi = ?", mmsi)]] + ([look("call = ?", call)] if len(call) > 3 and not call.isdigit() else []) \
        + [look("iso = ? AND hull = ?", iso, re.sub(r"[^A-Z0-9]", "", h)) for h in _HULL.findall(name.upper().replace("(", " ").replace(")", " "))] \
        + ([look("iso = ? AND name = ?", iso, own)] if len(own) > 2 and not _HULL.fullmatch(own) else [])
    out = []
    for sister in (0, 1):
        for f in ([x for x in f if x["sister"] == sister] for f in found):
            if f and (f[0]["began"] or len({x["ship"] for x in f}) == 1):
                out.append((f[0]["file"], f[0]["began"], bool(sister)))
    return out


_named = lambda a: urllib.parse.unquote(str(a.get("image") or "").rpartition("File:")[2]).replace("_", " ")


def _of_her(title, own):
    """Whether a file named so is a picture of the warship: it begins with her name, with HMS or the like before it or a ship's number in
    brackets, and is not her crest or her crew. 'Brisbane Zombie Walk 2011' is not HMAS Brisbane."""
    t = plain(title)
    return bool(re.match(re.escape(own) + r"\b", bare(title.rpartition(".")[0])) and (_PRE.match(t) or re.search(r"\([A-Z]{1,5}[- ]?\d{1,4}\)", title))
                and not re.search(r"\b(CREST|LOGO|COA|ARMS|BADGE|MODEL|CREW|CEREMONY|SAILORS?|COMMANDER|CAPTAIN|BRIDGE|MEMORIAL|PLAQUE|PARADE|FREEDOM|MARCH|FUNERAL|OFFICERS?|FLAG|WREATH|BELL|MUSEUM|FUNNEL|GUN|DECK|HANGAR)\b", t))


def _ship_photo(mmsi, name, a, navy):
    """A free photo of a boat, or None. A warship: from the book. Any boat: what the network has, then Commons' folder for her IMO
    number. A warship again: Commons' files that begin with her name, then a sister ship, which it says. Ships of one name follow
    each other for a century, so a photo of one the book cannot date has to have been taken since 2005."""
    ways = _ways(mmsi, name, a) if navy else []
    for file, joined, sister in ways:
        if not sister and (p := _file(file)) and (joined or p["year"] >= 2005):
            return p
    if _named(a) and (p := _file(_named(a))):
        return p
    if imo := _imo(a.get("imo")):
        cat = f"Category:IMO {imo}"
        sub = _commons_ask({"list": "categorymembers", "cmtype": "subcat|file", "cmlimit": 5, "cmtitle": cat})["query"]["categorymembers"]
        if sub and (got := _commons(generator="categorymembers", gcmtype="file", gcmlimit=6, gcmtitle=next((x["title"] for x in sub if x["ns"] == 14), cat))):
            return got[0]
    own = bare(name)
    if navy and len(own) > 3 and not re.fullmatch(r"[A-Z]{0,4} ?\d+|.*\b(WARSHIP|VESSEL|VSL|NAVY|SUBMARINE|EXERCISE|RHIB|GOV)\b.*", own):
        full = re.sub(r"\s+", " ", _HULL.sub(" ", plain(re.sub(r"\(.*?\)", " ", name)))).strip()
        for q in dict.fromkeys((full, own)):   # 'HMAS BRISBANE' before 'BRISBANE', which is mostly a city
            got = [p for p in _commons(generator="search", gsrnamespace=6, gsrlimit=50, gsrsearch=f'intitle:"{q}" filetype:bitmap') if p["year"] >= 2005 and _of_her(p["title"], own)]
            if got:
                side = re.sub(r"\D", "", name.partition(" (")[2]) or "-"
                return min(got, key=lambda p: (not re.search(rf"\b{side}\b", plain(p["title"])), bool(re.search(r"\b(CONSTRUCTION|FITTED|FITTING|LAUNCH\w*|DRY ?DOCK)\b", plain(p["title"])))))   # the number on her side in its name, and finished
    return next(({**p, "sister": True} for file, _, sister in ways if sister and (p := _file(file))), None)


PHOTOS = DATA + "photos/"   # fetched once and kept: Commons' licences allow it, and it is one trip and not one a tap


def photo_kept(key):
    """What is known of the photo of a boat (MMSI) or plane (hex), {link, by, licence, sister, other}; {} if there is none; None if nobody has
    looked. None, too, a fortnight after finding none, or only her sister."""
    try:
        with open(f"{PHOTOS}{key}.json") as f:
            p = json.load(f)
        if not (p.get("link") and not p.get("sister")) and time.time() - p["at"] > 14 * 86400:
            return None
        return p if p.get("link") else {}
    except (OSError, ValueError, KeyError):
        return None


def _keep_photo(key, find):
    """The same, looked for with `find` if nobody has, and the picture itself put on the disk. None if Commons did not answer."""
    if (kept := photo_kept(key)) is not None:
        return kept
    try:
        p = find() or {}
        data = _get(p["src"], timeout=20, most=3_000_000) if p else b""
    except (OSError, ValueError, KeyError, IndexError):
        return None
    if data[:2] != b"\xff\xd8":
        p = {}
    p = {**{k: p[k] for k in ("link", "by", "licence", "sister", "other") if k in p}, "at": round(time.time())}
    os.makedirs(PHOTOS, exist_ok=True)
    for path, body in ([(f"{PHOTOS}{key}.jpg", data)] if p.get("link") else []) + [(f"{PHOTOS}{key}.json", json.dumps(p).encode())]:
        with open(path + ".new", "wb") as f:
            f.write(body)
        os.replace(path + ".new", path)
    return p if p.get("link") else {}


def photo_of(mmsi, name, a, navy):
    return _keep_photo(mmsi, lambda: _ship_photo(mmsi, name, a, navy))


_figures = lambda s: {x.replace("-", "").replace(" ", "") for x in re.findall(r"[A-Z]{1,3}-?\d{1,4}|\d{2,4}", s.upper())}   # 'A321', '737', 'PA28': what tells one type from another
_MAKERS = set("AIRCRAFT AIRBUS BOEING CORP CORPORATION COMPANY INDUSTRIES HELICOPTER HELICOPTERS AVIATION SUPER GATES BEECH LOCKHEED MARTIN SIKORSKY CESSNA PIPER BELL GROUP AEROSPACE EUROCOPTER".split())


def _same_type(title, model):
    """Whether a file or page is about this type: 'PA-28' for 'Piper PA-28-161', 'King Air' for 'Beech King Air B200'."""
    words = lambda s: {w for w in re.findall(r"[A-Z]{4,}", plain(s)) if w not in _MAKERS}
    return bool(_figures(title) & _figures(model) or words(title) & words(model))


def _type_photo(model):
    """The picture on Wikipedia's page for a type of aircraft, or None."""
    tidy = re.sub(r"\s+", " ", re.sub(r"(?i)\b(gates|corp|corporation|company|inc|sas|industries|aircraft)\b\.?", " ", re.sub(r"\bA-(?=\d{3})", "A", model))).strip()   # 'Airbus A-321Neo', 'Gates Learjet Corp. 35A'
    pages = _commons_ask({"generator": "search", "gsrsearch": tidy + " aircraft", "gsrlimit": 5, "prop": "pageimages", "piprop": "name"}, "en.wikipedia.org").get("query", {}).get("pages", {}).values()
    for x in sorted(pages, key=lambda x: x["index"]):
        if x.get("pageimage") and _same_type(x["title"], model) and not re.search(r"(?i)\b(flight|crash|accident|incident|list|collision|operators|variants|airport|squadron)\b", x["title"]):
            if p := _file(x["pageimage"].replace("_", " ")):
                return {**p, "other": x["title"]}


def _plane_photo(reg, model):
    """A free photo of this very plane: the file's name has its registration, and its type, for a registration goes to another
    plane when one is scrapped (Qantas's new A321 has an old 767's)."""
    for p in sorted(_commons(generator="search", gsrnamespace=6, gsrlimit=20, gsrsearch=f'intitle:"{reg}" filetype:bitmap'), key=lambda p: -p["year"]) if len(reg) > 3 else []:
        t = f" {plain(p['title'])} "
        if f" {plain(reg)} " in t and _same_type(p["title"].upper().replace(reg, " "), model) and not re.search(r"\b(CRASH\w*|COCKPIT|CABIN|INTERIOR|WRECK\w*|SEATS?|ENGINE|MODEL|CREW|SAILORS?|MARINES|SOLDIERS?)\b", t):
            return p


def plane_shot(hex_, type_=""):
    """The photo for a plane somebody has tapped: its own, or another of its type, which it says. Looked for now if it has to be."""
    a = aircraft(hex_)
    usual = book("SELECT model FROM craft WHERE type = ? AND model <> '' GROUP BY model ORDER BY count(*) DESC LIMIT 1", type_) if type_ else []
    models = list(dict.fromkeys(m for m in (a["type"], usual and usual[0]["model"], type_) if m))
    if p := _keep_photo(hex_, lambda: _plane_photo(a["reg"].upper(), models[0]) if models else None):
        return {**p, "src": hex_}
    for m in models:
        key = "type-" + re.sub(r"[^a-z0-9]+", "-", m.lower()).strip("-")
        if p := _keep_photo(key, lambda: _type_photo(m)):   # one for all of them
            return {**p, "src": key}
    return {} if photo_kept(hex_) is not None else None


def ship_shot(mmsi):
    """The photo for a boat somebody has tapped, looked for now if it has to be."""
    a = _keep(("ship", mmsi), lambda: _ship_about(mmsi), 3600)
    if a is None:
        return None
    known = christen(mmsi, a.get("name", ""), a.get("type"))
    p = photo_of(mmsi, known or a.get("name", ""), a, bool(known) or duty(a.get("type"), a.get("name")) == "military")
    return p and {**p, "src": mmsi}


def _develop():
    """Every warship's photo, before anybody asks: about six hundred the first time, then only those met since."""
    _patient.yes, todo = True, []
    for b in list(_fleet["ships"]):
        if photo_kept(b[0]) is None:
            a = _keep(("ship", b[0]), lambda: _ship_about(b[0]), 3600)
            if a is not None:
                todo.append((b[0], b[1], a))
            time.sleep(0.7)
    want = [f for m, n, a in todo for f in [w[0] for w in _ways(m, n, a)] + [_named(a)]]
    try:
        _file("", want)
    except OSError:
        pass   # then each asks for its own
    for m, n, a in todo:
        photo_of(m, n, a, True)
        time.sleep(0.7)


# How warships name themselves, where they do. The boat network cannot be asked for the whole world, but it can be asked for
# a name anywhere in it.
NAVIES = ("HMS ", "RFA ", "BRITISH WARSHIP", "US WARSHIP", "U.S. WARSHIP", "USS ", "USNS ", "US GOV", "NATO WARSHIP", "WARSHIP", "FRENCH WARSHIP", "GERMAN WARSHIP", "FGS ", "HNLMS ", "NL WARSHIP", "BELGIAN WARSHIP",
          "ITALIAN WARSHIP", "SPANISH WARSHIP", "POLISH WARSHIP", "HMAS ", "HMNZS ", "HMCS ", "JS ", "ROKS ", "INS ", "CHINESE WARSHIP", "TCG ", "SAS ", "BRAZILIAN WARSHIP")
_fleet = {"at": None, "ships": [], "busy": False}
FLEET_KEPT = DATA + "fleet.json"   # so a restart does not mean three minutes of nothing


def _still_there(b):
    """Navy ships switch their transmitters off in harbour, so one last heard lying still is shown there for a month. One last
    heard under way is anywhere by now: three days."""
    return time.time() - b[10] < (3 if (b[5] or 0) > 0.5 else 30) * 86400


def _meet(ships):
    """Adds what has just been heard of the world's navies to what is kept. The smallest boats, and people's own that say they
    are military, are left to the map where they are."""
    met = {b[0]: b for b in _fleet["ships"] if _still_there(b)}
    for b in ships:
        if b[11] == "military" and _still_there(b) and b[10] >= met.get(b[0], b)[10] and (b[9] >= 25 or b[0] in lists()["navy"] or NAVAL.search(b[1].upper())):
            met[b[0]] = b
    _fleet["ships"] = sorted(met.values(), key=lambda b: -b[10])


def _muster():
    """Every warship there is to hear, three ways: what says it is military (type 35), by the country in its number, and one
    with more than an answer holds (50) again by the next figure; by a navy's way of naming; and by number the ships known
    to be a navy's that say neither, as Australia's do not. About half an hour, leaving the map most of its questions."""
    def hear(**q):
        time.sleep(4)
        try:
            got = [b for b in map(boat, _sea_ask({**q, "max_age": "720h", "max_age_moving": "72h"}).get("features") or []) if b]
        except OSError:
            time.sleep(30)
            return 0
        _meet(got)
        return len(got)
    def store():
        with open(FLEET_KEPT + ".new", "w") as f:
            json.dump({"at": _fleet["at"], "ships": _fleet["ships"]}, f)
        os.replace(FLEET_KEPT + ".new", FLEET_KEPT)
    def country(n):
        if hear(q=n, type="35") >= 50 and len(n) < 5:
            for d in "0123456789":
                country(n + d)
    try:
        for n in range(20, 78):
            country(str(n))
            store()   # so a restart half way loses nothing
        for name in NAVIES:
            hear(q=name)
        met = {b[0] for b in _fleet["ships"]}
        rest = [m for m in lists()["navy"] if m not in met]
        for i in range(0, len(rest), 10):   # ten is as many as one question may name
            hear(mmsi=",".join(rest[i:i + 10]))
        if _fleet["ships"]:
            _fleet["at"] = time.time()
            store()
        _develop()
    finally:
        _fleet["busy"] = False


def warships():
    """Warships the world over, where each was last heard: {at, ships}. The first time asked it starts looking."""
    if _fleet["at"] is None:
        try:
            with open(FLEET_KEPT) as f:
                _fleet.update(json.load(f))
        except (OSError, ValueError):
            _fleet["at"] = 0
    if time.time() - _fleet["at"] > 6 * 3600 and not _fleet["busy"]:
        _fleet["busy"] = True
        threading.Thread(target=_muster, daemon=True).start()
    ships = [b for b in _fleet["ships"] if _still_there(b)]
    return {"at": round(_fleet["at"]), "busy": _fleet["busy"] and not ships, "ships": ships}   # renewing a list it has is nobody's business


def quiet(box, heard):
    """The warships last heard in a box that are not among those heard there now."""
    here = {b[0] for b in heard}
    return [b for b in warships()["ships"] if b[0] not in here and box[0] <= b[3] <= box[2] and box[1] <= b[4] <= box[3]]


# What a military type does, the rarer first: the order the list shows them in.
DOES = (("Bomber", "B52 B1 B2 B21 T160 T95 TU95 TU22"), ("Spy plane", "R135 U2 E8 GLEX_ P3 E11A"), ("Airborne command post", "E6 E4 E4B"), ("Radar plane", "E3TF E3CF E3 E2 E737 E7 SB20 A50"), ("Submarine hunter", "P8 P3 P1 ATLA CN35"),
        ("Drone", "Q4 Q9 MQ9 HRON Q1 Q25"), ("Fighter", "F15 F16 F18 F18S F18H F22 F35 EUFI RFAL MIR2 GRIP TOR A10 HAR J10 SU27 SU30 MG29 F5"), ("Tanker", "K35R K35E K46 KC10 A332 A339 K35A MRTT"),
        ("Tiltrotor", "V22"), ("Transport", "C17 C130 C30J C5 C5M A400 C27J C295 C160 AN12 AN26 IL76 AN24 A124 C2 E390"), ("Trainer", "TEX2 HAWK T38 PC21 PC9 PC7 T6 M346 L39 TUCA G115 G120"))


def does(p):
    return next((name for name, types in DOES if p[3] in types.split()), "Helicopter" if p[12] & 2 else "Other")


def abroad(at):
    """'Near Kaiserslautern, Germany', for somebody who does not know the ground."""
    t = nearest("towns", at, 90, by=lambda x: x["off"] - 25 * math.log10(1 + (x["people"] or 0) / 5000))
    return f"Near {t['name']}, {t['country']}" if t else "Over the sea"


def world():
    """Every military aircraft in the air that can be heard, by what it does: [[what, [[row, who, where]]]]."""
    out = collections.OrderedDict((name, []) for name, _ in DOES[:9])
    for name in ("Helicopter", "Transport", "Trainer", "Other"):
        out[name] = []
    for p in sorted(everywhere("military"), key=lambda p: (p[3], p[1])):
        if not p[12] & 8:
            out[does(p)].append([p, job(p[0], p[1], True)[1], abroad(p[4:6])])
    return [[k, v] for k, v in out.items() if v]


def trouble():
    """Every aircraft in the air anywhere that is sending 7700, the code for an emergency: [[row, who, where]]. Asked once a minute at most."""
    hit = _near.get("sos")
    if not hit or time.time() - hit["at"] > 60:
        try:
            hit = _near["sos"] = {"at": time.time(), "planes": [r for r in map(row, _ask("squawk", 7700)[0]) if r and not r[12] & 8]}
        except OSError:
            return []
    return [[p, job(p[0], p[1], p[12] & 1)[1], abroad(p[4:6])] for p in hit["planes"][:10]]


def out_near(at):
    """The same as `out_now`, for 250 miles round wherever the map is."""
    air = [p for p in planes(*at, 250)["planes"] if (p[14] or p[12] & 1) and not p[12] & 8]
    try:
        sea = [b for b in boats(at[0] - 4, at[1] - 4, at[0] + 4, at[1] + 4, most=9999)["ships"] if b[11]]
    except OSError:
        sea = []
    return {"planes": [[p, job(p[0], p[1], p[12] & 1)[1], where(p[4:6])] for p in sorted(air, key=lambda p: p[1])], "ships": sea, "trouble": trouble()}


def out_now():
    """The services out over Britain now, for the page's list: {planes: [[row, who, where]], ships: [row]}."""
    air = [p for p in {p[0]: p for p in everywhere("all") + [p for p in everywhere("military") if 48 < p[4] < 62 and -12 < p[5] < 4]}.values() if not p[12] & 8]
    hit = _boats.get("services")
    if not hit or time.time() - hit["at"] > 180:
        d = _sea_ask({"bbox": "49.5,-7.5,58.9,2.9", "max_age": "3h"})
        hit = _boats["services"] = {"at": time.time(), "ships": sorted((b for b in map(boat, d.get("features") or []) if b and b[11]), key=lambda b: ((b[5] or 0) <= 0.5, b[1]))}
    return {"planes": [[p, job(p[0], p[1], p[12] & 1)[1], where(p[4:6])] for p in sorted(air, key=lambda p: p[1])], "ships": hit["ships"] + quiet((49.5, -7.5, 58.9, 2.9), hit["ships"])}


def _ship_about(mmsi):
    try:
        p = json.loads(_get(f"{SEA}/{mmsi}"))["properties"]
    except OSError:   # one that only the second feed hears
        if mmsi not in _papers:
            raise
        p = _papers[mmsi]["properties"]
    x = p.get("particulars") or {}
    out = {"name": _text(p.get("name")), "type": p.get("type"), "iso": p.get("flag"), "imo": p.get("imo"), "call": p.get("callsign"), "flag": _text(x.get("registry") or p.get("flag")), "home": _text(x.get("home_port")), "owner": _text(x.get("owner")), "manager": _text(x.get("operator")),
           "built": x.get("year_built"), "yard": _text(x.get("yard_number")), "gross": x.get("gross_tonnage"), "dead": x.get("deadweight"), "beam": p.get("beam"), "draught": p.get("draught"),
           "eta": _text(p.get("eta")), "near": _text(p.get("near")), "to": _text(p.get("destination")), "image": x.get("image")}
    return {k: v for k, v in out.items() if v}


def ship(mmsi, days=1):
    """What a tapped boat's card adds: the whole of what is known of her, where she is bound, and where she has been."""
    def first():
        since = datetime.datetime.fromtimestamp(time.time() - days * 86400, datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        d = json.loads(_get(f"{SEA}/{mmsi}/track?limit=1000&from={since}", timeout=15))
        if not d.get("geometry") or d["geometry"]["type"] != "LineString":
            return []
        when, knots = d["properties"]["times"], d["properties"].get("sog") or []
        return [[round(datetime.datetime.fromisoformat(t).timestamp()), round(c[1], 5), round(c[0], 5), knots[i] if i < len(knots) else None] for i, (c, t) in enumerate(zip(d["geometry"]["coordinates"], when))]
    def track():
        try:
            got = first()
        except (OSError, ValueError, KeyError):
            got = []
            if not EAR_KEY:
                raise
        if len(got) < 2 and EAR_KEY:   # hourly, and three days back at most, on its free plan
            try:
                back = datetime.datetime.fromtimestamp(time.time() - min(days, 3) * 86400, datetime.UTC).strftime("%Y-%m-%dT%H:00:00Z")
                got = [[round(datetime.datetime.fromisoformat(p["ts"]).timestamp()), round(p["lat"], 5), round(p["lon"], 5), p.get("sog")] for p in _second("track", f"vessels/{mmsi}/track", **{"from": back, "resolution": "1h"})["points"]] or got
            except (OSError, KeyError, TypeError):
                pass
        return got
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        a, t = pool.submit(_keep, ("ship", mmsi), lambda: _ship_about(mmsi), 3600), pool.submit(_keep, ("shiptrack", mmsi, days), track, 120, 120)
        a, t = a.result() or {}, t.result() or []
    p = photo_kept(mmsi)
    at = t[-1][1:3] if t else None
    to = bound_for(a.get("to"), at)
    return {"ship": {k: v for k, v in a.items() if k not in ("image", "name", "type", "iso")}, "photo": {**p, "src": mmsi} if p else None, "look": p is None, "track": t, "stops": stops(t) if days > 1 else [], "days": days,
            "to": to and {"name": to["name"], "country": to["country"], "at": [to["lat"], to["lon"]] if to["lat"] is not None else None, "left": round(nm(at, (to["lat"], to["lon"]))) if at and to["lat"] is not None else None}}


def sea(lat, lon):
    """The sea and the wind there now (Open-Meteo): only what it has an answer for."""
    lat, lon = round(lat * 4) / 4, round(lon * 4) / 4
    def make():
        q = f"latitude={lat}&longitude={lon}&current="
        w = json.loads(_get("https://api.open-meteo.com/v1/forecast?wind_speed_unit=kn&" + q + "wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m,visibility"))["current"]
        try:
            m = json.loads(_get("https://marine-api.open-meteo.com/v1/marine?" + q + "wave_height,wave_direction,wave_period,sea_surface_temperature"))["current"]
        except (OSError, ValueError, KeyError):
            m = {}
        return {k: v for k, v in {"wind": w.get("wind_speed_10m"), "from": w.get("wind_direction_10m"), "gusts": w.get("wind_gusts_10m"), "air": w.get("temperature_2m"), "see": w.get("visibility"),
                                  "waves": m.get("wave_height"), "every": m.get("wave_period"), "water": m.get("sea_surface_temperature")}.items() if v is not None}
    return _keep(("sea", lat, lon), make, 900) or {}


# ── Airports ─────────────────────────────────────────────────────────
def airports(s, w, n, e, size):
    return [[a["icao"], a["iata"], a["name"], round(a["lat"], 4), round(a["lon"], 4), a["size"]] for a in
            book("SELECT * FROM airports WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND size >= ? ORDER BY size DESC LIMIT 250", s, n, w, e, size)]


NOT_RADIO = {"EMR", "MISC", "OPS"}


def airport(icao):
    """An airport's card: the place, its runways and who to hear on what frequency."""
    a = (book("SELECT * FROM airports WHERE icao = ?", icao) or [None])[0]
    if not a:
        return None
    return {**place(a), "feet": a["feet"], "size": a["size"], "runways": [{"name": r["name"], "feet": r["feet"], "surface": r["surface"], "heading": r["heading"]} for r in book("SELECT * FROM runways WHERE icao = ? ORDER BY feet DESC LIMIT 8", icao)],
            "radio": [{"kind": f["kind"], "about": f["about"], "mhz": f["mhz"]} for f in book("SELECT * FROM radio WHERE icao = ? AND mhz IS NOT NULL ORDER BY mhz", icao) if f["kind"] not in NOT_RADIO][:24]}


def weather(icao):
    """The airport's own last report if it makes one, else Open-Meteo's figures for the place: {own, wind, from, gusts, ...}."""
    def report():
        got = json.loads(_get(f"https://aviationweather.gov/api/data/metar?ids={icao}&format=json", timeout=25) or b"[]")
        if not got:
            return None
        m = got[0]
        return {"own": True, "at": m.get("obsTime"), "wind": m.get("wspd"), "from": m.get("wdir") if isinstance(m.get("wdir"), (int, float)) else None, "gusts": m.get("wgst"), "air": m.get("temp"), "dew": m.get("dewp"), "qnh": m.get("altim"),
                "see": m.get("visib"), "cloud": [[c.get("cover"), c.get("base")] for c in m.get("clouds") or []][:4], "raw": str(m.get("rawOb") or "")[:300]}
    w = _keep(("metar", icao), report, 600, 3600)
    a = None if w else (book("SELECT lat, lon FROM airports WHERE icao = ?", icao) or [None])[0]
    return w or ({"own": False, **sea(a["lat"], a["lon"])} if a else {})


def around(icao, reach=45):
    """Who is coming down towards an airport and who is climbing away from it, nearest first. By how they are flying, not
    by any list of flights, so at a pair of close airports it can be the other one's."""
    a = (book("SELECT * FROM airports WHERE icao = ?", icao) or [None])[0]
    if not a:
        return None
    here, down, up = (a["lat"], a["lon"]), [], []
    for p in planes(*here, reach)["planes"]:
        far = nm(here, p[4:6])
        if p[12] & 10 or far > reach or p[6] is None or p[8] is None or p[9] is None or p[6] - (a["feet"] or 0) > 14000:
            continue
        way = math.degrees(math.atan2((here[1] - p[5]) * math.cos(math.radians(here[0])), here[0] - p[4])) % 360
        off = abs((p[8] - way + 180) % 360 - 180)
        if p[9] < -250 and (off < 75 or far < 8):
            down.append([round(far, 1), p])
        elif p[9] > 250 and (off > 105 or far < 5):
            up.append([round(far, 1), p])
    return {"down": sorted(down, key=lambda x: x[0])[:15], "up": sorted(up, key=lambda x: x[0])[:15]}


# ── Hearing the tower ────────────────────────────────────────────────
# Airport channels that stream live on YouTube with the tower's radio, played in YouTube's own player, which their owners
# allow. United States only: there the law lets anybody listen to aeronautical radio (18 USC 2511(2)(g)(ii)(IV)). In the UK it is an
# offence to use a radio to listen or to pass on what was heard (Wireless Telegraphy Act 2006, s 48), so there is no receiver
# of our own and no UK airport here. LiveATC forbids its audio in other people's pages, so it is only ever linked to.
AIR = "https://airportlivestreams.com/"
AIR_KEPT = DATA + "atc.json"


def _title(video):
    """What the stream is called, or None if its owner does not let other pages play it."""
    try:
        return str(json.loads(_get("https://www.youtube.com/oembed?format=json&url=" + urllib.parse.quote(f"https://www.youtube.com/watch?v={video}"))).get("title") or "")
    except urllib.error.HTTPError:
        return None


def _streams(page):
    """The live US airports in the directory's page: [{video, icao, iata, town, name, at, by, watching}]."""
    if "&quot;is_live&quot;" in page:
        page = html.unescape(page)
    read, out = json.JSONDecoder(), {}
    for m in re.finditer(r'\{"is_live":', page):
        try:
            x, _ = read.raw_decode(page, m.start())
        except ValueError:
            continue
        a, v = x.get("airport") or {}, str(x.get("video_id") or "")
        if x.get("is_live") is True and a.get("country") == "United States" and a.get("iata_code") and re.fullmatch(r"[\w-]{11}", v):
            out[v] = {"video": v, "icao": _text(a.get("icao_code")), "iata": _text(a["iata_code"]), "town": _text(a.get("city")), "name": str(a.get("name") or "")[:90], "at": [float(a["latitude"]), float(a["longitude"])],
                      "by": str((x.get("channel") or {}).get("title") or "")[:60], "watching": (x.get("latest_stat_history") or {}).get("concurrent_views_count") or 0}
    return list(out.values())


def towers():
    """Airports to listen to now, then airports to watch: {at, atc, cameras}. The directory is read at most every ten minutes."""
    def make():
        found = _streams(_get(AIR, timeout=20).decode("utf-8", "replace"))
        if not found:
            raise ValueError("the directory has changed shape")
        with concurrent.futures.ThreadPoolExecutor(6) as pool:
            names = list(pool.map(lambda s: _keep(("title", s["video"]), lambda: _title(s["video"]), 21600, 3600), found))
        out = {"at": round(time.time()), "atc": [], "cameras": []}
        for s, t in sorted(zip(found, names), key=lambda x: -x[0]["watching"]):
            if not t or not re.search(rf"\b({re.escape(s['iata'])}|{re.escape(s['town'])})\b", t, re.I):
                continue   # not playable here, or filed under the wrong airport
            way = re.search(r"\bRunways? ([0-9LRC/&, ]*[0-9LRC])", t, re.I)   # two cameras at one airport look at different runways
            s["runways"] = way[1].strip() if way else ""
            s["title"] = re.sub(r"\s+", " ", re.sub(r"[^\x20-\x7e]", " ", t)).strip(" |-")[:110]
            out["atc" if re.search(r"\bATC\b|tower radio|air traffic control", t, re.I) else "cameras"].append(s)
        with open(AIR_KEPT + ".new", "w") as f:
            json.dump(out, f)
        os.replace(AIR_KEPT + ".new", AIR_KEPT)
        return out
    got = _keep(("towers",), make, 600)
    if got:
        return got
    try:
        with open(AIR_KEPT) as f:
            old = json.load(f)
        return old if time.time() - old["at"] < 86400 else {"at": 0, "atc": [], "cameras": []}
    except (OSError, ValueError):
        return {"at": 0, "atc": [], "cameras": []}


# ── Rain ─────────────────────────────────────────────────────────────
_rain = {"at": 0, "path": None, "time": 0}
_drops = collections.OrderedDict()


def rain(z, x, y):
    """One tile of the last rain radar picture (RainViewer), kept while that picture is the last."""
    if not (0 <= z <= 7 and 0 <= x < 2 ** z and 0 <= y < 2 ** z):
        raise ValueError("no such tile")
    if time.time() - _rain["at"] > 300:
        last = json.loads(_get("https://api.rainviewer.com/public/weather-maps.json"))["radar"]["past"][-1]
        if not re.fullmatch(r"/v2/radar/[0-9a-f]{6,40}", last["path"]):
            raise OSError("not a picture we know")
        _rain.update(at=time.time(), path=last["path"], time=last["time"])
    key = (_rain["path"], z, x, y)
    if key not in _drops:
        _drops[key] = _get(f"https://tilecache.rainviewer.com{_rain['path']}/256/{z}/{x}/{y}/2/1_1.png", most=400_000)
        while len(_drops) > 400:
            _drops.popitem(last=False)
    return _drops[key]


# ── Tell me when ─────────────────────────────────────────────────────
WATCH = DATA + "watch.json"
_watch_lock = threading.Lock()


_pull = []


def north(lat, lon, year=None):
    """How many degrees east of true north a compass points here (13 in Sydney, -12 in New York). From the World Magnetic
    Model, wmm.cof, which NOAA and the British Geological Survey make every five years: this one is good to the end of 2029."""
    if not _pull:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "wmm.cof")) as f:
            _pull.extend([float(x) for x in line.split()] for line in f.read().splitlines()[1:] if len(line.split()) == 6)
    t = (year or 1970 + time.time() / 31556952) - 2025
    down, east = math.radians(90 - max(-89.9, min(89.9, lat))), math.radians(lon)
    c, s = math.cos(down), math.sin(down)
    p, d = {(0, 0): 1.0}, {(0, 0): 0.0}   # Schmidt's functions, and how fast each changes
    x = y = 0
    for n in range(1, 13):
        for m in range(n + 1):
            if m == n:
                k = 1 if n == 1 else math.sqrt(1 - 1 / (2 * n))
                p[n, n], d[n, n] = k * s * p[n - 1, n - 1], k * (s * d[n - 1, n - 1] + c * p[n - 1, n - 1])
            else:
                k, far, was = math.sqrt(n * n - m * m), p.get((n - 2, m), 0), d.get((n - 2, m), 0)
                j = math.sqrt((n - 1) ** 2 - m * m) if far or was else 0
                p[n, m] = ((2 * n - 1) * c * p[n - 1, m] - j * far) / k
                d[n, m] = ((2 * n - 1) * (c * d[n - 1, m] - s * p[n - 1, m]) - j * was) / k
    for n, m, g, h, dg, dh in _pull:
        g, h, m = g + t * dg, h + t * dh, int(m)
        x += (g * math.cos(m * east) + h * math.sin(m * east)) * d[int(n), m]
        y += m * (g * math.sin(m * east) - h * math.cos(m * east)) * p[int(n), m] / s
    return round(math.degrees(math.atan2(y, x)), 1)


def watches(file=None):
    try:
        with open(file or WATCH) as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def _save_watches(ws, file=None):
    file = file or WATCH
    with open(file + ".new", "w") as f:
        json.dump(ws, f)
    os.replace(file + ".new", file)


def watch(what, id_, name, now=None):
    """Asks to be told when a plane lands, or a boat stops or sets off. Told once, then forgotten."""
    if what not in ("plane", "ship") or not re.fullmatch(r"[0-9a-f]{6}" if what == "plane" else r"\d{9}", id_):
        raise ValueError("That is not a plane or a boat.")
    with _watch_lock:
        ws = [w for w in watches() if w["id"] != id_]
        if len(ws) >= 10:
            raise ValueError("Ten is the most at once. Stop one first.")
        now = now or time.time()
        ws.append({"what": what, "id": id_, "name": _text(name) or id_, "since": round(now), "until": round(now + (2 if what == "plane" else 30) * 86400)})
        _save_watches(ws)


def unwatch(id_):
    with _watch_lock:
        _save_watches([w for w in watches() if w["id"] != id_])


def check_watches(now=None):
    """Once a minute: [(title, message)] for whatever has happened, with those watches dropped."""
    now, told, mine = now or time.time(), [], watches()
    for w in mine:
        if now > w["until"]:
            told.append((w["name"], "I have stopped watching: nothing happened in the time I give it."))
            w["done"] = True
            continue
        try:
            if w["what"] == "plane":
                r = next((x for x in map(row, _ask("hex", w["id"])[0]) if x), None)
                if r and not r[12] & 8:
                    w.update(up=True, at=r[4:6], feet=r[6], seen=round(now))
                elif w.get("up") and (r or (w.get("feet") or 99999) < 4000 and now - w["seen"] > 480):
                    # On the ground, or it went out of hearing low down some minutes ago, as they do at a small field.
                    a = nearest("airports", r[4:6] if r else w["at"], 8)
                    told.append((w["name"] + " has landed", ("At " + a["name"] if a else "It is on the ground") + "."))
                    w["done"] = True
            elif now - w.get("asked", 0) >= 290:
                w["asked"] = round(now)
                b = last_heard(w["id"])
                if b and b[5] is not None and now - b[10] < 3600:
                    going = b[5] > 1
                    w["same"] = w.get("same", 0) + 1 if w.get("going") == going else 1
                    w["going"] = going
                    if w["same"] >= 2 and "was" not in w:
                        w["was"] = going
                    elif w["same"] >= 2 and w["was"] != going:   # twice running, so one odd report is not a voyage
                        p = nearest("ports", b[3:5], 8, "lat IS NOT NULL")
                        told.append((w["name"] + (" has set off" if going else " has stopped"), (("From " if going else "At ") + p["name"] + ", " + p["country"] if p else "Out at sea") + "."))
                        w["done"] = True
        except (OSError, ValueError):
            pass
    if mine:
        with _watch_lock:
            left = {w["id"]: w for w in mine}
            _save_watches([left.get(w["id"], w) for w in watches() if not left.get(w["id"], w).get("done")])
    return told


# ── Something rare overhead: one place, and what to say so about when it comes near ──
OVER = DATA + "overhead.json"
OVER_MILES, OVER_REST, OVER_DAY = 15, 6 * 3600, 12   # how near, how long before the same aircraft is worth saying again, and how many in a day
GIANTS = {"A388": "Airbus A380", "A124": "Antonov An-124", "A225": "Antonov An-225", "B741": "Boeing 747", "B742": "Boeing 747", "B743": "Boeing 747", "B744": "Boeing 747", "B748": "Boeing 747-8", "BLCF": "Boeing Dreamlifter",
          "A3ST": "Airbus Beluga", "A337": "Airbus BelugaXL", "C5M": "Lockheed Galaxy", "SLCH": "Stratolaunch Roc"}
OVER_KINDS = {"military": lambda p: p[14] == "military" or p[12] & 1, "police": lambda p: p[14] == "police", "rescue": lambda p: p[14] in ("ambulance", "rescue", "fire"),
              "giants": lambda p: p[3] in GIANTS, "trouble": lambda p: p[12] & 4}


def overhead():
    o = watches(OVER) or {}
    return {"kinds": o.get("kinds", []), "at": o.get("at"), "place": o.get("place", ""), "miles": OVER_MILES}


def set_overhead(kinds, lat, lon):
    kinds = [k for k in OVER_KINDS if k in kinds]
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError("That is not a place.")
    with _watch_lock:
        _save_watches({**(watches(OVER) or {}), "kinds": kinds, "at": [lat, lon], "place": where((lat, lon)).replace("Over ", "", 1)}, OVER)
    return overhead()


def check_overhead(now=None):
    """Once a minute, and only when something is asked for: [(title, message)] for what has come near."""
    now, o = now or time.time(), watches(OVER) or {}
    if not o.get("kinds") or not o.get("at"):
        return []
    try:
        near = planes(*o["at"], 25, fresh=30)["planes"]
    except OSError:
        return []
    said, told = {h: t for h, t in o.get("said", {}).items() if now - t < 86400}, []
    for p in near:
        far = nm(o["at"], p[4:6]) * 1.15078
        kind_ = next((k for k in ("trouble", *o["kinds"]) if k in o["kinds"] and OVER_KINDS[k](p)), None)
        if not kind_ or far > OVER_MILES or p[12] & 8:
            continue
        if now - said.get(p[0], -OVER_REST) >= OVER_REST and (p[0] in said or len(said) < OVER_DAY):
            who = GIANTS.get(p[3]) or job(p[0], p[1], p[12] & 1)[1] or {"military": "Military", "trouble": "An emergency"}.get(kind_, "Aircraft")
            told.append(((("Emergency: " if kind_ == "trouble" else "") + who + (" helicopter" if p[12] & 2 and "elicopter" not in who else ""))[:80] + " near you",
                         ", ".join(x for x in (p[1] or p[2], p[3], f"{p[6]:,} ft" if p[6] else "", f"{round(far)} miles away" if far >= 1 else "right overhead", where(p[4:6])[:1].lower() + where(p[4:6])[1:]) if x) + "."))
            said[p[0]] = round(now)
    if told or len(said) != len(o.get("said", {})):
        with _watch_lock:
            _save_watches({**(watches(OVER) or {}), "said": said}, OVER)
    return told


# ── My flights: a number and the day it leaves, watched from the board to the ground ──
MINE = DATA + "flights.json"
SYDNEY = zoneinfo.ZoneInfo("Australia/Sydney")   # the one board there is speaks its own time


def _sun(at):
    """Hours ahead of Greenwich by the sun: near enough to say which day it is somewhere."""
    return round(at[1] / 15)


def _ways_of(ticket):
    ticket = short(ticket)
    return next((r for r in map(standing, calls(ticket)) if r), None) or route(ticket)


def _leaves(d, r):
    """When a line of the board takes off, and the day that is where it does. An arrival is worked back from how far it comes."""
    t = datetime.datetime.fromisoformat(f"{d['date']}T{d['now'] or d['time']}").replace(tzinfo=SYDNEY).timestamp()
    if d["way"] == "departure":
        return t, d["date"]
    t -= (nm(r["from"]["at"], r["to"]["at"]) / 450 + 0.5) * 3600 if r else 0
    return t, str(datetime.datetime.fromtimestamp(t + 3600 * _sun(r["from"]["at"]), datetime.UTC).date()) if r else d["date"]


def _learn(f, now):
    """What the route lists and the board say of it, put into f."""
    r = _ways_of(f["number"])
    b = timetable(f["number"], r, now)
    if b and not r:
        r = _ways_of(b["number"])   # asked for by another airline's number
    f["asked"] = round(now)
    if r:
        f.update({"from": r["from"], "to": r["to"], "airline": r["airline"], "calls": [r["icao"]] if r["icao"] else []})
    if b:
        f.update(airline=b["airline"], main=b["number"], also=[n for n in [b["number"], *b["also"]] if n != f["number"]])
        for d in b["days"]:
            t, day = _leaves(d, r)
            if day == f["date"]:
                f.update({k: d[k] for k in ("time", "now", "terminal", "status", "way", "town")}, leaves=round(t))
                break


def fly(ticket, date, arrives=False, now=None):
    """Adds a flight to mine, by any number it is sold under and the day it leaves, or the day it reaches Sydney if `arrives`."""
    now = now or time.time()
    ticket = short(re.sub(r"[^A-Z0-9]", "", ticket.upper()))
    ticket = number(ticket) or ticket
    if not re.fullmatch(r"(?=.*[A-Z])[A-Z0-9]{2}\d{1,4}", ticket):
        raise ValueError("A flight number is two letters or digits and up to four digits, like QF1 or BA15.")
    try:
        day = datetime.date.fromisoformat(date)
    except ValueError:
        raise ValueError("Which day does it leave?") from None
    if not -2 <= (day - datetime.datetime.fromtimestamp(now, datetime.UTC).date()).days <= 365:
        raise ValueError("Pick a day from yesterday to a year ahead.")
    if arrives:
        r = _ways_of(ticket)
        d = next((d for d in (timetable(ticket, r, now) or {"days": []})["days"] if d["date"] == date and d["way"] == "arrival"), None)
        date = _leaves(d, r)[1] if d else date
    f = {"id": f"{ticket}-{date}", "number": ticket, "date": date, "state": "due"}
    if any(x["id"] == f["id"] for x in watches(MINE)):
        raise ValueError("That one is on your list already.")
    _learn(f, now)
    with _watch_lock:
        fs = [x for x in watches(MINE) if x["id"] != f["id"]]
        if len(fs) >= 100:
            raise ValueError("A hundred is the most. Take one off first.")
        _save_watches([*fs, f], MINE)


def unfly(id_):
    with _watch_lock:
        _save_watches([f for f in watches(MINE) if f["id"] != id_], MINE)


def this_one(id_, hex_, now=None):
    """A flight of mine is that plane, says whoever is looking: for one that calls itself something else, which no list could tell."""
    now = now or time.time()
    f = next((f for f in watches(MINE) if f["id"] == id_), None)
    p = next((x for x in map(row, _ask("hex", hex_)[0]) if x), None)
    if not f or f["state"] != "due" or not p or p[12] & 8:
        raise ValueError("That plane is not in the air just now, or the flight is off your list.")
    came = flight(p[0], p[1], p[4:6])
    f.update(state="up", hex=p[0], call=p[1], off=came["off"] or round(now - (nm(f["from"]["at"], p[4:6]) / 450 * 3600 if f.get("from") else 0)), at=p[4:6], feet=p[6], seen=round(now))
    with _watch_lock:
        _save_watches([f if x["id"] == id_ else x for x in watches(MINE)], MINE)


def _late(f):
    """'12 min late', once it is up and the board said when it should go."""
    if not f.get("time") or f.get("way") != "departure":
        return ""
    m = round((f["off"] - datetime.datetime.fromisoformat(f"{f['date']}T{f['time']}").replace(tzinfo=SYDNEY).timestamp()) / 60)
    return f"{m} min after its time" if m >= 15 else ""


def _news(f, was):
    """What the board has changed, in words, or ''."""
    if f.get("status") == "Cancelled":
        return "" if was.get("status") == "Cancelled" else "The airport's board says it is cancelled."
    if f.get("status") in ("Departed", "Arrived") or not was.get("now"):
        return ""
    said = []
    mins = lambda t: int(t[:2]) * 60 + int(t[3:5])
    if f.get("now") and abs(mins(f["now"]) - mins(was["now"])) >= 10:
        said.append(f"{'Now leaves' if f['way'] == 'departure' else 'Now reaches Sydney'} at {f['now']}, not {was['now']}, Sydney time.")
    if f.get("terminal") and was.get("terminal") and f["terminal"] != was["terminal"]:
        said.append(f"Moved to {f['terminal']} from {was['terminal']}.")
    return " ".join(said)


def _one_flight(f, now):
    """A minute in the life of one flight: what is worth telling a phone, and f brought up to date."""
    told, start, name = [], f.get("leaves"), f["number"] + (" to " + f["to"]["town"] if f.get("to") else "")
    if start is None:   # no board lists it: from the first minute of that day where it leaves
        start = datetime.datetime.fromisoformat(f["date"] + "T00:00:00+00:00").timestamp() - 3600 * (_sun(f["from"]["at"]) if f.get("from") else 14)
    if now > start + (24 if f.get("leaves") else 54) * 3600:
        f["state"] = "lost"
        return told
    if f["state"] == "due" and now - f.get("asked", 0) >= (600 if abs(start - now) < 129600 else 10800):
        was = dict(f)
        _learn(f, now)
        said = _news(f, was)
        if said:
            told.append((name, said))
        start = f.get("leaves") or start
    if now < start - 1200 or f["state"] == "due" and f.get("status") == "Cancelled":
        return told
    if f["state"] == "due":
        names = list(dict.fromkeys([*f.get("calls", []), *calls(f.get("main") or f["number"])])) or [f["number"]]
        p = next((p for x in names for p in map(row, _ask("callsign", x)[0]) if p and not p[12] & 8), None)
        if not p:
            return told
        gone = now - (nm(f["from"]["at"], p[4:6]) / 450 * 3600 if f.get("from") else 0)   # about when it took off: the same number flew yesterday too
        if abs(gone - f["leaves"]) > 6 * 3600 if f.get("leaves") else f.get("from") and str(datetime.datetime.fromtimestamp(gone + 3600 * _sun(f["from"]["at"]), datetime.UTC).date()) != f["date"]:
            return told
        f.update(state="up", hex=p[0], call=p[1], off=round(gone))
        told.append((name + " is in the air", ". ".join(x for x in (_late(f), f"About {round(nm(p[4:6], f['to']['at']) * 1.15078)} miles to go" if f.get("to") else "") if x) + "." if f.get("to") or _late(f) else "Radar can see it."))
    else:
        p = next((x for x in map(row, _ask("hex", f["hex"])[0]) if x), None)
    if p and not p[12] & 8 and p[1] in ("", f["call"]):
        f.update(at=p[4:6], feet=p[6], seen=round(now), lands=round(now + nm(p[4:6], f["to"]["at"]) / p[7] * 3600 + 600) if f.get("to") and (p[7] or 0) > 120 else f.get("lands"))
    elif p or (f.get("feet") or 99999) < 4000 and now - f["seen"] > 480:   # down, or off again as another flight, or lost to hearing low
        a = nearest("airports", p[4:6] if p and p[12] & 8 else f["at"], 8)
        if a and f.get("to") and nm((a["lat"], a["lon"]), f["to"]["at"]) > 50:   # a stop on the way, as QF1 makes at Singapore, or turned aside: there may be more to come
            f.update(state="due", stop=a["name"])
        else:
            f.update(state="down", landed=round(now))
        told.append((f["number"] + " has landed", ("At " + a["name"] if a else "It is on the ground") + "."))
    return told


def check_flights(now=None):
    """Once a minute, with the watches: [(title, message)] for mine. A flight that is over stays on the list until it is taken off."""
    now, told = now or time.time(), []
    mine = [f for f in watches(MINE) if f["state"] in ("due", "up")]
    was = {f["id"]: json.dumps(f) for f in mine}
    for f in mine:
        try:
            told += _one_flight(f, now)
        except (OSError, ValueError):
            pass
    if mine:
        with _watch_lock:
            new = {f["id"]: f for f in mine}
            _save_watches([new[f["id"]] if was.get(f["id"]) == json.dumps(f) else f for f in watches(MINE)], MINE)   # one changed by hand meanwhile stays as it was put
    return told


def boats_named(q, near):
    own = [b for b in warships()["ships"] if len(q) > 3 and q in b[1].upper()]   # known here by a name she does not send
    own += [b for b in {b[0]: b for v in _also.values() for b in v["ships"] if b[1].upper().startswith(q)}.values() if b[0] not in {x[0] for x in own}]
    try:
        d = _sea_ask({"q": q, "around": f"{near[0]},{near[1]}"})
    except OSError:
        if not own:
            raise
        d = {}
    return own + [b for b in map(boat, d.get("features") or []) if b and b[1].upper().startswith(q) and b[0] not in {x[0] for x in own}]


def numbered(name, q):
    """Whether q is the number on her side: 'L01', 'FFH 151' or only '151'."""
    hull = re.sub(r"[^A-Z0-9]", "", name.upper().partition(" (")[2])
    return len(q) > 1 and bool(hull) and q in (hull, re.sub(r"\D", "", hull))


# ── The map under it all, for a Radar that stands alone ──────────────
_GRAY = "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/"
TILES = {"osm": ("https://tile.openstreetmap.org/{z}/{x}/{y}.png", 16), "sat": ("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", 18),
         "dark": (_GRAY + "World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", 16), "names": (_GRAY + "World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", 16)}
_tiles = collections.OrderedDict()


def tile(layer, z, x, y):
    """One map tile, passed on so the page asks nobody but this server. OpenStreetMap wants tiles kept: the browser keeps each 30 days,
    and the last 1,500 stay here."""
    if layer not in TILES or not (0 <= z <= TILES[layer][1] and 0 <= x < 2 ** z and 0 <= y < 2 ** z):
        raise ValueError("no such tile")
    key = (layer, z, x, y)
    if key not in _tiles:
        _tiles[key] = _get(TILES[layer][0].format(z=z, x=x, y=y), timeout=20, most=1_000_000)
        while len(_tiles) > 1500:
            _tiles.popitem(last=False)
    return _tiles[key]
