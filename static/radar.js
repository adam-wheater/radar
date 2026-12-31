// Radar: planes and boats on one map. Planes are asked for every 5 s and boats every 20 s, only while the page is in view;
// between answers a plane is moved along its heading at its speed. All of them are drawn on one canvas: a thousand
// elements would crawl on a phone. Names come from strangers' transmitters, so they are only ever set as text.
(function () {
  'use strict';
  var PHONE = window.matchMedia('(max-width: 40rem)');
  var $ = function (id) { return document.getElementById(id); };
  var HOME = document.body.dataset.home.split(',').map(Number), ADMIN = !!document.body.dataset.admin, NM = 1.15078;
  var kept = {}; try { kept = JSON.parse(localStorage.getItem('radar') || '{}'); } catch (e) {}
  function keep(o) { Object.assign(kept, o); try { localStorage.setItem('radar', JSON.stringify(kept)); } catch (e) {} }
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function add(e) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) e.appendChild(arguments[i]); return e; }
  function button(label, fn, cls) { var b = h('button', cls || 'btn', label); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function out(href, text) { var a = h('a', '', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; }
  function num(n) { return Number(n).toLocaleString('en-GB'); }
  function mi(nm) { return num(Math.round(nm * NM)) + ' miles'; }
  function clock(t) { return new Date(t * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function day(t) { return new Date(t * 1000).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function span(s) { var m = Math.round(s / 60), d = Math.floor(m / 1440), hr = Math.floor(m / 60) % 24; return d ? d + (d === 1 ? ' day ' : ' days ') + hr + ' h' : hr ? hr + ' h ' + m % 60 + ' min' : m + ' min'; }
  var POINTS = ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'];
  function way(d) { return d == null ? '' : POINTS[Math.round(d / 45) % 8]; }
  // a plane: [0 hex, 1 callsign, 2 reg, 3 type, 4 lat, 5 lon, 6 feet, 7 knots, 8 heading, 9 climb, 10 squawk, 11 size, 12 marks, 13 age, 14 role]
  //   one from the picture of the whole sky, minutes old, has [15] as well: when that was
  // a boat:  [0 mmsi, 1 name, 2 kind, 3 lat, 4 lon, 5 knots, 6 course, 7 status, 8 to, 9 metres, 10 heard, 11 role]
  // a role: police, ambulance, rescue, fire, military, state, or nothing. One that has a role is drawn on a disc of its colour.
  var ROLE = { police: ['#2563eb', 'Police'], ambulance: ['#15803d', 'Air ambulance'], rescue: ['#dc2626', 'Coastguard'], fire: ['#c2410c', 'Fire'], military: ['#5b6b2f', 'Military'], state: ['#6d28d9', 'State'] };
  // an airport: [0 icao, 1 iata, 2 name, 3 lat, 4 lon, 5 size]
  var planes = [], ships = [], fields = [], at = 0, chosen = null, follow = false, me = null, watched = [];
  var show = { planes: kept.planes !== false, ships: kept.ships !== false }, only = { planes: [].concat(kept.onlyPlanes || []), ships: [].concat(kept.onlyShips || []) }, hide = { ground: !!kept.hideGround, still: !!kept.hideStill };

  // ---------- the map ----------
  var dim = true;   // a dark map: a path over it glows rather than having a dark edge
  var map = L.map('map', { zoomControl: false, minZoom: 1, maxZoom: 16, worldCopyJump: true });
  L.control.zoom({ position: 'bottomright' }).addTo(map); map.attributionControl.setPrefix(false);   // the credits are for the data; Leaflet's is under More
  var osm = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  var gray = { maxZoom: 16, attribution: 'Map: Esri, HERE, Garmin, ' + osm };
  var layers = { Night: L.layerGroup([L.tileLayer('/radar/tile/dark/{z}/{x}/{y}', Object.assign({ className: 'rd-dark' }, gray)), L.tileLayer('/radar/tile/names/{z}/{x}/{y}', Object.assign({ className: 'rd-names' }, gray))]), Roads: L.tileLayer('/radar/tile/osm/{z}/{x}/{y}', { maxZoom: 16, minNativeZoom: 3, attribution: osm }), Day: L.tileLayer('/radar/tile/osm/{z}/{x}/{y}', { maxZoom: 16, minNativeZoom: 3, attribution: osm }), Satellite: L.tileLayer('/radar/tile/sat/{z}/{x}/{y}', { maxZoom: 16, minNativeZoom: 3, attribution: 'Imagery &copy; Esri' }) };
  function night(n) { $('map').classList.toggle('night', n === 'Roads'); dim = n !== 'Day'; }
  var first = layers[kept.layer] ? kept.layer : 'Night'; layers[first].addTo(map); night(first);
  L.control.layers(layers, null, { position: 'bottomright' }).addTo(map);
  map.on('baselayerchange', function (e) { night(e.name); keep({ layer: e.name }); });
  // Pelyr asks for its name wherever its boats are seen.
  if (document.body.dataset.second) map.attributionControl.addAttribution('AIS data from <a href="https://pelyr.com/">Pelyr (pelyr.com)</a>, Pelyr Data Licence 2.0');
  // Rain lies over the map in its own pane, so turning the map to night does not turn the rain's colours.
  map.createPane('rain').style.zIndex = 350; map.getPane('rain').style.pointerEvents = 'none';
  var rain = null;
  function wet(on) { $('t-rain').setAttribute('aria-pressed', String(on)); keep({ rain: on }); if (rain) { map.removeLayer(rain); rain = null; } if (on) rain = L.tileLayer('/radar/rain/{z}/{x}/{y}?t=' + Math.floor(Date.now() / 6e5), { pane: 'rain', opacity: 0.6, maxNativeZoom: 7, maxZoom: 16, attribution: 'Rain: RainViewer' }).addTo(map); }
  $('t-rain').addEventListener('click', function () { wet(!rain); });
  setInterval(function () { if (rain && !document.hidden) wet(true); }, 6e5);
  map.setView(kept.view ? kept.view.slice(0, 2) : HOME, kept.view ? kept.view[2] : 8);
  if (kept.rain) wet(true);
  function world() { return map.getZoom() < 6; }   // so far out that the whole sky is shown
  function saveView() { if (gliding) return; var c = map.getCenter().wrap(); keep({ view: [+c.lat.toFixed(3), +c.lng.toFixed(3), map.getZoom()] }); }
  var gliding = false; map.on('moveend', saveView);   // gliding: the map is being moved a pixel at a time under a followed plane

  // ---------- which ones ----------
  var LINER = /^[A-Z]{3}\d/, KINDS = {
    planes: { Airliners: function (p) { return LINER.test(p[1]) && p[11] !== 1 && !(p[12] & 3); }, 'Small planes': function (p) { return p[11] > 0 && p[11] < 3 && !LINER.test(p[1]) && !(p[12] & 3); }, Helicopters: function (p) { return p[12] & 2; }, Police: function (p) { return p[14] === 'police'; }, 'Air ambulance': function (p) { return p[14] === 'ambulance'; }, Coastguard: function (p) { return p[14] === 'rescue'; }, 'Military, worldwide': function (p) { return p[14] === 'military' || p[12] & 1; }, 'In trouble': function (p) { return p[12] & 4; } },
    ships: { Cargo: function (s) { return s[2] === 'Cargo'; }, Tankers: function (s) { return s[2] === 'Tanker'; }, Passenger: function (s) { return /Passenger|ferry/i.test(s[2]); }, Fishing: function (s) { return s[2] === 'Fishing'; }, 'Yachts and small boats': function (s) { return /Sailing|Pleasure/.test(s[2]); }, Lifeboats: function (s) { return s[11] === 'rescue'; }, 'Police and patrol': function (s) { return s[11] === 'police'; }, 'Warships, worldwide': function (s) { return s[11] === 'military'; } } };
  // These are asked for wherever they are, not only where the map is, and the map goes out to show them.
  var FAR = { Police: 'police', 'Air ambulance': 'ambulance', Coastguard: 'rescue', 'Military, worldwide': 'military' }, wide = {};
  // Any number of kinds at once: a plane or boat is shown if it is one of them. None chosen is all of them.
  function set(k, names, out) {
    only[k] = names.filter(function (n) { return KINDS[k][n]; }); keep({ onlyPlanes: only.planes, onlyShips: only.ships }); if (!show[k]) $('t-' + k).click(); marks(); count(); draw();
    if (out) { wide[k] = true; pick(); } if (k === 'planes') { busy.planes = false; askPlanes(); } else { busy.ships = false; askShips(); }
  }
  function flip(k, name) { var on = only[k].indexOf(name) >= 0, far = FAR[name] || /worldwide/.test(name); set(k, on ? only[k].filter(function (n) { return n !== name; }) : only[k].concat(name)); if (!on && far) wide[k] = true; }
  // Out to where they are, once the sheet is out of the way: to every kind just chosen that is asked for wherever it is.
  var gone = {};
  function goOut() {
    if ($('filter').open) return; ['planes', 'ships'].forEach(function (k) { if (wide[k] && fetched[k] === only[k].join()) { delete wide[k]; gone[k] = true; } }); if (!gone.planes && !gone.ships) return;
    var pts = []; if (gone.planes) seen('planes').forEach(function (p) { if (only.planes.some(function (n) { return FAR[n] && KINDS.planes[n](p); })) pts.push([p[4], p[5]]); }); if (gone.ships) seen('ships').forEach(function (s) { if (s[11] === 'military') pts.push([s[3], s[4]]); });
    if (!wide.planes && !wide.ships) gone = {}; if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [40, 90], maxZoom: 9 });
  }
  var fetched = {};   // the kinds the last answer was for
  ['planes', 'ships'].forEach(function (k) {
    only[k] = only[k].filter(function (n) { return KINDS[k][n]; }); var host = document.querySelector('#f-' + k + ' .rd-chips');
    Object.keys(KINDS[k]).forEach(function (name) { var b = button(name, function () { flip(k, name); }, 'rd-chip'); b.dataset.k = k; b.dataset.n = name; host.appendChild(b); });
  });
  [['ground', 'Planes on the ground', 'hideGround'], ['still', 'Boats that are not moving', 'hideStill']].forEach(function (x) { var b = button(x[1], function () { hide[x[0]] = !hide[x[0]]; var o = {}; o[x[2]] = hide[x[0]]; keep(o); marks(); count(); draw(); }, 'rd-chip'); b.dataset.hide = x[0]; document.querySelector('#f-hide .rd-chips').appendChild(b); });
  $('f-clear').addEventListener('click', function () { hide = { ground: false, still: false }; keep({ hideGround: false, hideStill: false }); wide = {}; set('planes', []); set('ships', []); });
  $('f-done').addEventListener('click', function () { $('filter').close(); });
  $('filter').addEventListener('close', goOut);
  function marks() {
    document.querySelectorAll('.rd-filter .rd-chip').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.hide ? hide[b.dataset.hide] : only[b.dataset.k].indexOf(b.dataset.n) >= 0)); });
    var on = only.planes.concat(only.ships).map(function (x) { return x.replace(', worldwide', '').toLowerCase(); }), n = on.length + hide.ground + hide.still;
    $('b-filter').textContent = !n ? 'Filter' : on.length && n < 3 && n === on.length ? 'Only ' + on.join(' and ') : n === 1 ? '1 filter' : n + ' filters'; $('b-filter').setAttribute('aria-pressed', String(!!n)); $('f-clear').hidden = !n;
  }
  function seen(k) {
    if (!show[k]) return []; if (k === 'ships' && racing) return racers(); var fs = only[k].map(function (n) { return KINDS[k][n]; });
    return (k === 'planes' ? planes : ships).filter(function (x) { return chosen && chosen.id === x[0] || (!fs.length || fs.some(function (f) { return f(x); })) && !(k === 'planes' ? hide.ground && x[12] & 8 : hide.still && !(x[5] > 0.5)); });
  }
  $('b-filter').addEventListener('click', function () { $('filter').showModal(); }); marks();

  // ---------- where things are now ----------
  // A new answer never lands quite where the plane had been carried to. The difference is let out over a second and a half, so it glides and does not jump.
  var slips = {};
  function slip(p) { var e = slips[p[0]], k = e ? 1 - (Date.now() - e[3]) / 1500 : 0; return k > 0 ? [e[0], e[1], e[2]].map(function (v) { return v * k * k * (3 - 2 * k); }) : null; }
  function dead(p, since) { var q = carried(p, since), e = !since && slip(p); return e ? [q[0] + e[0], q[1] + e[1]] : q; }
  function nose(p) { var e = p[8] != null && slip(p); return e ? p[8] + e[2] : p[8]; }
  // One of my flights that no receiver can hear, over an ocean say: p[16] is where and when it was last heard and where it is going, and it is put where it should be by now.
  function reckon(p) {
    var g = p[16], way2 = g.way, i = Math.min(0.98, Math.max(0, (Date.now() / 1000 - g.seen) / g.takes)) * (way2.length - 1), n = Math.min(way2.length - 2, Math.floor(i)), a = way2[n], b = way2[n + 1], k = i - n;
    p[8] = (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI + 360) % 360; p[4] = a[0] + (b[0] - a[0]) * k; p[5] = a[1] + (b[1] - a[1]) * k; return [p[4], p[5]];
  }
  function carried(p, since) {   // from its last fix, for up to a minute. `since`: when that was, if not the map's own last answer
    if (p[16]) return reckon(p);
    var s = Math.min(p[15] ? 1500 : 60, (Date.now() - (since || p[15] || at)) / 1000 + p[13]); if (!p[7] || p[8] == null || p[12] & 8) return [p[4], p[5]];
    var d = p[7] * s / 3600 / 60, a = p[8] * Math.PI / 180; return [p[4] + d * Math.cos(a), p[5] + d * Math.sin(a) / Math.cos(p[4] * Math.PI / 180)];
  }
  function miles(a, b) { return map.distance(a, b) / 1609.344; }
  // Height is a colour, as the sky's is at dusk: orange at the ground, through pink and violet, to ice blue. Every 2,000 ft has its own.
  var DUSK = [[0, 255, 138, 61], [10000, 255, 104, 138], [25000, 184, 146, 255], [40000, 143, 233, 255]], bands = [];
  for (var ft2 = 0; ft2 <= 40000; ft2 += 2000) { var hi = DUSK.filter(function (d) { return d[0] >= ft2; })[0], lo = DUSK[Math.max(0, DUSK.indexOf(hi) - 1)], part2 = hi === lo ? 0 : (ft2 - lo[0]) / (hi[0] - lo[0]); bands.push('rgb(' + [1, 2, 3].map(function (i) { return Math.round(lo[i] + (hi[i] - lo[i]) * part2); }).join() + ')'); }
  function band(ft) { return bands[Math.max(0, Math.min(20, Math.round((ft || 0) / 2000)))]; }
  function tint(p) { return p[12] & 8 ? '#9aa7ba' : band(p[6]); }
  function arc(a, b) {   // the shortest way over the ground from one place to another, as points
    var r = Math.PI / 180, f = function (p) { var c = Math.cos(p[0] * r); return [c * Math.cos(p[1] * r), c * Math.sin(p[1] * r), Math.sin(p[0] * r)]; }, u = f(a), v = f(b), w = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))), pts = [], last = a[1];
    if (w < 1e-6) return [a, b];
    for (var i = 0; i <= 48; i++) { var s = Math.sin((1 - i / 48) * w) / Math.sin(w), t = Math.sin(i / 48 * w) / Math.sin(w), q = [0, 1, 2].map(function (k) { return s * u[k] + t * v[k]; }), lon = Math.atan2(q[1], q[0]) / r; while (lon - last > 180) lon -= 360; while (last - lon > 180) lon += 360; last = lon; pts.push([Math.atan2(q[2], Math.hypot(q[0], q[1])) / r, lon]); }
    return pts;
  }

  // ---------- the canvas ----------
  var PLANE = new Path2D('M0-11C1.3-11 1.8-9 1.8-7V-3L11 3V5L1.8 2.4V7.2L4.4 9.2V10.8L0 9.6-4.4 10.8V9.2L-1.8 7.2V2.4L-11 5V3L-1.8-3V-7C-1.8-9-1.3-11 0-11Z');
  var COPTER = new Path2D('M-1-9H1V-4.6A4 4 0 0 1 1.2 3V8H3V9.6H-3V8H-1.2V3A4 4 0 0 1-1-4.6ZM-10-1.8 10-.2V.8L-10-.8Z');
  var BOAT = new Path2D('M0-9C2.6-5.6 3.6-2.6 3.6 1V8H-3.6V1C-3.6-2.6-2.6-5.6 0-9Z');
  var LIGHT = new Path2D('M0-9.5C1-9.5 1.5-8.6 1.5-7.4V-4.4H11V-1.4L1.5-.4 .9 5.6H4V7.8L0 8.6-4 7.8V5.6H-.9L-1.5-.4-11-1.4V-4.4H-1.5V-7.4C-1.5-8.6-1-9.5 0-9.5Z');
  var HEAVY = new Path2D('M0-12C1.5-12 2.1-10 2.1-8V-3.8L5-2V-4H6.6V-1L8.6 .3V-1.4H10V1.2L12 2.5V4.8L2.1 2V7.4L5.2 9.8V11.4L0 10.2-5.2 11.4V9.8L-2.1 7.4V2L-12 4.8V2.5L-10 1.2V-1.4H-8.6V.3L-6.6-1V-4H-5V-2L-2.1-3.8V-8C-2.1-10-1.5-12 0-12Z');
  var FIGHTER = new Path2D('M0-12 1.5-6 2-2 8.5 5V7L2.6 6.4 3.6 10H1L0 8.8-1 10H-3.6L-2.6 6.4-8.5 7V5L-2-2-1.5-6Z');
  var YACHT = new Path2D('M0-9.5C2.4-5.6 3-2 2.4 7.5H-2.4C-3-2-2.4-5.6 0-9.5ZM.4-4.6V5.6C5.4 4 5.4-.6 .4-4.6Z');
  function shape(p) { return p[12] & 2 ? COPTER : p[11] === 1 ? LIGHT : p[11] === 5 ? HEAVY : p[11] === 6 ? FIGHTER : PLANE; }
  function craft(s) { return /Sailing/.test(s[2]) ? YACHT : BOAT; }
  var pen = L.DomUtil.create('canvas', 'rd-canvas', map.getPanes().overlayPane), ctx = pen.getContext('2d'), origin, hidden = false;
  var line = null;   // what is known of where the picked one has been and is going: {path: [[lat, lon, feet or null]], ahead: [[lat, lon]], ends: [[lat, lon, code]], sea}
  pen.style.pointerEvents = 'none';
  function place() { var s = map.getSize(), r = Math.min(2, window.devicePixelRatio || 1), px = s.x * 1.4, py = s.y * 1.4; origin = map.containerPointToLayerPoint([-s.x * 0.2, -s.y * 0.2]); L.DomUtil.setPosition(pen, origin); if (pen.width !== Math.round(px * r) || pen.height !== Math.round(py * r)) { pen.width = Math.round(px * r); pen.height = Math.round(py * r); pen.style.width = px + 'px'; pen.style.height = py + 'px'; } ctx.setTransform(r, 0, 0, r, 0, 0); }
  map.on('zoomstart', function () { hidden = true; pen.style.visibility = gloom.style.visibility = 'hidden'; });
  map.on('zoomend moveend resize', function () { hidden = false; pen.style.visibility = gloom.style.visibility = ''; place(); draw(); });
  function xy(ll) { return map.latLngToLayerPoint(ll).subtract(origin); }
  function badge(ll, role, r, on) { var p = xy(ll); ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fillStyle = ROLE[role][0]; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.stroke(); if (on) lock(p.x, p.y); }
  function plainFirst(i) { var n = function (x) { return chosen && chosen.id === x[0] ? 2 : x[i] ? 1 : 0; }; return function (a, b) { return n(a) - n(b); }; }   // so one with a role is never under one without, and the one picked is over them all
  function mark(path, ll, turn, size, fill, on, high) {
    var p = xy(ll); if (p.x < -20 || p.y < -20 || p.x > pen.width || p.y > pen.height) return;
    ctx.save(); ctx.translate(p.x, p.y);
    if (on) lock(0, 0);
    if (high > 0) { ctx.save(); ctx.translate(high * 5, high * 9); ctx.rotate((turn || 0) * Math.PI / 180); ctx.scale(size * 0.94, size * 0.94); ctx.fillStyle = 'rgba(0,2,8,.42)'; ctx.fill(path); ctx.restore(); }   // its shadow, further off the higher it is
    ctx.rotate((turn || 0) * Math.PI / 180); ctx.scale(size, size); ctx.lineWidth = 1.6 / size; ctx.strokeStyle = 'rgba(8,14,26,.9)'; ctx.stroke(path); ctx.fillStyle = fill; ctx.fill(path); ctx.restore();
  }
  var SIGN = '#ffc61a';
  function lock(x, y) { ctx.beginPath(); [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (c) { ctx.moveTo(x + c[0] * 20, y + c[1] * 11); ctx.lineTo(x + c[0] * 20, y + c[1] * 20); ctx.lineTo(x + c[0] * 11, y + c[1] * 20); }); ctx.setLineDash([]); ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(8,10,14,.6)'; ctx.stroke(); ctx.lineWidth = 2.5; ctx.strokeStyle = SIGN; ctx.stroke(); }
  // An airport on the map is the sign at the end of its own taxiways: yellow on black, and the one picked the other way round.
  function label(p, text, on) { ctx.font = '700 14px "Barlow Condensed", system-ui, sans-serif'; var w = ctx.measureText(text).width + 11; ctx.fillStyle = on ? SIGN : '#0b0d11'; ctx.beginPath(); ctx.roundRect(p.x - w / 2, p.y - 9.5, w, 19, 3); ctx.fill(); if (!on) { ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,198,26,.75)'; ctx.stroke(); } ctx.fillStyle = on ? '#0b0d11' : SIGN; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, p.x, p.y + 0.5); }
  function strokes(pts, colour, width, dash) { if (pts.length < 2) return; ctx.beginPath(); pts.forEach(function (t, i) { var p = xy(t); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.setLineDash(dash || []); ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.lineJoin = 'round'; ctx.stroke(); ctx.setLineDash([]); }
  // Each plane's name beside it, and its height once there is room, where it covers nothing else. The same ones win every time, so none flickers.
  function names() {
    var all = seen('planes').filter(function (p) { return !(p[12] & 8) && (p[1] || p[2]); }), took = [], z = map.getZoom(), at1 = all.map(function (p) { var q = xy(dead(p)); took.push([q.x - 9, q.y - 9, q.x + 9, q.y + 9, p[0]]); return { p: p, x: q.x, y: q.y }; }).filter(function (o) { return o.x > 0 && o.y > 0 && o.x < pen.width && o.y < pen.height; }); if (at1.length > 90) return;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    at1.sort(function (a, b) { return (chosen && b.p[0] === chosen.id) - (chosen && a.p[0] === chosen.id) || (a.p[0] < b.p[0] ? -1 : 1); }).forEach(function (o) {
      var p = o.p, two = z >= 10 && p[6] != null, x = o.x + (chosen && chosen.id === p[0] ? 26 : 15), y = o.y; ctx.font = '700 13px "Barlow Condensed", system-ui, sans-serif'; var w = Math.max(ctx.measureText(p[1] || p[2]).width, two ? 42 : 0), b = [x - 2, y - (two ? 14 : 8), x + w + 2, y + (two ? 14 : 8)];
      if (took.some(function (q) { return q[4] !== p[0] && b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]; })) return; took.push(b);
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,9,16,.85)'; ctx.fillStyle = '#f7f4ea'; ctx.strokeText(p[1] || p[2], x, y - (two ? 6 : 0)); ctx.fillText(p[1] || p[2], x, y - (two ? 6 : 0));
      if (two) { ctx.font = '600 12px "Barlow Condensed", system-ui, sans-serif'; ctx.fillStyle = tint(p); ctx.strokeText(num(p[6]) + ' ft', x, y + 7); ctx.fillText(num(p[6]) + ' ft', x, y + 7); }
    });
  }
  // Far enough out to see the shape of the world, the half of it that is in the night is darker, with dusk between. A small picture of its own under the planes, stretched soft by the browser.
  var gloom = L.DomUtil.create('canvas', 'rd-gloom', map.getPanes().overlayPane), gloomKey = ''; map.getPanes().overlayPane.insertBefore(gloom, pen);
  function shade() {
    var w = 72, t = Math.round(w * pen.height / pen.width), key = [origin.x, origin.y, map.getZoom(), pen.width, Math.floor(Date.now() / 60000)].join(), o = map.getPixelOrigin();
    if (key !== gloomKey) {
      gloomKey = key; gloom.width = w; gloom.height = t; var g = gloom.getContext('2d'), im = g.createImageData(w, t), sun = sunIs(Date.now()), sd = Math.sin(sun.dec * Math.PI / 180), cd = Math.cos(sun.dec * Math.PI / 180), wide1 = parseFloat(pen.style.width), high1 = parseFloat(pen.style.height), lons = [];
      for (var i = 0; i < w; i++) lons.push(Math.cos((map.layerPointToLatLng([origin.x + (i + 0.5) / w * wide1, 0]).lng - sun.lon) * Math.PI / 180));
      for (var j = 0; j < t; j++) { var la = map.layerPointToLatLng([0, origin.y + (j + 0.5) / t * high1]).lat * Math.PI / 180, a = Math.sin(la) * sd, b = Math.cos(la) * cd; for (i = 0; i < w; i++) { var el = a + b * lons[i], k = (j * w + i) * 4; im.data[k] = 1; im.data[k + 1] = 3; im.data[k + 2] = 12; im.data[k + 3] = 95 * Math.max(0, Math.min(1, (0.03 - el) / 0.28)); } }
      g.putImageData(im, 0, 0); L.DomUtil.setPosition(gloom, origin); gloom.style.width = pen.style.width; gloom.style.height = pen.style.height;
    }
  }
  // Ten thousand of them at once: each is one of a few hundred small pictures, made the first time it is wanted, by colour and by which way it points.
  var stamps = {};
  function stamp(colour, turn5, size, role) {
    var key = colour + turn5 + '|' + size + role, c = stamps[key]; if (c) return c; c = stamps[key] = document.createElement('canvas'); var r = Math.min(2, window.devicePixelRatio || 1), w = role ? 20 : Math.ceil(26 * size); c.width = c.height = w * r; c.w = w; var g = c.getContext('2d'); g.scale(r, r); g.translate(w / 2, w / 2);
    if (role) { g.beginPath(); g.arc(0, 0, 7.5, 0, 7); g.fillStyle = ROLE[role][0]; g.fill(); g.lineWidth = 1; g.strokeStyle = '#fff'; g.stroke(); }
    g.rotate(turn5 * 10 * Math.PI / 180); g.scale(size, size); if (!role) { g.lineWidth = 2; g.strokeStyle = 'rgba(6,9,16,.75)'; g.stroke(PLANE); } g.fillStyle = role ? '#fff' : colour; g.fill(PLANE); return c;
  }
  function swarm(list) {
    var z = map.getZoom(), size = z < 3 ? 0.34 : z < 4 ? 0.4 : z < 5 ? 0.5 : 0.6, roles = [], o = map.getPixelOrigin(), full = 256 * Math.pow(2, z), dx = -o.x - origin.x, dy = -o.y - origin.y, turnW = map.getCenter().lng - map.getCenter().wrap().lng, picked = null;
    var side = map.getSize().x * 1.4, foot = map.getSize().y * 1.4, one = function (p) {
      var ll = dead(p), sin = Math.sin(ll[0] * Math.PI / 180), y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * full + dy, x = ((ll[1] + turnW) / 360 + 0.5) * full + dx; if (y < -20 || y > foot) return; if (chosen && chosen.id === p[0]) { picked = p; return; }
      for (var wrap = -full; wrap <= full; wrap += full) { var q = x + wrap; if (q < -20 || q > side) continue; var c = stamp(tint(p), Math.round((p[8] || 0) / 10) % 36, p[14] && ROLE[p[14]] ? 0.45 : size, p[14] && ROLE[p[14]] ? p[14] : ''); ctx.drawImage(c, q - c.w / 2, y - c.w / 2, c.w, c.w); }
    };
    list.forEach(function (p) { if (p[14]) roles.push(p); else one(p); }); roles.forEach(one); if (picked) mark(PLANE, dead(picked), nose(picked), 0.8, tint(picked), true);
  }
  function draw() {
    if (!origin || hidden) return;
    var z = map.getZoom(), k = z < 4 ? 0.5 : z < 7 ? 0.62 : z < 9 ? 0.85 : 1.05; ctx.clearRect(0, 0, pen.width, pen.height); gloom.hidden = z >= 7; if (z < 7) shade();
    if (z >= 6) fields.forEach(function (f) { var p = xy([f[3], f[4]]); if (p.x > 0 && p.y > 0 && p.x < pen.width && p.y < pen.height) label(p, f[1] || f[0], chosen && chosen.id === f[0]); });
    if (line) {
      if (line.ahead) strokes(line.ahead, 'rgba(255,255,255,.55)', 2, [3, 7]);
      if (!dim) strokes(line.path, 'rgba(8,14,26,.75)', 7); else if (line.sea) strokes(line.path, 'rgba(63,224,197,.22)', 11);
      if (line.sea) strokes(line.path, '#7ff5de', 3);
      else for (var i = 0; i < line.path.length - 1;) { var c = band(line.path[i + 1][2]), j = i + 1; while (j < line.path.length - 1 && band(line.path[j + 1][2]) === c) j++; var leg = line.path.slice(i, j + 1); if (dim) { ctx.globalAlpha = 0.22; strokes(leg, c, 12); ctx.globalAlpha = 1; } strokes(leg, c, 3.5); i = j; }   // the colour of the height it was at
      if (chosen && chosen.plane && line.path.length) strokes(chosen.plane[16] ? chosen.plane[16].way.filter(function (q, i, all) { return i / (all.length - 1) < (Date.now() / 1000 - chosen.plane[16].seen) / chosen.plane[16].takes; }).concat([dead(chosen.plane)]) : [line.path[line.path.length - 1], dead(chosen.plane)], tint(chosen.plane), 3, chosen.plane[16] ? [3, 7] : null);
    }
    if (turning) beamAt = (beam.getAnimations()[0] ? beam.getAnimations()[0].currentTime : 0) % 5000 * 0.072;
    if (z >= 6 && planes.length < 700) seen('planes').forEach(function (p) {   // where it has really been since this page has been watching, fading out behind it
      var t = tails[p[0]]; if (!t || t.length < 2 || p[12] & 8 || chosen && chosen.id === p[0]) return; var pts = t.concat([dead(p)]), c = tint(p), n = pts.length;
      [[0, 0.16], [Math.floor(n / 3), 0.3], [Math.floor(n * 2 / 3), 0.6]].forEach(function (x, i, all) { ctx.globalAlpha = x[1]; strokes(pts.slice(x[0], i < 2 ? all[i + 1][0] + 1 : n), c, 1.4 + i * 0.6); }); ctx.globalAlpha = 1;
    });
    if (racing) { strokes(race.course.slice(1), 'rgba(255,255,255,.35)', 1.5, [3, 7]); race.boats.forEach(function (b) { if (b[0]) { ctx.globalAlpha = 0.6; strokes(b[7].concat([[b[0][3], b[0][4]]]), b.hue, 1.5); ctx.globalAlpha = 1; } }); }
    seen('ships').slice().sort(plainFirst(11)).forEach(function (s) {
      ping([s[3], s[4]], '#3fe0c5', 7 * k);
      var on = chosen && chosen.id === s[0];
      if (crew[s[0]]) { ctx.globalAlpha = silent(s) && !on ? 0.45 : 1; mark(YACHT, [s[3], s[4]], s[5] > 0.5 ? s[6] : 0, k * (s[5] > 0.5 ? 1.25 : 0.95), crew[s[0]].hue, on); ctx.globalAlpha = 1; return; }
      if (ROLE[s[11]]) { var hull = z >= 13 && /\(([^)]+)\)$/.exec(s[1]); if (hull) { var at = xy([s[3], s[4]]); at.x += 30; label(at, hull[1].replace(/^[A-Z]{3,} /, ''), on); } ctx.globalAlpha = silent(s) && !on ? 0.55 : 1; badge([s[3], s[4]], s[11], s[5] > 0.5 || on ? 12 * k : 9 * k, on); return mark(BOAT, [s[3], s[4]], s[5] > 0.5 ? s[6] : 0, k * (s[5] > 0.5 || on ? 0.75 : 0.55), '#fff'), ctx.globalAlpha = 1; }
      if (s[5] > 0.5 && s[6] != null) return mark(craft(s), [s[3], s[4]], s[6], k * (s[9] > 150 ? 1.15 : 0.9), '#3fe0c5', on);
      var p = xy([s[3], s[4]]); ctx.beginPath(); ctx.arc(p.x, p.y, 3.6 * k, 0, 7); ctx.lineWidth = 1.8; ctx.fillStyle = 'rgba(8,14,26,.7)'; ctx.fill(); ctx.strokeStyle = '#3fe0c5'; ctx.stroke();
      if (on) lock(p.x, p.y);
    });
    if (racing && chosen && crew[chosen.id]) { var named = xy([chosen.ship[3], chosen.ship[4]]); named.y += 28; label(named, crew[chosen.id][1], true); }   // a colour each, and the name of the one picked
    if (world()) swarm(seen('planes')); else seen('planes').slice().sort(plainFirst(14)).forEach(function (p) {
      ping(dead(p), ROLE[p[14]] ? ROLE[p[14]][0] : tint(p), 13 * k);
      var on = chosen && chosen.id === p[0]; if (ROLE[p[14]] && !(p[12] & 12)) { badge(dead(p), p[14], 13.5 * k, on); return mark(shape(p), dead(p), nose(p), k * 0.85, '#fff'); }
      if (p[12] & 4) { var sos = xy(dead(p)); ctx.beginPath(); ctx.arc(sos.x, sos.y, 17 * k, 0, 7); ctx.lineWidth = 3; ctx.strokeStyle = '#ff3b30'; ctx.stroke(); }
      mark(shape(p), dead(p), nose(p), k * (p[11] === 5 ? 1.2 : p[11] === 1 ? 0.8 : 1), p[12] & 4 ? '#ff3b30' : tint(p), on, z >= 8 && !(p[12] & 8) ? 0.25 + (p[6] || 0) / 40000 : 0); });
    if (z >= 9) names();
    if (ghost && chosen) { var gl = ghost.slice(0, 2); mark(chosen.ship ? craft(chosen.ship) : shape(chosen.plane), gl, ghost[2], 1.35, '#fff', false, chosen.plane ? 0.7 : 0); var gp = xy(gl); gp.y -= 26; label(gp, ghost[5], true); }
    if (line) line.ends.forEach(function (e) { label(xy(e), e[2], true); });
    if (me) { var q = xy(me); ctx.beginPath(); ctx.arc(q.x, q.y, 6, 0, 7); ctx.fillStyle = '#2f7bff'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#fff'; ctx.stroke(); }
  }
  // The beam goes round the middle of the map once for every time the feed is asked, and what it passes lights up. It stops and gets
  // out of the way when something is picked, so a card can be read over a still map.
  var beam = $('beam'), beamAt = 0, turning = false, quiet = false, tails = {}, heard = 0, calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  (function () { var c = beam.getContext('2d'); if (!c.createConicGradient) return; var g = c.createConicGradient(-Math.PI / 2, 128, 128), m = c.createRadialGradient(128, 128, 0, 128, 128, 128); [[0, 0], [0.8, 0], [0.93, 0.1], [0.995, 0.34], [1, 0]].forEach(function (x) { g.addColorStop(x[0], 'rgba(128,186,255,' + x[1] + ')'); }); m.addColorStop(0, '#000'); m.addColorStop(0.55, '#000'); m.addColorStop(1, 'transparent'); c.fillStyle = g; c.fillRect(0, 0, 256, 256); c.globalCompositeOperation = 'destination-in'; c.fillStyle = m; c.fillRect(0, 0, 256, 256); })();
  function scope() { turning = !chosen && !world() && !ui.still() && !calm.matches && show.planes; beam.parentNode.classList.toggle('off', !!chosen); beam.hidden = !turning; }
  document.addEventListener('ui:motion', scope); calm.addEventListener('change', scope);
  function ping(ll, colour, r) {
    if (!turning || quiet) return; var p = map.latLngToContainerPoint(ll), c = map.getSize(), a = Math.atan2(p.x - c.x / 2, c.y / 2 - p.y) * 180 / Math.PI, late = ((beamAt - a) % 360 + 360) % 360 / 120; if (late > 1) return;
    var q = xy(ll); ctx.globalAlpha = (ships.length > 300 ? 0.16 : 0.4) * (1 - late); ctx.beginPath(); ctx.arc(q.x, q.y, r * (1 + late * 0.8), 0, 7); ctx.fillStyle = colour; ctx.fill(); ctx.globalAlpha = 1;
  }
  function rings() {   // how far it is from the middle, in whole miles
    var s = map.getSize(), z = map.getZoom(), per = 40075016 * Math.cos(map.getCenter().lat * Math.PI / 180) / Math.pow(2, z + 8) / 1609.344, want = per * Math.min(s.x, s.y) * 0.21, p = Math.pow(10, Math.floor(Math.log10(want))), step = [1, 2, 5, 10].map(function (n) { return n * p; }).filter(function (n) { return n >= want; })[0], host = $('rings'); host.textContent = ''; if (z < 6) return;
    [1, 2, 3, 4].forEach(function (n) { var e = h('i'), d = 2 * n * step / per; if (d > Math.max(s.x, s.y) * 1.1) return; e.style.width = e.style.height = d + 'px'; if (d / 2 < s.y / 2 - (PHONE.matches ? 110 : 40)) e.appendChild(h('span', '', +(n * step).toPrecision(3) + (n * step === 1 ? ' mile' : ' miles'))); host.appendChild(e); });
  }
  map.on('zoomend resize', rings); rings(); scope(); if (document.fonts) document.fonts.ready.then(function () { draw(); });
  // As many pictures a second as the fastest plane needs to seem to glide at this zoom, and no more, so a phone stays cool. A slow one is given longer between them.
  var drawn = 0, cost = 4;
  function pace() { if (quiet) return 3; if (world()) return 1; var c = map.getCenter(), px = 250 * Math.pow(2, map.getZoom() + 8) / (40075016 * Math.cos(c.lat * Math.PI / 180)); return Math.max(turning ? 12 : Date.now() - heard < 1500 ? 20 : 6, Math.min(60, px * 4)); }
  (function tick(t) {
    requestAnimationFrame(tick); if (document.hidden || hidden || !show.planes || ui.still() || up || ride || t - drawn < Math.max(1000 / pace() - 4, cost * 4)) return;
    drawn = t; quiet = !!document.querySelector('dialog[open]'); var began = performance.now(); if (!glide()) draw(); cost += (performance.now() - began - cost) * 0.1;
  })(0);

  // ---------- asking ----------
  function send(url, o, ms) { return fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-cache', signal: AbortSignal.timeout(ms || 15000) }, o)).then(function (r) {
    if (r.status === 401) { location.href = '/login?next=/radar'; throw new Error('signed out'); }
    return r.ok ? r.json() : r.json().catch(function () { return {}; }).then(function (j) { throw new Error(typeof j.detail === 'string' ? j.detail : 'The server answered ' + r.status + '.'); }); }); }
  function get(url, ms) { return send(url, {}, ms); }
  var busy = {};
  function once(name, go) { if (busy[name]) return; busy[name] = true; go().finally(function () { busy[name] = false; }); }
  function state(word, tone) { $('state').textContent = word; $('status').className = 'rd-state ' + tone; }
  // Two things share the line under the search box: what a search came to, which stays until the next one or a tap, and
  // what the map cannot show.
  var answer = '', limit = '', short = '', stale = '';
  // An empty map looks like a broken one, so when there is nothing to draw it says why, and offers the way to something.
  var bare = null, heardOnce = false, boatsOnce = false, sea = null;   // nothing is counted before the first answer
  function nothing(inView) {
    bare = null; if (!show.planes || !heardOnce || inView) return; var all = seen('planes'), c = map.getCenter().wrap(), only1 = only.planes.length, WORDS = { Airliners: 'airliners', 'Small planes': 'small planes', Helicopters: 'helicopters', Police: 'police aircraft', 'Air ambulance': 'air ambulances', Coastguard: 'coastguard aircraft', 'Military, worldwide': 'military planes', 'In trouble': 'planes in trouble' }, w = only.planes.map(function (n) { return WORDS[n]; }), what = !w.length ? 'planes' : w.length === 1 ? w[0] : w.slice(0, -1).join(', ') + ' or ' + w[w.length - 1];
    if (all.length) { var n = all.map(function (p) { return { p: p, d: miles([c.lat, c.lng], dead(p)) }; }).sort(function (a, b) { return a.d - b.d; })[0]; bare = { t: 'No ' + what + ' on this bit of the map. The nearest is ' + (n.d < 10 ? n.d.toFixed(1) : num(Math.round(n.d))) + ' miles away.', b: 'Show it', go: function () { map.fitBounds(L.latLngBounds([[c.lat, c.lng], dead(n.p)]).pad(0.35), { maxZoom: 11 }); } }; }
    else if (only1) bare = { t: 'No ' + what + ' anywhere near here just now.', b: 'Show every plane', go: function () { set('planes', []); } };
    else bare = { t: 'No planes can be heard near here just now.' };
  }
  function lines() {
    var t = answer || stale || bare && bare.t || limit, act = !answer && !stale && bare && bare.b || '', el = $('note'), key = t + '|' + act; el.hidden = !t; if (el.dataset.key === key) return; el.dataset.key = key; el.textContent = t;
    if (act) el.appendChild(button(act, function () { bare.go(); }));
  }
  function note(t) { answer = t || ''; lines(); }
  function mapNote(t) { limit = t || ''; lines(); }
  function boatNote(t) { stale = t || ''; lines(); }   // the boat feed's own place, so a good plane answer does not wipe it
  // Further out than one question can reach, every plane there is, from a picture of the whole sky that is a few minutes old and carried on. Those just heard are laid over it.
  var all = null;
  function withAll(near) { if (!world() || !all) return near; var have = {}; near.forEach(function (p) { have[p[0]] = 1; }); return all.planes.filter(function (p) { return !have[p[0]]; }).concat(near); }
  function askAll() {
    if (document.hidden || !show.planes || !world() || all && Date.now() - all.asked < 300000) return;
    once('all', function () { return get('/radar/aloft', 40000).then(function (d) {
      var when = Date.now() - (d.now - d.at) * 1000; all = { asked: Date.now(), planes: d.planes.map(function (a) { return [a[0], a[1], '', '', a[2], a[3], a[4], a[5], a[6], null, '', 0, a[7] === 'military' ? 1 : 0, a[8], a[7], when]; }) };
      if (world()) { planes = withAll(planes.filter(function (p) { return !p[15]; })); heardOnce = true; mapNote(''); count(); draw(); }
    }).catch(function () { all = all || { asked: Date.now() - 240000, planes: [] }; }); });
  }
  function askPlanes() {
    askAll();
    if (document.hidden || !show.planes) return;
    once('planes', function () {
      var c = map.getCenter().wrap(), far = map.distance(c, map.getBounds().getNorthEast()) / 1852, want = only.planes.join(), far1 = only.planes.map(function (n) { return FAR[n]; }).filter(Boolean).join();
      return get('/radar/planes?lat=' + c.lat.toFixed(3) + '&lon=' + c.lng.toFixed(3) + '&nm=' + Math.ceil(far) + (chosen && chosen.plane ? '&on=' + chosen.id : '') + (far1 ? '&only=' + far1 : '')).then(function (d) {
        if (want !== only.planes.join()) return; fetched.planes = want;   // the filter was changed while this was on its way
        var were = {}, now1 = Date.now(); planes.forEach(function (p) { were[p[0]] = dead(p).concat(nose(p)); });
        planes = withAll(d.planes); var gone1 = chosen && chosen.plane && chosen.plane[16]; if (gone1 && !planes.some(function (p) { return p[0] === chosen.id; })) planes.push(chosen.plane); heardOnce = true; at = now1 - (d.now - d.at) * 1000; slips = {};
        planes.forEach(function (p) { var w = were[p[0]], q = w && carried(p); if (w && Math.abs(w[0] - q[0]) < 0.05 && Math.abs(w[1] - q[1]) < 0.08) slips[p[0]] = [w[0] - q[0], w[1] - q[1], p[8] == null || w[2] == null ? 0 : ((w[2] - p[8] + 540) % 360 + 360) % 360 - 180, now1]; });
        var was = Date.now() - heard < 30000 ? tails : {}; heard = Date.now(); tails = {}; planes.forEach(function (p) { var t = was[p[0]] || [], l = t[t.length - 1]; if (!l || l[0] !== p[4] || l[1] !== p[5]) t = t.concat([[p[4], p[5]]]).slice(-36); tails[p[0]] = t; });
        state('Live', 'green'); mapNote(world() && all && all.planes.length ? '' : far > d.reach * 1.15 ? 'Planes within ' + Math.round(d.reach * NM) + ' miles of the middle. Zoom in for the rest.' : show.ships ? short : '');
        if (chosen && chosen.plane) { var p = planes.filter(function (x) { return x[0] === chosen.id; })[0]; if (p) { chosen.plane = p; chosen.cockpit = d.cockpit; if (gone1 && !p[16]) whole(); else figures(); } }
        count(); draw(); goOut();
      }).catch(function (e) { state('No planes', 'yellow'); mapNote(/Timeout|Abort|Type/.test(e.name) ? 'The connection dropped. It tries again by itself.' : e.message); });
    });
  }
  function box(b) { var out = function (n, up) { return (Math[up ? 'ceil' : 'floor'](n * 10) / 10).toFixed(1); }; return 's=' + out(Math.max(-90, b.getSouth())) + '&w=' + out(Math.max(-180, b.getWest())) + '&n=' + out(Math.min(90, b.getNorth()), 1) + '&e=' + out(Math.min(180, b.getEast()), 1); }   // outwards, so it is never empty
  var mustering = false;
  function askShips() {
    if (document.hidden || !show.ships || racing) return;
    once('ships', function () {
      var b = map.getBounds().pad(0.2);
      var want = only.ships.join(), navy = /Warships/.test(want), all = navy ? get('/radar/warships') : Promise.resolve({ ships: [] });
      return Promise.all([get('/radar/ships?' + box(b)), all]).then(function (two) {
        if (want !== only.ships.join()) return; fetched.ships = want; boatsOnce = true; sea = b; boatNote(''); var d = two[0], here = {}; ships = d.ships.slice(); ships.forEach(function (s) { here[s[0]] = 1; }); two[1].ships.forEach(function (s) { if (!here[s[0]]) ships.push(s); }); if (two[1].busy) { mustering = true; note('Still calling round the world\'s warships. More appear over the next few minutes.'); } else if (mustering) { mustering = false; note(''); if (navy) wide.ships = true; }
        if (chosen && chosen.ship) { var s = ships.filter(function (x) { return x[0] === chosen.id; })[0]; if (s) { chosen.ship = s; figures(); } }
        short = b.contains([[d.box[0], d.box[1]], [d.box[2], d.box[3]]]) ? 'Zoom in to see boats further out.' : ''; if (navy) short = ''; count(); draw(); goOut(); }).catch(function (e) { boatNote((/Timeout|Abort|Type/.test(e.name) ? 'The connection dropped.' : e.message) + ' The boats shown are from before and may be out of date.'); });
    });
  }
  // ---------- a yacht race, while there is one ----------
  // One of its boats: [row or null, name, sail, type, two-handed, miles left, place, trail]
  var race = null, racing = false, crew = {}, racePage = 0;
  function racers() { return race.boats.filter(function (b) { return b[0]; }).map(function (b) { return b[0]; }); }
  function nth(n) { var t = n % 100; return n + (t > 10 && t < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); }
  function askRace() {
    if (document.hidden) return; once('race', function () { return get('/radar/race', 25000).then(function (d) {
      var b = $('b-race'); race = d.boats.length ? d : null; d.boats.slice().sort(function (x, y) { return x[1] < y[1] ? -1 : 1; }).forEach(function (x, i) { x.hue = 'hsl(' + Math.round(i * 137.508 % 360) + ' 90% ' + [68, 56, 80][i % 3] + '%)'; }); b.hidden = !race; crew = {}; if (!race) { if (racing) raceOn(false); return; }
      b.textContent = race.chip; race.boats.forEach(function (x) { if (x[0]) crew[x[0][0]] = x; }); if (kept.race && !racing) raceOn(true);
      if (racing && chosen && chosen.ship && crew[chosen.id]) { chosen.ship = crew[chosen.id][0]; figures(); } if (racing) { count(); draw(); } if ($('race').open) drawRace();
    }).catch(function (e) { if (racing) boatNote((/Timeout|Abort|Type/.test(e.name) ? 'The connection dropped.' : e.message) + ' The boats shown are from before.'); }); });
  }
  function raceOn(on) { racing = on; keep({ race: on }); $('b-race').setAttribute('aria-pressed', String(on)); if (on) { short = ''; boatNote(''); mapNote(''); if (!show.ships) $('t-ships').click(); } else { busy.ships = false; askShips(); } count(); draw(); }
  function raceFit() { var out = race.boats.filter(function (b) { return b[6]; }).map(function (b) { return [b[0][3], b[0][4]]; }); if (out.length > 2) map.fitBounds(L.latLngBounds(out), { padding: [40, 90], maxZoom: 13 }); else map.fitBounds(L.latLngBounds(racers().map(function (r) { return [r[3], r[4]]; }).filter(function (p) { return map.distance(p, race.view) < 9000; }).concat([race.view.slice(0, 2), race.course[1]])), { paddingTopLeft: [25, 130], paddingBottomRight: [25, 60], maxZoom: 14 }); }
  function drawRace() {
    var host = $('race-in'), left = race.start - Date.now() / 1000, lead = race.boats[0]; $('race').querySelector('h2').textContent = race.name; host.textContent = '';
    host.appendChild(h('p', '', left > 0 ? 'Starts ' + day(race.start) + ' where you are, in ' + span(left) + '.' : lead[6] ? lead[1] + ' leads, with ' + num(Math.round(lead[5])) + ' nautical miles to go. ' + span(-left) + ' since the start.' : 'Started ' + span(-left) + ' ago. Nobody heard past the Heads yet.'));
    host.appendChild(add(h('div', 'rd-do'), button(racing ? 'See them on the map' : 'Only the race on the map', function () { if (!racing) raceOn(true); $('race').close(); pick(); raceFit(); }, 'btn btn-primary'), racing ? button('Every boat again', function () { raceOn(false); $('race').close(); }, 'btn') : null));
    host.appendChild(h('h3', '', (left > 0 ? 'The fleet' : 'In order, by distance left') + ', ' + race.heard + ' of ' + race.boats.length + ' heard now'));
    pages(host, race.boats, racePage, function (n) { racePage = n; drawRace(); }, function (b) {
      var s = b[0], x = button('', function () { if (!s) return; $('race').close(); if (!racing) raceOn(true); go('ship', s); }, 'ui-row two'); x.disabled = !s;
      var dot = h('i', 'rd-hue'), what = h('span', 'what'); dot.style.background = b.hue; what.append(dot, (b[6] ? b[6] + '. ' : '') + b[1]);
      return add(x, add(what, h('small', '', [b[3], b[4] ? 'two aboard' : '', b[6] ? num(Math.round(b[5])) + ' nm to go' : '', !s ? 'Not heard yet' : silent(s) ? 'Last heard ' + since(s) : ''].filter(Boolean).join('. '))), h('span', 'end ui-num', !s || silent(s) ? '' : s[5] > 0.5 ? s[5].toFixed(1) + ' knots' : 'Still')); });
    host.appendChild(add(h('p', 'ui-dim', 'Only boats whose own transmitters can be heard, mostly from the shore, so they drop out far off the coast. The order is by distance left, not the result. '), out(race.official, 'The race\'s own tracker'), document.createTextNode(' follows them by satellite.')));
  }
  $('b-race').addEventListener('click', function () { if (!racing) { raceOn(true); raceFit(); } drawRace(); $('race').showModal(); });
  setInterval(function () { if (racing || !race) askRace(); }, 20000); askRace();

  function askFields() {
    var z = map.getZoom(); if (z < 6) { fields = []; return; }
    once('fields', function () { var b = map.getBounds().pad(0.2); return get('/radar/airports?' + box(b) + '&size=' + (z >= 10 ? 1 : z >= 8 ? 2 : 3)).then(function (d) { fields = d.filter(function (f) { return f[1] || z >= 10; }); draw(); }).catch(function () {}); });
  }
  function count() {
    var b = map.getBounds(), n = function (k, i) { return show[k] && (k === 'planes' ? heardOnce : boatsOnce || racing) ? seen(k).filter(function (x) { return b.contains([x[i], x[i + 1]]); }).length : ''; };
    var np = n('planes', 4), ns = n('ships', 3) || (sea && sea.intersects(b) || racing || !show.ships || !boatsOnce ? n('ships', 3) : ''), say = function (x) { return x === '' ? '' : num(x); }; $('n-planes').textContent = say(np); $('n-ships').textContent = say(ns); nothing(np); lines();
  }

  // ---------- the card ----------
  var card = $('card'), inn = $('card-in'), more = null, tab = '', live = null;   // live: the lists of figures that change, by a function that makes them again
  function pick(what, x, go) {
    chosen = x ? { what: what, id: x[0], plane: what === 'plane' ? x : null, ship: what === 'ship' ? x : null, field: what === 'field' ? x : null } : null; follow = false; panned = false; ghost = null; playing = 0; more = null; line = null; tab = 'Now'; live = []; said = {}; scope();
    history.replaceState(null, '', x ? '#' + what + '/' + x[0] + '/' + encodeURIComponent(what === 'plane' ? x[1] || x[2] : what === 'ship' ? x[1] || x[0] : x[1] || x[0]) : location.pathname + location.search);
    card.hidden = !x; size = 'peek'; if (!x) { settle(); draw(); return; } whole(); draw(); var id = x[0], mine = function () { return chosen && chosen.id === id; };
    if (what === 'plane') { get('/radar/plane/' + id + '?cs=' + encodeURIComponent(x[1]) + '&lat=' + x[4] + '&lon=' + x[5], 25000).then(function (d) { if (!mine()) return; more = d; var f = d.flight; known(f, id); line = { path: f.path.map(function (t) { return [t[1], t[2], t[3]]; }), ahead: f.to ? arc(dead(chosen.plane), f.to.at) : null, ends: [f.from, f.to].filter(Boolean).map(function (e) { return e.at.concat(e.code); }) }; whole(); draw(); if (d.look) look(id, x[3]); }).catch(function () {}); askPlanes(); }
    if (what === 'ship') voyage(1);
    if (what === 'field') { get('/radar/airport/' + id).then(function (d) { if (mine()) { more = Object.assign(more || {}, d); whole(); } }).catch(function () {});
      get('/radar/airport/' + id + '/weather', 40000).then(function (d) { if (mine()) { more = Object.assign(more || {}, { weather: d }); whole(); } }).catch(function () {});
      get('/radar/airport/' + id + '/around').then(function (d) { if (mine()) { more = Object.assign(more || {}, { around: d }); whole(); } }).catch(function () {}); }
  }
  // What my own list knows of a flight that the route lists do not: its number, both ends, and where it was last heard.
  function known(f, id) {
    var m = mine.filter(function (x) { return x.state === 'up' && x.hex === id; })[0], last = f.path[f.path.length - 1], p = chosen.plane; if (!m || !m.to) return;
    f.number = m.number; f.airline = m.airline; f.from = m.from; f.to = m.to; f.off = f.off || m.off; if (p[16] && m.at && (!last || m.seen > last[0])) f.path.push([m.seen, m.at[0], m.at[1], m.feet]);
    var left = map.distance(dead(p), m.to.at), done = map.distance(m.from.at, dead(p)); f.done = Math.round(100 * done / (done + left || 1));
  }
  function voyage(days) {
    var id = chosen.id, s = chosen.ship; get('/radar/ship/' + id + '?days=' + days, 30000).then(function (d) { if (!chosen || chosen.id !== id) return; var sea = more && more.sea; more = d; more.sea = sea; line = { sea: true, path: d.track.map(function (t) { return [t[1], t[2], null]; }), ends: d.to && d.to.at ? [d.to.at.concat(d.to.name)] : [] }; whole(); draw();
      if (d.look) look(id);
    }).catch(function () {});
    if (days === 1) get('/radar/sea?lat=' + s[3] + '&lon=' + s[4]).then(function (d) { if (chosen && chosen.id === id) { more = Object.assign(more || {}, { sea: d }); whole(); } }).catch(function () {});
  }
  function rows(xs) { var dl = h('dl', 'rd-facts'); xs.forEach(function (x) { if (x[1] !== '' && x[1] != null) add(dl, add(h('div'), h('dt', '', x[0]), h('dd', '', x[1]))); }); return dl; }
  // A warship that has stopped sending, which they do in harbour: where she was, and how long ago.
  function silent(s) { return Date.now() / 1000 - s[10] > 3600; }
  function since(s) { var h = (Date.now() / 1000 - s[10]) / 3600, n = Math.max(1, Math.round(h < 48 ? h : h / 24)); return n + (h < 48 ? ' hour' : ' day') + (n > 1 ? 's' : '') + ' ago'; }
  function shot() {
    var p = more && more.photo, ship = chosen.ship; if (!more || !more.ship && !more.aircraft) return null;
    if (p) return picture('/radar/photo/' + p.src, p.link, (p.sister ? 'Not her: a sister ship of the same class. ' : p.other ? 'Not this one: another ' + p.other + '. ' : '') + 'Photo: ' + [p.by, p.licence, /planespotters/.test(p.licence) ? '' : 'Wikimedia Commons'].filter(Boolean).join(', '), p.sister ? 'A sister ship' : p.other ? 'Another of its type' : ship ? 'The ship' : 'The plane');
    if (more.look) return h('p', 'ui-dim', 'Looking for a photo');
    return !ship || ship[11] === 'military' ? h('p', 'ui-dim', ship && /WARSHIP|VESSEL|VSL|NAVY|^$/i.test(ship[1]) && !/\(/.test(ship[1]) ? 'No photo: she does not send which ship she is.' : 'No free photo found.') : null;
  }
  function look(id, type) {   // nobody has tapped this one before: its photo follows the card
    get('/radar/shot/' + id + (type ? '?type=' + type : ''), 55000).then(function (p) { return p.link ? p : null; }, function () { return null; }).then(function (p) { if (!chosen || chosen.id !== id || !more) return; more.look = false; more.photo = p; whole(); });
  }
  function moving(make) { var dl = rows(make()); live.push({ el: dl, make: make }); return dl; }   // only the figures are made again: the rest of the card holds still
  // ---------- each speaks as it does in life: a plane by the board in the hall, a boat by the flags on her halyard ----------
  var said = {}, FLAPS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  function flaps(text, slot) {   // letters on a split-flap board. Only the ones that differ from what stood there turn over
    var e = h('span', 'rd-flaps'), was = said[slot] || '', wait = []; said[slot] = text; e.style.setProperty('--n', text.length);
    text.split('').forEach(function (c, i) { var f = h('span', c === ' ' ? 'gap' : 'flap', c); e.appendChild(f); if (c !== ' ' && was[i] !== c) wait.push([f, 3 + i * 2]); });
    if (wait.length && !ui.still() && !calm.matches) { var n = 0, spin1 = function () { wait.forEach(function (w) { if (n < w[1]) w[0].dataset.c = FLAPS[Math.floor(Math.random() * 36)]; else delete w[0].dataset.c; }); if (n++ > 40 || !wait.some(function (w) { return w[0].dataset.c; }) || !e.isConnected && n > 2) { clearInterval(t); wait.forEach(function (w) { delete w[0].dataset.c; }); } }, t = setInterval(spin1, 55); spin1(); }
    return e;
  }
  function hoist(name) {   // her name in the international code of signals
    var words = name.replace(/\(.*/, '').toUpperCase().split(/[^A-Z]+/).filter(Boolean); if (!words.length) return null; var e = h('div', 'rd-hoist' + (said.hoist === name ? '' : ' up')), n = 0; said.hoist = name; e.setAttribute('role', 'img'); e.setAttribute('aria-label', words.join(' ') + ' in signal flags'); e.style.setProperty('--n', Math.max.apply(null, words.map(function (w) { return w.length; })));
    words.forEach(function (w) { var s = h('span'); w.split('').forEach(function (c) { var f = h('i', 'fl fl-' + c.toLowerCase()); f.style.setProperty('--i', n++); s.appendChild(f); }); e.appendChild(s); }); return e;
  }
  // The figures that matter, big, kept up to date. For a plane, where it is between the ground and the top of the sky as well.
  function big() {
    var p = chosen.plane, s = chosen.ship, e = h('div', 'rd-big'), one = function (n, unit, what, turn) { var f = h('div'), b = h('b', '', n); if (unit) b.appendChild(h('small', '', ' ' + unit)); if (turn != null) { var a = h('i', 'rd-arrow'); a.style.rotate = Math.round(turn) + 'deg'; b.prepend(a); } return add(f, b, h('span', '', what)); };
    if (p) {
      var up1 = p[12] & 8; add(e, up1 ? one('On the ground', '', 'Height') : p[6] == null ? null : one(num(p[6]), 'ft', p[9] > 200 ? 'Climbing' : p[9] < -200 ? 'Descending' : 'Height'), p[7] == null ? null : one(num(Math.round(p[7] * NM)), 'mph', 'Speed'), p[8] == null || up1 ? null : one(way(p[8]), '', 'Heading', p[8]));
      if (!up1 && p[6] != null) { var g = h('div', 'rd-gauge'), m = h('i'); m.style.left = Math.max(0, Math.min(100, p[6] / 400)) + '%'; m.style.background = tint(p); g.appendChild(m); e.appendChild(g); }
    } else if (silent(s)) add(e, one(since(s), '', 'Last heard here'));
    else { var to = more && more.to ? more.to.name : s[8]; add(e, s[5] == null ? null : s[5] > 0.5 ? one(s[5].toFixed(1), 'knots', 'Speed') : one('Stopped', '', 'Speed'), s[5] > 0.5 && s[6] != null ? one(way(s[6]), '', 'Heading', s[6]) : null, to ? one(to, '', 'Going to') : null); }
    return e;
  }
  // An airport's runways as they lie, and the wind across them: north is up.
  function rose(rs, w) {
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), mk = function (t, o, text) { var e = document.createElementNS(NS, t); Object.keys(o).forEach(function (k) { e.setAttribute(k, o[k]); }); if (text) e.textContent = text; svg.appendChild(e); return e; }, long = Math.max.apply(null, rs.map(function (r) { return r.feet || 0; })) || 1, beside = {};
    rs = rs.filter(function (r) { return parseInt(r.name, 10) > 0; }); if (!rs.length) return null; svg.setAttribute('viewBox', '-100 -64 200 128'); svg.setAttribute('class', 'rd-rose'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Runways ' + rs.map(function (r) { return r.name; }).join(', ') + (w && w.from != null && w.wind >= 1 ? '. Wind ' + wind(w).toLowerCase() : ''));
    mk('circle', { r: 60, class: 'edge' }); for (var a = 0; a < 360; a += 30) mk('path', { d: 'M0-60V' + (a % 90 ? -57 : -54), transform: 'rotate(' + a + ')', class: 'edge' }); mk('text', { x: 0, y: -45, class: 'n' }, 'N');
    rs.slice(0, 8).forEach(function (r) { var d = parseInt(r.name, 10) * 10, n = beside[d % 180] = (beside[d % 180] || 0) + 1, x = (n % 2 ? -1 : 1) * Math.floor(n / 2) * 13, half = 14 + 24 * (r.feet || long / 2) / long, ends1 = r.name.split('/'); mk('path', { d: 'M' + x + ' ' + half + 'V' + -half, transform: 'rotate(' + d + ')', class: /GRA|GRS|TURF/i.test(r.surface) ? 'way grass' : 'way' }); mk('path', { d: 'M' + x + ' ' + (half - 3) + 'V' + (3 - half), transform: 'rotate(' + d + ')', class: 'mid' });
      if (n === 1) [0, 1].forEach(function (i) { if (!ends1[i]) return; var t = (d + i * 180) * Math.PI / 180, q = -(half + 8); mk('text', { x: Math.sin(t) * q, y: -Math.cos(t) * q }, ends1[i]); }); });
    if (w && w.from != null && w.wind >= 1) mk('path', { d: 'M0-63V-42M-4.5-48 0-42 4.5-48', transform: 'rotate(' + w.from + ')', class: 'wind' });
    return svg;
  }
  function figures() { rideSay(); (live || []).forEach(function (l) { var n = (l.as || rows)(l.make && l.make()); l.el.replaceWith(n); l.el = n; }); }
  // Where it was at a moment gone by, while the chart is dragged along or played: [lat, lon, way, seconds, value and unit].
  var ghost = null, playing = 0;
  function noGhost() { if (!ghost) return; ghost = null; playing = 0; if (follow) aimAt(spot()); draw(); }
  function haunt(pts, unit, box, slide) {
    var line1 = h('i', 'rd-seek-at'), tell1 = box.querySelector('.rd-axis span:nth-child(2)'), was = tell1.textContent, fading, a = pts[0][0], w = pts[pts.length - 1][0] - a || 1, play = null; slide.parentNode.appendChild(line1); line1.hidden = true;
    var at4 = function (f) {
      var t = a + w * f, i = 1; while (i < pts.length - 1 && pts[i][0] < t) i++; var p = pts[i - 1], q = pts[i], k = Math.max(0, Math.min(1, (t - p[0]) / (q[0] - p[0] || 1))), east = ((q[3] - p[3] + 540) % 360 + 360) % 360 - 180, v = p[1] + (q[1] - p[1]) * k, says = (unit === 'ft' ? num(Math.round(v / 100) * 100) : v.toFixed(1)) + ' ' + unit;
      if (!ghost) fitIn(pts.map(function (x) { return [x[2], x[3]]; })); ghost = [p[2] + (q[2] - p[2]) * k, p[3] + east * k, Math.atan2(east * Math.cos(p[2] * Math.PI / 180), q[2] - p[2]) * 180 / Math.PI, t, v, w > 100000 ? day(t) : clock(t)]; line1.hidden = false; line1.style.left = f * 100 + '%'; tell1.textContent = ghost[5] + ', ' + says; slide.setAttribute('aria-valuetext', tell1.textContent); draw();
    };
    var over = function (ms) { clearTimeout(fading); fading = setTimeout(function () { line1.hidden = true; tell1.textContent = was; slide.value = 1000; if (play) play.textContent = 'Play it back'; noGhost(); }, ms); };
    slide.addEventListener('input', function () { playing = 0; if (play) play.textContent = 'Play it back'; at4(slide.value / 1000); over(6000); });
    play = button('Play it back', function () {
      if (playing) { playing = 0; over(0); return; } clearTimeout(fading); var me1 = playing = Math.random(), began = performance.now(); play.textContent = 'Stop';
      (function step(t) { if (playing !== me1 || !box.isConnected) { if (!box.isConnected) noGhost(); return; } var f = Math.max(0, Math.min(1, (t - began) / 14000)); slide.value = f * 1000; at4(f); if (f < 1) requestAnimationFrame(step); else { playing = 0; over(1500); } })(began);
    }, 'btn'); box.appendChild(play);
  }
  function chart(pts, unit, cls) {   // [[seconds, value, lat, lon]] as an area, with its highest and the times at each end
    pts = pts.filter(function (p) { return p[1] != null; }); if (pts.length < 3) return null;
    var a = pts[0][0], w = pts[pts.length - 1][0] - a || 1, top = Math.max.apply(null, pts.map(function (p) { return p[1]; })) || 1, d = pts.map(function (p, i) { return (i ? 'L' : 'M') + ((p[0] - a) / w * 100).toFixed(2) + ' ' + (38 - p[1] / top * 36).toFixed(2); }).join('');
    var box = h('div'), NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), mk = function (c, path) { var e = document.createElementNS(NS, 'path'); if (c) e.setAttribute('class', c); e.setAttribute('d', path); svg.appendChild(e); };
    svg.setAttribute('viewBox', '0 0 100 40'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'rd-chart ' + (cls || '')); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Highest ' + num(Math.round(top * 10) / 10) + ' ' + unit); var under1 = d + 'L100 40L0 40Z', fade; if (unit === 'ft') { fade = document.createElementNS(NS, 'linearGradient'); [['id', 'dusk'], ['gradientUnits', 'userSpaceOnUse'], ['x1', 0], ['x2', 0], ['y1', 38], ['y2', 38 - 36 * 40000 / top]].forEach(function (x) { fade.setAttribute(x[0], x[1]); }); DUSK.forEach(function (x) { var st = document.createElementNS(NS, 'stop'); st.setAttribute('offset', x[0] / 40000); st.setAttribute('stop-color', 'rgb(' + x.slice(1).join() + ')'); fade.appendChild(st); }); svg.appendChild(fade); }
    mk('under', under1); mk('', d);
    var hold1 = h('div', 'rd-seek'), slide = h('input'); slide.type = 'range'; slide.min = 0; slide.max = 1000; slide.value = 1000; slide.setAttribute('aria-label', 'Drag to see where it was'); add(hold1, svg, slide);
    add(box, hold1, add(h('div', 'rd-axis'), h('span', '', w > 100000 ? day(a) : clock(a)), h('span', '', 'Highest ' + num(Math.round(top * 10) / 10) + ' ' + unit), h('span', '', w > 100000 ? day(a + w) : clock(a + w)))); haunt(pts, unit, box, slide); return box;
  }
  function picture(src, link, by, alt) { var a = out(link, ''), im = h('img'); a.className = 'rd-shot'; im.src = src; im.alt = alt; im.addEventListener('error', function () { a.remove(); }); return add(a, im, h('small', '', by)); }
  function fit() {
    if (!line) return; var pts = line.path.concat(line.ahead || []).concat(line.ends); if (pts.length < 2) return; follow = false; panned = true; if (PHONE.matches) to('slim'); whole();
    fitIn(pts);
  }
  function fitIn(pts) {   // a way travelled, into the part of the map that is clear
    var c = clear(), m = map.getSize(); map.fitBounds(pts.map(function (p) { return [p[0], p[1]]; }), { paddingTopLeft: [c.l + 30, c.t + 30], paddingBottomRight: [30, m.y - c.b + 30] });
  }
  function bell(name) {
    if (!ADMIN || !chosen || chosen.field) return null; var id = chosen.id, on = watched.some(function (w) { return w.id === id; });
    var says = on ? 'Stop telling me' : chosen.plane ? 'Tell me when it lands' : chosen.ship[5] > 0.5 ? 'Tell me when it stops' : 'Tell me when it leaves', b = button('', function () {
      (on ? send('/radar/watches/' + id, { method: 'DELETE' }) : send('/radar/watches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ what: chosen.plane ? 'plane' : 'ship', id: id, name: name }) })).then(function (ws) { watched = ws; list2(); whole(); ui.toast(on ? 'Stopped. Your phone will not be told' : says.replace('Tell me', 'Your phone will be told')); }).catch(function (e) { ui.toast(e.message, 'err'); }); }, 'rd-x rd-bell');
    b.setAttribute('aria-label', says); b.title = says; b.setAttribute('aria-pressed', String(on)); return b;
  }
  function wind(w) { return w.wind == null ? '' : w.wind < 1 ? 'Calm' : (w.from == null ? 'Variable' : 'From the ' + way(w.from).toLowerCase()) + ', ' + Math.round(w.wind * NM) + ' mph' + (w.gusts ? ', gusting ' + Math.round(w.gusts * NM) : ''); }

  var PANES = {
    plane: { Now: function () {
      var c = function () { return chosen.cockpit || {}; };
      return [moving(function () { var p = chosen.plane, k = c(); return [['Where', k.over], ['Climbing', p[9] > 200 ? num(p[9]) + ' ft/min' : ''], ['Descending', p[9] < -200 ? num(-p[9]) + ' ft/min' : ''], ['From you', me ? num(Math.round(miles(me, dead(p)))) + ' miles' : ''],
        ['Autopilot set to', k.set ? num(k.set) + ' ft' : ''], ['Mach', k.mach ? k.mach.toFixed(2) : ''], ['Wind up there', k.wind ? Math.round(k.wind[1] * NM) + ' mph from the ' + way(k.wind[0]).toLowerCase() : ''], ['Outside', k.outside != null ? k.outside + ' °C' : ''], ['Turning', Math.abs(k.roll || 0) > 3 ? Math.round(Math.abs(k.roll)) + '° ' + (k.roll < 0 ? 'left' : 'right') : ''], ['Squawk', p[10]]]; }),
        shot()];
    }, Flight: function () {
      var f = more && more.flight; if (!f) return [h('p', 'ui-dim', 'Loading')]; if (!f.path.length && !f.from) return [h('p', 'ui-dim', 'Nothing is known of this flight yet.')];
      return [moving(function () { var p = chosen.plane, left = f.to ? miles(dead(p), f.to.at) : null, eta = left != null && p[7] > 120 && !(p[12] & 8) ? Date.now() / 1000 + left / (p[7] * NM) * 3600 + 600 : null;
        return [['Took off', f.off ? clock(f.off) : ''], ['In the air', f.off ? span(Date.now() / 1000 - f.off) : ''], ['Lands about', eta ? clock(eta) : ''], ['Flown', f.path.length > 1 ? mi(f.flown) : ''], ['To go', left != null ? num(Math.round(left)) + ' miles' : ''], ['Highest so far', f.top ? num(f.top) + ' ft' : '']]; }),
        f.from ? h('p', '', (f.sure ? 'Seen taking off from ' : 'From ') + f.from.name + (f.to ? ', going to ' + f.to.name + '.' : '. Where it is going is not known.')) : null,
        f.board && /^[A-Z0-9]{2}\d{1,4}$/.test(f.number || '') ? button('Other days and codeshares', function (e) { var b = e.currentTarget; b.disabled = true; b.textContent = 'Looking';
          get('/radar/flight/' + f.number, 25000).then(function (d) { if (d.board) showDays(d.board); else ui.toast('The board does not list ' + f.number, 'err'); }).catch(function (e2) { ui.toast(e2.message, 'err'); }).then(function () { b.disabled = false; b.textContent = 'Other days and codeshares'; }); }) : null,
        chart(f.path.map(function (p) { return [p[0], p[3], p[1], p[2]]; }), 'ft')];
    }, Aircraft: function () {
      var a = more && more.aircraft, p = chosen.plane; if (!a) return [h('p', 'ui-dim', 'Loading')];
      return [rows([['Type', a.type || p[3]], ['Registration', a.reg || p[2]], ['Built', a.built ? a.built + ', ' + (new Date().getFullYear() - a.built) + ' years old' : ''], ['Run by', a.owner], ['Registered in', a.country], ['Engines', a.engines], ['Serial number', a.serial], ['Address', chosen.id.toUpperCase()]]),
        shot()];
    } },
    ship: { Now: function () {
      var to = more && more.to, sea = more && more.sea, b = more && more.ship || {};
      return [shot(), silent(chosen.ship) ? h('p', 'ui-dim', chosen.ship[5] > 0.5 ? 'Quiet since then, and she was under way, so she has moved on from here.' : 'Quiet since then. Navy ships switch their transmitters off in harbour, so she is most likely still here, but she could have left without it.') : null, moving(function () { var s = chosen.ship; if (silent(s)) return [['Last heard', new Date(s[10] * 1000).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })], ['Then', s[5] > 0.5 ? s[5].toFixed(1) + ' knots, ' + way(s[6]).toLowerCase() : 'Stopped'], ['From you', me ? num(Math.round(miles(me, [s[3], s[4]]))) + ' miles' : '']]; var c2 = crew[s[0]]; return [['In the race', c2 ? c2[6] ? nth(c2[6]) + ' of those heard, ' + num(Math.round(c2[5])) + ' nautical miles to go' : 'Yes' : ''], ['Sail number', c2 ? c2[2] : ''], ['Design', c2 ? c2[3] : ''], ['Status', s[7]], ['Going to', to ? to.name + ', ' + to.country : s[8]], ['Straight line to go', to && to.left ? mi(to.left) : ''], ['Crew expect', b.eta ? b.eta.replace(/^(\d\d)-(\d\d) /, '$2/$1, ') + ' UTC' : ''], ['From you', me ? num(Math.round(miles(me, [s[3], s[4]]))) + ' miles' : ''], ['Heard', clock(s[10])]]; }),
        sea && Object.keys(sea).length ? h('h3', '', 'The sea there now') : null, sea && Object.keys(sea).length ? rows([['Wind', wind(sea)], ['Waves', sea.waves != null ? sea.waves.toFixed(1) + ' m' + (sea.every ? ', every ' + Math.round(sea.every) + ' s' : '') : ''], ['Water', sea.water != null ? Math.round(sea.water) + ' °C' : ''], ['Air', sea.air != null ? Math.round(sea.air) + ' °C' : '']]) : null];
    }, Voyage: function () {
      if (!more || !more.track) return [h('p', 'ui-dim', 'Loading')];
      var seg = h('div', 'ui-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'How far back'); [[1, 'A day'], [7, 'A week'], [30, 'A month']].forEach(function (d) { var b = button(d[1], function () { voyage(d[0]); }, ''); b.setAttribute('aria-pressed', String(more.days === d[0])); seg.appendChild(b); });
      var stops = null; if (more.stops.length) { stops = h('div', 'ui-list'); more.stops.slice(0, 5).forEach(function (s) { stops.appendChild(add(h('div', 'ui-row'), h('span', 'when', new Date(s.from * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })), add(h('span', 'what', s.port ? 'Near ' + s.port : 'At anchor or drifting'), h('small', '', span(s.to - s.from))))); }); }
      return [seg, chart(more.track.map(function (t) { return [t[0], t[3], t[1], t[2]]; }), 'knots', 'sea') || h('p', 'ui-dim', 'Too few reports to draw.'), more.days > 1 ? h('h3', '', 'Stops') : null, more.days > 1 ? stops || h('p', 'ui-dim', 'No stop of two hours or more.') : null];
    }, Ship: function () {
      var b = more && more.ship; if (!b) return [h('p', 'ui-dim', 'Loading')]; var s = chosen.ship;
      return [rows([['Kind', s[2]], ['Built', b.built ? b.built + ', ' + (new Date().getFullYear() - b.built) + ' years old' : ''], ['Flag', b.flag], ['Owner', b.owner], ['Managed by', b.manager !== b.owner ? b.manager : ''], ['Home port', b.home], ['Length', s[9] ? s[9] + ' m' : ''], ['Width', b.beam ? b.beam + ' m' : ''], ['Draught', b.draught ? b.draught + ' m' : ''], ['Gross tonnage', b.gross ? num(b.gross) : ''], ['Can carry', b.dead ? num(b.dead) + ' tonnes' : ''], ['Call sign', b.call], ['IMO number', b.imo], ['MMSI', chosen.id], ['Yard number', b.yard]]),
        shot()];
    } },
    field: { Now: function () {
      var w = more && more.weather, a = more && more.around, traffic = function (title, xs) { if (!xs || !xs.length) return []; var l = h('div', 'ui-list'); xs.slice(0, 5).forEach(function (x) { var p = x[1], b = button('', function () { go('plane', p); }, 'ui-row two'); add(b, add(h('span', 'what', p[1] || p[2] || 'Unknown'), h('small', '', [p[3], num(Math.max(0, p[6])) + ' ft'].filter(Boolean).join(', '))), h('span', 'end ui-num', (x[0] * NM).toFixed(x[0] < 9 ? 1 : 0) + ' miles')); l.appendChild(b); }); return [h('h3', '', title), l]; };
      var best = w && w.from != null && w.wind > 4 && more.runways ? ends(more.runways, w.from) : '';
      return [more && more.runways ? rose(more.runways, w) : null, w ? rows([['Wind', wind(w)], ['Into the wind', best ? 'Runway ' + best : ''], ['Temperature', w.air != null ? Math.round(w.air) + ' °C' : ''], ['Can see', w.see == null ? '' : typeof w.see === 'string' ? (w.see === '6+' ? 'Over 6 miles' : w.see + ' miles') : w.see > 16000 ? 'Over 10 miles' : (w.see / (w.own ? 1 : 1609)).toFixed(1) + ' miles'], ['Pressure', w.qnh ? Math.round(w.qnh) + ' hPa' : ''], [w.own ? 'Reported' : 'From', w.own ? (w.at ? clock(w.at) : '') : 'A forecast, not the airport']]) : h('p', 'ui-dim', 'Getting the weather')].concat(a ? traffic('Coming down nearby', a.down) : [h('p', 'ui-dim', 'Looking for planes')], a ? traffic('Climbing away nearby', a.up) : [], a && !a.down.length && !a.up.length ? [h('p', 'ui-dim', 'Nobody landing or leaving just now.')] : []);
    }, Runways: function () {
      if (!more || !more.runways) return [h('p', 'ui-dim', 'Loading')]; if (!more.runways.length) return [h('p', 'ui-dim', 'No runways listed.')];
      var plates = rows(more.runways.map(function (r) { return [r.name, (r.feet ? num(Math.round(r.feet * 0.3048)) + ' m' : 'Length not known') + (/GRA|GRS|TURF/i.test(r.surface) ? ', grass' : '')]; }).concat([['Height above sea', more.feet != null ? num(more.feet) + ' ft' : ''], ['Codes', [chosen.id, more.code !== chosen.id ? more.code : ''].filter(Boolean).join(', ')]])); plates.className += ' rd-plates'; return [plates];
    }, Radio: function () {
      if (!more || !more.radio) return [h('p', 'ui-dim', 'Loading')];
      var here = (towers ? towers.atc : []).filter(function (t) { return t.icao === chosen.id; }), us = more.country === 'United States', uk = more.country === 'United Kingdom';
      return here.map(function (t, i) { return button('Hear the tower' + (here.length > 1 ? ' ' + (i + 1) : ''), function () { listen(t); }, 'btn btn-primary'); }).concat([
        !here.length && us ? add(h('p'), document.createTextNode('No stream here just now. Try '), out('https://www.liveatc.net/search/?icao=' + encodeURIComponent(chosen.id), 'LiveATC'), document.createTextNode(', on its own page.')) : null,
        uk ? h('p', 'ui-dim', 'These are the real frequencies, but listening in is against the law in the UK, so there is no sound.') : null,
        more.radio.length ? rows(more.radio.map(function (f) { return [f.about || f.kind, f.mhz.toFixed(3) + ' MHz']; })) : h('p', 'ui-dim', 'No frequencies listed.')]);
    } }
  };
  function ends(rs, from) { var best = '', off = 90; rs.forEach(function (r) { r.name.split('/').forEach(function (n) { var d = parseInt(n, 10) * 10; if (!d) return; var o = Math.abs((d - from + 540) % 360 - 180); if (o < off && (r.feet || 0) > 0.6 * (rs[0].feet || 1)) { off = o; best = n; } }); }); return best; }

  function whole() {   // the card from nothing; `figures` is what runs every few seconds
    if (!chosen) return; var p = chosen.plane, s = chosen.ship, f = chosen.field, w = more && more.flight, a = more && more.aircraft, top = inn.scrollTop, name, sub, tag = '';
    if (p) { var r = ROLE[p[14]], copter = p[12] & 2; tag = p[12] & 4 ? 'Emergency' : r ? r[1] + (copter && p[14] !== 'ambulance' ? ' helicopter' : '') : copter ? 'Helicopter' : ''; name = w && /^[A-Z0-9]{2}\d{1,4}$/.test(w.number || '') ? w.number : p[1] || p[2] || 'Unknown plane'; sub = [a && a.for || w && w.airline || a && a.owner, a && a.type || p[3]].filter(Boolean).join(', '); }
    else if (s) { tag = s[11] === 'rescue' ? 'Lifeboat or rescue' : s[11] === 'police' ? 'Police or patrol' : s[11] ? 'Navy' : ''; name = s[1] || 'Boat ' + s[0]; sub = [s[2] || 'Boat', more && more.ship && more.ship.flag].filter(Boolean).join(', '); }
    else { name = f[2]; sub = more && more.town ? [more.town, more.country].filter(Boolean).join(', ') : ''; }
    live = []; inn.textContent = '';
    card.dataset.what = chosen.what; var shut = button('', function () { pick(); }, 'rd-x'), title = h('h2', '', p ? null : name), r1 = p ? ROLE[p[14]] : s ? ROLE[s[11]] : null, chip = tag ? h('span', 'rd-tag', tag) : null; shut.setAttribute('aria-label', 'Close'); var aimB = p ? button('', function () { track(!follow); }, 'rd-x rd-aim') : null; if (aimB) { aimB.setAttribute('aria-label', follow ? 'Stop following' : 'Follow'); aimB.setAttribute('aria-pressed', String(follow)); } if (p) { title.setAttribute('aria-label', name); title.appendChild(flaps(name, 'name')); } if (chip) chip.style.background = p && p[12] & 4 ? '#e0201b' : r1 ? r1[0] : '';
    add(inn, add(h('div', 'rd-head'), add(h('div'), chip, s && s[1] ? hoist(name) : null, f ? h('span', 'rd-code', f[1] || f[0]) : null, title, sub ? h('p', '', sub) : null), aimB, bell(name), shut));
    if (p && p[16]) inn.appendChild(h('p', 'rd-guess', 'Out of range since ' + clock(p[16].seen) + '. This is about where it should be by now.'));
    if (p && w && w.from && w.to) { var end = function (e, slot) { var b = button('', function () { go('field', [e.icao, e.code, e.name, e.at[0], e.at[1], 3]); }, 'rd-end'); b.appendChild(flaps(e.code, slot)); b.setAttribute('aria-label', e.name); return add(h('span'), b, h('small', '', e.town)); }, bar = h('div', 'rd-track'); bar.style.setProperty('--done', w.done + '%'); bar.appendChild(h('i')); bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', w.done + '% of the way');
      add(inn, add(h('div', 'rd-way'), end(w.from, 'from'), bar, end(w.to, 'to'))); }
    var fb = p ? button(follow ? 'Stop following' : 'Follow', function () { track(!follow); }, follow ? 'btn' : 'btn btn-primary') : null;
    var acts = add(h('div', 'rd-do'), fb, p && !(p[12] & 8) && !p[16] ? button('Ride along', rideOn, 'btn') : null, line && line.path.length > 1 ? button(p ? 'Whole flight' : 'Whole trail', fit) : null, f && towers && towers.atc.some(function (t) { return t.icao === f[0]; }) ? button('Hear the tower', function () { listen(towers.atc.filter(function (t) { return t.icao === f[0]; })[0]); }, 'btn btn-primary') : null); if (p || s) { var fig = big(); live.push({ el: fig, as: big }); inn.appendChild(fig); } if (acts.children.length) inn.appendChild(acts);
    var panes = PANES[chosen.what], seg = h('div', 'ui-seg'), pane = h('div', 'rd-pane'); seg.setAttribute('role', 'tablist');
    Object.keys(panes).forEach(function (n) { var b = button(n, function () { tab = n; whole(); }, ''); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(tab === n)); seg.appendChild(b); });
    pane.setAttribute('role', 'tabpanel'); panes[tab]().forEach(function (e) { if (e) pane.appendChild(e); }); add(inn, seg, pane); inn.scrollTop = top; settle(); uncover();
  }
  // ---------- on a phone the card is a panel over the map: a strip, down, half way, or all the way up ----------
  var SIZES = ['slim', 'peek', 'half', 'full'], size = 'peek', grip = $('grip'), stage = card.parentNode, signs = document.querySelector('.rd-top');
  function low(w) {   // what shows at a size is part of its height, so it is measured at that size
    var was = card.dataset.size; card.dataset.size = w; var e = inn.querySelector(w === 'slim' ? '.rd-big' : '.ui-seg') || inn.querySelector('.rd-head'), n = grip.offsetHeight + (e ? e.offsetTop - inn.offsetTop + (w === 'slim' || !e.matches('.ui-seg') ? e.offsetHeight + 12 : 4) : 150); card.dataset.size = was; return n;
  }
  function tall(w) { var s = stage.clientHeight; return w === 'full' ? s - 66 : w === 'half' ? Math.max(low('peek'), s * 0.55) : Math.min(low(w), s * 0.6); }
  function settle(now) {   // to its size, with the map's own buttons kept just above it
    var on = PHONE.matches && !card.hidden, t = on ? tall(size) : 0; card.dataset.size = size; card.style.height = on ? size === 'slim' || size === 'peek' ? 'calc(' + t + 'px + env(safe-area-inset-bottom))' : t + 'px' : ''; stage.style.setProperty('--panel', (size === 'full' ? 0 : t) + 'px'); if (now) card.getBoundingClientRect();
    grip.setAttribute('aria-expanded', String(size === 'half' || size === 'full')); stage.classList.toggle('tracking', follow && on && size === 'slim');
  }
  function to(n) { if (n === size) { settle(); return; } size = n; if (n === 'slim' || n === 'peek') inn.scrollTop = 0; settle(); if (chosen && !panned) aimAt(spot()); }
  // The middle of the map is not the middle of what can be seen of it: the signs are over the top and the card over the foot, or down one side.
  function clear() {
    var s = map.getSize(), on = !card.hidden, phone = PHONE.matches, top = stage.classList.contains('tracking') ? 24 : signs.offsetTop + signs.offsetHeight;
    return { l: on && !phone ? card.offsetLeft + card.offsetWidth : 0, r: s.x, t: top, b: s.y - (on && phone ? tall(size === 'full' ? 'half' : size) : 70) };
  }
  var easing = 0, panned = false;   // panned: moved by hand since this one was picked, so it is left where it was put
  function off(ll) { var c = clear(), q = map.latLngToContainerPoint(ll); return [Math.round(q.x - (c.l + c.r) / 2), Math.round(q.y - (c.t + c.b) / 2)]; }
  function aimAt(ll) { var d = off(ll), calm1 = ui.still() || calm.matches; if (!d[0] && !d[1]) return; easing = Date.now() + (calm1 ? 0 : 450); map.panBy(d, { animate: !calm1, duration: 0.4 }); }
  function glide() {   // the map is moved along under a followed plane, a pixel at a time. True if that has drawn it
    if (!follow || ghost || !chosen || !chosen.plane || Date.now() < easing) return false; var d = off(spot()); if (!d[0] && !d[1]) return false; gliding = true; map.panBy(d, { animate: false }); gliding = false; return true;
  }
  function track(on) { follow = on; panned = false; if (on && map.getZoom() < 8) map.setView(spot(), 9, { animate: false }); to(on && PHONE.matches ? 'slim' : size === 'slim' ? 'peek' : size); if (on) aimAt(spot()); whole(); }
  function resize(d) { var i = SIZES.indexOf(size) + d; if (i < 0) { pick(); return; } to(SIZES[Math.min(3, i)]); }
  var held = null;
  function hold(e) { if (!PHONE.matches || e.button !== 0 || (e.target !== grip && e.target.closest('button, a'))) return; held = { y: e.clientY, from: card.offsetHeight, at: e.timeStamp, id: e.pointerId, moved: false }; }
  function drag(e) { if (!held || e.pointerId !== held.id) return; var up = held.y - e.clientY; if (!held.moved && Math.abs(up) < 5) return; if (!held.moved) { held.moved = true; card.classList.add('held'); try { card.setPointerCapture(e.pointerId); } catch (x) {} } card.style.height = Math.max(40, Math.min(tall('full'), held.from + up)) + 'px'; }
  function drop(e) {   // to the nearest size, or on to the next one if it was flicked
    if (!held || e.pointerId !== held.id) return; var g = held, up = g.y - e.clientY, fast = Math.abs(up) / Math.max(1, e.timeStamp - g.at) > 0.5; held = null; card.classList.remove('held'); if (!g.moved) return; grip.dataset.dragged = '1'; setTimeout(function () { delete grip.dataset.dragged; }, 50);
    if (e.type === 'pointercancel') { settle(); return; } if (fast) { resize(up > 0 ? 1 : -1); return; }
    var tallNow = g.from + up, near = {}; if (tallNow < tall('slim') * 0.6) { pick(); return; } SIZES.forEach(function (n) { near[n] = Math.abs(tall(n) - tallNow); }); to(SIZES.slice().sort(function (a, b) { return near[a] - near[b]; })[0]);
  }
  card.addEventListener('pointerdown', function (e) { if (e.target === grip || size === 'slim' || size === 'peek' || e.target.closest('.rd-head')) hold(e); }); card.addEventListener('pointermove', drag); card.addEventListener('pointerup', drop); card.addEventListener('pointercancel', drop);
  grip.addEventListener('click', function () { if (!grip.dataset.dragged) { if (size === 'full') to('peek'); else resize(1); } });
  grip.addEventListener('keydown', function (e) { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); resize(e.key === 'ArrowUp' ? 1 : -1); } });
  window.addEventListener('resize', function () { settle(); });
  // Choosing a tab on a panel that is down brings it up: the tabs are at its edge.
  inn.addEventListener('click', function (e) { if (PHONE.matches && size === 'slim' && !e.target.closest('button, a') && !grip.dataset.dragged) to('peek'); });   // a tap on the strip opens it
  inn.addEventListener('click', function (e) { if (PHONE.matches && size === 'peek' && e.target.closest('[role=tab]')) to('half'); });
  // What sits under the map on a wide screen goes behind More on a phone, where there is no under.
  PHONE.addEventListener('change', function () { settle(); map.invalidateSize(); }); settle();
  $('b-more').addEventListener('click', function () { $('more').showModal(); });
  $('b-world').addEventListener('click', function () { $('more').close(); pick(); if (!show.planes) $('t-planes').click(); var c = map.getCenter(); map.setView([25, c.lng], PHONE.matches ? 2 : 3, { animate: false }); });

  // A phone's card covers part of the map: move the map so what was picked is not under it.
  function spot() { return chosen.plane ? dead(chosen.plane) : chosen.ship ? [chosen.ship[3], chosen.ship[4]] : [chosen.field[3], chosen.field[4]]; }
  function uncover() { if (follow || ghost || panned || !chosen || Date.now() < easing) return; var c = clear(), q = map.latLngToContainerPoint(spot()); if (q.x < c.l + 24 || q.x > c.r - 24 || q.y < c.t + 24 || q.y > c.b - 24) aimAt(spot()); }
  map.on('click', function (e) {
    var best = null, near = 24;
    var test = function (what, x, ll, max) { var d = map.latLngToContainerPoint(ll).distanceTo(e.containerPoint); if (d < near && d < (max || 24)) { near = d; best = [what, x]; } };
    fields.forEach(function (f) { test('field', f, [f[3], f[4]], 16); }); seen('ships').forEach(function (s) { test('ship', s, [s[3], s[4]]); }); seen('planes').forEach(function (p) { test('plane', p, dead(p)); });
    note(''); if (best) pick(best[0], best[1]); else pick();
  });
  map.on('dragstart', function () { panned = true; if (follow) { follow = false; settle(); if (chosen) whole(); } });
  function go(what, x) { var pool = what === 'plane' ? planes : what === 'ship' ? ships : fields, now = pool.filter(function (y) { return y[0] === x[0]; })[0] || x; if (now === x) pool.push(x); var i = what === 'plane' ? 4 : 3; map.setView([now[i], now[i + 1]], Math.max(map.getZoom(), what === 'field' ? 11 : 9), { animate: false }); pick(what, now); aimAt(spot()); if ($('more').open) $('more').close(); }

  // ---------- lists of planes and boats: [[row, who, where]], five at a time ----------
  function line2(r, what, name, fn) { var x = r[0]; return add(button('', fn, 'ui-row two'), add(h('span', 'what', name), h('small', '', [r[1], r[2]].filter(Boolean).join('. '))), h('span', 'end ui-num', what === 'plane' ? (x[6] == null ? '' : num(Math.max(0, x[6])) + ' ft') : x[5] > 0.5 ? x[5].toFixed(1) + ' knots' : 'Still')); }
  function pages(host, rows, page, turnTo, row) {
    page = Math.max(0, Math.min(page || 0, Math.ceil(rows.length / 5) - 1)); var l = h('div', 'ui-list'), foot = h('div'); rows.slice(page * 5, page * 5 + 5).forEach(function (r) { l.appendChild(row(r)); });
    host.appendChild(l); foot.innerHTML = ui.pager(page, rows.length, 5, 'data-o'); foot.querySelectorAll('[data-o]').forEach(function (b) { b.addEventListener('click', function () { turnTo(Number(b.dataset.o)); }); }); host.appendChild(foot);
  }

  // ---------- who is out ----------
  var outTab = 'Here', outs = {}, outPage = {};
  function best1(host) {   // of all the planes the page has just now, the ones out at the edges
    var air = planes.filter(function (p) { return !(p[12] & 8) && p[6] != null && p[7] != null; }), l = h('div', 'ui-list'), had = {}; if (air.length < 8) return;
    [['Highest', 6, 1, function (p) { return p[6] < 60000 ? num(p[6]) + ' ft' : ''; }], ['Fastest', 7, 1, function (p) { return p[7] < 750 ? num(Math.round(p[7] * NM)) + ' mph' : ''; }], ['Climbing hardest', 9, 1, function (p) { return p[9] > 300 && p[9] < 12000 ? num(p[9]) + ' ft/min' : ''; }], ['Coming down fastest', 9, -1, function (p) { return p[9] < -300 && p[9] > -12000 ? num(-p[9]) + ' ft/min' : ''; }], ['Slowest', 7, -1, function (p) { return p[7] > 25 && !(p[12] & 2) ? num(Math.round(p[7] * NM)) + ' mph' : ''; }]].forEach(function (k) {
      var top = air.filter(function (p) { return !had[p[0]] && p[k[1]] != null && k[3](p); }).sort(function (a, b) { return (b[k[1]] - a[k[1]]) * k[2]; })[0]; if (!top) return; had[top[0]] = 1;
      l.appendChild(add(button('', function () { $('out').close(); go('plane', top); }, 'ui-row two'), add(h('span', 'what', k[0]), h('small', '', [top[1] || top[2], top[3]].filter(Boolean).join(', '))), h('span', 'end ui-num', k[3](top)))); });
    if (l.children.length) add(host, h('h3', '', world() ? 'Standouts, the whole world' : 'Standouts near here'), l);
  }
  function drawOut() {
    var host = $('out-in'), d = outs[outTab]; host.textContent = ''; document.querySelectorAll('#out-tabs button').forEach(function (b) { b.setAttribute('aria-selected', String(b.textContent === outTab)); });
    if (outTab === 'Here') best1(host);   // these are on the page already, so they wait for nobody
    if (!d) { host.appendChild(h('p', 'ui-empty', 'Asking round')); return; }
    if (d.trouble && d.trouble.length) { host.appendChild(h('h3', 'rd-sos', 'Emergency, anywhere in the world')); var sos = h('div', 'ui-list'); d.trouble.forEach(function (r) { sos.appendChild(line2(r, 'plane', r[0][1] || r[0][2] || r[0][0].toUpperCase(), function () { $('out').close(); go('plane', r[0]); })); }); host.appendChild(sos); }
    var part = function (title, rows, what, name) {
      if (!rows.length) return; var id = outTab + title; host.appendChild(h('h3', '', title + ', ' + rows.length));
      pages(host, rows, outPage[id], function (n) { outPage[id] = n; drawOut(); }, function (r) { return line2(r, what, name(r[0]), function () { $('out').close(); go(what, r[0]); }); }); };
    var plane = function (p) { return [p[1] || p[2] || p[0].toUpperCase(), p[3]].filter(Boolean).join(', '); }, boatName = function (s) { return s[1] || 'Boat ' + s[0]; }, ago = function (s) { return silent(s) ? 'Last heard ' + since(s) : ''; };
    var all = function (label, k, name) { host.appendChild(button(label, function () { $('out').close(); set(k, [name], true); }, 'btn')); };
    if (outTab !== 'Military worldwide') {
      var of = function (role) { return d.planes.filter(function (r) { return r[0][14] === role; }); }, at = function (role) { return d.ships.filter(function (s) { return s[11] === role; }).map(function (s) { return [s, s[2], ago(s)]; }); };
      [['Police in the air', 'police'], ['Air ambulances', 'ambulance'], ['Coastguard in the air', 'rescue'], ['Fire', 'fire'], ['Military in the air', 'military'], ['State flights', 'state']].forEach(function (t) { part(t[0], of(t[1]), 'plane', plane); });
      if (!d.planes.length) host.appendChild(h('p', 'ui-empty', outTab === 'Here' ? 'None of the services in the air within 290 miles of the middle of your map.' : 'Nobody in the air that can be heard.'));
      part('Navy at sea and in port', at('military'), 'ship', boatName); part('Lifeboats', at('rescue'), 'ship', boatName); part('Police, border and fishery patrol', at('police'), 'ship', boatName);
      host.appendChild(h('p', 'ui-dim', 'Only what sends its position. Military and police can switch it off, and warships mostly do at sea.'));
    } else {
      all('Planes on the map', 'planes', 'Military, worldwide'); all('Warships on the map', 'ships', 'Warships, worldwide');
      d.planes.forEach(function (g) { part({ Other: 'Other military', Trainer: 'Trainers', Transport: 'Transports', Helicopter: 'Helicopters', Tiltrotor: 'Tiltrotors', Tanker: 'Tankers', Fighter: 'Fighters', Drone: 'Drones', Bomber: 'Bombers' }[g[0]] || g[0] + 's', g[1], 'plane', plane); });
      part('Warships heard this month', d.fleet.ships.map(function (s) { return [s, '', ago(s)]; }), 'ship', boatName); if (d.fleet.busy) host.appendChild(h('p', 'ui-dim', 'Still calling round the world\'s warships. It takes about half an hour the first time.'));
      host.appendChild(h('p', 'ui-dim', 'Only what sends its position where somebody can hear it, so mostly America and Europe. It is a part of what is flying, never all of it.'));
    }
  }
  function askOut() { var t = outTab; drawOut(); get(t === 'Britain' ? '/radar/services' : t === 'Here' ? '/radar/services?lat=' + map.getCenter().wrap().lat.toFixed(2) + '&lon=' + map.getCenter().wrap().lng.toFixed(2) : '/radar/military', 45000).then(function (d) { outs[t] = d; if (t === outTab) drawOut(); }).catch(function (e) { if (t !== outTab || outs[t]) return; $('out-in').textContent = ''; $('out-in').appendChild(h('p', 'ui-empty', e.message)); }); }
  ['Here', 'Britain', 'Military worldwide'].forEach(function (t) { var b = button(t, function () { outTab = t; askOut(); }, ''); b.setAttribute('role', 'tab'); $('out-tabs').appendChild(b); });
  $('b-out').addEventListener('click', function () { delete outs.Here; $('out').showModal(); askOut(); });

  // ---------- look up: the planes and boats round you, where they are in the sky ----------
  // The phone's sensors say which way its back points; with none, as on a computer, the sky is dragged round instead.
  // Every direction here is a vector of [east, north, up].
  var RAD = Math.PI / 180, WIDE = 62, sky = $('sky'), skyPen = $('sky-pen'), sc = skyPen.getContext('2d'), up = null;   // WIDE: what a phone's camera takes in along its long side, in degrees
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function aim(az, el) { return [Math.sin(az * RAD) * Math.cos(el * RAD), Math.cos(az * RAD) * Math.cos(el * RAD), Math.sin(el * RAD)]; }
  function turn(d) { return ((d + 540) % 360 + 360) % 360 - 180; }   // the short way round, -180 to 180
  function spin(v, d) { var c = Math.cos(d * RAD), s = Math.sin(d * RAD); return [v[0] * c + v[1] * s, v[1] * c - v[0] * s, v[2]]; }   // clockwise from above
  // How the phone is held, from its three angles: which way its back points, and which way is right and up on its screen.
  function held3(a, b, g, screenTurn) {
    var ca = Math.cos(a * RAD), sa = Math.sin(a * RAD), cb = Math.cos(b * RAD), sb = Math.sin(b * RAD), cg = Math.cos(g * RAD), sg = Math.sin(g * RAD), c = Math.cos(screenTurn * RAD), s = Math.sin(screenTurn * RAD);
    var x = [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg, -cb * sg], y = [-cb * sa, ca * cb, sb], z = [cg * sa * sb + ca * sg, sa * sg - ca * cg * sb, cb * cg], mix = function (p, i, q, j) { return [0, 1, 2].map(function (k) { return p[k] * i + q[k] * j; }); };
    return { ahead: z.map(function (v) { return -v; }), right: mix(x, c, y, -s), top: mix(y, c, x, s), edge: y, face: z[2] };
  }
  function felt(e) {
    if (!up || e.beta == null || e.alpha == null) return; var h3 = held3(e.alpha, e.beta, e.gamma, window.orientation != null ? window.orientation : screen.orientation ? screen.orientation.angle : 0), flat = Math.hypot(h3.edge[0], h3.edge[1]);
    // An iPhone's angles start from nowhere in particular, and its compass speaks for the top edge: so the two are lined up while that edge lies well enough to have a direction, and what was found is kept while the phone is held up.
    if (e.webkitCompassHeading != null) { up.poor = e.webkitCompassAccuracy < 0 || e.webkitCompassAccuracy > 30; if (flat > 0.35 && (h3.face > 0.25 || up.off == null)) { var gap = e.webkitCompassHeading - Math.atan2(h3.edge[0], h3.edge[1]) / RAD; up.off = up.off == null ? gap : up.off + turn(gap - up.off) * 0.15; } }
    else if (e.absolute || e.type === 'deviceorientationabsolute') up.off = 0; else return;
    if (!up.held) $('sky-eye').hidden = !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);   // the camera is no use unless the sky moves with it
    var by = up.off + up.east + up.nudge; up.held = { ahead: spin(h3.ahead, by), right: spin(h3.right, by), top: spin(h3.top, by) };
  }
  function pose() { if (up.held) return up.held; var a = up.az, e = up.el; return { ahead: aim(a, e), right: [Math.cos(a * RAD), -Math.sin(a * RAD), 0], top: [-Math.sin(a * RAD) * Math.sin(e * RAD), -Math.cos(a * RAD) * Math.sin(e * RAD), Math.cos(e * RAD)] }; }
  function towards(ll, metres) {   // where to look for a thing from here: the way, how high, and how far in miles. The ground curves away under it.
    var a = up.at[0] * RAD, b = ll[0] * RAD, w = (ll[1] - up.at[1]) * RAD, d = map.distance(up.at, ll);
    return { az: Math.atan2(Math.sin(w) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(w)) / RAD, el: Math.atan2(metres - d * d / 14868000, Math.max(1, d)) / RAD, far: d / 1609.344 };
  }
  function overhead() {   // [{what, x, az, el, far, name, says, then}], the nearest first
    var out = []; if (show.planes) up.planes.forEach(function (p) { if (p[12] & 8 || !(p[6] > 0)) return; var t = towards(dead(p, up.when), p[6] * 0.3048); if (t.el < 0.7 || t.far > 90) return; var q = p.slice(); q[13] += 15; t.then = towards(dead(q, up.when), p[6] * 0.3048); t.what = 'plane'; t.x = p; t.name = p[1] || p[2] || 'Unknown plane'; t.says = num(p[6]) + ' ft, ' + reach(t.far); out.push(t); });
    if (show.ships) (racing ? racers().filter(function (s) { return !silent(s); }) : up.ships).filter(function (s) { return s[5] > 0.5 || ROLE[s[11]] && !silent(s); }).map(function (s) { var t = towards([s[3], s[4]], 0); t.el = Math.max(t.el, -1.5); t.what = 'ship'; t.x = s; t.name = s[1] || 'Boat ' + s[0]; t.says = [s[2], reach(t.far)].filter(Boolean).join(', '); return t; }).filter(function (t) { return t.far < 15; }).sort(function (a, b) { return a.far - b.far; }).slice(0, racing ? 40 : 15).forEach(function (t) { out.push(t); });
    return out.sort(function (a, b) { return a.far - b.far; });
  }
  // The sky behind them is the real one for that place and minute: the sun where it is, the colours that go with it, and by night the bright stars.
  // A star: [hours round, degrees up from the equator, how bright, its name if it is written].
  var STARS = { sir: [6.752, -16.72, 3.2, 'Sirius'], can: [6.399, -52.70, 3, 'Canopus'], arc: [14.261, 19.18, 2.8, 'Arcturus'], rig: [14.660, -60.83, 2.8, 'Alpha Centauri'], veg: [18.616, 38.78, 2.8, 'Vega'], cap: [5.278, 46.0, 2.7, 'Capella'], ori: [5.242, -8.20, 2.6, 'Rigel'], pro: [7.655, 5.22, 2.5, 'Procyon'], ach: [1.629, -57.24, 2.5, 'Achernar'], bet: [5.919, 7.41, 2.5, 'Betelgeuse'], had: [14.064, -60.37, 2.4], alt: [19.846, 8.87, 2.4, 'Altair'], ald: [4.599, 16.51, 2.3, 'Aldebaran'], ant: [16.490, -26.43, 2.3, 'Antares'], spi: [13.420, -11.16, 2.3, 'Spica'], pol: [7.755, 28.03, 2.2, 'Pollux'], fom: [22.961, -29.62, 2.2, 'Fomalhaut'], den: [20.690, 45.28, 2.2, 'Deneb'], reg: [10.139, 11.97, 2.1, 'Regulus'], cas: [7.577, 31.89, 2, 'Castor'], north: [2.530, 89.26, 2, 'North Star'],
    acr: [12.443, -63.10, 2.6], mim: [12.795, -59.69, 2.4], gac: [12.519, -57.11, 2.3, 'Southern Cross'], dec: [12.252, -58.75, 1.7], bel: [5.419, 6.35, 2], min: [5.533, -0.30, 1.9], aln: [5.604, -1.20, 2], alk: [5.679, -1.94, 2], sai: [5.796, -9.67, 1.9], dub: [11.062, 61.75, 2, 'Plough'], mer: [11.031, 56.38, 1.7], phe: [11.897, 53.69, 1.7], meg: [12.257, 57.03, 1.4], ali: [12.900, 55.96, 2], miz: [13.399, 54.93, 1.9], eta: [13.792, 49.31, 2], caph: [0.153, 59.15, 1.8], sch: [0.675, 56.54, 1.8, 'Cassiopeia'], gam: [0.945, 60.72, 1.8], ruc: [1.430, 60.24, 1.6], seg: [1.907, 63.67, 1.3] },
    SHAPES = ['bet alk sai ori min bel bet', 'min aln alk', 'eta miz ali meg phe mer dub meg', 'acr gac', 'mim dec', 'caph sch gam ruc seg'], night3 = null;
  function risen(ra, dec, ll, ms) {   // where something among the stars stands from here just now. Both in degrees
    var turn1 = (280.46061837 + 360.98564736629 * (ms / 864e5 - 10957.5) + ll[1] - ra) * RAD, d = dec * RAD, a = ll[0] * RAD; return { az: Math.atan2(-Math.cos(d) * Math.sin(turn1), Math.sin(d) * Math.cos(a) - Math.cos(d) * Math.cos(turn1) * Math.sin(a)) / RAD, el: Math.asin(Math.sin(a) * Math.sin(d) + Math.cos(a) * Math.cos(d) * Math.cos(turn1)) / RAD };
  }
  function sunIs(ms) { var s = sunAt([0, 0], ms), z = Math.sin(s.el * RAD), n = Math.cos(s.el * RAD) * Math.cos(s.az * RAD), e = Math.cos(s.el * RAD) * Math.sin(s.az * RAD); return { dec: Math.asin(n) / RAD, lon: Math.atan2(e, z) / RAD }; }   // the place it is straight over: from 0, 0 its three directions are the Earth's own
  function sunAt(ll, ms) { var d = ms / 864e5 - 10957.5, g = (357.529 + 0.98560028 * d) * RAD, l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD, e = 23.439 * RAD; return risen(Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) / RAD, Math.asin(Math.sin(e) * Math.sin(l)) / RAD, ll, ms); }
  var LIGHT3 = [[-14, [4, 7, 20], [10, 18, 48], [24, 36, 78], [7, 12, 18]], [-6, [14, 22, 66], [58, 48, 118], [226, 110, 96], [12, 16, 26]], [0, [44, 74, 146], [150, 116, 168], [255, 164, 96], [28, 34, 40]], [10, [32, 104, 196], [92, 164, 232], [186, 224, 248], [40, 66, 54]]];   // the sun's height, and the colours at the top, half way, at the horizon and of the ground
  function skyNow(ll) {   // worked out again every ten seconds: none of it moves faster than that
    if (night3 && Date.now() - night3.when < 10000 && Math.abs(night3.at[0] - ll[0]) + Math.abs(night3.at[1] - ll[1]) < 0.5) return night3; var ms = Date.now(), sun = sunAt(ll, ms), i = 0; while (i < 2 && sun.el > LIGHT3[i + 1][0]) i++; var a = LIGHT3[i], b = LIGHT3[i + 1], t = Math.max(0, Math.min(1, (sun.el - a[0]) / (b[0] - a[0]))), stars = {}; Object.keys(STARS).forEach(function (k) { var p = risen(STARS[k][0] * 15, STARS[k][1], ll, ms); if (p.el > -2) stars[k] = p; });
    return night3 = { when: ms, at: ll, sun: sun, stars: stars, dark: Math.max(0, Math.min(1, (-sun.el - 4) / 8)), hues: [1, 2, 3, 4].map(function (n) { return 'rgb(' + a[n].map(function (v, j) { return Math.round(v + (b[n][j] - v) * t); }).join() + ')'; }) };
  }
  function paintStars(now, spot) {
    if (now.sun.el > -3) { var s = spot(now.sun.az, now.sun.el); if (s) { var glow = sc.createRadialGradient(s.x, s.y, 0, s.x, s.y, 150); glow.addColorStop(0, 'rgba(255,250,225,1)'); glow.addColorStop(0.13, 'rgba(255,240,190,.95)'); glow.addColorStop(0.17, 'rgba(255,214,140,.4)'); glow.addColorStop(1, 'rgba(255,190,110,0)'); sc.fillStyle = glow; sc.fillRect(s.x - 150, s.y - 150, 300, 300); } }
    if (!now.dark) return; sc.globalAlpha = now.dark * 0.35; sc.strokeStyle = '#bcd0ff'; sc.lineWidth = 1;
    SHAPES.forEach(function (l) { var on = false; sc.beginPath(); l.split(' ').forEach(function (k) { var p = now.stars[k] && spot(now.stars[k].az, now.stars[k].el); if (!p) { on = false; return; } if (on) sc.lineTo(p.x, p.y); else sc.moveTo(p.x, p.y); on = true; }); sc.stroke(); });
    sc.font = '500 12px Barlow, system-ui, sans-serif'; Object.keys(now.stars).forEach(function (k) { var p = spot(now.stars[k].az, now.stars[k].el), d = STARS[k]; if (!p) return; sc.globalAlpha = now.dark; sc.fillStyle = '#fff'; sc.beginPath(); sc.arc(p.x, p.y, d[2] * 0.8, 0, 7); sc.fill(); if (d[3]) { sc.globalAlpha = now.dark * 0.6; sc.fillStyle = '#d5e0ff'; sc.fillText(d[3], p.x, p.y + 13); } }); sc.globalAlpha = 1;
  }
  function reach(m) { return (m < 9.5 ? m.toFixed(1) : num(Math.round(m))) + ' miles'; }
  function paintSky() {
    if (!up) return; requestAnimationFrame(paintSky); if (document.hidden) return;
    var r = Math.min(2, window.devicePixelRatio || 1), w = sky.clientWidth, t = sky.clientHeight; if (skyPen.width !== Math.round(w * r) || skyPen.height !== Math.round(t * r)) { skyPen.width = Math.round(w * r); skyPen.height = Math.round(t * r); }
    sc.setTransform(r, 0, 0, r, 0, 0); sc.clearRect(0, 0, w, t); var k = up.scale = Math.max(w, t) / 2 / Math.tan(WIDE / 2 * RAD), at = pose();
    var spot = function (az, el) { var v = aim(az, el), z = dot(v, at.ahead); return z < 0.1 ? null : { x: w / 2 + dot(v, at.right) / z * k, y: t / 2 - dot(v, at.top) / z * k, off: Math.acos(Math.min(1, z)) / RAD }; };
    if ($('sky-cam').hidden) { var gx = at.right[2] / k, gy = -at.top[2] / k, slope = Math.max(1e-9, Math.hypot(gx, gy)); sc.save(); sc.translate(w / 2, t / 2); sc.rotate(Math.atan2(gy, gx)); var now = skyNow(up.at), low1 = -at.ahead[2] / slope, air = sc.createLinearGradient(low1, 0, low1 + k * 1.1, 0); air.addColorStop(0, now.hues[2]); air.addColorStop(0.3, now.hues[1]); air.addColorStop(1, now.hues[0]); sc.fillStyle = air; sc.fillRect(low1 - 1, -1e5, 2e5, 2e5); sc.fillStyle = now.hues[3]; sc.fillRect(-1e5, -1e5, 1e5 + low1, 2e5); sc.restore(); sc.textAlign = 'center'; sc.textBaseline = 'middle'; paintStars(now, spot); }   // the ground: the horizon is a straight line on a flat picture
    // The horizon with the points of the compass, and two fainter lines a third and two thirds of the way up.
    [[0, 'rgba(255,255,255,.75)', 1.5], [30, 'rgba(255,255,255,.18)', 1], [60, 'rgba(255,255,255,.18)', 1]].forEach(function (l) { sc.beginPath(); var pen = false; for (var a = 0; a <= 360; a += 3) { var p = spot(a, l[0]); if (!p) { pen = false; continue; } if (pen) sc.lineTo(p.x, p.y); else sc.moveTo(p.x, p.y); pen = true; } sc.strokeStyle = l[1]; sc.lineWidth = l[2]; sc.stroke(); });
    sc.textAlign = 'center'; sc.textBaseline = 'middle'; ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].forEach(function (n, i) { var p = spot(i * 45, 0); if (!p) return; sc.font = (n.length < 2 ? '700 24px ' : '600 16px ') + '"Barlow Condensed", system-ui, sans-serif'; sc.fillStyle = n.length < 2 ? SIGN : '#fff'; sc.fillText(n, p.x, p.y + 20); });
    var all = up.all = overhead(), taken = [], mid = null; all.forEach(function (o) { o.on = spot(o.az, o.el); if (o.on && (o.on.x < -20 || o.on.y < -20 || o.on.x > w + 20 || o.on.y > t + 20)) o.on = null; if (o.on && o.on.off < 9 && (!mid || o.on.off < mid.on.off)) mid = o; });
    if (mid) taken.push(tell(mid, true)); all.forEach(function (o) { if (o.on && o !== mid) tell(o); });
    all.slice().reverse().forEach(function (o) {
      if (!o.on) return; var p = o.on, on = o === mid, plane = o.what === 'plane', role = ROLE[o.x[plane ? 14 : 11]], big = plane ? Math.max(0.8, Math.min(2.2, 14 / (o.far + 4))) : 0.9, next = plane && spot(o.then.az, o.then.el), a = next ? Math.atan2(next.x - p.x, p.y - next.y) : 0;
      if (on) { var c0 = ctx; ctx = sc; lock(p.x, p.y); ctx = c0; }
      if (role) { sc.beginPath(); sc.arc(p.x, p.y, 13 * big, 0, 7); sc.fillStyle = role[0]; sc.fill(); }
      sc.save(); sc.translate(p.x, p.y); sc.rotate(a); sc.scale(big, big); sc.lineWidth = 1.6 / big; sc.strokeStyle = 'rgba(8,14,26,.9)'; var body = plane ? shape(o.x) : craft(o.x); sc.stroke(body); sc.fillStyle = role ? '#fff' : plane ? tint(o.x) : crew[o.x[0]] ? crew[o.x[0]].hue : '#3fe0c5'; sc.fill(body); sc.restore();
    });
    function tell(o, on) {   // its name and height under it, or over it if another's are there already, or not at all
      sc.font = '700 16px "Barlow Condensed", system-ui, sans-serif'; var wide = Math.max(sc.measureText(o.name).width, sc.measureText(o.says).width) + 14, x = o.on.x, y = o.on.y + 24, b = null; [y, y - 86].some(function (top) { var c = [x - wide / 2, top, x + wide / 2, top + 36]; if (!on && taken.some(function (q) { return c[0] < q[2] && c[2] > q[0] && c[1] < q[3] && c[3] > q[1]; })) return false; y = top; b = c; return true; }); if (!b) return; if (!on) taken.push(b);
      sc.fillStyle = on ? SIGN : 'rgba(11,13,17,.86)'; sc.beginPath(); sc.roundRect(b[0], b[1], wide, 36, 4); sc.fill(); sc.fillStyle = on ? '#0b0d11' : '#fff'; sc.fillText(o.name, x, y + 11); sc.font = '500 12px Barlow, system-ui, sans-serif'; sc.fillStyle = on ? '#2b2a22' : '#c3cad6'; sc.fillText(o.says, x, y + 26); return b;
    }
    if (Date.now() - up.said > 400) { up.said = Date.now(); saySky(mid, at); }
  }
  function saySky(mid, at) {   // in words what is in the middle, or which way to turn for something
    var t, b = $('sky-pick'), seenNow = up.all.some(function (o) { return o.on; }), az = Math.atan2(at.ahead[0], at.ahead[1]) / RAD, el = Math.asin(Math.max(-1, Math.min(1, at.ahead[2]))) / RAD;
    if (!up.heard) t = 'Listening for what is up there';
    else if (!up.all.length) t = 'Nothing in the sky near ' + (up.mine ? 'you' : 'there') + ' that can be heard just now.';
    else if (!seenNow) { var o = up.all.filter(function (x) { return x.what === 'plane'; })[0] || up.all[0], side = turn(o.az - az), rise = o.el - el; t = o.name + ' is ' + [Math.abs(side) < 12 ? '' : Math.abs(side) > 150 ? 'behind you' : 'to the ' + (side > 0 ? 'right' : 'left'), rise > 12 ? 'higher up' : rise < -12 ? 'lower down' : ''].filter(Boolean).join(', ') + '.'; }
    else if (up.poor) t = 'The compass is unsure. Move the phone in a figure of eight, or drag to line it up.';
    else t = up.held ? up.nudge ? 'Lined up by hand' : 'Out of line? Drag it to fit.' : (up.mine ? '' : 'Your location is off, so this is the sky over the middle of your map. ') + (up.still && PHONE.matches ? 'Motion is off for this site, so drag to look round.' : 'Drag to look round.');
    if ($('sky-say').textContent !== t) $('sky-say').textContent = t; var name = mid ? 'More about ' + mid.name : ''; b.hidden = !mid; if (b.textContent !== name) b.textContent = name; up.mid = mid;
  }
  function askSky() {
    if (!up || document.hidden) return; var me2 = up, la = up.at[0], lo = up.at[1], fail = function (e) { if (up === me2 && !up.heard) $('sky-say').textContent = e.message; up && (up.said = Date.now() + 3000); };
    if (show.planes) get('/radar/planes?lat=' + la.toFixed(3) + '&lon=' + lo.toFixed(3) + '&nm=75').then(function (d) { if (up !== me2) return; up.planes = d.planes; up.when = Date.now() - (d.now - d.at) * 1000; if (!up.heard && !up.held) { up.heard = true; face(); } up.heard = true; }).catch(fail);
    if (show.ships && (!up.sea || Date.now() - up.sea > 20000)) { up.sea = Date.now(); get('/radar/ships?' + box(L.latLng(la, lo).toBounds(48000))).then(function (d) { if (up === me2) { up.ships = d.ships; if (!show.planes) up.heard = true; } }).catch(fail); }
  }
  function face() { var o = overhead().filter(function (x) { return x.what === 'plane'; }).sort(function (a, b) { return b.el - a.el; })[0]; if (o) { up.az = o.az; up.el = Math.max(4, Math.min(80, o.el)); } }   // with no sensors, begin at the one highest in the sky
  function stand(ll, mine) { if (!up) return; up.at = ll; up.mine = mine; up.sea = 0; get('/radar/north?lat=' + ll[0].toFixed(1) + '&lon=' + ll[1].toFixed(1)).then(function (d) { if (up) up.east = d.east; }).catch(function () {}); askSky(); }
  var FEEL = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
  $('b-sky').addEventListener('click', function () {
    var c = map.getCenter().wrap(); up = { at: me || [c.lat, c.lng], mine: !!me, az: 0, el: 25, east: 0, nudge: 0, off: null, planes: [], ships: [], all: [], when: Date.now(), said: 0 }; sky.hidden = false; $('sky-pick').hidden = $('sky-eye').hidden = true; $('sky-say').textContent = 'Finding where you are'; skyPen.focus({ preventScroll: true });
    // An iPhone asks before it says how it is held, and only straight after a tap.
    var D = window.DeviceOrientationEvent, asked = D && D.requestPermission ? D.requestPermission().catch(function () { return 'denied'; }) : Promise.resolve('granted'); asked.then(function (a) { if (!up) return; if (a === 'granted') window.addEventListener(FEEL, felt); else up.still = true; });
    if (me) stand(me, true); else if (!navigator.geolocation) stand(up.at, false); else locate(function (ll) { stand(ll, true); }, function () { if (up) stand(up.at, false); });
    up.timer = setInterval(askSky, 5000); requestAnimationFrame(paintSky);
  });
  function shutSky() { if (!up) return; clearInterval(up.timer); up = null; window.removeEventListener(FEEL, felt); eye(false); sky.hidden = true; $('b-sky').focus({ preventScroll: true }); }
  function eye(on) {   // the camera behind it. The picture stays in the phone
    var v = $('sky-cam'), b = $('sky-eye'); if (v.srcObject) v.srcObject.getTracks().forEach(function (t) { t.stop(); }); v.srcObject = null; v.hidden = true; b.setAttribute('aria-pressed', 'false'); if (!on) return;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }).then(function (s) { if (!up) { s.getTracks().forEach(function (t) { t.stop(); }); return; } v.srcObject = s; v.hidden = false; b.setAttribute('aria-pressed', 'true'); return v.play(); }).catch(function (e) { ui.toast(e.name === 'NotAllowedError' ? 'The camera is off for this site. Allow it in the browser\'s settings.' : 'No camera could be opened', 'err'); });
  }
  $('sky-eye').addEventListener('click', function () { eye(this.getAttribute('aria-pressed') !== 'true'); });
  $('sky-shut').addEventListener('click', shutSky);
  function open1(o) { shutSky(); go(o.what, o.x); }
  $('sky-pick').addEventListener('click', function () { if (up && up.mid) open1(up.mid); });
  function swing(dx, dy) { if (up.held) up.nudge -= dx; else { up.az -= dx; up.el = Math.max(-5, Math.min(88, up.el + dy)); } }
  var pull = null; skyPen.addEventListener('pointerdown', function (e) { pull = { x: e.clientX, y: e.clientY, far: 0 }; skyPen.setPointerCapture(e.pointerId); });
  skyPen.addEventListener('pointermove', function (e) { if (!pull || !up) return; var dx = e.clientX - pull.x, dy = e.clientY - pull.y; pull.far += Math.abs(dx) + Math.abs(dy); pull.x = e.clientX; pull.y = e.clientY; if (pull.far > 6) swing(dx / up.scale / RAD, dy / up.scale / RAD); });
  skyPen.addEventListener('pointerup', function (e) { var p = pull; pull = null; if (!p || p.far > 6 || !up) return; var hit = up.all.filter(function (o) { return o.on; }).map(function (o) { return { o: o, d: Math.min(Math.hypot(o.on.x - e.clientX, o.on.y - e.clientY), Math.hypot(o.on.x - e.clientX, o.on.y + 40 - e.clientY)) }; }).sort(function (a, b) { return a.d - b.d; })[0]; if (hit && hit.d < 36) open1(hit.o); });
  skyPen.addEventListener('pointercancel', function () { pull = null; });
  document.addEventListener('keydown', function (e) { if (!up) return; var k = { ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key]; if (e.key === 'Escape') shutSky(); else if (k && e.target === skyPen) { e.preventDefault(); swing(k[0], k[1]); } });

  // ---------- ride along: the ground tilted away under the plane, as if from just behind it ----------
  // Everything in it is in one space, in pixels of the ground's own map: x to the right, y away from you, z up. The browser tilts the two maps
  // (a sharp one round the plane, a coarse one ahead of it out to the haze, neither ever reaching behind you, which a browser may not draw) and `onto` puts what is painted over them in the same place.
  var ride = null, rideBox = $('ride'), rp = $('ride-pen').getContext('2d'), DEEP = 900, NEAR = 900, FAR4 = 3600, SMALL = window.devicePixelRatio >= 2 ? 0.5 : 1;   // SMALL: the ground is laid at half size and stretched, which is half the work. A phone is dense enough that nothing is lost
  // A plane as flat faces, two units long, nose at y = 1: [[points], colour, outside of something round]. Built once for each sort.
  var frames = {};
  function frame(p) {
    var four = /^(A38|B74|A34|C17|A124|IL76|IL96)/.test(p[3]), sort = p[12] & 2 ? 'copter' : p[11] === 6 ? 'jet' : p[11] === 1 || /^(C1[5-8]|C20|P28|PA|SR2|DA4|DV2)/.test(p[3]) ? 'light' : four ? 'four' : 'two'; if (frames[sort]) return frames[sort];
    var out = [], WHITE = [238, 241, 246], WING = [188, 197, 210], DARK = [40, 48, 62], FIN = null;   // no colour of its own: the colour of its height
    var round = function (rings, hue, n) { n = n || 12; for (var i = 0; i < rings.length - 1; i++) for (var k = 0; k < n; k++) { var at2 = function (r, j) { var t = j / n * 2 * Math.PI; return [(r[3] || 0) + Math.sin(t) * r[1], r[0], (r[2] || 0) + Math.cos(t) * r[1]]; }, a = rings[i], b = rings[i + 1]; out.push([[at2(a, k), at2(a, k + 1), at2(b, k + 1), at2(b, k)], typeof hue === 'function' ? hue(i, k, n) : hue, true]); } };
    var both = function (pts, hue) { out.push([pts, hue]); out.push([pts.map(function (q) { return [-q[0], q[1], q[2]]; }), hue]); };
    var pod = function (x, y, z, r) { [x, -x].forEach(function (v) { round([[y, r * 0.8, z, v], [y - 0.03, r, z, v], [y - 0.15, r, z, v], [y - 0.24, r * 0.6, z, v]], function (i) { return i ? FIN : DARK; }, 9); out.push([[0, 1, 2, 3, 4, 5, 6, 7].map(function (j) { var t = j / 8 * 2 * Math.PI; return [v + Math.sin(t) * r * 0.8, y, z + Math.cos(t) * r * 0.8]; }), DARK]); }); };
    var glass = function (from, to2) { return function (i, k, n) { return i >= from && i < to2 && (k < 2 || k >= n - 2) ? DARK : WHITE; }; };
    if (sort === 'copter') {
      round([[0.62, 0.03, -0.05], [0.5, 0.15, -0.03], [0.25, 0.21, 0], [-0.05, 0.2, 0.02], [-0.28, 0.1, 0.06], [-0.95, 0.03, 0.1]], glass(0, 2)); out.push([[[0, -0.86, 0.08], [0, -1, 0.34], [0, -1.08, 0.34], [0, -1.02, 0.08]], FIN]); both([[0.16, 0.4, -0.27], [0.19, 0.4, -0.27], [0.19, -0.3, -0.27], [0.16, -0.3, -0.27]], DARK);
    } else if (sort === 'jet') {
      round([[1, 0.01], [0.8, 0.05], [0.5, 0.085], [0, 0.11], [-0.6, 0.11], [-0.85, 0.075]], glass(1, 2)); both([[0.08, 0.3, 0], [0.62, -0.5, 0], [0.62, -0.62, 0], [0.08, -0.6, 0]], WING); both([[0.07, -0.6, 0], [0.34, -0.88, 0], [0.34, -0.98, 0], [0.07, -0.86, 0]], WING); both([[0.05, -0.45, 0.08], [0.13, -0.76, 0.38], [0.13, -0.9, 0.38], [0.05, -0.8, 0.08]], FIN);
    } else if (sort === 'light') {
      round([[0.72, 0.03], [0.68, 0.09], [0.4, 0.12], [0.1, 0.14, 0.02], [-0.2, 0.11, 0.02], [-0.95, 0.03, 0.05]], glass(2, 3)); both([[0.05, 0.34, 0.16], [1.12, 0.28, 0.2], [1.12, 0.06, 0.2], [0.05, 0.02, 0.16]], WING); both([[0.02, -0.76, 0.06], [0.4, -0.8, 0.06], [0.4, -0.97, 0.06], [0.02, -0.98, 0.06]], WING); out.push([[[0, -0.66, 0.07], [0, -0.88, 0.36], [0, -1, 0.36], [0, -0.98, 0.06]], FIN]);
    } else {
      round([[1, 0.012, -0.03], [0.97, 0.045, -0.022], [0.92, 0.074, -0.012], [0.86, 0.092, -0.004], [0.76, 0.104], [0.3, 0.106], [-0.45, 0.106], [-0.7, 0.085, 0.02], [-0.9, 0.045, 0.05], [-1, 0.016, 0.065]], glass(1, 3));
      both([[0.08, 0.34, -0.05], [0.4, 0.09, -0.025], [0.98, -0.26, 0.05], [0.98, -0.36, 0.05], [0.42, -0.14, -0.025], [0.08, -0.2, -0.05]], WING); both([[0.98, -0.26, 0.05], [1.02, -0.36, 0.17], [1.02, -0.42, 0.17], [0.98, -0.36, 0.05]], FIN);
      both([[0.04, -0.72, 0.05], [0.37, -0.93, 0.08], [0.37, -1.01, 0.08], [0.04, -0.93, 0.05]], WING); out.push([[[0, -0.6, 0.1], [0, -0.7, 0.16], [0, -0.92, 0.44], [0, -1.04, 0.44], [0, -0.96, 0.07]], FIN]); pod(0.34, 0.3, -0.12, 0.056); if (four) pod(0.63, 0.1, -0.09, 0.05);
    }
    return frames[sort] = { sort: sort, faces: out, tips: sort === 'copter' ? [0.2, 0.1, 0] : sort === 'jet' ? [0.62, -0.55, 0] : sort === 'light' ? [1.12, 0.17, 0.2] : [1.02, -0.38, 0.17] };
  }
  function onto(x, y, z) {   // from that space to the screen, and how much smaller for being further off. Nothing if it is behind you
    var s = ride.sin, c = ride.cos, deep = y * s - z * c, k = DEEP / (DEEP + deep); return deep < -DEEP + 60 ? null : [ride.cx + x * k, ride.cy - (y * c + z * s) * k, k, deep];
  }
  function lie(ll) {   // a place on the ground, as x and y from the plane
    var m = ride.per, e = (((ll[1] - ride.ll[1] + 540) % 360 + 360) % 360 - 180) * 111320 * Math.cos(ride.ll[0] * RAD) / m, n = (ll[0] - ride.ll[0]) * 110574 / m, a = ride.look * RAD; return [e * Math.cos(a) - n * Math.sin(a), e * Math.sin(a) + n * Math.cos(a)];
  }
  function ground(el, coarse) {   // one of the two maps, moved along under it
    var m = L.map(el, { zoomControl: false, attributionControl: false, dragging: false, keyboard: false, scrollWheelZoom: false, doubleClickZoom: false, touchZoom: false, boxZoom: false, fadeAnimation: false, zoomAnimation: false, trackResize: false, zoomSnap: 0 }), scale = (coarse ? 2 : 1) * SMALL, mid = null, at2 = null;
    L.tileLayer('/radar/tile/sat/{z}/{x}/{y}', { maxZoom: 18, minNativeZoom: 3, maxNativeZoom: 17, updateWhenIdle: false, keepBuffer: 1 }).addTo(m);
    return { gone: function () { m.remove(); }, go: function (ll, z, look) { var on = coarse ? 1650 : 0, x = Math.sin(look * RAD) * on, y = -Math.cos(look * RAD) * on, q = m.project(ll, z).add([x, y]); if (coarse) { z--; q = q.divideBy(2); } if (at2 !== z || !mid || Math.hypot(q.x - mid.x, q.y - mid.y) > 90) { m.setView(m.unproject(q, z), z, { animate: false }); at2 = z; mid = m.project(m.getCenter(), z); } el.style.transform = 'translate3d(' + (x * SMALL).toFixed(2) + 'px,' + (y * SMALL).toFixed(2) + 'px,0) scale(' + scale + ') translate3d(' + (mid.x - q.x).toFixed(2) + 'px,' + (mid.y - q.y).toFixed(2) + 'px,0)'; } };
  }
  function rideOn() {
    if (!chosen || !chosen.plane) return; if (!follow) track(true); rideBox.hidden = false; document.body.classList.add('riding');
    ride = { near: ground($('ride-near')), far: ground($('ride-far'), true), orbit: 0, tilt: 67, zoom: 0, front: false, roll: 0, pitch: 0, high: null, ft: null, look: null, then: 0, told: 0, began: performance.now() }; rideBox.classList.remove('plain'); seat(false); rideSay(); $('ride-pen').focus({ preventScroll: true }); requestAnimationFrame(rideStep);
  }
  function seat(front) { if (!ride) return; ride.front = front; ride.orbit = 0; ride.tilt = 67; rideBox.classList.toggle('front', front); $('ride-seat').textContent = front ? 'From behind' : 'From the cockpit'; $('ride-pen').setAttribute('aria-label', front ? 'The view from the cockpit. The arrow keys look left and right.' : 'The plane from behind. The arrow keys go round it.'); }
  function rideOff() { if (!ride) return; ride.near.gone(); ride.far.gone(); ['ride-near', 'ride-far'].forEach(function (id) { var e = $(id), n = e.cloneNode(false); n.className = ''; n.removeAttribute('style'); e.replaceWith(n); }); ride = null; rideBox.hidden = true; document.body.classList.remove('riding'); map.invalidateSize(); easing = 0; draw(); }
  function rideSay() {   // the words and figures over it
    if (!ride || !chosen || !chosen.plane) return; var p = chosen.plane, w = more && more.flight, c = chosen.cockpit || {}, name = w && /^[A-Z0-9]{2}\d{1,4}$/.test(w.number || '') ? w.number : p[1] || p[2] || 'Unknown plane', host = $('ride-name'), old = (Date.now() - at) / 1000 + p[13];
    if (host.dataset.t !== name) { host.dataset.t = name; host.textContent = ''; host.setAttribute('aria-label', name); host.appendChild(flaps(name, 'ride')); }
    var left = w && w.to ? miles(dead(p), w.to.at) : null; $('ride-way').textContent = w && w.from && w.to ? w.from.town + ' to ' + w.to.town + (left != null ? ', ' + num(Math.round(left)) + ' miles to go' : '') : more && more.aircraft && more.aircraft.type || p[3];
    $('ride-over').textContent = old > 60 ? 'Not heard for ' + Math.round(old / 60) + ' min. It is out of range, or down.' : c.over || ''; var f = $('ride-figs'); f.textContent = ''; f.appendChild(big());
  }
  function rideStep(t) {
    if (!ride) return; requestAnimationFrame(rideStep); if (document.hidden) return; if (!chosen || !chosen.plane) { rideOff(); return; }
    var p = chosen.plane, r = ride, w = rideBox.clientWidth, tallR = rideBox.clientHeight, dt = Math.min(0.1, (t - r.then) / 1000 || 0.016), ease = 1 - Math.exp(-dt * 1.6), down1 = p[12] & 8, to2 = nose(p) || 0; r.then = t;
    r.ll = dead(p); r.look = to2 + r.orbit; var banked = chosen.cockpit && chosen.cockpit.roll || 0, climb = p[9] && p[7] > 40 ? Math.atan(p[9] / (p[7] * 101.3)) / RAD : 0; r.roll += (banked - r.roll) * ease; r.pitch += (Math.max(-14, Math.min(14, climb * 1.6)) - r.pitch) * ease; var ft3 = down1 ? 0 : p[6] || 0; r.ft = r.ft == null ? ft3 : r.ft + (ft3 - r.ft) * ease;
    var z = Math.max(9, Math.min(17, (r.ft < 1500 ? 15 : r.ft < 6000 ? 14 : r.ft < 18000 ? 13 : 12) + r.zoom)); r.per = 40075016 * Math.cos(r.ll[0] * RAD) / Math.pow(2, z + 8); r.up = down1 ? 9 : 26 + 125 * Math.min(1, r.ft / 38000); var tilt = r.tilt; r.cx = w / 2; r.cy = tallR * (w < tallR ? 0.63 : 0.7);
    if (r.front) {   // from its own window, and true to size: the eye is as high over the ground as the plane is, and the middle of the picture is the ground some way ahead
      var high = Math.max(r.ft * 0.3048, 60), round1 = 40075016 * Math.cos(r.ll[0] * RAD) / 256; z = Math.max(8, Math.min(17, Math.round(Math.log2(round1 * DEEP * 0.17 / high) * 20) / 20)); r.per = round1 / Math.pow(2, z); tilt = Math.acos(Math.max(0.07, Math.min(0.5, high / r.per / DEEP))) / RAD;
      var on = DEEP * Math.sin(tilt * RAD) * r.per / 111320; r.ll = [Math.max(-85, Math.min(85, r.ll[0] + on * Math.cos(r.look * RAD))), r.ll[1] + on * Math.sin(r.look * RAD) / Math.max(0.05, Math.cos(r.ll[0] * RAD))]; r.cy = tallR * 0.5 + r.pitch * 5;
    }
    r.sin = Math.sin(tilt * RAD); r.cos = Math.cos(tilt * RAD); r.lean = r.front ? -r.roll * Math.cos(r.orbit * RAD) : 0;
    // Everything is four times as big and four times as far off, which looks exactly the same: Safari drops what comes too near the eye
    var fl = $('ride-floor'), sc3 = $('ride-scene'); sc3.style.perspectiveOrigin = r.cx + 'px ' + r.cy + 'px'; fl.style.left = r.cx + 'px'; fl.style.top = r.cy + 'px'; fl.style.transform = 'translateZ(-' + DEEP * 3 + 'px) scale3d(4,4,4) rotateZ(' + r.lean.toFixed(2) + 'deg) rotateX(' + tilt.toFixed(2) + 'deg) scale(' + 1 / SMALL + ')'; $('ride-turn').style.transform = 'rotate(' + (-r.look).toFixed(3) + 'deg)';
    r.slow = (r.slow || 0.02) * 0.98 + dt * 0.02; if (r.slow > 0.045 && t - r.began > 4000) rideBox.classList.add('plain');   // a phone that cannot keep up gets it simpler: no soft edge, fewer dots
    r.near.go(r.ll, z, r.look); r.far.go(r.ll, z, r.look); ridePaint(p, w, tallR);
    if (t - r.told > 1000) { r.told = t; rideSay(); glide(); }
  }
  function ridePaint(p, w, tallR) {
    var r = ride, d = rideBox.classList.contains('plain') ? 1 : Math.min(2, window.devicePixelRatio || 1), pen3 = $('ride-pen'); if (pen3.width !== Math.round(w * d) || pen3.height !== Math.round(tallR * d)) { pen3.width = Math.round(w * d); pen3.height = Math.round(tallR * d); } rp.setTransform(d, 0, 0, d, 0, 0); rp.clearRect(0, 0, w, tallR); if (r.lean) { rp.translate(r.cx, r.cy); rp.rotate(r.lean * RAD); rp.translate(-r.cx, -r.cy); }
    var now = skyNow(r.ll), level = r.cy - DEEP * r.cos / r.sin, dark = now.dark, hue = function (s, a) { return s.replace('rgb', 'rgba').replace(')', ',' + a + ')'); };
    if (rideBox.dataset.sky !== now.hues[2]) { rideBox.dataset.sky = now.hues[2]; rideBox.style.background = 'linear-gradient(' + now.hues[2] + ' 45%, #38402f 65%)'; }   // past the edge of the ground there is only haze
    if (now.sun.el < 4) { rp.fillStyle = 'rgba(3,7,24,' + (0.5 * Math.max(0, Math.min(1, (4 - now.sun.el) / 14))).toFixed(3) + ')'; rp.fillRect(-w, level, w * 3, tallR * 2); }   // evening and night fall on the ground too
    var sky3 = rp.createLinearGradient(0, level - Math.max(260, level), 0, level); sky3.addColorStop(0, now.hues[0]); sky3.addColorStop(0.62, now.hues[1]); sky3.addColorStop(1, now.hues[2]); rp.fillStyle = sky3; rp.fillRect(-w, -tallR, w * 3, Math.max(0, tallR + level + 1));
    rp.save(); rp.beginPath(); rp.rect(-w, -tallR, w * 3, Math.max(0, tallR + level)); rp.clip(); rp.textAlign = 'center'; rp.textBaseline = 'middle'; var was = sc; sc = rp; paintStars(now, function (az, el) { var a = (az - r.look) * RAD, e = el * RAD, y = Math.cos(a) * Math.cos(e), z = Math.sin(e), deep = y * r.sin - z * r.cos; return deep < 0.12 ? null : { x: r.cx + Math.sin(a) * Math.cos(e) / deep * DEEP, y: r.cy - (y * r.cos + z * r.sin) / deep * DEEP }; }); sc = was; rp.restore();
    var haze = rp.createLinearGradient(0, level, 0, level + 230); haze.addColorStop(0, hue(now.hues[2], 1)); haze.addColorStop(0.36, hue(now.hues[2], 0.96)); haze.addColorStop(0.6, hue(now.hues[2], 0.42)); haze.addColorStop(1, hue(now.hues[2], 0)); rp.fillStyle = haze; rp.fillRect(-w, level, w * 3, 230);
    // Where it has been, at the height it was, falling to the ground where the ground is
    var lift = function (ft) { return r.front ? (ft || 0) * 0.3048 / r.per : ft == null ? r.up : 26 + 125 * Math.min(1.2, Math.max(0, ft) / 38000); }, pts = line && !line.sea && !r.front ? line.path.slice(-160).filter(function (q) { return Math.abs(q[0] - r.ll[0]) < 4; }) : []; rp.lineCap = 'round'; rp.lineJoin = 'round';
    var ribbon = pts.map(function (q) { var g = lie(q); return { q: Math.hypot(g[0], g[1]) < FAR4 ? onto(g[0], g[1], lift(q[2])) : null, ft: q[2] }; }).concat(r.front ? [] : [{ q: onto(0, 0, r.up), ft: p[6] }]);
    for (var i = 0; i < ribbon.length - 1; i++) { var a = ribbon[i].q, b = ribbon[i + 1].q; if (!a || !b) continue; [[9, 0.2], [2.6, 0.95]].forEach(function (x) { rp.globalAlpha = x[1] * Math.min(1, b[2] * 1.4); rp.lineWidth = Math.max(0.8, x[0] * b[2]); rp.strokeStyle = band(ribbon[i + 1].ft); rp.beginPath(); rp.moveTo(a[0], a[1]); rp.lineTo(b[0], b[1]); rp.stroke(); }); } rp.globalAlpha = 1;
    var tags = []; fields.forEach(function (f) { var g = lie([f[3], f[4]]), q = Math.hypot(g[0], g[1]) < FAR4 && onto(g[0], g[1], 0); if (q && q[1] > level + 24) tags.push({ q: q, f: f }); });
    seen('ships').forEach(function (o) { var g = lie([o[3], o[4]]), q = Math.hypot(g[0], g[1]) < NEAR * 1.6 && onto(g[0], g[1], 0); if (q) tags.push({ q: q, s: o, g: g }); });
    seen('planes').forEach(function (o) { if (o[0] === p[0] || o[12] & 8) return; var g = lie(dead(o)), q = Math.hypot(g[0], g[1]) < FAR4 && onto(g[0], g[1], lift(o[6])); if (q) tags.push({ q: q, p: o, foot: onto(g[0], g[1], 0), g: g }); });
    tags.sort(function (x, y) { return y.q[3] - x.q[3]; }); var self = r.front, took = r.front ? [] : [[r.cx - 100, r.cy - r.up * r.sin - 50, r.cx + 100, r.cy + 20]];
    tags.forEach(function (o) { if (!self && o.q[3] < -r.up * r.cos) { self = true; body(p, now); } rideOther(o, took); }); if (!self) body(p, now);
  }
  function rideOther(o, took) {   // another plane, at its own height with a thread to the ground, or the sign of an airport
    var q = o.q; if (q[0] < -40 || q[0] > rideBox.clientWidth + 40) return; if (o.f) { var c0 = ctx; ctx = rp; label({ x: q[0], y: q[1] }, o.f[1] || o.f[0], false); ctx = c0; return; }
    if (o.s) { var bow = o.s[5] > 0.5 ? ((o.s[6] || 0) - ride.look) * RAD : 0, tip1 = onto(o.g[0] + Math.sin(bow) * 40, o.g[1] + Math.cos(bow) * 40, 0); rp.save(); rp.translate(q[0], q[1]); var kb = ride.front ? 0.45 * Math.min(1, q[2]) : q[2]; rp.scale(kb * 0.95, kb * 0.5); if (tip1) rp.rotate(Math.atan2(tip1[0] - q[0], (q[1] - tip1[1]) * 1.9)); rp.lineWidth = 2; rp.strokeStyle = 'rgba(8,14,26,.8)'; rp.stroke(craft(o.s)); rp.fillStyle = crew[o.s[0]] ? crew[o.s[0]].hue : ROLE[o.s[11]] ? ROLE[o.s[11]][0] : '#3fe0c5'; rp.fill(craft(o.s)); rp.restore(); return; }   // a boat, flat on the water
    var k = Math.max(0.5, Math.min(1.7, q[2] * 1.5)), ahead = nose(o.p) == null ? 0 : (nose(o.p) - ride.look) * RAD, tip = onto(o.g[0] + Math.sin(ahead) * 40, o.g[1] + Math.cos(ahead) * 40, 0), c = ROLE[o.p[14]] ? ROLE[o.p[14]][0] : tint(o.p); if (o.foot) { rp.strokeStyle = 'rgba(255,255,255,.3)'; rp.lineWidth = 1; rp.beginPath(); rp.moveTo(q[0], q[1]); rp.lineTo(o.foot[0], o.foot[1]); rp.stroke(); }
    rp.save(); rp.translate(q[0], q[1]); if (tip && o.foot) { rp.scale(1, 0.62); rp.rotate(Math.atan2(tip[0] - o.foot[0], (o.foot[1] - tip[1]) / 0.62)); } rp.scale(k, k); rp.lineWidth = 2; rp.strokeStyle = 'rgba(8,14,26,.85)'; rp.stroke(shape(o.p)); rp.fillStyle = c; rp.fill(shape(o.p)); rp.restore();
    var name = o.p[1] || o.p[2]; rp.font = '700 13px "Barlow Condensed", system-ui, sans-serif'; var wide = rp.measureText(name).width, b = [q[0] - wide / 2 - 4, q[1] - 31, q[0] + wide / 2 + 4, q[1] - 14]; if (!name || q[2] < 0.24 || took.some(function (x) { return b[0] < x[2] && b[2] > x[0] && b[1] < x[3] && b[3] > x[1]; })) return; took.push(b); rp.textAlign = 'center'; rp.textBaseline = 'middle'; rp.lineWidth = 3; rp.strokeStyle = 'rgba(6,9,16,.8)'; rp.strokeText(name, q[0], q[1] - 22); rp.fillStyle = '#fff'; rp.fillText(name, q[0], q[1] - 22);
  }
  function body(p, now) {   // the plane itself: turned, tipped and banked as it is, lit by the sun where that is
    var r = ride, f = frame(p), size1 = Math.min(rideBox.clientWidth, 560) * (f.sort === 'light' || f.sort === 'copter' ? 0.17 : 0.21), yaw = -r.orbit * RAD, cr = Math.cos(r.roll * RAD), sr = Math.sin(r.roll * RAD), cq = Math.cos(r.pitch * RAD), sq = Math.sin(r.pitch * RAD), ca = Math.cos(yaw), sa = Math.sin(yaw);
    var turn3 = function (q) { var x = q[0] * cr + q[2] * sr, z = q[2] * cr - q[0] * sr, y = q[1] * cq - z * sq; z = q[1] * sq + z * cq; return [(x * ca + y * sa) * size1, (y * ca - x * sa) * size1, z * size1]; };
    var up3 = now.sun.el > 0, sunA = ((up3 ? now.sun.az : -40 + r.look) - r.look) * RAD, sunE = (up3 ? Math.max(18, now.sun.el) : 60) * RAD, light = [Math.sin(sunA) * Math.cos(sunE), Math.cos(sunA) * Math.cos(sunE), Math.sin(sunE)], far3 = Math.min(1.6, 1 / Math.tan(sunE)) * r.up, dim3 = 1 - 0.5 * now.dark, own = tint(p).match(/\d+/g); own = own && own.length === 3 ? own.map(Number) : [255, 198, 26];
    rp.fillStyle = 'rgba(0,3,12,' + (0.42 - 0.2 * Math.min(1, r.ft / 38000)).toFixed(2) + ')'; rp.beginPath(); f.faces.forEach(function (g) { var pts = g[0].map(function (q) { var v = turn3(q); return onto(v[0] - light[0] / Math.cos(sunE) * far3, v[1] - light[1] / Math.cos(sunE) * far3, 0); }); if (pts.some(function (q) { return !q; })) return; var turnsBack = 0; pts.forEach(function (q, i) { var n = pts[(i + 1) % pts.length]; turnsBack += q[0] * n[1] - n[0] * q[1]; }); if (turnsBack < 0) pts.reverse(); pts.forEach(function (q, i) { if (i) rp.lineTo(q[0], q[1]); else rp.moveTo(q[0], q[1]); }); rp.closePath(); }); rp.fill();   // all wound one way, so where two lie over each other the shadow is no darker
    f.faces.map(function (g) {
      var v = g[0].map(turn3), a = v[0], b = v[1], c = v[v.length - 1], n = [0, 1, 2].map(function (i) { var j = (i + 1) % 3, k = (i + 2) % 3; return (b[j] - a[j]) * (c[k] - a[k]) - (b[k] - a[k]) * (c[j] - a[j]); }), len = Math.hypot(n[0], n[1], n[2]) || 1; n = n.map(function (x) { return x / len; });
      var pts = v.map(function (q) { return onto(q[0], q[1], q[2] + r.up); }), lit = g[2] ? -dot(n, light) : Math.abs(dot(n, light)), deep = 0; pts.forEach(function (q) { deep += q ? q[3] : 0; });
      return { pts: pts, deep: deep / pts.length, hue: (g[1] || own).map(function (x) { return Math.round(Math.min(255, x * (0.5 + 0.56 * Math.max(0, lit)) * dim3)); }) };
    }).filter(function (g) { return g.pts.every(Boolean); }).sort(function (a, b) { return b.deep - a.deep; }).forEach(function (g) { rp.beginPath(); g.pts.forEach(function (q, i) { if (i) rp.lineTo(q[0], q[1]); else rp.moveTo(q[0], q[1]); }); rp.closePath(); rp.fillStyle = rp.strokeStyle = 'rgb(' + g.hue.join() + ')'; rp.lineWidth = 0.7; rp.fill(); rp.stroke(); });
    if (f.sort === 'copter') { var hub = turn3([0, 0.08, 0.26]), spinA = performance.now() / 90, blur = []; for (var i = 0; i < 24; i++) { var t = i / 24 * 2 * Math.PI, v = turn3([Math.sin(t) * 0.95, 0.08 + Math.cos(t) * 0.95, 0.27]); blur.push(onto(v[0], v[1], v[2] + r.up)); } rp.beginPath(); blur.forEach(function (q, i) { if (i) rp.lineTo(q[0], q[1]); else rp.moveTo(q[0], q[1]); }); rp.closePath(); rp.fillStyle = 'rgba(225,232,245,.16)'; rp.fill(); rp.strokeStyle = 'rgba(20,26,38,.8)'; rp.lineWidth = 2.4; hub = onto(hub[0], hub[1], hub[2] + r.up); [0, 1, 2, 3].forEach(function (i) { var t = spinA + i * Math.PI / 2, v = turn3([Math.sin(t) * 0.93, 0.08 + Math.cos(t) * 0.93, 0.27]), q = onto(v[0], v[1], v[2] + r.up); rp.beginPath(); rp.moveTo(hub[0], hub[1]); rp.lineTo(q[0], q[1]); rp.stroke(); }); }
    // Its lights: red on the left, green on the right, and the white flash
    var flash = !ui.still() && !calm.matches && performance.now() % 1300 < 70; [[-1, '255,70,60'], [1, '70,255,140']].forEach(function (s) { var v = turn3([f.tips[0] * s[0], f.tips[1], f.tips[2]]), q = onto(v[0], v[1], v[2] + r.up); if (!q) return; var g = rp.createRadialGradient(q[0], q[1], 0, q[0], q[1], flash ? 26 : 11), a = 0.35 + 0.65 * now.dark; g.addColorStop(0, flash ? 'rgba(255,255,255,.95)' : 'rgba(' + s[1] + ',' + a + ')'); g.addColorStop(1, flash ? 'rgba(255,255,255,0)' : 'rgba(' + s[1] + ',0)'); rp.fillStyle = g; rp.fillRect(q[0] - 26, q[1] - 26, 52, 52); });
  }
  $('ride-shut').addEventListener('click', rideOff); $('ride-seat').addEventListener('click', function () { if (ride) seat(!ride.front); });
  [['ride-in', 1], ['ride-out', -1]].forEach(function (x) { $(x[0]).addEventListener('click', function () { if (ride) ride.zoom = Math.max(-3, Math.min(3, ride.zoom + x[1])); }); });
  // Dragging goes round it, and up and over it. Letting go leaves it there; two taps go back behind.
  var tow = null, rideGrab = $('ride-pen'); rideGrab.addEventListener('pointerdown', function (e) { tow = { x: e.clientX, y: e.clientY }; rideGrab.setPointerCapture(e.pointerId); });
  function lean(dx, dy) { if (!ride) return; ride.orbit = ((ride.orbit + dx + 540) % 360 + 360) % 360 - 180; ride.tilt = Math.max(25, Math.min(77, ride.tilt - dy)); }
  rideGrab.addEventListener('pointermove', function (e) { if (!tow) return; lean((e.clientX - tow.x) * 0.35, (e.clientY - tow.y) * 0.2); tow.x = e.clientX; tow.y = e.clientY; }); ['pointerup', 'pointercancel'].forEach(function (n) { rideGrab.addEventListener(n, function () { tow = null; }); });
  rideGrab.addEventListener('dblclick', function () { if (ride) { ride.orbit = 0; ride.tilt = 67; } });
  document.addEventListener('keydown', function (e) { if (!ride) return; var k = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[e.key]; if (e.key === 'Escape') rideOff(); else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) seat(!ride.front); else if (k && e.target === rideGrab) { e.preventDefault(); lean(k[0], k[1]); } });

  // ---------- hearing the tower: YouTube's own player, loaded only when one is picked ----------
  var towers = null;
  function getTowers() { return get('/radar/atc', 45000).then(function (d) { towers = d; return d; }); }
  function listen(t) {
    var f = h('iframe'); f.src = 'https://www.youtube-nocookie.com/embed/' + t.video + '?autoplay=1&playsinline=1&rel=0'; f.title = t.title; f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin';
    $('player').textContent = ''; $('player').appendChild(f); $('live').hidden = false; $('live-name').textContent = t.town + ' (' + t.iata + ')' + (t.runways ? ', runway ' + t.runways : ''); $('live-by').textContent = 'Stream: ' + t.by; if ($('atc').open) $('atc').close();
    map.invalidateSize(); pick(); map.setView(t.at, 12);
  }
  $('live-stop').addEventListener('click', function () { $('player').textContent = ''; $('live').hidden = true; map.invalidateSize(); });
  var allCams = false;
  // How many planes are at each of the first few, asked one after another and only while the list is open: the feed takes one question a second, and the map is asking too.
  function busyness(xs) { var x = xs.shift(); if (!x || !$('atc').open || !x[1].isConnected) return; get('/radar/planes?lat=' + x[0].at[0].toFixed(2) + '&lon=' + x[0].at[1].toFixed(2) + '&nm=25', 30000).then(function (d) { x[1].lastChild.textContent = d.planes.length + ' planes'; }).catch(function () {}).then(function () { setTimeout(function () { busyness(xs); }, 1500); }); }
  function drawTowers() {
    var host = $('atc-in'); host.textContent = '';
    var order = {}; towers.atc.forEach(function (t, i) { if (order[t.iata] == null) order[t.iata] = i; }); towers.atc.sort(function (a, b) { return order[a.iata] - order[b.iata]; });   // an airport's streams together, the most watched airport first
    var one = function (t, n) { var b = button('', function () { listen(t); }, 'ui-row two'); return add(b, add(h('span', 'what', t.town + (t.runways ? ', runway ' + t.runways : n ? ' ' + n : '')), h('small', '', t.iata + '. ' + t.by)), h('span', 'end ui-num', '')); };
    if (!towers.atc.length) host.appendChild(h('p', 'ui-empty', 'No airport is streaming its tower just now.'));
    else { host.appendChild(h('p', 'ui-dim', 'The camera and the tower\'s radio, live, beside the map of the same planes. Only in the United States, where anybody may listen. In the UK it is against the law.')); var l = h('div', 'ui-list'), seenAt = {}, first5 = []; towers.atc.forEach(function (t) { seenAt[t.iata] = (seenAt[t.iata] || 0) + 1; var r = one(t, seenAt[t.iata] > 1 ? seenAt[t.iata] : ''); l.appendChild(r); if (seenAt[t.iata] === 1 && first5.length < 5) first5.push([t, r]); }); host.appendChild(l); busyness(first5); }
    if (towers.cameras.length) { host.appendChild(h('h3', '', 'Cameras, sound not promised')); var c = h('div', 'ui-list'); (allCams ? towers.cameras : towers.cameras.slice(0, 5)).forEach(function (t) { c.appendChild(one(t)); }); host.appendChild(c); if (!allCams && towers.cameras.length > 5) host.appendChild(button('Show ' + (towers.cameras.length - 5) + ' more', function () { allCams = true; drawTowers(); }, 'ui-more')); }
  }
  $('b-atc').addEventListener('click', function () { $('atc').showModal(); getTowers().then(drawTowers).catch(function (e) { $('atc-in').textContent = ''; $('atc-in').appendChild(h('p', 'ui-empty', e.message)); }); });

  // ---------- what my phone will be told ----------
  function list2() { if (!ADMIN) return; $('watching').hidden = !watched.length; $('b-more').textContent = watched.length ? 'More, ' + watched.length + ' on watch' : 'More'; var host = $('watch-list'); host.textContent = ''; var l = h('div', 'ui-list'); watched.slice(0, 10).forEach(function (w) { l.appendChild(add(h('div', 'ui-row two'), add(h('span', 'what', w.name), h('small', '', w.what === 'plane' ? 'When it lands' : 'When it stops or leaves')), add(h('span', 'end'), button('Stop', function () { send('/radar/watches/' + w.id, { method: 'DELETE' }).then(function (ws) { watched = ws; list2(); whole(); }); })))); }); host.appendChild(l); }

  // ---------- something rare overhead ----------
  var rare = null, OVERS = [['military', 'Military'], ['police', 'Police'], ['rescue', 'Ambulance and rescue'], ['giants', 'Giants: A380, 747, Antonov'], ['trouble', 'Emergencies']];
  function drawOver() {
    if (!ADMIN || !rare) return; $('overhead').hidden = false; var host = $('over-in'); host.textContent = ''; var kinds = rare.kinds || [], c = map.getCenter().wrap(), chips = h('div', 'rd-chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'What to tell me about');
    OVERS.forEach(function (k) { var on = kinds.indexOf(k[0]) >= 0, b = button(k[1], function () { saveOver(on ? kinds.filter(function (x) { return x !== k[0]; }) : kinds.concat(k[0]), rare.at || me || [c.lat, c.lng]); }, 'rd-chip'); b.setAttribute('aria-pressed', String(on)); chips.appendChild(b); });
    add(host, h('p', 'ui-dim', kinds.length ? 'Your phone is told when one comes within ' + rare.miles + ' miles of ' + (rare.place || 'the place you picked') + '.' : 'Pick what you want to hear about, and your phone is told when one comes near.'), chips);
    if (kinds.length) host.appendChild(button(me ? 'Move it to where I am' : 'Move it to the middle of the map', function () { saveOver(kinds, me || [c.lat, c.lng]); }, 'btn'));
  }
  function saveOver(kinds, where1) { send('/radar/overhead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kinds: kinds, lat: +where1[0].toFixed(3), lon: +where1[1].toFixed(3) }) }).then(function (o) { rare = o; drawOver(); }).catch(function (e) { ui.toast(e.message, 'err'); }); }

  // ---------- the controls ----------
  ['planes', 'ships'].forEach(function (k) { var b = $('t-' + k); b.setAttribute('aria-pressed', String(show[k]));
    b.addEventListener('click', function () { show[k] = !show[k]; b.setAttribute('aria-pressed', String(show[k])); var o = {}; o[k] = show[k]; keep(o); if (!show[k] && chosen && chosen[k === 'planes' ? 'plane' : 'ship']) pick(); if (!show[k] && k === 'ships') boatNote(''); count(); draw(); if (show[k]) (k === 'planes' ? askPlanes : askShips)(); }); });
  map.on('zoomend', function () { if (!world() && planes.some(function (p) { return p[15]; })) planes = planes.filter(function (p) { return !p[15] || chosen && chosen.id === p[0]; }); scope(); });
  $('here2').addEventListener('click', function () { $('here').click(); });
  function locate(yes, no) {   // where this phone is, or in words why not and what to do
    if (!window.isSecureContext) { no('Where you are is only given to a page on https'); return; } if (!navigator.geolocation) { no('This browser cannot say where you are'); return; }
    navigator.geolocation.getCurrentPosition(function (g) { me = [g.coords.latitude, g.coords.longitude]; yes(me); }, function (e) { no(e.code === 1 ? 'Location is off for this site. Allow it in the browser\'s settings, then try again.' : e.code === 3 ? 'Finding you took too long. Try again, outside or by a window.' : 'Your phone does not know where it is just now. Check that location is on, then try again.'); }, { timeout: 10000, maximumAge: 60000 });
  }
  $('here').addEventListener('click', function () { locate(function (ll) { map.setView(ll, 10); askPlanes(); askShips(); }, function (why) { ui.toast(why, 'err'); }); });
  // ---------- my flights: a number and a day, followed from the board to the ground ----------
  var mine = [], minePage = 0;
  function gotMine(fs) { var same = JSON.stringify(fs) === JSON.stringify(mine); mine = fs; if (!same || !$('mine-in').children.length) drawMine(); }
  function askMine() { return get('/radar/flights').then(gotMine); }
  function flyIt(no, date, arrives) {
    return send('/radar/flights', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ number: no, date: date, arrives: !!arrives }) }, 45000).then(function (fs) { gotMine(fs); ui.toast('Added. Your phone will be told.'); }).catch(function (e) { ui.toast(/Timeout/.test(e.name) ? 'That took too long. Try again.' : e.message, 'err'); throw e; });
  }
  function fate(f) {   // where it has got to, in words
    var t = f.now || f.time, there = f.way === 'arrival' ? 'Reaches Sydney ' + f.terminal + ' at ' : 'Leaves Sydney ' + f.terminal + ' at ';
    if (f.state === 'due' && f.stop) return 'Landed at ' + f.stop + ' on the way'; if (f.state === 'down') return 'Landed ' + clock(f.landed); if (f.state === 'up') return 'In the air' + (f.lands ? ', lands about ' + clock(f.lands) : '') + (Date.now() / 1000 - f.seen > 600 ? '. Out of range since ' + clock(f.seen) : ''); if (f.state === 'lost') return f.status === 'Cancelled' ? 'Cancelled' : 'Over. Radar did not see it land';
    return t ? [there + t + (f.now && f.now !== f.time ? ', was ' + f.time : ''), f.status].filter(Boolean).join('. ') : 'Radar looks for it in the air that day';
  }
  function seek(f) {   // one that ought to be up by now and has not been heard by its number
    var b = button('Find it', function () { b.disabled = true; b.textContent = 'Looking'; get('/radar/find?q=' + encodeURIComponent(f.number), 45000).then(function (d) {
      if (d.plane) { $('mine').close(); go('plane', d.plane); } else if (d.maybe.length) showMaybe(d, f); else ui.toast('No plane in the air looks like ' + f.number + ' just now.', 'err');
    }).catch(function (e) { ui.toast(/Timeout/.test(e.name) ? 'That took too long. Try again.' : e.message, 'err'); }).then(function () { b.disabled = false; b.textContent = 'Find it'; }); }); return b;
  }
  function drawMine() {
    var host = $('mine-in'), over = { down: 1, lost: 1 }; host.textContent = '';
    if (!mine.length) { host.appendChild(h('p', 'ui-empty', 'None yet. Add one and your phone is told when its time changes, when it is in the air and when it lands.')); return; }
    var rows = mine.slice().sort(function (a, b) { var x = !!over[a.state], y = !!over[b.state]; return x !== y ? x - y : (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.leaves || 0) - (b.leaves || 0)) * (x ? -1 : 1); });   // the next one first, then those flown, the latest first
    minePage = Math.max(0, Math.min(minePage, Math.ceil(rows.length / 5) - 1));
    pages(host, rows, minePage, function (n) { minePage = n; drawMine(); }, function (f) {
      var when = new Date(f.date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }), off = button('', function () { off.disabled = true; send('/radar/flights/' + f.id, { method: 'DELETE' }).then(gotMine).catch(function (e) { off.disabled = false; ui.toast(e.message, 'err'); }); }, 'rd-x');
      off.setAttribute('aria-label', 'Take ' + f.number + ' on ' + when + ' off the list'); off.title = 'Take it off the list';
      return add(h('div', 'ui-row two'), add(h('span', 'what', f.number + (f.to ? ', ' + f.from.town + ' to ' + f.to.town : f.town ? ', ' + f.town : '')), h('small', '', when + '. ' + fate(f)), f.also && f.also.length ? h('small', '', 'Also ' + f.also.join(', ')) : null),
        add(h('span', 'end'), f.state === 'up' ? button('Map', function () { get('/radar/find?q=' + encodeURIComponent(f.call), 25000).then(function (d) { if (d.plane) { $('mine').close(); go('plane', d.plane); return; } return lostOne(f.call).then(function (yes) { if (!yes) throw new Error('No receiver can hear it just now.'); $('mine').close(); }); }).catch(function (e) { ui.toast(e.message, 'err'); }); }) : f.state === 'due' && Math.abs(new Date(f.date + 'T12:00:00Z') - Date.now()) < 1296e5 ? seek(f) : null, off));
    });
    add(host, h('p', 'ui-dim', 'Times on the board are Sydney\'s. Only flights to or from Sydney have a board, about a week ahead. Any other is looked for in the air on its day.'));
  }
  if (ADMIN) {
    $('b-mine').addEventListener('click', function () { if (!$('mine-day').value) { var n = new Date(); $('mine-day').value = new Date(n - n.getTimezoneOffset() * 60000).toISOString().slice(0, 10); } drawMine(); $('mine').showModal(); askMine().catch(function (e) { ui.toast(e.message, 'err'); }); });
    $('mine-add').addEventListener('submit', function (e) { e.preventDefault(); var b = $('mine-go'); b.disabled = true; b.textContent = 'Adding'; flyIt($('mine-no').value, $('mine-day').value).then(function () { $('mine-no').value = ''; }, function () {}).then(function () { b.disabled = false; b.textContent = 'Add'; }); });
    setInterval(function () { if (!document.hidden && $('mine').open) askMine().catch(function () {}); }, 30000); askMine().catch(function () {});
  }
  // A flight number's coming days, and the other numbers it is sold under, from the board of the airport it uses.
  function drawDays(b, page) {
    var host = $('days-in'); host.textContent = ''; $('days').querySelector('h2').textContent = b.number + (b.airline ? ', ' + b.airline : '');
    add(host, h('p', '', b.also.length ? 'The same flight is also sold as ' + b.also.join(', ') + '.' : 'Not sold under any other number.'));
    pages(host, b.days, page, function (n) { drawDays(b, n); }, function (d) {
      var moved = d.now && d.now !== d.time, when = new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
      var time = h('span', 'end ui-num', moved ? d.now : d.time), mineIs = mine.some(function (f) { return (f.number === b.number || (f.also || []).indexOf(b.number) >= 0) && f.way === d.way && (d.way === 'arrival' ? f.time === d.time && Math.abs(new Date(d.date) - new Date(f.date)) <= 1728e5 : f.date === d.date); });
      if (ADMIN) { var put = button(mineIs ? 'Added' : 'Add', function () { put.disabled = true; flyIt(b.number, d.date, d.way === 'arrival').then(function () { put.textContent = 'Added'; }, function () { put.disabled = false; }); }); put.disabled = mineIs; put.setAttribute('aria-label', (mineIs ? 'Added to' : 'Add to') + ' my flights, ' + when); time.appendChild(document.createTextNode(' ')); time.appendChild(put); }
      return add(h('div', 'ui-row two'), add(h('span', 'what', when), h('small', '', [(d.way === 'departure' ? 'Leaves Sydney ' + d.terminal + ' for ' : 'Reaches Sydney ' + d.terminal + ' from ') + d.town, d.status, moved ? 'was ' + d.time : ''].filter(Boolean).join('. '))), time); });
    add(host, h('p', 'ui-dim', 'Sydney time, from Sydney Airport\'s board, which lists about a week.'));
  }
  function showDays(b) { drawDays(b, 0); $('days').showModal(); }
  var which = [];   // the boats a search came to, when it was more than one
  function drawWhich(page) { $('which-in').textContent = ''; pages($('which-in'), which, page, drawWhich, function (r) { return line2(r, 'ship', r[0][1] || 'Boat ' + r[0][0], function () { $('which').close(); go('ship', r[0]); }); }); }
  // One of my flights that is up, by its number, any other it is sold under, or what it calls itself.
  function mineBy(q) { q = q.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]{2,3}|[A-Z]\d|\d[A-Z])0+(?=\d)/, '$1'); return mine.filter(function (f) { return f.state === 'up' && [f.number.replace(/^(..)0+(?=\d)/, '$1'), f.call].concat(f.also || []).indexOf(q) >= 0; })[0]; }
  function lostOne(q) {   // shows it where it should be by now; false if it is not one of mine or too little is known
    if (!ADMIN) return Promise.resolve(false);
    return askMine().then(function () {
      var f = mineBy(q), takes = f && f.lands - 600 - f.seen; if (!f || !f.to || !f.at || !(takes > 0)) return false;
      var p = [f.hex, f.call, '', '', f.at[0], f.at[1], f.feet, Math.round(map.distance(f.at, f.to.at) / 1852 / takes * 3600), 0, null, '', 3, 0, 0, '', undefined, { seen: f.seen, takes: takes, way: arc(f.at, f.to.at) }]; reckon(p); go('plane', p); return true;
    }).catch(function () { return false; });
  }
  // A flight nobody is calling by its number: the planes it may be, to pick from. `f` is one of my flights, which is then followed as the one picked.
  function showMaybe(d, f) {
    var no = d.route.number || d.route.icao, host = $('which-in'); host.textContent = '';
    add(host, h('p', '', no + ' is not using its own number just now. ' + (d.maybe.length > 1 ? 'It may be one of these' : 'It may be this one') + ', going from ' + d.route.from.town + ' towards ' + d.route.to.town + '.'));
    d.maybe.forEach(function (m) { host.appendChild(line2([m[0], m[1] ? 'Took off ' + clock(m[1]) + ', your time' : 'Not seen taking off', m[0][2]], 'plane', m[0][1], function () {
      var there = function () { $('which').close(); if ($('mine').open) $('mine').close(); go('plane', m[0]); }; if (!f) return there();
      send('/radar/flights/plane', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: f.id, hex: m[0][0] }) }, 45000).then(function (fs) { gotMine(fs); ui.toast('Following it as ' + f.number + '. Your phone is told when it lands.'); there(); }).catch(function (e) { ui.toast(e.message, 'err'); });
    })); });
    if (d.board) host.appendChild(button('Its coming days', function () { $('which').close(); showDays(d.board); }, 'btn'));
    $('which').showModal();
  }
  $('find').addEventListener('submit', function (e) {
    e.preventDefault(); var q = $('q').value.trim(), c = map.getCenter().wrap(); if (!q) return; $('q').blur(); note('Looking for ' + q); lately = [q.toUpperCase()].concat(lately.filter(function (l) { return l !== q.toUpperCase(); })).slice(0, 5); keep({ lately: lately });
    var own = mineBy(q); get('/radar/find?q=' + encodeURIComponent(own ? own.call : q) + '&lat=' + c.lat.toFixed(2) + '&lon=' + c.lng.toFixed(2), 45000).then(function (d) {
      if (d.airport) { note(''); go('field', d.airport); }
      else if (d.plane) { note(''); go('plane', d.plane); }
      else if (d.ships.length === 1) { note(''); go('ship', d.ships[0]); }
      else if (d.ships.length) { note(''); var c2 = [c.lat, c.lng]; which = d.ships.map(function (s) { return [s, s[2], silent(s) ? 'Last heard ' + since(s) : reach(miles(c2, [s[3], s[4]])) + ' away']; }); drawWhich(0); $('which').showModal(); }
      else if (own) return lostOne(q).then(function (yes) { note(yes ? '' : q + ' is in the air, but no receiver can hear it just now.'); });
      else if (d.maybe.length) { note(''); showMaybe(d); }
      else if (d.board) { note(''); showDays(d.board); }
      else note(d.route ? (d.route.number || d.route.icao) + ' flies ' + d.route.from.town + ' to ' + d.route.to.town + '. It is not in the air just now, or no receiver can hear it.' : 'Nothing found for ' + q + '.');
    }).catch(function (e2) { note(/Timeout/.test(e2.name) ? 'That took too long. Try again.' : e2.message); });
  });

  // What is already on the page is offered as the name is typed, and the last few looked for before anything is.
  var hits = $('hits'), lately = Array.isArray(kept.lately) ? kept.lately : [];
  function offer() {
    var q = $('q').value.trim().toUpperCase(), tight = q.replace(/\s+/g, ''), out = [], rank = function (t) { t = String(t || '').toUpperCase(); return !t ? 9 : t === q || t === tight ? 0 : t.indexOf(tight) === 0 || t.indexOf(q) === 0 ? 1 : q.length > 2 && t.indexOf(' ' + q) >= 0 ? 2 : 9; }, best = function (xs) { return Math.min.apply(null, xs.map(rank)); };
    if (q.length > 1) {
      fields.forEach(function (f) { var r = best([f[1], f[0], f[2]]); if (r < 9) out.push([r, f[2], f[1] || f[0], function () { go('field', f); }]); });
      seen('planes').forEach(function (p) { var r = best([p[1], p[2]]); if (r < 9) out.push([r + 0.1, p[1] || p[2], [p[3], p[12] & 8 ? 'On the ground' : p[6] == null ? '' : num(p[6]) + ' ft'].filter(Boolean).join(', '), function () { go('plane', p); }]); });
      seen('ships').forEach(function (s) { var r = best([s[1]]); if (r < 9) out.push([r + 0.2, s[1], s[2], function () { go('ship', s); }]); });
      out.sort(function (a, b) { return a[0] - b[0] || (a[1] < b[1] ? -1 : 1); }); out = out.slice(0, 6);
    } else if (!q) out = lately.map(function (l) { return [0, l, 'Looked for before', function () { $('q').value = l; $('find').requestSubmit(); }]; });
    hits.textContent = ''; hits.hidden = !out.length; out.forEach(function (o) { hits.appendChild(add(button('', function () { hits.hidden = true; $('q').blur(); note(''); o[3](); }, 'ui-row two'), h('span', 'what', o[1]), h('small', '', o[2]))); });
  }
  $('q').addEventListener('input', offer); $('q').addEventListener('focus', offer); $('find').addEventListener('submit', function () { hits.hidden = true; });
  document.addEventListener('pointerdown', function (e) { if (!e.target.closest('#find')) hits.hidden = true; });
  $('find').addEventListener('keydown', function (e) {
    var all2 = [$('q')].concat(Array.from(hits.children)), i = all2.indexOf(document.activeElement); if (e.key === 'Escape') { hits.hidden = true; $('q').focus(); hits.hidden = true; e.stopPropagation(); } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !hits.hidden) { e.preventDefault(); all2[Math.max(0, Math.min(all2.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus(); } });
  // On a computer: / looks for something, F follows, R rides along, Escape puts the card away.
  document.addEventListener('keydown', function (e) {
    if (up || ride || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; var k = e.key.toLowerCase(), plane1 = chosen && chosen.plane;
    if (k === '/') { e.preventDefault(); $('q').focus(); $('q').select(); } else if (k === 'escape' && chosen) pick(); else if (k === 'f' && plane1) track(!follow); else if (k === 'r' && plane1 && !(chosen.plane[12] & 8) && !plane1[16]) rideOn();
  });
  // An address with something picked in it opens on that again: after a reload, or from a link sent on.
  (function () {
    var m = /^#(plane|ship|field)\/([\w-]{2,12})\/([^/]{1,60})$/.exec(location.hash), c = map.getCenter().wrap(), q; if (!m) return; try { q = decodeURIComponent(m[3]); } catch (e) { return; }
    get('/radar/find?q=' + encodeURIComponent(q) + '&lat=' + c.lat.toFixed(2) + '&lon=' + c.lng.toFixed(2), 25000).then(function (d) {
      if (chosen) return; var x = m[1] === 'field' ? d.airport : m[1] === 'plane' ? d.plane : (d.ships || []).filter(function (s) { return s[0] === m[2]; })[0]; if (x && x[0] === m[2]) go(m[1], x); else if (m[1] === 'plane') lostOne(q).then(function (yes) { if (!yes) note(q + ' is not in the air just now, or no receiver can hear it.'); });
    }).catch(function () {});
  })();

  place(); var later; map.on('moveend', function () { if (gliding) return; count(); clearTimeout(later); later = setTimeout(function () { askPlanes(); askShips(); askFields(); }, 400); });
  setInterval(function () { if (document.hidden || !chosen || !chosen.plane) return; if (follow) { saveView(); count(); askFields(); } else uncover(); }, 4000);   // what is new along the way, and one that has flown under the card is brought out
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { askPlanes(); askShips(); } });
  setInterval(askPlanes, 5000); setInterval(askShips, 20000); askPlanes(); askShips(); askFields();
  getTowers().catch(function () {}); if (ADMIN) get('/radar/overhead').then(function (o) { rare = o; drawOver(); }).catch(function () {}); if (ADMIN) get('/radar/watches').then(function (ws) { watched = ws; list2(); }).catch(function () {});
})();
