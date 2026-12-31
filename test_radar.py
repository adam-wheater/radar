"""radar.py without the internet: reading a plane and a boat, throwing out a wrong route, and asking politely."""
import json, os, tempfile, time
os.environ["RADAR_CONTACT"] = "somebody@example.org"
os.environ["RADAR_DATA"] = tempfile.mkdtemp(prefix="radar-test-")   # nothing here may read or write the live folder
import radar

GET = radar._get
# the contact goes to the boat network, which asks for one, and to nobody else
sent, real = [], radar.urllib.request.urlopen
class Nothing:
    def __enter__(self): return self
    def __exit__(self, *a): pass
    def read(self, n): return b""
radar.urllib.request.urlopen = lambda q, timeout: (sent.append(q.get_header("User-agent")), Nothing())[1]
for u in (radar.SEA + "?bbox=1", "https://opendata.adsb.fi/api/v2/hex/1", "https://api.adsbdb.com/v0/aircraft/1", "https://ais.openwaters.io.evil.example/v1/vessels"): radar._get(u)
assert "(somebody@example.org)" in sent[0] and not any("@" in x for x in sent[1:]), sent
radar.urllib.request.urlopen = real

# a plane, as the feeds send it
r = radar.row({"hex": "4b1882", "flight": "SWR66C  ", "r": "HB-JHI", "t": "A333", "alt_baro": 36000, "gs": 373.1, "track": 297.8, "baro_rate": -64, "squawk": "3044", "category": "A5", "lat": 52.12345, "lon": -2.5, "seen_pos": 0.4, "emergency": "none"})
assert r == ["4b1882", "SWR66C", "HB-JHI", "A333", 52.1235, -2.5, 36000, 373, 298, -64, "3044", 5, 0, 0.4, ""] or r[4] in (52.1234, 52.1235), r
assert radar.row({"hex": "a"}) is None, "no position"
assert radar.row({"hex": "7cf4d2", "lat": 1, "lon": 2, "t": "GND"}) is None and radar.row({"hex": "a", "lat": 1, "lon": 2, "category": "C2"}) is None, "a truck"
assert radar.row({"hex": "a", "lat": 1, "lon": 2, "alt_baro": "ground", "dbFlags": 1})[12] == 9
assert radar.row({"hex": "a", "lat": 1, "lon": 2, "squawk": "7700", "category": "A7"})[12] == 6

# a route it cannot be on
usa = {"from": {"at": [35.214, -80.94]}, "to": {"at": [33.63, -84.43]}}
doha = {"from": {"at": [51.47, -0.46]}, "to": {"at": [25.27, 51.6]}}
assert not radar.on_way(usa, (52, -1.5)) and radar.on_way(doha, (48.2, 16.3)) and not radar.on_way(doha, (57, -30))
assert abs(radar.nm((51.47, -0.46), (40.64, -73.78)) - 2990) < 25, "Heathrow to JFK"

# one answer serves everybody there for a few seconds; a feed that fails is left alone and the other is asked
asked = []
def fake(url, timeout=8, most=0):
    asked.append((url.split("/")[2], time.time()))
    if "adsb.fi" in url and fake.down: raise OSError("down")
    return json.dumps({"ac": [{"hex": "abc123", "lat": 52, "lon": -1.5, "alt_baro": 1000}, {"hex": "nopos"}]}).encode()
fake.down = False; radar._get = fake
a = radar.planes(52.12, -1.51, 80); b = radar.planes(52.08, -1.49, 90)
assert len(asked) == 1 and a is b and a["from"] == "adsb.fi" and a["reach"] == 100 and len(a["planes"]) == 1, asked
fake.down = True
assert radar.planes(55, -3, 9999)["from"] == "adsb.lol" and radar.planes(56, -3, 20)["from"] == "adsb.lol"
fi = [t for n, t in asked if "adsb.fi" in n]; lol = [t for n, t in asked if "adsb.lol" in n]
assert len(fi) == 2 and fi[1] - fi[0] >= 1 and lol[1] - lol[0] >= 1, "asked twice within a second, or a failed feed was not rested"
assert len(radar.TRAILS["abc123"]) == 1, "a plane that has not moved leaves no trail"
# told it was too quick: waits and asks the same feed again, and the scarce one is left alone; both down: what it last knew
import urllib.error
radar._rest.clear(); radar._near.clear(); asked.clear(); tries = []
def quick(url, timeout=8, most=0):
    asked.append((url.split("/")[2], time.time())); tries.append(1)
    if len(tries) == 1: raise urllib.error.HTTPError(url, 429, "slow down", {}, None)
    return json.dumps({"ac": [{"hex": "abc123", "lat": 52, "lon": -1.5}]}).encode()
radar._get = quick; k = radar.planes(52, -2, 20); assert [n for n, _ in asked] == ["opendata.adsb.fi"] * 2 and asked[1][1] - asked[0][1] > 2, asked
def dead(*a, **b): raise OSError("down")
radar._get = dead; k["at"] -= 30; assert radar.planes(52, -2, 20) is k, "thirty seconds old is better than nothing"
k["at"] -= 60
try: radar.planes(52, -2, 20); raise SystemExit("served stale")
except OSError: pass
radar._rest.clear(); fake.down = False; radar._get = fake

# boats: what one looks like, the box we may ask for, one answer shared, never twice in 3 s, and a rest after a refusal
F = {"type": "Feature", "id": 1, "geometry": {"type": "Point", "coordinates": [-3.1, 51.45]}, "properties": {"kind": "vessel", "mmsi": 232001234, "name": "SEVERN SEA @@@@ ", "type": 70, "cog": 211.4, "sog": 11.2, "nav_status": 0, "destination": "CARDIFF@@", "length": 100, "seen": "2026-12-22T10:59:38Z"}}
import tempfile, time
radar.FLEET_KEPT = radar.PHOTOS = tempfile.mkdtemp() + "/"; radar._muster = lambda: None; radar._fleet.update(at=time.time(), ships=[], busy=False)   # nothing of the real ones
assert radar.boat(F) == ["232001234", "SEVERN SEA", "Cargo", 51.45, -3.1, 11.2, 211, "Under way", "CARDIFF", 100, 1797937178, ""], radar.boat(F)
assert radar.boat({**F, "properties": {**F["properties"], "kind": "aton"}}) is None and radar.boat({}) is None
moored = {**F, "properties": {"mmsi": 235009999, "sog": 0, "seen": "2026-12-22T11:00:00Z"}}
assert radar.boat(moored)[1:3] == ["", ""] and radar.boat(moored)[9] == 0
for box in ((51, -4, 52, -3), (48, -13, 62, 4), (-80, -179, 80, 179), (51.23, -3.41, 51.31, -3.2), (40, -20, 40.4, 170)):
    b = radar.fit(*box); assert 0 < (b[2] - b[0]) * (b[3] - b[1]) <= 100 and b[0] < b[2] and b[1] < b[3], (box, b)
