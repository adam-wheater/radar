"""A small world for Radar to look at where there is no internet: what every feed it asks would say, always the same.
serve.py runs the real app on it. A new feed, or a new question to an old one, gets its answer here."""
import json, os, sqlite3, struct, time, urllib.error, urllib.parse, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = (51.42, -3.10)   # off Cardiff, so planes and boats are both on the first screen
picture = lambda name: open(f"{HERE}/{name}", "rb").read()

# hex, callsign, registration, type, lat, lon, feet, knots, heading, climb, category, flags of the feed (1 is military)
PLANES = [("4ca001", "RYR1AB", "EI-AAA", "B738", 51.50, -3.30, 36000, 440, 285, 0, "A3", 0), ("400f01", "BAW117", "G-STBA", "B77W", 51.36, -2.90, 31000, 470, 280, 900, "A5", 0),
          ("407001", "GCABC", "G-CABC", "C152", 51.40, -3.22, 2000, 85, 90, 0, "A1", 0), ("40499a", "UKP21", "G-POLA", "EC35", 51.49, -3.17, 1200, 90, 20, 0, "A7", 0),
          ("406001", "HLE65", "G-WASN", "EC35", 51.44, -2.98, 900, 120, 200, 0, "A7", 0), ("43c001", "RRR2201", "ZZ171", "C17", 51.55, -2.95, 18000, 380, 120, 0, "A5", 1),
          ("400002", "EZY42", "G-EZAB", "A320", 51.384, -2.72, "ground", 0, 90, 0, "A3", 0)]
FAR = [("ae0001", "RCH451", "05-5140", "C17", 49.44, 7.60, 28000, 430, 270, 0, "A5", 1), ("ae0002", "FORTE11", "09-2039", "Q4", 43.5, 34.0, 53000, 340, 90, 0, "A6", 1),
       ("400f02", "BAW7ND", "G-STBB", "B77W", 53.0, -14.0, 36000, 470, 285, 0, "A5", 0)]   # BA9999 to New York, which does not say so
# number, name, AIS type, lat, lon, knots, course, going to, metres, how many days ago she was heard; the Spanish warship sends no flag
BOATS = [(232000001, "SEVERN TRADER", 70, 51.40, -3.05, 11.2, 60, "GBAVO", 120, 0), (232000002, "RNLI LIFEBOAT 13-15", 51, 51.43, -3.16, 0, 0, "", 13, 0), (235000003, "MORNING TIDE", 36, 51.455, -3.165, 0, 0, "", 11, 0),
         (232000005, "BRISTOL SPIRIT", 60, 51.45, -2.95, 7.5, 240, "CARDIFF", 45, 0), (232000006, "SEVERN PEARL", 37, 51.46, -2.93, 0, 0, "", 12, 0), (234605000, "BRITISH WARSHIP", 35, 51.446, -3.158, 0, 0, "", 80, 12),
         (224000105, "SPANISH WARSHIP F105", 35, 51.447, -3.159, 0, 0, "", 100, 0),
         # three of the race's boats, a while after the start: two at sea and one still in the harbour
         (503003480, "INFOTRACK", 36, -34.60, 151.10, 18.2, 200, "", 30, 0), (503011250, "ALIVE", 36, -34.30, 151.20, 14.1, 195, "", 21, 0), (503026050, "SHIMMER", 36, -33.85, 151.25, 0, 0, "", 16, 0)]


def lost():
    """One of my flights, London to New York, that nobody has heard for an hour."""
    end = lambda code, icao, town, at: {"code": code, "icao": icao, "name": town, "town": town, "country": "", "at": at}
    return {"id": "BA8888-2027-01-01", "number": "BA8888", "date": time.strftime("%Y-%m-%d"), "state": "up", "airline": "British Airways", "from": end("LHR", "EGLL", "London", [51.4706, -0.4619]), "to": end("JFK", "KJFK", "New York", [40.6398, -73.7789]),
            "calls": ["BAW8888"], "hex": "400f03", "call": "BAW8XY", "off": round(time.time()) - 7200, "at": [53.4, -15.0], "feet": 36000, "seen": round(time.time()) - 3600, "lands": round(time.time()) + 13800}


