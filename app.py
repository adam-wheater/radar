"""Radar's small server: the page and everything it asks for. It signs nobody in, so it listens on this machine alone and anything wider
goes through a proxy that does. Such a proxy may say two things in headers: `x-radar-admin: 1` for the one person who may ask to be
told when a plane lands, and `x-radar-home: lat,lon` for where the map opens.

It needs no key and no secret, and it writes to one folder (RADAR_DATA)."""
import hashlib, json, os, time

import jinja2
from fastapi import FastAPI, HTTPException, Path, Query, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import radar

HERE = os.path.dirname(os.path.abspath(__file__))
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
LOOK = os.environ.get("RADAR_LOOK", HERE + "/look")   # where /static is served from: Leaflet and ui.js, ours or those of a site this is put inside
HOME = os.environ.get("RADAR_HOME", "51.5,-0.12")     # where the map opens the first time
BACK = os.environ.get("RADAR_BACK", "")               # where the back button goes, if there is anywhere to go back to
pages = jinja2.Environment(autoescape=True, loader=jinja2.FileSystemLoader(HERE + "/templates"))
app.mount("/static", StaticFiles(directory=LOOK + "/static"))
OWN = {name: open(f"{HERE}/static/{name}", "rb").read() for name in ("radar.js", "radar.css", "barlow-500-latin.woff2", "barlow-600-latin.woff2", "barlow-condensed-600-latin.woff2", "barlow-condensed-700-latin.woff2")}
KIND = {"css": "text/css", "js": "text/javascript", "woff2": "font/woff2"}
V = hashlib.sha1(b"".join(OWN.values())).hexdigest()[:10]   # the address changes when they do, so nobody has to remember to


def answer(make, missing="Not found", busy="The feed did not answer. It is asked again in a moment."):
    """An answer the browser never keeps: 404 for nothing, 502 when a feed is down."""
    try:
        got = make()
    except OSError:
        raise HTTPException(502, busy)
    if got is None:
        raise HTTPException(404, missing)
    return JSONResponse(got, headers={"Cache-Control": "no-store"})


def report(request, got):
    """An answer the page asks for again and again: the browser keeps its copy, and is told 304 while it is the same."""
    body = json.dumps(got, ensure_ascii=False, separators=(",", ":")).encode()
    headers = {"Cache-Control": "private, no-cache", "ETag": 'W/"' + hashlib.sha1(body).hexdigest() + '"'}
    if request.headers.get("if-none-match") == headers["ETag"]:
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/json", headers=headers)


def where(text):
    """Two numbers in range from "lat,lon", or None: the ranges the lookups use."""
    try:
        lat, lon = [float(v) for v in text.split(",")]
    except ValueError:
        return None
    return [lat, lon] if -90 <= lat <= 90 and -180 <= lon <= 180 else None


@app.get("/")
def front():
    return RedirectResponse("/radar")


@app.get("/radar", response_class=HTMLResponse)
def page(request: Request):
    home = where(request.headers.get("x-radar-home", "")) or where(HOME) or [51.5, -0.12]
    return HTMLResponse(pages.get_template("radar.html").render(home=home, back=BACK, admin=request.headers.get("x-radar-admin") == "1", second=bool(radar.EAR_KEY), v=V), headers={"Cache-Control": "no-store"})


@app.get("/radar/static/{name}")
def static(name: str):
    if name not in OWN:
        raise HTTPException(404)
    return Response(OWN[name], media_type=KIND[name.rsplit(".", 1)[1]], headers={"Cache-Control": "private, max-age=31536000, immutable"})


@app.get("/radar/planes")
def planes(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180), nm: float = Query(100, gt=0), on: str = "", only: str = Query("", pattern="^[a-z,]{0,60}$")):
    def make():
        got = radar.planes(lat, lon, nm)
        if only:   # these kinds wherever they are, and everything where the map is: the page picks from it
            far = [p for role in ("police", "ambulance", "rescue", "fire", "military") if role in only.split(",") for p in radar.everywhere(role, (lat, lon))]
            got = {**got, "planes": list({p[0]: p for p in far + got["planes"]}.values()), "reach": 9999}
        return {**got, "now": time.time(), **({"cockpit": radar.cockpit(on)} if on else {})}
    return answer(make)