assert radar.fit(51.23, -3.41, 51.31, -3.2) == [51, -3.5, 51.5, -3]
asked, radar._get = [], lambda url, timeout=8, most=0: (asked.append((url, time.time())), json.dumps({"features": [moored, F]}).encode())[1]
a = radar.boats(51.1, -3.9, 51.9, -3.1); b = radar.boats(51.2, -3.8, 51.8, -3.2)
assert len(asked) == 1 and a == b and [x[0] for x in a["ships"]] == ["232001234", "235009999"], "moving first, one question"
assert radar.find("severn")["ships"][0][0] == "232001234" and asked[-1][1] - asked[0][1] >= 3 and "around=51.5" in asked[-1][0]
def no(*a, **k): raise OSError("429")
radar._get, radar._sea["last"] = no, 0
for _ in (1, 2):
    try: radar.boats(10, 10, 11, 11); raise SystemExit("no error")
    except OSError as e: said = str(e)
assert said == "resting", "asked again straight after a refusal"

# the book: a small one with what these need
import sqlite3, tempfile
radar.BOOK = tempfile.mkdtemp() + "/b.db"; d = sqlite3.connect(radar.BOOK)
d.executescript("""CREATE TABLE airports (icao TEXT, iata TEXT, name TEXT, town TEXT, country TEXT, size INTEGER, lat REAL, lon REAL, feet INTEGER); CREATE TABLE ports (code TEXT, name TEXT, country TEXT, lat REAL, lon REAL, rank INTEGER);
CREATE TABLE craft (hex TEXT, reg TEXT, model TEXT, type TEXT, built TEXT, serial TEXT, engines TEXT);
INSERT INTO airports VALUES ('EGLL','LHR','London Heathrow Airport','London','United Kingdom',3,51.47,-0.46,83),('KJFK','JFK','JFK','New York','United States',3,40.64,-73.78,13),('EGCC','MAN','Manchester Airport','Manchester','United Kingdom',3,53.35,-2.27,257);
INSERT INTO ports VALUES ('BEANR','Antwerpen','Belgium',51.2167,4.4167,6),('GBSWA','Swansea','United Kingdom',51.6333,-3.9667,4),('GBLAO','Landore','United Kingdom',51.6333,-3.9167,2),('GBNWP','Newport','United Kingdom',51.58,-3.0,3),('USNPT','Newport','United States',41.5,-71.3,3),('USXXX','Nowhere','United States',NULL,NULL,1);
INSERT INTO craft VALUES ('abc123','G-OLD','Old thing','','1979','1','')"""); d.commit(); d.close()
assert [(p := radar.bound_for(t, (51.5, -3.5))) and p["code"] for t in ("BEANR", "GB SWA > BE ANR", "SWANSEA", "NEWPORT", "FOR ORDERS", "", "FISHING")] == ["BEANR", "BEANR", "GBSWA", "GBNWP", None, None, None]
assert radar.bound_for("NEWPORT") is None, "two of them and nothing to choose by"

# stops: two hours still or more; shifting berth is one visit; a pause at sea has no port
H = 3600; at = lambda t, la, lo, k: [t * H, la, lo, k]
t = [at(0, 51.617, -3.922, 0), at(5, 51.617, -3.922, 0.1), at(6, 51.60, -3.95, 4), at(7, 51.62, -3.94, 0), at(12, 51.62, -3.94, 0), at(14, 51.3, -4.5, 9), at(15, 50.9, -5.5, 0), at(18, 50.9, -5.5, 0), at(19, 50.7, -5.6, 8), at(20, 50.6, -5.6, 0), at(21, 50.6, -5.6, 0), at(22, 50.5, -5.6, 9)]
s = radar.stops(t); assert [(x["port"], x["to"] - x["from"]) for x in s] == [(None, 3 * H), ("Swansea, United Kingdom", 12 * H)], s

# a flight: the look-up is believed only if it left from where it was seen to leave
def track(la, lo): return [[1000, la, lo, 0, True], [1060, la + .05, lo, 1500, False], [1600, la + .4, lo + .1, 9000, False]]
radar._track, radar.TRAILS = (lambda h: track(51.47, -0.46)), {}
ny = {"number": "BA117", "icao": "BAW117", "airline": "BA", "from": {"at": [51.47, -0.46]}, "to": {"at": [40.64, -73.78]}}
radar.route = lambda cs: ny
f = radar.flight("a1", "BAW117", (52, -1.5), 2000); assert f["to"] and f["sure"] and f["off"] == 1060 and f["left"] > 2800 and f["done"] < 5 and f["top"] == 9000, f
radar._track = lambda h: track(53.35, -2.27)
f = radar.flight("a2", "BAW117", (52, -1.5), 2000); assert f["to"] is None and f["number"] is None and f["from"]["code"] == "MAN", f
# parked and still sending the height it last cruised at, then away: that height is no part of this flight. One that really came down is left alone
stale = [[0, -33.9501, 151.186, 38999, False], [337, -33.9661, 151.1926, 0, False], [900, -34.4, 150.9, 21000, False]]; assert radar.unparked(stale) == stale[1:]
down = [[0, -33.0, 151.0, 20000, False], [900, -33.9, 151.18, 900, False]]; assert radar.unparked(down) == down and radar.unparked([]) == []
radar._aircraft = lambda h: {"type": "New jet", "reg": "G-NEW", "owner": "X", "country": "UK"}
assert radar.aircraft("abc123")["built"] == "", "the address moved to another aircraft"

assert [radar._model(*x) for x in (("Boeing", "BOEING 737-8200"), ("Airbus", "A330 302"), ("", "Thing"), (None, None))] == ["Boeing 737-8200", "Airbus A330 302", "Thing", ""]

# told once: a plane that lands, a plane that drops out of hearing low down, a boat that stops, and nothing for one odd report
radar.WATCH = tempfile.mkdtemp() + "/w.json"; now = 10_000
for bad in (("plane", "../x"), ("ship", "12"), ("car", "abc123")):
    try: radar.watch(*bad, "x"); raise SystemExit("watched " + str(bad))
    except ValueError: pass