def ac(p):
    return {"hex": p[0], "flight": p[1], "r": p[2], "t": p[3], "lat": p[4], "lon": p[5], "alt_baro": p[6], "gs": p[7], "track": p[8], "baro_rate": p[9], "category": p[10], "dbFlags": p[11], "squawk": "2200", "seen_pos": 0.3, "emergency": "none"}


def vessel(b):
    seen = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - b[9] * 86400 - 5))
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [b[4], b[3]]}, "properties": {"kind": "vessel", "mmsi": b[0], "name": b[1], "type": b[2], "sog": b[5], "cog": b[6], "nav_status": 0 if b[5] else 5,
            "destination": b[7], "length": b[8], "seen": seen, "flag": "" if b[0] == 224000105 else "GB", "callsign": f"M{b[0] % 10000:04d}", "beam": 18, "draught": 5.5, "particulars": {"year_built": 2009, "registry": "United Kingdom"}}}


def png(colour):
    row = b"\0" + bytes(colour) * 256
    part = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", 256, 256, 8, 6, 0, 0, 0)) + part(b"IDAT", zlib.compress(row * 256)) + part(b"IEND", b"")


def commons(q):
    """Wikimedia: one photo for each file it is asked for by name, and nothing for a search."""
    if q.get("list"):
        return {"query": {"categorymembers": []}}
    if "pageimages" in q.get("prop", ""):
        return {"query": {"pages": {"1": {"index": 1, "title": "Cessna 152", "pageimage": "Cessna_152.jpg"}}}} if "152" in q.get("gsrsearch", "") else {}
    return {"query": {"pages": {str(i): {"title": t, "index": i, "imageinfo": [{"mime": "image/jpeg", "thumburl": "https://upload.wikimedia.org/" + urllib.parse.quote(t[5:]), "descriptionurl": "https://commons.wikimedia.org/wiki/" + urllib.parse.quote(t),
            "extmetadata": {"Artist": {"value": "A. Photographer"}, "LicenseShortName": {"value": "CC BY 4.0"}, "DateTimeOriginal": {"value": "2019-05-01"}}}]} for i, t in enumerate(q["titles"].split("|"), 1)}}} if q.get("titles") else {}