@app.get("/radar/aloft")
def aloft():
    return answer(lambda: {**radar.aloft(), "now": time.time()})


@app.get("/radar/services")
def services(lat: float | None = Query(None, ge=-90, le=90), lon: float | None = Query(None, ge=-180, le=180)):
    return answer(radar.out_now if lat is None or lon is None else lambda: radar.out_near((lat, lon)))


@app.get("/radar/military")
def military():
    return answer(lambda: {"planes": radar.world(), "fleet": radar.warships()})


@app.get("/radar/warships")
def warships(request: Request):   # a thousand ships that hardly change: sent once, then "the same"
    return report(request, radar.warships())


@app.get("/radar/plane/{hex_}")
def plane(hex_: str = Path(pattern=r"^[0-9a-f]{6}$"), cs: str = "", lat: float | None = Query(None, ge=-90, le=90), lon: float | None = Query(None, ge=-180, le=180)):
    return answer(lambda: radar.plane(hex_, cs.strip().upper(), None if lat is None or lon is None else (lat, lon)))


@app.get("/radar/shot/{id_}")
def shot(id_: str = Path(pattern=r"^(\d{9}|[0-9a-f]{6})$"), type: str = Query("", pattern=r"^[A-Z0-9]{0,4}$")):   # one nobody has tapped before: the card does not wait for it
    return answer(lambda: (radar.ship_shot(id_) if len(id_) == 9 else radar.plane_shot(id_, type)) or {})


@app.get("/radar/photo/{key}")
def photo(key: str = Path(pattern=r"^(\d{9}|[0-9a-f]{6}|type-[a-z0-9-]{1,80})$")):
    try:
        data, days = radar.photo(key)
    except OSError:
        data = None
    if not data or data[:2] != b"\xff\xd8":
        raise HTTPException(404)
    return Response(data, media_type="image/jpeg", headers={"Cache-Control": f"private, max-age={days * 86400}"})


def box(s: float, w: float, n: float, e: float):
    """A map box the page can search: south of north, west of east, and inside the world."""
    if not (-90 <= s < n <= 90 and -180 <= w < e <= 180):
        raise HTTPException(400, "That is not a box on the map.")


@app.get("/radar/ships")
def ships(request: Request, s: float, w: float, n: float, e: float):
    box(s, w, n, e)
    try:
        return report(request, radar.boats(s, w, n, e))
    except OSError:
        raise HTTPException(502, "The boat feed did not answer. It is asked again in a minute.")


@app.get("/radar/race")
def race(request: Request):
    try:
        return report(request, radar.race() or {"boats": []})
    except OSError:
        raise HTTPException(502, "The boat feed did not answer. It is asked again in a minute.")


@app.get("/radar/airports")
def airports(s: float, w: float, n: float, e: float, size: int = Query(3, ge=1, le=3)):
    box(s, w, n, e)
    return JSONResponse(radar.airports(s, w, n, e, size), headers={"Cache-Control": "private, max-age=86400"})


@app.get("/radar/ship/{mmsi}")
def ship(mmsi: str = Path(pattern=r"^\d{9}$"), days: int = Query(1, ge=1, le=30)):
    return answer(lambda: radar.ship(mmsi, days))


@app.get("/radar/north")
def north(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180)):
    return answer(lambda: {"east": radar.north(lat, lon)})


@app.get("/radar/sea")
def sea(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180)):
    return answer(lambda: radar.sea(lat, lon))


@app.get("/radar/airport/{icao}")
def airport(icao: str = Path(pattern=r"^[A-Z0-9-]{2,8}$")):
    return answer(lambda: radar.airport(icao))


@app.get("/radar/airport/{icao}/weather")
def weather(icao: str = Path(pattern=r"^[A-Z0-9-]{2,8}$")):
    return answer(lambda: radar.weather(icao))


@app.get("/radar/airport/{icao}/around")
def around(icao: str = Path(pattern=r"^[A-Z0-9-]{2,8}$")):
    return answer(lambda: radar.around(icao))


@app.get("/radar/atc")
def atc():
    return answer(radar.towers)