P = {"hex": "abc123", "lat": 51.47, "lon": -0.46, "alt_baro": 2000}
radar._ask = lambda what, x: (radar_says, "test")
radar.watch("plane", "abc123", "BA1", now); radar_says = [P]; assert radar.check_watches(now) == []
radar_says = [{**P, "alt_baro": "ground"}]; assert radar.check_watches(now + 60) == [("BA1 has landed", "At London Heathrow Airport.")] and radar.watches() == []
radar.watch("plane", "abc123", "GNEW", now); radar_says = [P]; radar.check_watches(now); radar_says = []
assert radar.check_watches(now + 60) == [] and radar.check_watches(now + 600)[0][0] == "GNEW has landed"
def sea(k): radar._get = lambda *a, **b: json.dumps({**F, "properties": {**F["properties"], "sog": k, "seen": datetime.datetime.fromtimestamp(clock, datetime.UTC).isoformat()}, "geometry": {"type": "Point", "coordinates": [-3.95, 51.62]}}).encode()
import datetime
clock = 20_000; radar.watch("ship", "232001234", "SEVERN SEA", clock); told = []
for k in (9, 9, 0, 9, 0, 0, 0):
    sea(k); told += radar.check_watches(clock); clock += 300
assert told == [("SEVERN SEA has stopped", "At Swansea, United Kingdom.")] and radar.watches() == [], told
for i in range(10): radar.watch("plane", f"{i:06x}", "x", now)
try: radar.watch("plane", "ffffff", "x", now); raise SystemExit("eleven")
except ValueError: pass
assert len(radar.check_watches(now + 3 * 86400)) == 10 and radar.watches() == []

# something rare overhead: said once, only of the kinds asked for, only near, only in the air, and never more than so many in a day
radar.OVER = tempfile.mkdtemp() + "/o.json"; A = {"hex": "a38001", "flight": "BIG1", "t": "A388", "lat": 51.50, "lon": -0.46, "alt_baro": 9000}; asked_near = []
radar._ask = lambda what, *x: (asked_near.append(x), (radar_says, "test"))[1]
def over(t, *ac): global radar_says; radar_says = list(ac); radar._near.clear(); return radar.check_overhead(t)
assert over(now, A) == [] and not asked_near, "nothing asked for, so nobody is asked"
assert radar.set_overhead(["giants", "trouble", "nonsense"], 51.47, -0.46)["kinds"] == ["giants", "trouble"]
told = over(now, A, {**A, "hex": "a32001", "t": "A320"}); assert len(told) == 1 and told[0][0] == "Airbus A380 near you" and "9,000 ft" in told[0][1] and "2 miles away" in told[0][1], told
assert over(now + 60, A) == [] and len(over(now + 7 * 3600, A)) == 1, "once, until it is another visit"
assert over(now, {**A, "hex": "a38002", "alt_baro": "ground"}, {**A, "hex": "a38003", "lat": 51.80}) == []
assert over(now, {**A, "hex": "a32002", "t": "A320", "squawk": "7700"})[0][0].startswith("Emergency: ")
assert sum(len(over(now + 100 + i, {**A, "hex": f"b{i:05x}"})) for i in range(20)) == 10, "twelve a day, two said already"
radar.set_overhead([], 51.47, -0.46); n = len(asked_near); assert over(now + 90000, A) == [] and len(asked_near) == n
radar_says = []; radar._near.clear()

# who is who: the list first, then how British services call themselves, and only from a British address
d = sqlite3.connect(radar.BOOK); d.executescript("""CREATE TABLE role (hex TEXT, role TEXT, who TEXT); CREATE TABLE copters (type TEXT); INSERT INTO role VALUES ('40499a','police','National Police Air Service'),('ae0001','military','USAF'); INSERT INTO copters VALUES ('EC35');
CREATE TABLE towns (name TEXT, country TEXT, lat REAL, lon REAL, people INTEGER); INSERT INTO towns VALUES ('Thirsk','United Kingdom',54.233,-1.341,9953),('York','United Kingdom',53.958,-1.080,153717)"""); d.commit(); d.close(); radar._lists["mtime"] = None
assert [radar.job(*x)[0] for x in (("40499a", ""), ("407777", "UKP12"), ("407777", "HLE06"), ("407777", "SRG851E"), ("a00001", "HLE06"), ("407777", "BAW12"), ("43c000", "", True))] == ["police", "police", "ambulance", "rescue", "", "", "military"]
assert radar.everywhere("police", (-33.9, 151.2)) == [], "Britain's police, asked for from Sydney"
h = radar.row({"hex": "40499a", "lat": 1, "lon": 2, "t": "EC35", "alt_baro": 900}); assert h[12] == 2 and h[14] == "police", "a helicopter by its type though it does not say so"
assert [radar.duty(*x) for x in ((35, "HMS ARCHER"), (31, "HMS JUSTICE"), (0, "BRITISH WARSHIP"), (51, "VOS VICTORY"), (51, "RNLI LIFEBOAT 17-28"), (55, "HIRTA"), (70, "WILSON"))] == ["military", "", "military", "", "rescue", "police", ""]
assert radar.where((54.235, -1.343)) == "Over Thirsk" and radar.where((54.317, -1.343)) == "6 miles north of Thirsk" and radar.where((40, -40)) == ""
assert radar.does(["", "", "", "B52", 0, 0, 0, 0, 0, 0, "", 5, 1]) == "Bomber" and radar.does(["", "", "", "ZZZZ", 0, 0, 0, 0, 0, 0, "", 0, 2]) == "Helicopter"

# the airport directory: live, in the United States, named in its own title, and playable elsewhere
A = lambda v, c, i, t, live=True: '{"is_live":' + str(live).lower() + f',"video_id":"{v}","airport":{{"city":"{t}","country":"{c}","iata_code":"{i}","icao_code":"K{i}","latitude":"1.5","longitude":"2.5","name":"N"}},"channel":{{"title":"Ch"}},"latest_stat_history":null}}'
page = "x" + ",".join([A("a" * 11, "United States", "LAX", "Los Angeles"), A("b" * 11, "United Kingdom", "LHR", "London"), A("c" * 11, "United States", "OBE", "Okeechobee"), A("d" * 11, "United States", "SEA", "Seattle", False), A("e" * 11, "United States", "PHX", "Phoenix"), A("f" * 11, "United States", "MIA", "Miami")])
radar.AIR_KEPT = tempfile.mkdtemp() + "/a.json"; radar._get = lambda url, **k: page.replace('"', "&quot;").encode()
radar._title = {"a" * 11: "LAX live with ATC!", "c" * 11: "KOBE airport", "e" * 11: "Phoenix spotting", "f" * 11: None}.get
got = radar.towers(); assert [x["iata"] for x in got["atc"]] == ["LAX"] and [x["iata"] for x in got["cameras"]] == ["PHX"], got