def get(url, timeout=8, most=0, data=None):
    u = urllib.parse.urlsplit(url)
    host, path, q = u.hostname, u.path, dict(urllib.parse.parse_qsl(u.query or (data or b"").decode()))
    end = path.rsplit("/", 1)[-1]
    J = lambda x: json.dumps(x).encode()
    gone = urllib.error.HTTPError(url, 404, "nobody by that name", {}, None)
    if host == "opendata.adsb.fi" or host == "api.adsb.lol":
        if "/dist/" in path:
            lat, lon = (float(path.split(f"/{k}/")[1].split("/")[0]) for k in ("lat", "lon"))
            return J({"ac": [ac(p) for p in PLANES + FAR if abs(p[4] - lat) < 3 and abs(p[5] - lon) < 5]})
        if "/sqk/" in path:
            return J({"ac": [{**ac(FAR[0]), "squawk": end}]})
        col = 2 if "/reg" in path else 1 if "/callsign/" in path else 0
        return J({"ac": [ac(p) for p in PLANES + FAR if (p[11] if path.endswith("/mil") else p[col].upper() == end.upper())]})
    if host == "ais.openwaters.io":
        if end.isdigit() or path.endswith("/track"):
            b = next((b for b in BOATS if str(b[0]) in path), None)
            if not b:
                raise gone
            if path.endswith("/track"):
                n = 40 if not b[9] else 0
                return J({"geometry": {"type": "LineString", "coordinates": [[b[4] - 0.004 * (n - i), b[3] - 0.002 * (n - i)] for i in range(n)]}, "properties": {"times": [time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 300 * (n - i))) for i in range(n)], "sog": [b[5]] * n}}) if n else J({"geometry": None})
            return J(vessel(b))
        hit = [b for b in BOATS if not b[9]]
        if q.get("q"):
            hit = [b for b in hit if b[1].startswith(q["q"].upper()) or str(b[0]).startswith(q["q"])]
        if q.get("bbox"):
            s, w, n, e = map(float, q["bbox"].split(","))
            hit = [b for b in hit if s <= b[3] <= n and w <= b[4] <= e]
        return J({"features": [vessel(b) for b in hit]})
    if host == "api.pelyr.com":   # the second ear: a boat the first does not hear, one it does, and one that cannot be where it says
        now = lambda ago: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - ago))
        one = lambda mmsi, name, lat, lon, sog, fits="high": {"mmsi": mmsi, "position": {"lat": lat, "lon": lon, "sog": sog, "cog": 250, "heading": 250, "nav_status": 0, "ts": now(20), "plausibility": fits},
                                                              "static": {"name": name, "type": 52, "imo": None, "callsign": "MGNT7", "dest": "GBAVO", "draught": 3.2, "eta": "12-24T09:30", "length": 24, "beam": 9}}
        if path.endswith("/track"):
            return J({"points": [{"lat": 51.41, "lon": -2.99 - 0.02 * i, "sog": 6.5, "ts": now(3600 * (6 - i))} for i in range(6)]})
        return J({"vessels": [one(232000077, "CHANNEL GANNET", 51.41, -3.09, 6.5), one(232000001, "SEVERN TRADER", 51.40, -3.05, 11.2), one(232000078, "JUMPED", 51.42, -3.08, 5, "low")]})
    if host == "api.adsbdb.com":
        if "/callsign/" in path and end in ("RYR1AB", "BAW117", "BAW9999", "BA9999"):
            port = lambda code: {"icao_code": code, "iata_code": "", "name": code, "municipality": "", "country_name": "", "latitude": 0, "longitude": 0}
            a, b, who, iata = ("EGSS", "EIDW", "Ryanair", "FR101") if end == "RYR1AB" else ("EGLL", "KJFK", "British Airways", "BA" + end.lstrip("BAW"))
            return J({"response": {"flightroute": {"callsign_iata": iata, "callsign_icao": end.replace("BA9", "BAW9"), "airline": {"name": who}, "origin": port(a), "destination": port(b)}}})
        p = next((p for p in PLANES + FAR if p[0] == end), None)
        if "/aircraft/" in path and p:
            maker, model = {"B738": ("Boeing", "737-800"), "B77W": ("Boeing", "777-336ER"), "C152": ("Cessna", "152"), "EC35": ("Airbus Helicopters", "EC135 T2"), "C17": ("Boeing", "C-17A Globemaster III"), "A320": ("Airbus", "A320-214"), "Q4": ("Northrop Grumman", "RQ-4B Global Hawk")}[p[3]]
            return J({"response": {"aircraft": {"manufacturer": maker, "type": model, "registration": p[2], "registered_owner": "", "registered_owner_country_name": "United Kingdom"}}})
        raise gone
    if host == "vrs-standing-data.adsb.lol":
        if end == "QLK9999.json":
            return J({"airport_codes": "YSSY-YMML"})
        raise gone
    if host == "www.sydneyairport.com.au":   # QF9999 every other day, sold by two others as well
        even = int(q["date"][-2:]) % 2 == 0
        return J({"flightData": [{"flightNumbers": ["QF9999", "NZ9998", "EK9997"], "airline": "Qantas", "destinations": ["Melbourne"], "scheduledDate": q["date"], "scheduledTime": "14:45", "latestTime": "14:45", "terminalNumber": "T3", "status": "On Time"}] if even and q["flightType"] == "departure" and q["terminalType"] == "domestic" else []})
    if host == "api.planespotters.net":
        return J({"photos": [{"thumbnail_large": {"src": "https://t.plnspttrs.net/1/2_280.jpg"}, "link": "https://www.planespotters.net/photo/2/x", "photographer": "P. Spotter"}] if end == "4ca001" else []})
    if host == "t.plnspttrs.net":
        return picture("plane.jpg")
    if host == "upload.wikimedia.org":
        return picture("plane.jpg" if "152" in path else "ship.jpg")
    if host in ("commons.wikimedia.org", "en.wikipedia.org"):
        return J(commons(q))
    if host == "aviationweather.gov":
        return J([{"obsTime": int(time.time()) - 900, "wspd": 12, "wdir": 240, "temp": 11, "dewp": 7, "altim": 1016, "visib": "6+", "clouds": [{"cover": "BKN", "base": 2500}], "rawOb": "EGFF 121250Z 24012KT 9999 BKN025 11/07 Q1016"}])
    if host == "api.open-meteo.com":
        return J({"current": {"wind_speed_10m": 14, "wind_direction_10m": 230, "wind_gusts_10m": 22, "temperature_2m": 11, "visibility": 18000}})
    if host == "marine-api.open-meteo.com":
        return J({"current": {"wave_height": 0.8, "wave_direction": 240, "wave_period": 5, "sea_surface_temperature": 10}})
    if host == "opensky-network.org" and path.endswith("/states/all"):   # the whole sky: the usual few, and a line of them round the world
        far = [[f"c0{i:04x}", f"FAR{i}", "", int(time.time()), 0, -170 + i * 8.5, 40 * ((i % 5) - 2) / 2, 3000 + 200 * i, False, 230, 90, 0, None, 0, None, False, 0] for i in range(40)]
        return J({"time": int(time.time()), "states": far + [[p[0], p[1], "", int(time.time()), 0, p[5], p[4], 9000, False, 200, p[8], 0, None, 0, None, False, 0] for p in [*PLANES, FAR[2]]]})
    if host == "opensky-network.org":
        if q.get("icao24") == "400f02":   # all the way from Heathrow
            return J({"path": [[time.time() - 60 * (90 - i), 51.4706 + i * 0.017, -0.4619 - i * 0.15, min(11000, 400 * i), 285, i == 0] for i in range(90)]})
        p = next((p for p in PLANES if p[0] == q.get("icao24")), PLANES[0])
        return J({"path": [[time.time() - 60 * (30 - i), p[4] - 0.02 * (30 - i) * 0.1, p[5] + 0.05 * (30 - i), min(11000, 400 * i), 280, i == 0] for i in range(30)]})
    if host == "api.rainviewer.com":
        return J({"radar": {"past": [{"path": "/v2/radar/abcdef012345", "time": int(time.time()) - 300}]}})
    if host == "tilecache.rainviewer.com":
        return png((60, 130, 220, 70))
    raise OSError("not in this world: " + host)