@app.get("/radar/tile/{layer}/{z}/{x}/{y}")
def tile(layer: str, z: int, x: int, y: int):
    try:
        return Response(radar.tile(layer, z, x, y), media_type="image/png" if layer in ("osm", "names") else "image/jpeg", headers={"Cache-Control": "private, max-age=2592000"})
    except ValueError:
        raise HTTPException(404)
    except OSError:
        raise HTTPException(502, "Map tile unavailable")


@app.get("/radar/rain/{z}/{x}/{y}")
def rain(z: int, x: int, y: int):
    try:
        return Response(radar.rain(z, x, y), media_type="image/png", headers={"Cache-Control": "private, max-age=300"})
    except (OSError, ValueError, KeyError, IndexError):
        raise HTTPException(404)


@app.get("/radar/flight/{number}")
def flight(number: str = Path(pattern=r"^[A-Z0-9]{2}\d{1,4}$")):
    return answer(lambda: {"board": radar.timetable(number, next((r for r in map(radar.standing, radar.calls(number)) if r), None) or radar.route(number))})


@app.get("/radar/find")
def find(q: str = "", lat: float = Query(51.5, ge=-90, le=90), lon: float = Query(-0.12, ge=-180, le=180)):
    return answer(lambda: radar.find(q, (lat, lon)))


# ── Tell me when: for whoever the proxy says is the admin, since it is the proxy that has a way to a phone ──
def admin(request):
    if request.headers.get("x-radar-admin") != "1":
        raise HTTPException(403, "Only the admin's phone can be told.")


class Watch(BaseModel):
    what: str
    id: str
    name: str = ""


@app.get("/radar/watches")
def watches(request: Request):
    admin(request)
    return JSONResponse(radar.watches(), headers={"Cache-Control": "no-store"})


@app.post("/radar/watches")
def watch(w: Watch, request: Request):
    admin(request)
    try:
        radar.watch(w.what, w.id, w.name)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return radar.watches()


@app.delete("/radar/watches/{id_}")
def unwatch(id_: str, request: Request):
    admin(request)
    radar.unwatch(id_)
    return radar.watches()


class Overhead(BaseModel):
    kinds: list[str] = Field(max_length=8)
    lat: float
    lon: float


@app.get("/radar/overhead")
def overhead(request: Request):
    admin(request)
    return JSONResponse(radar.overhead(), headers={"Cache-Control": "no-store"})


@app.post("/radar/overhead")
def set_overhead(o: Overhead, request: Request):
    admin(request)
    try:
        return radar.set_overhead(o.kinds, o.lat, o.lon)
    except ValueError as e:
        raise HTTPException(400, str(e))


class Mine(BaseModel):
    number: str = Field(max_length=12)
    date: str = Field(max_length=10)
    arrives: bool = False


@app.get("/radar/flights")
def flights(request: Request):
    admin(request)
    return JSONResponse(radar.watches(radar.MINE), headers={"Cache-Control": "no-store"})


@app.post("/radar/flights")
def fly(f: Mine, request: Request):
    admin(request)
    try:
        radar.fly(f.number, f.date, f.arrives)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return radar.watches(radar.MINE)


class Which(BaseModel):
    id: str = Field(max_length=24)
    hex: str = Field(pattern=r"^[0-9a-f]{6}$")


@app.post("/radar/flights/plane")
def this_one(w: Which, request: Request):
    admin(request)
    def make():
        try:
            radar.this_one(w.id, w.hex)
        except ValueError as e:
            raise HTTPException(400, str(e))
        return radar.watches(radar.MINE)
    return answer(make)


@app.delete("/radar/flights/{id_}")
def unfly(id_: str, request: Request):
    admin(request)
    radar.unfly(id_)
    return radar.watches(radar.MINE)


# ── For the proxy and a health check alone: a proxy should let nobody ask for a name that begins with _ ──
@app.get("/radar/_due")
def due():
    """What has happened to what is being watched: [[title, words]]. Ask once a minute and pass them to a phone; each is said once."""
    radar.race_watch()
    return [[str(t)[:120], str(m)[:500]] for t, m in radar.check_watches() + radar.check_flights() + radar.check_overhead()]


@app.get("/radar/_health")
def health():
    return {"ok": bool(radar.book("SELECT 1 FROM airports LIMIT 1"))}