# Warships: real names, kept where they went quiet, found by the number on the side
import time
radar._fleet.update(ships=[])
d = sqlite3.connect(radar.BOOK); d.executescript("""CREATE TABLE navy (mmsi TEXT, name TEXT, hull TEXT); INSERT INTO navy VALUES ('503000021','HMAS Adelaide','L01'),('503110000','HMAS Arunta','FFH 151'),('503016200','HMS Neasham','M2712'),('230938590','Ukkopekka','');"""); d.commit(); d.close(); radar._lists["mtime"] = None
def S(mmsi, name, type_, days, sog=0.1, at=(-33.86, 151.22), length=100):
    seen = radar.datetime.datetime.fromtimestamp(time.time() - days * 86400, radar.datetime.UTC).isoformat()
    return {"properties": {"mmsi": mmsi, "name": name, "type": type_, "sog": sog, "seen": seen, "length": length}, "geometry": {"coordinates": [at[1], at[0]]}}
assert radar.boat(S(503110000, "AUSTRALIAN WARSHIP", None, 11))[1:3] == ["HMAS Arunta (FFH 151)", "Navy or military"] and radar.boat(S(503110000, "AUSTRALIAN WARSHIP", None, 11))[11] == "military"
assert radar.boat(S(503000021, "ADELAIDE", 35, 1))[1] == "HMAS Adelaide (L01)" and radar.boat(S(503016200, "WINDARI", 37, 1))[1] == "WINDARI", "sold, and renamed"
assert radar.boat(S(230938590, "UKKOPEKKA", 60, 0))[11] == "", "a museum's now"
radar._meet([radar.boat(x) for x in (S(503110000, "", None, 11), S(503000021, "AUSTRALIAN WARSHIP", 35, 12), S(503000022, "FAST ONE", 35, 5, 18), S(503000023, "GONE", 35, 40), S(503000024, "SALTY SABRINA", 35, 1, length=8))])
assert [b[1] for b in radar._fleet["ships"]] == ["HMAS Arunta (FFH 151)", "HMAS Adelaide (L01)"], radar._fleet["ships"]
radar._meet([radar.boat(S(503110000, "", None, 13))]); assert time.time() - radar._fleet["ships"][0][10] < 11.1 * 86400, "older news does not replace newer"
radar._boats.clear(); radar._sea_ask = lambda q: {"features": [S(503000021, "AUSTRALIAN WARSHIP", 35, 0)]}
assert [b[0] for b in radar.boats(-34, 151, -33.7, 151.4)["ships"]] == ["503000021", "503110000"], "one heard now, one silent, neither twice"
assert radar.quiet((50, -5, 51, 0), []) == []
for q in ("L01", "l 01", "HMAS Adelaide"): assert [b[0] for b in radar.find(q)["ships"]] == ["503000021"], q
for q in ("151", "FFH 151", "ffh151", "arunta"): assert [b[0] for b in radar.find(q)["ships"]] == ["503110000"], q

# Photos: a ship of the same name a century ago is not her, and one look is enough
assert [radar.bare(n) for n in ("FGS RHOEN A1443", "Rhön (A1443)", "A 501 HMS ALTAIR", "HMAS Arunta (FFH 151)", "GERMAN WARSHIP F224")] == ["RHOEN", "RHOEN", "ALTAIR", "ARUNTA", "F224"]
assert [radar._of_her(t, "BRISBANE") for t in ("HMAS Brisbane (DDG 41) at Sydney 2021.jpg", "Brisbane (D 41) 1999.jpg", "Brisbane Zombie Walk 2011 - IMG03550.jpg", "HMAS Brisbane crest.jpg", "USS Chicago with HMAS Brisbane.jpg")] == [True, True, False, False, False]
assert radar._imo(9608972) and not radar._imo(9999999) and not radar._imo(1234)
d = sqlite3.connect(radar.BOOK); d.executescript("""CREATE TABLE shots (ship TEXT, name TEXT, iso TEXT, hull TEXT, call TEXT, mmsi TEXT, file TEXT, began TEXT, sister INTEGER);
    INSERT INTO shots VALUES ('Q1','ARUNTA','AU','D130','','','old.jpg','',0),('Q2','ARUNTA','AU','FFH151','','','new.jpg','',0),('Q3','TYR','SE','','','','tyr1940.jpg','',0),('Q4','ARCHER','GB','','','','class.jpg','1985',1);"""); d.commit(); d.close()
went = []
def commons(**q):
    went.append(q); f = q.get("titles", "")[5:]
    return [{"title": f, "asked": [f], "src": "s", "link": "l/" + f, "by": "b", "licence": "c", "year": 1940 if "1940" in f else 2015}] if f else []
