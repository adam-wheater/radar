# Radar

Live planes and boats on one map, on your own server, in your browser. No accounts, no keys, nothing to pay.

![Planes over Pennsylvania, with a flight coming down picked](docs/desktop.jpg)

- **Planes**: where each is now, the whole flight with its route, height, speed, what the autopilot is set to, who runs it, when it was built, and a photo.
- **The whole world**: zoom right out and every plane in the air is there, with the night side of the Earth in shadow.
- **Ride along**: sit behind a plane over the real ground it is crossing, with its bank and climb, the sky of that place and hour, and the planes round it at their heights. Or look out from the cockpit, true to size, tilting as it banks.
- **Tell me when it flies over**: military, police, rescue, the giants or an emergency within 15 miles of a place you pick.
- **Emergencies**: anything in the world sending 7700, at the top of Who's out.
- **Play it back**: drag along a flight's height, or a voyage's speed, and see where it was at that moment.
- **Search as you type**, a link that opens on what was picked, and keys on a computer: `/` search, `F` follow, `R` ride along, `Esc` close.
- **Standouts**: the highest, fastest, slowest, and the hardest climb and descent on the map now.
- **Boats**: speed, where she is bound, her voyage over a day, a week or a month, the sea and wind where she is, and a photo.
- **Who's out**: police, air ambulance, coastguard and military aircraft, near you or the world over, and the world's warships.
- **Airports**: weather, runways, radio frequencies, who is coming in and who is climbing out.
- **My flights**: add a flight number and a day, and be told when its time changes, when it is in the air and when it lands. The page behind a proxy that says who you are, see below.
- **Look up**: hold your phone to the sky and see which plane is which, with the camera behind it if you like, and boats along the horizon.
- **Filters** that combine, rain over the map, satellite pictures, and the tower's radio where an airport streams it.
- Made for a phone first: the map is the whole screen and everything lies over it.

![On a phone: a flight picked, the same flight followed, and riding along behind it](docs/phone.jpg)

## Install

You need Linux, Python 3.12 or later, and about 200 MB of disk. It should run on a Mac too, but has not been tried on one.

```sh
git clone https://github.com/adam-wheater/radar.git
cd radar
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

export RADAR_DATA=$PWD/data
export RADAR_CONTACT=you@example.com     # see below
mkdir -p "$RADAR_DATA"

.venv/bin/python radar-data              # airports, ports, aircraft and ships: a few minutes, once
.venv/bin/uvicorn app:app --host 127.0.0.1 --port 18200
```

Open <http://127.0.0.1:18200>. Run `radar-data` again once a month to keep its lists fresh. If a download comes back short it leaves the old lists alone.

To see it without the internet, on a small made-up world: `.venv/bin/python tests/serve.py`, then <http://127.0.0.1:18230/radar>.

### Settings

All of them are environment variables, and all but the first can be left alone.