def book(file):
    """The reference book radar-data makes, with a handful of each thing in it."""
    db = sqlite3.connect(file)
    db.executescript("""CREATE TABLE airports (icao TEXT PRIMARY KEY, iata TEXT, name TEXT, town TEXT, country TEXT, size INTEGER, lat REAL, lon REAL, feet INTEGER);
        CREATE TABLE runways (icao TEXT, name TEXT, feet INTEGER, surface TEXT, heading REAL); CREATE TABLE radio (icao TEXT, kind TEXT, about TEXT, mhz REAL);
        CREATE TABLE ports (code TEXT PRIMARY KEY, name TEXT, country TEXT, lat REAL, lon REAL, rank INTEGER);
        CREATE TABLE craft (hex TEXT PRIMARY KEY, reg TEXT, model TEXT, type TEXT, built TEXT, serial TEXT, engines TEXT);
        CREATE TABLE towns (name TEXT, country TEXT, lat REAL, lon REAL, people INTEGER); CREATE TABLE role (hex TEXT PRIMARY KEY, role TEXT, who TEXT);
        CREATE TABLE copters (type TEXT PRIMARY KEY); CREATE TABLE navy (mmsi TEXT PRIMARY KEY, name TEXT, hull TEXT);
        CREATE TABLE shots (ship TEXT, name TEXT, iso TEXT, hull TEXT, call TEXT, mmsi TEXT, file TEXT, began TEXT, sister INTEGER);""")
    db.executemany("INSERT INTO airports VALUES (?,?,?,?,?,?,?,?,?)", [("EGFF", "CWL", "Cardiff Airport", "Cardiff", "United Kingdom", 3, 51.3967, -3.3433, 220), ("EGGD", "BRS", "Bristol Airport", "Bristol", "United Kingdom", 3, 51.3827, -2.7191, 622),
        ("EGSS", "STN", "London Stansted Airport", "London", "United Kingdom", 3, 51.885, 0.235, 348), ("EIDW", "DUB", "Dublin Airport", "Dublin", "Ireland", 3, 53.4213, -6.27, 242), ("EGLL", "LHR", "London Heathrow Airport", "London", "United Kingdom", 3, 51.4706, -0.4619, 83),
        ("YSSY", "SYD", "Sydney Kingsford Smith International Airport", "Sydney", "Australia", 3, -33.9461, 151.177, 21), ("YMML", "MEL", "Melbourne Airport", "Melbourne", "Australia", 3, -37.6733, 144.843, 434),
        ("KJFK", "JFK", "John F Kennedy International Airport", "New York", "United States", 3, 40.6398, -73.7789, 13)])
    db.executemany("INSERT INTO runways VALUES (?,?,?,?,?)", [("EGFF", "12/30", 7848, "ASP", 117), ("EGGD", "09/27", 6598, "ASP", 90)])
    db.executemany("INSERT INTO radio VALUES (?,?,?,?)", [("EGFF", "TWR", "Cardiff Tower", 133.1), ("EGFF", "APP", "Cardiff Approach", 119.15)])
    db.executemany("INSERT INTO ports VALUES (?,?,?,?,?,?)", [("GBCDF", "Cardiff", "United Kingdom", 51.45, -3.16, 3), ("GBAVO", "Avonmouth", "United Kingdom", 51.5, -2.7, 3)])
    db.executemany("INSERT INTO craft VALUES (?,?,?,?,?,?,?)", [("4ca001", "EI-AAA", "Boeing 737-800", "B738", "2015", "44700", "CFM56-7B"), ("407001", "G-CABC", "Cessna 152", "C152", "1981", "15285", "Lycoming O-235")])
    db.executemany("INSERT INTO towns VALUES (?,?,?,?,?)", [("Cardiff", "United Kingdom", 51.48, -3.18, 447287), ("Weston-super-Mare", "United Kingdom", 51.35, -2.98, 82903), ("Kaiserslautern", "Germany", 49.44, 7.77, 99684)])
    db.executemany("INSERT INTO role VALUES (?,?,?)", [("40499a", "police", "National Police Air Service"), ("406001", "ambulance", "Wales Air Ambulance"), ("43c001", "military", "Royal Air Force"), ("ae0001", "military", "United States Air Force"), ("ae0002", "military", "United States Air Force")])
    db.execute("INSERT INTO copters VALUES ('EC35')")
    db.execute("INSERT INTO navy VALUES ('234605000','HMS Tyne','P281')")
    db.execute("INSERT INTO shots VALUES ('Q1','TYNE','GB','P281','','234605000','HMS Tyne.jpg','2003',0)")
    db.execute("INSERT INTO shots VALUES ('Q2','','ES','F105','','','ESPS Cristobal Colon.jpg','2012',0)")
    db.commit()
    db.close()