radar._commons = commons; radar._get = lambda url, **k: b"\xff\xd8 a picture"
P = lambda m, n, iso: radar.photo_of(m, n, {"iso": iso}, True)
assert P("1", "HMAS Arunta (FFH 151)", "AU")["link"] == "l/new.jpg" and radar.photo("1")[0][:2] == b"\xff\xd8"
n = len(went); assert P("1", "HMAS Arunta (FFH 151)", "AU")["link"] == "l/new.jpg" and len(went) == n, "fetched once"
d = sqlite3.connect(radar.BOOK); d.execute("INSERT INTO shots VALUES ('Qx','','ES','F105','','','esps.jpg','2012',0)"); d.execute("INSERT INTO shots VALUES ('Qy','','FR','F273','','','fr.jpg','2012',0)"); d.commit(); d.close()
assert [P(m, "SPANISH WARSHIP F105", i)["link"] for m, i in (("11", ""), ("12", "FR"))] == ["l/esps.jpg"] * 2, "her country from her name"
assert P("13", "NATO WARSHIP F273", "") == {} and P("14", "NATO WARSHIP F105", "") == {}, "no country in the name, none guessed"
assert P("15", "US GOV VESSEL F273", "FR")["link"] == "l/fr.jpg", "US is a country only before WARSHIP"
d = sqlite3.connect(radar.BOOK); d.execute("INSERT INTO shots VALUES ('Qn','','NL','F802','','','nl.jpg','2012',0)"); d.execute("INSERT INTO shots VALUES ('Qs','','SE','K31','','','se.jpg','2012',0)"); d.commit(); d.close()
assert [P("16", "DUTCH FRIGATE F802", "")["link"], P("17", "SE NAVY K31", "GB")["link"]] == ["l/nl.jpg", "l/se.jpg"], "every country word in _PRE"
assert P("2", "HMAS ARUNTA", "AU") == {}, "two of that name, and she does not say which"
assert P("3", "HMS TYR", "SE") == {}, "a photo from 1940"
n = len(went); assert P("3", "HMS TYR", "SE") == {} and len(went) == n, "nor asked again for what there is none of"
assert P("4", "HMS ARCHER", "GB")["sister"] is True
assert radar.photo_kept("4")["sister"] and radar.photo_kept("3") == {} and radar.photo_kept("5") is None
radar._files.clear(); went.clear(); radar._file("", [f"{i}.jpg" for i in range(120)]); assert len(went) == 3, "fifty to a question"
# A plane's photo is of that plane, or says it is another
T = radar._same_type
assert T("VH-X4F Airbus A220-300", "Airbus A220-300") and not T(" Boeing 767-338(ER) Qantas", "Airbus A-321Neo") and not T("Boeing 747-300", "Piper Aircraft Corp PA-28-161") and not T("Boeing 737-600", "Boeing 757-200")
assert T("Piper PA-28 Cherokee", "Piper PA-28-161") and T("Beechcraft Super King Air", "Beech King Air B200") and T("Boeing P-8 Poseidon", "Boeing P-8A Poseidon") and T("Sikorsky UH-60 Black Hawk", "Sikorsky Uh-60 Black Hawk")
radar._files.clear(); radar.aircraft = lambda h: {"type": "Airbus A-321Neo", "reg": "VH-OGF"}
radar._commons = lambda **q: [{"title": "VH-OGF Boeing 767.jpg", "asked": [], "src": "s", "link": "l/old", "by": "", "licence": "", "year": 2010}] if "gsrsearch" in q else [{"title": "a321neo.jpg", "asked": ["a321neo.jpg"], "src": "s", "link": "l/type", "by": "", "licence": "", "year": 2020}]
radar._commons_ask = lambda q, site="": {"query": {"pages": {"1": {"index": 1, "title": "Airbus A321neo", "pageimage": "a321neo.jpg"}}}}
p = radar.plane_shot("7c47bd", "A21N"); assert (p["link"], p["other"], p["src"]) == ("l/type", "Airbus A321neo", "type-airbus-a-321neo") and radar.photo(p["src"])[1] == 30, p
# One number, several callsigns, and the days ahead under any number it is sold by. Another number's days, and a flight nowhere near, are left out
import importlib.util
spec = importlib.util.spec_from_file_location("radar_again", radar.__file__); fresh = importlib.util.module_from_spec(spec); spec.loader.exec_module(fresh)   # its own, with nothing stood in for
syd, mel, lhr = ({"icao": i, "country": c} for i, c in (("YSSY", "Australia"), ("YMML", "Australia"), ("EGLL", "United Kingdom")))
assert (fresh.number("QLK1548"), fresh.number("RYR1AB"), fresh.calls("QF1548"), fresh.calls("FR101")) == ("QF1548", "", ["QFA1548", "QLK1548"], [])
seen = []
def board(url, **k):
    seen.append(url); day = url.split("date=")[1][:10]
    one = lambda *numbers: {"flightNumbers": list(numbers), "airline": "Qantas", "destinations": ["Melbourne"], "scheduledDate": day, "scheduledTime": "14:45", "latestTime": "15:10", "terminalNumber": "T3", "status": "Delayed"}
    return json.dumps({"flightData": [one("QF9999", "NZ9998"), one("QF401")] if day in ("2027-06-02", "2027-06-04") else [one("QF401")]}).encode()
fresh._get = board; then = 1811894400   # 2 June 2027, midnight UTC
b = fresh.timetable("QF9999", {"from": syd, "to": mel}, then)
assert b["number"] == "QF9999" and b["also"] == ["NZ9998"] and [(d["date"], d["now"]) for d in b["days"]] == [("2027-06-02", "15:10"), ("2027-06-04", "15:10")], b
assert len(seen) == fresh.AHEAD and all("departure" in u and "=domestic" in u for u in seen), "only the way it goes"
assert fresh.timetable("NZ9998", None, then)["number"] == "QF9999" and len(seen) == 4 * fresh.AHEAD, "what was asked is kept"
assert fresh.timetable("BA117", {"from": lhr, "to": mel}, then) is None and fresh.timetable("SEVERN", None, then) is None and len(seen) == 4 * fresh.AHEAD, "nobody is asked about a flight that does not use it"
# The contact goes to the three who ask for one and to nobody else, whatever the address looks like
named = lambda u: "@" in radar._ua(u)["User-Agent"]
assert all(map(named, (radar.SEA, "https://api.planespotters.net/pub/x", "https://t.plnspttrs.net/a.jpg", "https://commons.wikimedia.org/w/api.php", "https://upload.wikimedia.org/a.jpg", "https://en.wikipedia.org/w/api.php")))
assert not any(map(named, ("https://opendata.adsb.fi/api", "https://api.adsb.lol/v2", "https://opensky-network.org/api", "https://api.adsbdb.com/v0", "https://hexdb.io/api", "https://notwikimedia.org/", "https://evil.example/?u=planespotters.net", "https://www.youtube.com/")))
# A failed boat feed is said on the page, in its own place, and the boats are not called 'none'
js = open("static/radar.js", encoding="utf-8").read()
ships = js[js.index("function askShips()"):js.index("function askFields()")]
assert "boatNote(" in ships and "'none'" not in ships and "may be out of date" in ships, "the boat feed failing is said"
assert "stale" in js[js.index("function lines()"):js.index("function note(")], "the boat warning is shown by lines()"
assert "boatNote('')" in js[js.index("b.addEventListener('click', function () { show[k]"):][:400], "switching boats off clears it"
# The pager keeps to a real page when a list shrinks (needs node, as tests/run does for its syntax check)
import shutil, subprocess
if shutil.which("node"):
    for check in ("tests/pager.cjs", "tests/sky.cjs"):   # and the sun and stars in Look up stand where they do
        r = subprocess.run(["node", check], capture_output=True, text=True); assert r.returncode == 0, r.stdout + r.stderr