| Name | What it is | If you leave it |
|---|---|---|
| `RADAR_CONTACT` | An email address or web page where you can be reached. Open Waters, planespotters and Wikimedia ask every program for one. It is sent to those three and nobody else | Wikimedia allows 10 questions a minute, not 200. planespotters refuses, so fewer photos. Open Waters will refuse from 1 February 2027, so no boats |
| `RADAR_PELYR_KEY` | A key of your own for [Pelyr](https://pelyr.com/), a second boat feed. It is free for what earns no money, with an account. It goes to api.pelyr.com only, never to the page | Boats come from Open Waters alone |
| `RADAR_DATA` | The one folder it writes to | `/var/lib/radar` |
| `RADAR_HOME` | Where the map opens the first time, `lat,lon` | London |
| `RADAR_BACK` | Where a back button should go | No button |
| `RADAR_LOOK` | A folder whose `static/` has Leaflet and `ui.js`, to serve as `/static` in place of `look/` | `look/` |

### On a server

**Radar signs nobody in.** Keep it on `127.0.0.1` and put it behind something that does: your own site, or nginx, Caddy or Traefik with a password. If it is open to the world, strangers spend your share of the feeds.

`deploy/radar.service` runs it under its own user, able to write to one folder and see nothing else:

```sh
sudo useradd --system --home-dir /var/lib/radar --shell /usr/sbin/nologin radar
sudo install -d -o radar -g radar /var/lib/radar
sudo mkdir -p /opt/radar
sudo git clone https://github.com/adam-wheater/radar.git /opt/radar/live
sudo python3 -m venv /opt/radar/venv
sudo /opt/radar/venv/bin/pip install -r /opt/radar/live/requirements.txt
sudo cp /opt/radar/live/deploy/radar.service /etc/systemd/system/
sudo systemctl edit radar      # add: [Service] and Environment=RADAR_CONTACT=you@example.com
sudo -u radar RADAR_DATA=/var/lib/radar /opt/radar/venv/bin/python /opt/radar/live/radar-data
sudo systemctl enable --now radar
```

Your proxy sends `/`, `/radar` and `/static` to `127.0.0.1:18200`. It can add two headers of its own, and **must drop them if a visitor sends them**:

- `x-radar-admin: 1` marks the one person who can keep a list of flights, and ask to be told when a plane lands or a boat sets off. Radar has no way to reach a phone, so your side asks `GET /radar/_due` once a minute and passes on what it says. Let nobody outside ask for `/radar/_...`.
- `x-radar-home: lat,lon` says where the map opens for this person.

Look up needs https, since phones only give their position and motion to such a page. If your proxy sends a `Permissions-Policy` header, it has to allow `geolocation=(self)` and, for the camera, `camera=(self)`. The picture from the camera never leaves the phone.

## How it works

```
browser ──> app.py ──> radar.py ──> the feeds
   ^           │           │
 radar.js      │           └── radar.db   airports, ports, aircraft, ships (made by radar-data)
 (canvas over  │           └── photos/    each fetched once and kept
  Leaflet)     └── says who may see what is watched, and little else
```

- **The page asks only this server**, never a feed. While it is open and in view it asks for planes every 5 seconds and boats every 20. Close it and nothing is asked of anybody.
- **One answer serves everybody** looking at the same place, for a few seconds. If a feed fails or says to slow down it is left alone for a while, another is asked, and the last picture stays up.
- **Between answers each plane is moved on** along its heading, so the map does not jump. Everything is painted on one canvas, so hundreds of them move smoothly on a phone.
- **A flight's route is checked before it is shown.** Flight numbers are reused, and a list once put a plane over Wales on its way from Charlotte to Atlanta. If the plane could not be on that route, the route is dropped.
- **A flight that hides its number is still found.** Many airlines have a flight call itself letters that change by the day. Radar then looks for that airline's planes going that way which were seen to take off from the right airport, and asks which is yours. It never picks for you.
- **A flight of yours that no receiver can hear stays on the map.** Over an ocean it is put where it should be by now, along the shortest way at the speed it was going, and the card says so and since when. It goes back to the real thing as soon as it is heard.
- **Warships are asked for by country and by number**, because half of them send no name. Navies switch their transmitters off in harbour, so one last heard lying still stays on the map for a month, faded, with how long ago that was.
- **A photo is of the thing itself or it says it is not.** Registrations and ship names are reused, so a match on the name alone is not enough. If there is none of this plane, it shows one of its type and says so.

| File | What it does |
|---|---|
| `radar.py` | Asks the feeds, keeps to their rules, works everything out |
| `app.py` | The web server: one short function for each address |
| `static/`, `templates/radar.html` | The page, its look and its font |
| `radar-data` | Builds the monthly lists |
| `look/` | Leaflet, and the page's small shared behaviour in `ui.js` |
| `tests/` | The checks, and the small made-up world they run on |

The reasons behind these choices are in [`docs/DESIGN.md`](docs/DESIGN.md).

## Where it comes from

None of these needs a key, but for the one that says so. Each has rules, and Radar keeps to them. Please leave the limits in the code as they are.

| What | Who | Kept to |
|---|---|---|
| Planes | [adsb.fi](https://adsb.fi/), then [adsb.lol](https://www.adsb.lol/) | One question a second |
| Flown paths | [OpenSky Network](https://opensky-network.org/) | Only for the plane you pick, about 100 a day |
| The whole sky at once | [OpenSky Network](https://opensky-network.org/) | Only while a map is zoomed right out, every five minutes, 90 a day |
| The night map and satellite pictures | [Esri](https://www.esri.com/) | Kept 30 days by the browser |
| Routes and owners | [adsbdb](https://www.adsbdb.com/), [standing data](https://github.com/vradarserver/standing-data), [hexdb.io](https://hexdb.io/) | Kept for a day |
| Flights in the days ahead, and codeshares | [Sydney Airport](https://www.sydneyairport.com.au/)'s board | Flights to and from Sydney, about a week. Today's kept ten minutes, the rest three hours |
| Boats | [Open Waters AIS](https://openwaters.io/ais/) | 20 area questions a minute, personal use |
| More boats, if you have a key | [Pelyr](https://pelyr.com/) | 2 questions a minute, nothing commercial, its name on the map, its data not passed on |
| Photos | [Wikimedia Commons](https://commons.wikimedia.org/), [planespotters.net](https://www.planespotters.net/) | Credited. Wikimedia's are kept, planespotters' for no more than a day |
| Weather and sea | [Aviation Weather Center](https://aviationweather.gov/), [Open-Meteo](https://open-meteo.com/), [RainViewer](https://www.rainviewer.com/) | Kept from 5 minutes to an hour |
| Which way north is | [World Magnetic Model 2025](https://www.ncei.noaa.gov/products/world-magnetic-model), in `wmm.cof` | Good to the end of 2029 |
| Lists | [OurAirports](https://ourairports.com/data/), [UN/LOCODE](https://unece.org/trade/uncefact/unlocode), [GeoNames](https://www.geonames.org/), [OpenSky](https://opensky-network.org/), [tar1090-db](https://github.com/wiedehopf/tar1090-db), [plane-alert-db](https://github.com/sdr-enthusiasts/plane-alert-db), [Wikidata](https://www.wikidata.org/) | Once a month |
| Map | [OpenStreetMap](https://www.openstreetmap.org/copyright), Esri World Imagery | Kept by your browser for 30 days |

**It is not for navigation or safety.** It shows what volunteers' receivers happen to hear. Anything can be missing, late or wrong, and military and police aircraft can switch their transmitters off.

**Listening to air traffic control is not legal everywhere.** In the UK it is an offence under the Wireless Telegraphy Act 2006, so Radar offers only towers in the United States, streamed on YouTube by others. Check your own law first.

## Working on it

```sh
npm test          # the feeds and the rules, and what the page and server are allowed to do
```

`npm run prove` films every feature in `prowl.features.cjs` on a phone and a desktop. It needs a browser runner that is not public yet. `CONTRIBUTING.md` has the few rules for a change.

Found a security problem? Please report it privately from the repository's Security tab, not in an issue.

## Licence

[MIT](LICENSE). What others wrote in `look/` keeps its own licence, listed in [`look/static/LICENCES.md`](look/static/LICENCES.md). The font, Barlow, is under the SIL Open Font License, in [`static/OFL-barlow.txt`](static/OFL-barlow.txt). The data belongs to the people in the table above and comes under their terms.