assert "Math.ceil(rows.length / 5) - 1" in js, "Who's out clamps the stored page"
# A map tile: only those there are, and each asked for once
asked = []; radar._get = lambda url, **k: asked.append(url) or b"tile"
assert radar.tile("osm", 5, 15, 10) == radar.tile("osm", 5, 15, 10) == b"tile" and asked == ["https://tile.openstreetmap.org/5/15/10.png"]
for bad in (("osm", 17, 0, 0), ("osm", 3, 8, 0), ("sat", 3, -1, 0), ("other", 3, 0, 0)):
    try: radar.tile(*bad); raise SystemExit(f"gave {bad}")
    except ValueError: pass
# The airports lookup turns away a bad map box as the ships lookup does, and does not search for it
import app as door
from fastapi import HTTPException
looked, searched = radar.airports, []; radar.airports = lambda *a: searched.append(a) or looked(*a)
for bad in ((50, 10, 55, 0), (55, 0, 50, 10), (-91, 0, 10, 10), (0, 0, 91, 10), (0, -181, 10, 10), (0, 0, 10, 181)):
    try: door.airports(*bad, 3); raise SystemExit("answered " + str(bad))
    except HTTPException as x: assert (x.status_code, x.detail) == (400, "That is not a box on the map."), bad
assert searched == [], "a bad box is not searched"
for good, want in (((51, -1, 52, 0), ["EGLL"]), ((-90, -180, 90, 180), ["EGLL", "KJFK", "EGCC"])):
    r = door.airports(*good, 3); got = [a[0] for a in json.loads(r.body)]
    assert r.status_code == 200 and r.headers["cache-control"] == "private, max-age=86400" and sorted(got) == sorted(want), (good, got)
assert searched == [(51, -1, 52, 0, 3), (-90, -180, 90, 180, 3)], searched
radar.airports = looked
# The home place: a bad header or setting is not passed to the page
class Ask:
    def __init__(self, home=None): self.headers = {} if home is None else {"x-radar-home": home}
# the second boat feed: asked only with a key, the key to its own address and nowhere else, twice a minute at most, and it fills in for the first
heads, radar.EAR_KEY = [], "k1"
radar.urllib.request.urlopen = lambda q, timeout: (heads.append((q.host, q.unredirected_hdrs.get("Authorization"), q.headers.get("Authorization"))), Nothing())[1]
for u in (radar.EAR + "vessels", radar.SEA, "https://api.pelyr.com.evil.example/v1/vessels", "https://api.pelyr.com@evil.example/v1/"): GET(u)
assert [x[1] for x in heads] == ["Bearer k1", None, None, None] and not any(x[2] for x in heads), heads
radar.urllib.request.urlopen = real
stamp = lambda ago: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - ago))
P = lambda mmsi, name, ago, fits="high": {"mmsi": mmsi, "position": {"lat": 51.4, "lon": -3.1, "sog": 5, "cog": 90, "heading": None, "nav_status": 0, "ts": stamp(ago), "plausibility": fits}, "static": {"name": name, "type": 70, "dest": "GBCDF", "length": 90, "eta": None}}
down, ears, keep_ask, keep_get = [], [], radar._sea_ask, radar._get
def second(url, timeout=8, most=0, data=None):
    assert url.startswith(radar.EAR), url
    ears.append(url); return json.dumps({"vessels": [P(232001234, "SEVERN SEA", 5), P(235000001, "ONLY HERE", 9), P(235000002, "OLD", 4000), P(235000003, "JUMPED", 5, "low")]}).encode()
def first_feed(q):
    if down: raise OSError("down")
    return {"features": [{**F, "properties": {**F["properties"], "seen": stamp(600)}}]}
def look(*box): radar._boats.clear(); return radar.boats(*box)["ships"]
radar._get, radar._sea_ask = second, first_feed; radar._fleet["ships"] = []
got = look(51, -4, 52, -3)
assert {b[1] for b in got} == {"SEVERN SEA", "ONLY HERE"} and "bbox=-4.0%2C51.0%2C-3.0%2C52.0" in ears[0] and time.time() - [b for b in got if b[1] == "SEVERN SEA"][0][10] < 60, (got, ears)
look(51, -4, 52, -3); look(48, -4, 49, -3); assert len(ears) == 1, "more than two a minute"
down.append(1); assert {b[1] for b in look(51, -4, 52, -3)} == {"SEVERN SEA", "ONLY HERE"}, "the first feed down, and the second not used"
radar.EAR_KEY = ""; radar._also.clear()
try: look(51, -4, 52, -3); raise SystemExit("no error")
except OSError: pass
assert len(ears) == 1, "asked without a key"
radar._sea_ask, radar._get = keep_ask, keep_get

# a yacht race: miles left along the course, places only for those past the Heads and heard lately, a trail, and nothing outside its days
R, keep_boats = radar.RACE, radar.boats
assert 600 < radar.race_left((-33.845, 151.262)) < 640 and radar.race_left((-42.883, 147.337)) < 0.5, radar.race_left((-33.845, 151.262))
way_ = [radar.race_left(p) for p in ((-33.845, 151.262), (-33.9, 151.35), (-37.5, 150.2), (-41, 149), (-43.2, 148.3), (-43.2, 147.8), (-43.0, 147.4), (-42.9, 147.35))]
assert way_ == sorted(way_, reverse=True), way_
gun = radar._epoch(R["start"]); water = lambda name, mmsi, la, lo, kn, at: [mmsi, name, "Sailing", la, lo, kn, 190, "", "", 20, at, ""]
def fleet(at, *bs):
    radar.boats = lambda *a, **k: {"ships": list(bs)}; radar._race["at"] = 0
    return {b[1]: b for b in radar.race(at)["boats"]}
radar._race["seen"] = {}; radar.RACE_KEPT = __import__("tempfile").mkdtemp() + "/race.json"   # never the live one
early = fleet(gun - 600, water("INFOTRACK", "503003480", -33.85, 151.26, 6, gun - 610))
assert early["InfoTrack"][0][1] == "InfoTrack" and early["InfoTrack"][6] is None and early["Alive"][0] is None
f2 = fleet(gun + 7200, water("INFOTRACK", "503003480", -34.3, 151.2, 18, gun + 7190), water("ALIVE", "503011250", -34.1, 151.25, 15, gun + 7190), water("SHIMMER", "503026050", -33.85, 151.25, 0, gun + 7190), water("V5", "512000001", -34.2, 151.22, 16, gun + 7190))
assert [f2[n][6] for n in ("InfoTrack", "V5", "Alive", "Shimmer")] == [1, 2, 3, None] and len(f2["InfoTrack"][7]) == 1, [f2[n][6] for n in ("InfoTrack", "V5", "Alive", "Shimmer")]
f3 = fleet(gun + 14400, water("ALIVE", "503011250", -34.9, 151.0, 15, gun + 14390))
assert f3["Alive"][6] == 1 and f3["InfoTrack"][6] is None and f3["InfoTrack"][0][3] == -34.3 and len(f3["Alive"][7]) == 2, "a boat gone quiet keeps no place, and stays where she was heard"
assert radar.race(radar._epoch(R["until"]) + 1) is None and radar.race(radar._epoch(R["from"]) - 1) is None
assert len({b[1] for b in R["boats"]}) == len(R["boats"]) == 91 and all(len(b[3]) in (0, 9) for b in R["boats"])
radar.boats = keep_boats; radar._race.update(seen=None, at=0, said=None)

# which way a compass points, for Look up: the model's own answers at the end of 2026
for name, at, want in (("Sydney", (-33.87, 151.2), 12.8), ("Greenwich", (51.48, 0.0), 1.2), ("New York", (40.7, -74), -12.5), ("Cape Town", (-33.9, 18.4), -26.8), ("Tokyo", (35.7, 139.7), -7.9)):
    assert abs(radar.north(*at, 2026.98) - want) < 0.5, (name, radar.north(*at, 2026.98))
assert all(isinstance(radar.north(*at), float) for at in ((90, 0), (-90, 180), (0, -180)))

def opens(home=None):
    r = door.page(Ask(home)); assert r.status_code == 200, home
    return r.body.decode().split('data-home="')[1].split('"')[0]
door.HOME = "51.1,-3.2"
for bad in ("home", "51.5", "51.5,abc", "1,2,3", "nan,0", "inf,0", "91,0", "0,181", ""):
    assert opens(bad) == "51.1,-3.2", bad
for good, want in (("51.42,-3.10", "51.42,-3.1"), (" 51.42 , -3.10 ", "51.42,-3.1"), ("0,0", "0.0,0.0"), ("-90,-180", "-90.0,-180.0"), ("90,180", "90.0,180.0")):
    assert opens(good) == want, good
for bad in ("home", "51.5", "91,0", "0,181", "nan,0"):
    door.HOME = bad
    assert opens() == opens("home") == "51.5,-0.12", bad

# the whole sky: one answer kept five minutes, nobody on the ground or without a place, a stale one better than none, and left alone when it says no
sky = {"time": 1000, "states": [["4ca001", "RYR1AB  ", "Ireland", 990, 1000, -3.123, 51.456, 11000, False, 230, 90.4, 0, None, 11200, "1000", False, 0], ["4ca002", "", "Ireland", 990, 1000, -3, 51, 0, True, 0, 0, 0, None, 0, None, False, 0], ["4ca003", None, "Ireland", None, 1000, None, None, None, False, None, None, 0, None, None, None, False, 0]]}
went = []; was_get = radar._get; radar._get = lambda url, **k: went.append(url) or json.dumps(sky).encode()
assert radar.aloft(5000)["planes"] == [["4ca001", "RYR1AB", 51.46, -3.12, 36100, 447, 90, "", 10]] and radar.aloft(5200) and len(went) == 1
def no(url, **k): went.append(url); raise urllib.error.HTTPError(url, 429, "", {}, None)
radar._get = no; assert radar.aloft(5400)["at"] == 5000 and radar.aloft(5800)["at"] == 5000 and len(went) == 2, went
try: radar.aloft(7000); raise SystemExit("an hour-old sky")
except OSError: pass
radar._get = was_get; radar._aloft.update(at=0, rest=0, asked=[], planes=[])

# a flight that calls itself something else: told by the airline, the way it is going and where it took off
assert [radar.short(x) for x in ("LH011", "BA0117", "DLH011", "N1001", "N100", "U20123", "G-STBA", "BA10", "BA0")] == ["LH11", "BA117", "DLH11", "N1001", "N100", "U2123", "G-STBA", "BA10", "BA0"]
at_ = lambda icao, la, lo: {"code": icao, "icao": icao, "name": icao, "town": icao, "country": "", "at": [la, lo]}
LON, NYC, PAR = at_("EGLL", 51.47, -0.46), at_("KJFK", 40.64, -73.78), at_("LFPG", 49.01, 2.55)
kept_of = radar.aloft, radar.flight, radar._ask
sky = lambda hex_, call, la, lo, head: [hex_, call, la, lo, 36000, 470, head, "", 5]
radar.aloft = lambda: {"planes": [sky("a1", "BAW7ND", 53, -14, 285), sky("a2", "BAW8KL", 53, -14, 100), sky("a3", "BAW117", 53, -15, 285), sky("a4", "DLH7ND", 53, -14, 285), sky("a5", "BAW1PA", 52, -10, 285), sky("a6", "BAW2US", 53, -16, 285), sky("a7", "BAW3SA", 0, 20, 160), sky("a8", "BAW4QQ", 53, -17, 285)]}
came = {"a1": (True, LON, None), "a5": (True, PAR, None), "a6": (True, LON, PAR), "a8": (False, None, None)}
radar.flight = lambda h, c, at: {"sure": came[h][0], "from": came[h][1], "to": came[h][2], "off": 1000 if came[h][0] else None}
radar._ask = lambda what, x: ([], "test")
BA9 = {"number": "BA9999", "icao": "BAW9999", "airline": "British Airways", "from": LON, "to": NYC}
assert [(m[0][0], m[1], len(m[0])) for m in radar.disguised(BA9)] == [("a1", 1000, 15)], radar.disguised(BA9)
came["a1"] = came["a8"]; assert [m[0][0] for m in radar.disguised(BA9)] == ["a1", "a8"], "none seen taking off: those it was not seen of"
radar.aloft, radar.flight, radar._ask = kept_of

# my flights: from the board, into the air, onto the ground, and not taken for yesterday's
import datetime as dt
radar.MINE = tempfile.mkdtemp() + "/flights.json"   # never the live one
SYD, MEL = ({"code": c, "icao": i, "name": n, "town": n, "country": "Australia", "at": at} for c, i, n, at in (("SYD", "YSSY", "Sydney", [-33.95, 151.18]), ("MEL", "YMML", "Melbourne", [-37.67, 144.84])))
LAX = {"code": "LAX", "icao": "KLAX", "name": "Los Angeles", "town": "Los Angeles", "country": "United States", "at": [33.94, -118.4]}
kept_of = radar.timetable, radar.standing, radar.route, radar._ask, radar.nearest
due = dt.datetime(2027, 1, 12, 14, 45, tzinfo=radar.SYDNEY).timestamp()
board = {"town": "Melbourne", "date": "2027-01-12", "time": "14:45", "now": "14:45", "terminal": "T3", "status": "On Time", "way": "departure"}
WAY = {"number": "QF9999", "icao": "QLK9999", "airline": "QantasLink", "from": SYD, "to": MEL}
radar.standing = lambda c: WAY if c == "QLK9999" else None
radar.route = lambda c: None
radar.timetable = lambda n, r=None, now=None: {"number": "QF9999", "airline": "Qantas", "also": ["NZ9998"], "days": [dict(board)]} if n in ("QF9999", "NZ9998") else None
air = []; asked = []
radar._ask = lambda what, x: (asked.append((what, x)), (air, "test"))[1]
radar.nearest = lambda *a, **k: {"name": "Melbourne Airport", "lat": -37.67, "lon": 144.84}
mine = lambda: radar.watches(radar.MINE)[0]
plane = lambda lat, lon, alt, call="QLK9999": {"hex": "7c0001", "flight": call, "lat": lat, "lon": lon, "alt_baro": alt, "gs": 420}
for bad in (("9999", "2027-01-12"), ("QF9999", "soon"), ("QF9999", "2026-12-01"), ("QF9999", "2028-03-01")):
    try: radar.fly(*bad, now=due - 7200)
    except ValueError: continue
    raise SystemExit("took " + str(bad))
radar.fly("nz 9998", "2027-01-12", now=due - 7200)
assert mine()["also"] == ["QF9999"] and mine()["leaves"] == due and mine()["to"]["town"] == "Melbourne", mine()
try: radar.fly("NZ9998", "2027-01-12", now=due - 7200); raise SystemExit("twice")
except ValueError: pass
air[:] = [plane(-37, 146, 20000)]
assert radar.check_flights(due - 7100) == [] and not asked, "not looked for two hours early"
board.update(now="15:10", terminal="T2")
assert radar.check_flights(due - 6000) == [("NZ9998 to Melbourne", "Now leaves at 15:10, not 14:45, Sydney time. Moved to T2 from T3.")]
assert radar.check_flights(due - 5000) == [], "said once"
air[:] = [plane(-33.95, 151.18, "ground")]; assert radar.check_flights(due + 1500) == [] and ("callsign", "QLK9999") in asked
air[:] = [plane(-34.3, 150.6, 12000)]
told = radar.check_flights(due + 2100); assert told[0][0] == "NZ9998 to Melbourne is in the air" and "min after its time" in told[0][1] and "miles to go" in told[0][1], told
assert mine()["state"] == "up" and mine()["lands"] > due + 3000 and radar.check_flights(due + 2160) == []
air[:] = [plane(-37.67, 144.84, "ground")]
assert radar.check_flights(due + 6000) == [("NZ9998 has landed", "At Melbourne Airport.")] and mine()["state"] == "down" and radar.check_flights(due + 6060) == []
radar.unfly(mine()["id"]); assert radar.watches(radar.MINE) == []
board.update(now="14:45", terminal="T3", status="On Time"); radar.fly("QF9999", "2027-01-12", now=due - 7200)
board["status"] = "Cancelled"; assert radar.check_flights(due - 6000) == [("QF9999 to Melbourne", "The airport's board says it is cancelled.")] and radar.check_flights(due - 5000) == []
radar.check_flights(due + 90000); assert mine()["state"] == "lost"; radar.unfly(mine()["id"])
# no board: one already far along when its day begins is the day before's
radar.route = lambda c: {"number": "XX9", "icao": "XXX9", "airline": "X", "from": LAX, "to": SYD}
morning = dt.datetime(2027, 1, 12, 8, 30, tzinfo=dt.UTC).timestamp()   # half past midnight in Los Angeles
radar.fly("XX9", "2027-01-12", now=morning); air[:] = [plane(0, -160, 36000, "XXX9")]
assert radar.check_flights(morning + 60) == [] and mine()["state"] == "due"
air[:] = [plane(33, -120, 20000, "XXX9")]; assert radar.check_flights(morning + 7200)[0][0] == "XX9 to Sydney is in the air"
radar.nearest = lambda *a, **k: {"name": "Nadi", "lat": -17.75, "lon": 177.44}; air[:] = [plane(-17.75, 177.44, "ground", "XXX9")]   # a stop on the way is not the end of it
assert radar.check_flights(morning + 41000) == [("XX9 has landed", "At Nadi.")] and mine()["state"] == "due" and mine()["stop"] == "Nadi"
air[:] = [plane(-20, 172, 30000, "XXX9")]; assert radar.check_flights(morning + 46000)[0][0] == "XX9 to Sydney is in the air" and mine()["state"] == "up"
radar.unfly(mine()["id"])
# told by hand which plane it is, and a check already on its way does not undo that
radar.fly("XX0009", "2027-01-12", now=morning); air[:] = [plane(33, -120, 20000, "XXX7ND")]
was_one = radar._one_flight; radar._one_flight = lambda f, now: (radar.this_one(f["id"], "7c0001", now), [])[1]
was_flight, radar.flight = radar.flight, lambda *a: {"off": None}
radar.check_flights(morning + 7200); radar._one_flight, radar.flight = was_one, was_flight
assert (mine()["number"], mine()["state"], mine()["call"]) == ("XX9", "up", "XXX7ND") and radar.check_flights(morning + 7260) == [] and mine()["lands"]
try: radar.this_one(mine()["id"], "7c0001"); raise SystemExit("twice")
except ValueError: pass
radar.unfly(mine()["id"])
# an arrival tapped on the board is kept by the day it left
assert radar._leaves({**board, "date": "2027-01-14", "time": "07:00", "now": "07:00", "way": "arrival"}, radar.route(""))[1] == "2027-01-12"
radar.timetable, radar.standing, radar.route, radar._ask, radar.nearest = kept_of
print("ok")
