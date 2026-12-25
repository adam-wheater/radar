// Radar: planes and boats on one map. Planes are asked for every 5 s and boats every 20 s, only while the page is in view;
// between answers a plane is moved along its heading at its speed. All of them are drawn on one canvas: a thousand
// elements would crawl on a phone. Names come from strangers' transmitters, so they are only ever set as text.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var HOME = document.body.dataset.home.split(',').map(Number), ADMIN = !!document.body.dataset.admin, NM = 1.15078;
  var kept = {}; try { kept = JSON.parse(localStorage.getItem('radar') || '{}'); } catch (e) {}
  function keep(o) { Object.assign(kept, o); try { localStorage.setItem('radar', JSON.stringify(kept)); } catch (e) {} }
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function add(e) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) e.appendChild(arguments[i]); return e; }
  function button(label, fn, cls) { var b = h('button', cls || 'btn btn-sm', label); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function out(href, text) { var a = h('a', '', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; }
  function num(n) { return Number(n).toLocaleString('en-GB'); }
  function mi(nm) { return num(Math.round(nm * NM)) + ' miles'; }
  function clock(t) { return new Date(t * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function day(t) { return new Date(t * 1000).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function span(s) { var m = Math.round(s / 60), d = Math.floor(m / 1440), hr = Math.floor(m / 60) % 24; return d ? d + (d === 1 ? ' day ' : ' days ') + hr + ' h' : hr ? hr + ' h ' + m % 60 + ' min' : m + ' min'; }
  var POINTS = ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'];
  function way(d) { return d == null ? '' : POINTS[Math.round(d / 45) % 8]; }
  // a plane: [0 hex, 1 callsign, 2 reg, 3 type, 4 lat, 5 lon, 6 feet, 7 knots, 8 heading, 9 climb, 10 squawk, 11 size, 12 marks, 13 age, 14 role]
  // a boat:  [0 mmsi, 1 name, 2 kind, 3 lat, 4 lon, 5 knots, 6 course, 7 status, 8 to, 9 metres, 10 heard, 11 role]
  // a role: police, ambulance, rescue, fire, military, state, or nothing. One that has a role is drawn on a disc of its colour.
  var ROLE = { police: ['#2563eb', 'Police'], ambulance: ['#15803d', 'Air ambulance'], rescue: ['#dc2626', 'Coastguard'], fire: ['#c2410c', 'Fire'], military: ['#5b6b2f', 'Military'], state: ['#7c3aed', 'State'] };
  // an airport: [0 icao, 1 iata, 2 name, 3 lat, 4 lon, 5 size]
  var planes = [], ships = [], fields = [], at = 0, chosen = null, follow = false, me = null, watched = [];
  var show = { planes: kept.planes !== false, ships: kept.ships !== false }, only = { planes: [].concat(kept.onlyPlanes || []), ships: [].concat(kept.onlyShips || []) }, hide = { ground: !!kept.hideGround, still: !!kept.hideStill };

  // ---------- the map ----------
  var map = L.map('map', { zoomControl: false, minZoom: 1, maxZoom: 16, worldCopyJump: true });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  var osm = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  var layers = { Night: L.tileLayer('/radar/tile/osm/{z}/{x}/{y}', { maxZoom: 16, minNativeZoom: 3, attribution: osm }), Day: L.tileLayer('/radar/tile/osm/{z}/{x}/{y}', { maxZoom: 16, minNativeZoom: 3, attribution: osm }), Satellite: L.tileLayer('/radar/tile/sat/{z}/{x}/{y}', { maxZoom: 16, minNativeZoom: 3, attribution: 'Imagery &copy; Esri' }) };
  function night(n) { $('map').classList.toggle('night', n === 'Night'); }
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
  map.on('moveend', function () { var c = map.getCenter().wrap(); keep({ view: [+c.lat.toFixed(3), +c.lng.toFixed(3), map.getZoom()] }); });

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
    only[k] = only[k].filter(function (n) { return KINDS[k][n]; }); var host = document.querySelector('#f-' + k + ' .ui-chips');
    Object.keys(KINDS[k]).forEach(function (name) { var b = button(name, function () { flip(k, name); }, 'ui-chip'); b.dataset.k = k; b.dataset.n = name; host.appendChild(b); });
  });
  [['ground', 'Planes on the ground', 'hideGround'], ['still', 'Boats that are not moving', 'hideStill']].forEach(function (x) { var b = button(x[1], function () { hide[x[0]] = !hide[x[0]]; var o = {}; o[x[2]] = hide[x[0]]; keep(o); marks(); count(); draw(); }, 'ui-chip'); b.dataset.hide = x[0]; document.querySelector('#f-hide .ui-chips').appendChild(b); });
  $('f-clear').addEventListener('click', function () { hide = { ground: false, still: false }; keep({ hideGround: false, hideStill: false }); wide = {}; set('planes', []); set('ships', []); });
  $('f-done').addEventListener('click', function () { $('filter').close(); });
  $('filter').addEventListener('close', goOut);
  function marks() {
    document.querySelectorAll('.rd-filter .ui-chip').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.hide ? hide[b.dataset.hide] : only[b.dataset.k].indexOf(b.dataset.n) >= 0)); });
    var on = only.planes.concat(only.ships).map(function (x) { return x.replace(', worldwide', '').toLowerCase(); }), n = on.length + hide.ground + hide.still;
    $('b-filter').textContent = !n ? 'Filter' : on.length && n < 3 && n === on.length ? 'Only ' + on.join(' and ') : n === 1 ? '1 filter' : n + ' filters'; $('b-filter').setAttribute('aria-pressed', String(!!n)); $('f-clear').hidden = !n;
  }
  function seen(k) {
    if (!show[k]) return []; if (k === 'ships' && racing) return racers(); var fs = only[k].map(function (n) { return KINDS[k][n]; });
    return (k === 'planes' ? planes : ships).filter(function (x) { return chosen && chosen.id === x[0] || (!fs.length || fs.some(function (f) { return f(x); })) && !(k === 'planes' ? hide.ground && x[12] & 8 : hide.still && !(x[5] > 0.5)); });
  }
  $('b-filter').addEventListener('click', function () { $('filter').showModal(); }); marks();

  // ---------- where things are now ----------
  function dead(p, since) {   // a plane carried on from its last fix, for up to a minute. `since`: when that was, if not the map's own last answer
    var s = Math.min(60, (Date.now() - (since || at)) / 1000 + p[13]); if (!p[7] || p[8] == null || p[12] & 8) return [p[4], p[5]];
    var d = p[7] * s / 3600 / 60, a = p[8] * Math.PI / 180; return [p[4] + d * Math.cos(a), p[5] + d * Math.sin(a) / Math.cos(p[4] * Math.PI / 180)];
  }
  function miles(a, b) { return map.distance(a, b) / 1609.344; }
  function band(ft) { return ft == null || ft < 10000 ? '#fb923c' : ft < 25000 ? '#facc15' : '#7dd3fc'; }
  function tint(p) { return p[12] & 8 ? '#94a3b8' : band(p[6]); }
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
  var pen = L.DomUtil.create('canvas', 'rd-canvas', map.getPanes().overlayPane), ctx = pen.getContext('2d'), origin, hidden = false;
  var line = null;   // what is known of where the picked one has been and is going: {path: [[lat, lon, feet or null]], ahead: [[lat, lon]], ends: [[lat, lon, code]], sea}
  pen.style.pointerEvents = 'none';
  function place() { var s = map.getSize(), r = Math.min(2, window.devicePixelRatio || 1), px = s.x * 1.4, py = s.y * 1.4; origin = map.containerPointToLayerPoint([-s.x * 0.2, -s.y * 0.2]); L.DomUtil.setPosition(pen, origin); if (pen.width !== Math.round(px * r) || pen.height !== Math.round(py * r)) { pen.width = Math.round(px * r); pen.height = Math.round(py * r); pen.style.width = px + 'px'; pen.style.height = py + 'px'; } ctx.setTransform(r, 0, 0, r, 0, 0); }
  map.on('zoomstart', function () { hidden = true; pen.style.visibility = 'hidden'; });
  map.on('zoomend moveend resize', function () { hidden = false; pen.style.visibility = ''; place(); draw(); });
  function xy(ll) { return map.latLngToLayerPoint(ll).subtract(origin); }
  function badge(ll, role, r, on) { var p = xy(ll); ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fillStyle = ROLE[role][0]; ctx.fill(); ctx.lineWidth = on ? 3 : 1.5; ctx.strokeStyle = '#fff'; ctx.stroke(); }
  function plainFirst(i) { return function (a, b) { return (a[i] ? 1 : 0) - (b[i] ? 1 : 0); }; }   // so one with a role is never under one without
  function mark(path, ll, turn, size, fill, on) {
    var p = xy(ll); if (p.x < -20 || p.y < -20 || p.x > pen.width || p.y > pen.height) return;
    ctx.save(); ctx.translate(p.x, p.y);
    if (on) { ctx.beginPath(); ctx.arc(0, 0, 19, 0, 7); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke(); }
    ctx.rotate((turn || 0) * Math.PI / 180); ctx.scale(size, size); ctx.lineWidth = 1.6 / size; ctx.strokeStyle = 'rgba(8,14,26,.9)'; ctx.stroke(path); ctx.fillStyle = fill; ctx.fill(path); ctx.restore();
  }
  function label(p, text, on) { ctx.font = '600 11px Inter, system-ui, sans-serif'; var w = ctx.measureText(text).width + 10; ctx.fillStyle = on ? '#fff' : 'rgba(15,23,42,.88)'; ctx.beginPath(); ctx.roundRect(p.x - w / 2, p.y - 9, w, 18, 9); ctx.fill(); ctx.fillStyle = on ? '#0f172a' : '#cbd5e1'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, p.x, p.y + 0.5); }
  function strokes(pts, colour, width, dash) { if (pts.length < 2) return; ctx.beginPath(); pts.forEach(function (t, i) { var p = xy(t); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.setLineDash(dash || []); ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.lineJoin = 'round'; ctx.stroke(); ctx.setLineDash([]); }
  function draw() {
    if (!origin || hidden) return;
    var z = map.getZoom(), k = z < 4 ? 0.5 : z < 7 ? 0.62 : z < 9 ? 0.85 : 1.05; ctx.clearRect(0, 0, pen.width, pen.height);
    if (z >= 6) fields.forEach(function (f) { var p = xy([f[3], f[4]]); if (p.x > 0 && p.y > 0 && p.x < pen.width && p.y < pen.height) label(p, f[1] || f[0], chosen && chosen.id === f[0]); });
    if (line) {
      if (line.ahead) strokes(line.ahead, 'rgba(255,255,255,.55)', 2, [3, 7]);
      strokes(line.path, 'rgba(8,14,26,.75)', 6);
      if (line.sea) strokes(line.path, '#99f6e4', 2.5);
      else for (var i = 0; i < line.path.length - 1;) { var c = band(line.path[i + 1][2]), j = i + 1; while (j < line.path.length - 1 && band(line.path[j + 1][2]) === c) j++; strokes(line.path.slice(i, j + 1), c, 3); i = j; }   // the colour of the height it was at
      if (chosen && chosen.plane && line.path.length) strokes([line.path[line.path.length - 1], dead(chosen.plane)], tint(chosen.plane), 3);
    }
    if (racing) { strokes(race.course.slice(1), 'rgba(255,255,255,.35)', 1.5, [3, 7]); race.boats.forEach(function (b) { if (b[0]) { ctx.globalAlpha = 0.6; strokes(b[7].concat([[b[0][3], b[0][4]]]), b.hue, 1.5); ctx.globalAlpha = 1; } }); }
    seen('ships').slice().sort(plainFirst(11)).forEach(function (s) {
      var on = chosen && chosen.id === s[0];
      if (crew[s[0]]) { ctx.globalAlpha = silent(s) && !on ? 0.45 : 1; mark(BOAT, [s[3], s[4]], s[5] > 0.5 ? s[6] : 0, k * (s[5] > 0.5 ? 1.15 : 0.85), crew[s[0]].hue, on); ctx.globalAlpha = 1; return; }
      if (ROLE[s[11]]) { var hull = z >= 13 && /\(([^)]+)\)$/.exec(s[1]); if (hull) { var at = xy([s[3], s[4]]); at.x += 30; label(at, hull[1].replace(/^[A-Z]{3,} /, ''), on); } ctx.globalAlpha = silent(s) && !on ? 0.55 : 1; badge([s[3], s[4]], s[11], s[5] > 0.5 || on ? 12 * k : 9 * k, on); return mark(BOAT, [s[3], s[4]], s[5] > 0.5 ? s[6] : 0, k * (s[5] > 0.5 || on ? 0.75 : 0.55), '#fff'), ctx.globalAlpha = 1; }
      if (s[5] > 0.5 && s[6] != null) return mark(BOAT, [s[3], s[4]], s[6], k * (s[9] > 150 ? 1.15 : 0.9), '#2dd4bf', on);
      var p = xy([s[3], s[4]]); ctx.beginPath(); ctx.arc(p.x, p.y, 3.6 * k, 0, 7); ctx.lineWidth = 1.8; ctx.fillStyle = 'rgba(8,14,26,.7)'; ctx.fill(); ctx.strokeStyle = '#2dd4bf'; ctx.stroke();
      if (on) { ctx.beginPath(); ctx.arc(p.x, p.y, 14, 0, 7); ctx.strokeStyle = '#fff'; ctx.stroke(); }
    });
    if (racing && chosen && crew[chosen.id]) { var named = xy([chosen.ship[3], chosen.ship[4]]); named.y += 28; label(named, crew[chosen.id][1], true); }   // a colour each, and the name of the one picked
    seen('planes').slice().sort(plainFirst(14)).forEach(function (p) {
      var on = chosen && chosen.id === p[0]; if (ROLE[p[14]] && !(p[12] & 12)) { badge(dead(p), p[14], 13.5 * k, on); return mark(p[12] & 2 ? COPTER : PLANE, dead(p), p[8], k * 0.85, '#fff'); }
      mark(p[12] & 2 ? COPTER : PLANE, dead(p), p[8], k * (p[11] === 5 ? 1.25 : p[11] === 1 ? 0.75 : 1), p[12] & 4 ? '#f87171' : tint(p), on); });
    if (line) line.ends.forEach(function (e) { label(xy(e), e[2], true); });
    if (me) { var q = xy(me); ctx.beginPath(); ctx.arc(q.x, q.y, 6, 0, 7); ctx.fillStyle = '#4299e1'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke(); }
  }
  setInterval(function () { if (!document.hidden && show.planes && !ui.still()) { draw(); if (follow && chosen && chosen.plane) map.panTo(dead(chosen.plane), { animate: false }); } }, 250);

  // ---------- asking ----------
  function send(url, o, ms) { return fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-cache', signal: AbortSignal.timeout(ms || 15000) }, o)).then(function (r) {
    if (r.status === 401) { location.href = '/login?next=/radar'; throw new Error('signed out'); }
    return r.ok ? r.json() : r.json().catch(function () { return {}; }).then(function (j) { throw new Error(typeof j.detail === 'string' ? j.detail : 'The server answered ' + r.status + '.'); }); }); }
  function get(url, ms) { return send(url, {}, ms); }
  var busy = {};
  function once(name, go) { if (busy[name]) return; busy[name] = true; go().finally(function () { busy[name] = false; }); }
  function state(word, tone) { $('state').textContent = word; $('status').className = 'status status-' + tone; $('dot').className = 'status-dot' + (tone === 'green' && !ui.still() ? ' status-dot-animated' : ''); }
  // Two things share the line under the search box: what a search came to, which stays until the next one or a tap, and
  // what the map cannot show.
  var answer = '', limit = '', short = '', stale = '';
  // An empty map looks like a broken one, so when there is nothing to draw it says why, and offers the way to something.
  var bare = null, heardOnce = false;
  function nothing(inView) {
    bare = null; if (!show.planes || !heardOnce || inView) return; var all = seen('planes'), c = map.getCenter().wrap(), only1 = only.planes.length, WORDS = { Airliners: 'airliners', 'Small planes': 'small planes', Helicopters: 'helicopters', Police: 'police aircraft', 'Air ambulance': 'air ambulances', Coastguard: 'coastguard aircraft', 'Military, worldwide': 'military planes', 'In trouble': 'planes in trouble' }, w = only.planes.map(function (n) { return WORDS[n]; }), what = !w.length ? 'planes' : w.length === 1 ? w[0] : w.slice(0, -1).join(', ') + ' or ' + w[w.length - 1];
    if (all.length) { var n = all.map(function (p) { return { p: p, d: miles([c.lat, c.lng], dead(p)) }; }).sort(function (a, b) { return a.d - b.d; })[0]; bare = { t: 'No ' + what + ' on this bit of the map. The nearest is ' + (n.d < 10 ? n.d.toFixed(1) : num(Math.round(n.d))) + ' miles away.', b: 'Show it', go: function () { map.fitBounds(L.latLngBounds([[c.lat, c.lng], dead(n.p)]).pad(0.35), { maxZoom: 11 }); } }; }
    else if (only1) bare = { t: 'No ' + what + ' anywhere near here just now.', b: 'Show every plane', go: function () { set('planes', []); } };
    else bare = { t: 'No planes can be heard near here just now.' };
  }
  function lines() {
    var t = answer || stale || bare && bare.t || limit, act = !answer && !stale && bare && bare.b || '', el = $('note'), key = t + '|' + act; el.hidden = !t; if (el.dataset.key === key) return; el.dataset.key = key; el.textContent = t;
    if (act) el.appendChild(button(act, function () { bare.go(); }, 'btn btn-sm'));
  }
  function note(t) { answer = t || ''; lines(); }
  function mapNote(t) { limit = t || ''; lines(); }
  function boatNote(t) { stale = t || ''; lines(); }   // the boat feed's own place, so a good plane answer does not wipe it
  function askPlanes() {
    if (document.hidden || !show.planes) return;
    once('planes', function () {
      var c = map.getCenter().wrap(), far = map.distance(c, map.getBounds().getNorthEast()) / 1852, want = only.planes.join(), far1 = only.planes.map(function (n) { return FAR[n]; }).filter(Boolean).join();
      return get('/radar/planes?lat=' + c.lat.toFixed(3) + '&lon=' + c.lng.toFixed(3) + '&nm=' + Math.ceil(far) + (chosen && chosen.plane ? '&on=' + chosen.id : '') + (far1 ? '&only=' + far1 : '')).then(function (d) {
        if (want !== only.planes.join()) return; fetched.planes = want;   // the filter was changed while this was on its way
        planes = d.planes; heardOnce = true; at = Date.now() - (d.now - d.at) * 1000;
        state('Live', 'green'); mapNote(far > d.reach * 1.15 ? 'Planes within ' + Math.round(d.reach * NM) + ' miles of the middle. Zoom in for the rest.' : show.ships ? short : '');
        if (chosen && chosen.plane) { var p = planes.filter(function (x) { return x[0] === chosen.id; })[0]; if (p) { chosen.plane = p; chosen.cockpit = d.cockpit; figures(); } }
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
        if (want !== only.ships.join()) return; fetched.ships = want; boatNote(''); var d = two[0], here = {}; ships = d.ships.slice(); ships.forEach(function (s) { here[s[0]] = 1; }); two[1].ships.forEach(function (s) { if (!here[s[0]]) ships.push(s); }); if (two[1].busy) { mustering = true; note('Still calling round the world\'s warships. More appear over the next few minutes.'); } else if (mustering) { mustering = false; note(''); if (navy) wide.ships = true; }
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
    host.appendChild(h('h3', 'mt-3', (left > 0 ? 'The fleet' : 'In order, by distance left') + ', ' + race.heard + ' of ' + race.boats.length + ' heard now'));
    pages(host, race.boats, racePage, function (n) { racePage = n; drawRace(); }, function (b) {
      var s = b[0], x = button('', function () { if (!s) return; $('race').close(); if (!racing) raceOn(true); go('ship', s); }, 'ui-row two'); x.disabled = !s;
      var dot = h('i', 'rd-hue'), what = h('span', 'what'); dot.style.background = b.hue; what.append(dot, (b[6] ? b[6] + '. ' : '') + b[1]);
      return add(x, add(what, h('small', '', [b[3], b[4] ? 'two aboard' : '', b[6] ? num(Math.round(b[5])) + ' nm to go' : '', !s ? 'Not heard yet' : silent(s) ? 'Last heard ' + since(s) : ''].filter(Boolean).join('. '))), h('span', 'end ui-num', !s || silent(s) ? '' : s[5] > 0.5 ? s[5].toFixed(1) + ' knots' : 'Still')); });
    host.appendChild(add(h('p', 'ui-dim small mt-3', 'Only boats whose own transmitters can be heard, mostly from the shore, so they drop out far off the coast. The order is by distance left, not the result. '), out(race.official, 'The race\'s own tracker'), document.createTextNode(' follows them by satellite.')));
  }
  $('b-race').addEventListener('click', function () { if (!racing) { raceOn(true); raceFit(); } drawRace(); $('race').showModal(); });
  setInterval(function () { if (racing || !race) askRace(); }, 20000); askRace();

  function askFields() {
    var z = map.getZoom(); if (z < 6) { fields = []; return; }
    once('fields', function () { var b = map.getBounds().pad(0.2); return get('/radar/airports?' + box(b) + '&size=' + (z >= 10 ? 1 : z >= 8 ? 2 : 3)).then(function (d) { fields = d.filter(function (f) { return f[1] || z >= 10; }); draw(); }).catch(function () {}); });
  }
  function count() {
    var b = map.getBounds(), n = function (k, i) { return show[k] ? seen(k).filter(function (x) { return b.contains([x[i], x[i + 1]]); }).length : ''; };
    $('n-planes').textContent = n('planes', 4); $('n-ships').textContent = n('ships', 3); nothing(Number($('n-planes').textContent)); lines();
  }

  // ---------- the card ----------
  var card = $('card'), inn = $('card-in'), more = null, tab = '', live = null;   // live: the lists of figures that change, by a function that makes them again
  function pick(what, x, go) {
    chosen = x ? { what: what, id: x[0], plane: what === 'plane' ? x : null, ship: what === 'ship' ? x : null, field: what === 'field' ? x : null } : null; follow = false; more = null; line = null; tab = 'Now'; live = [];
    card.hidden = !x; size = 'peek'; if (!x) { settle(); draw(); return; } whole(); draw(); var id = x[0], mine = function () { return chosen && chosen.id === id; };
    if (what === 'plane') { get('/radar/plane/' + id + '?cs=' + encodeURIComponent(x[1]) + '&lat=' + x[4] + '&lon=' + x[5], 25000).then(function (d) { if (!mine()) return; more = d; var f = d.flight; line = { path: f.path.map(function (t) { return [t[1], t[2], t[3]]; }), ahead: f.to ? arc(dead(chosen.plane), f.to.at) : null, ends: [f.from, f.to].filter(Boolean).map(function (e) { return e.at.concat(e.code); }) }; whole(); draw(); if (d.look) look(id, x[3]); }).catch(function () {}); askPlanes(); }
    if (what === 'ship') voyage(1);
    if (what === 'field') { get('/radar/airport/' + id).then(function (d) { if (mine()) { more = Object.assign(more || {}, d); whole(); } }).catch(function () {});
      get('/radar/airport/' + id + '/weather', 40000).then(function (d) { if (mine()) { more = Object.assign(more || {}, { weather: d }); whole(); } }).catch(function () {});
      get('/radar/airport/' + id + '/around').then(function (d) { if (mine()) { more = Object.assign(more || {}, { around: d }); whole(); } }).catch(function () {}); }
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
  // One line for the phone's panel when it is down: the figures that matter, kept up to date.
  function brief() { var e = h('p', 'rd-brief'), say = function () { var p = chosen.plane, s = chosen.ship; return (p ? [p[12] & 8 ? 'On the ground' : p[6] == null ? '' : num(p[6]) + ' ft', p[7] == null ? '' : Math.round(p[7] * NM) + ' mph', p[9] > 200 ? 'climbing' : p[9] < -200 ? 'descending' : ''] : silent(s) ? ['Last heard here ' + since(s)] : [s[5] == null ? '' : s[5] > 0.5 ? s[5].toFixed(1) + ' knots' : 'Stopped', s[5] > 0.5 ? way(s[6]).toLowerCase() : '', more && more.to ? 'to ' + more.to.name : s[8] ? 'to ' + s[8] : '']).filter(Boolean).join(', '); }; e.textContent = say(); briefly = function () { if (e.isConnected) e.textContent = say(); }; return e; }
  var briefly = function () {};
  function figures() { briefly(); (live || []).forEach(function (l) { var n = rows(l.make()); l.el.replaceWith(n); l.el = n; }); }
  function chart(pts, unit, cls) {   // [[seconds, value]] as an area, with its highest and the times at each end
    pts = pts.filter(function (p) { return p[1] != null; }); if (pts.length < 3) return null;
    var a = pts[0][0], w = pts[pts.length - 1][0] - a || 1, top = Math.max.apply(null, pts.map(function (p) { return p[1]; })) || 1, d = pts.map(function (p, i) { return (i ? 'L' : 'M') + ((p[0] - a) / w * 100).toFixed(2) + ' ' + (38 - p[1] / top * 36).toFixed(2); }).join('');
    var box = h('div'), NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), mk = function (c, path) { var e = document.createElementNS(NS, 'path'); if (c) e.setAttribute('class', c); e.setAttribute('d', path); svg.appendChild(e); };
    svg.setAttribute('viewBox', '0 0 100 40'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'rd-chart ' + (cls || '')); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Highest ' + num(Math.round(top * 10) / 10) + ' ' + unit); mk('under', d + 'L100 40L0 40Z'); mk('', d);
    return add(box, svg, add(h('div', 'rd-axis'), h('span', '', w > 100000 ? day(a) : clock(a)), h('span', '', 'Highest ' + num(Math.round(top * 10) / 10) + ' ' + unit), h('span', '', w > 100000 ? day(a + w) : clock(a + w))));
  }
  function picture(src, link, by, alt) { var a = out(link, ''), im = h('img'); a.className = 'rd-shot'; im.src = src; im.alt = alt; im.addEventListener('error', function () { a.remove(); }); return add(a, im, h('small', '', by)); }
  function fit() { if (!line) return; if (PHONE.matches) { size = 'peek'; settle(true); } var pts = line.path.concat(line.ahead || []).concat(line.ends); if (pts.length > 1) { follow = false; map.fitBounds(pts.map(function (p) { return [p[0], p[1]]; }), { paddingTopLeft: [30, 130], paddingBottomRight: [PHONE.matches ? 75 : 30, PHONE.matches ? tall('peek') + 50 : 40] }); } }
  function bell(name) {
    if (!ADMIN || !chosen || chosen.field) return null; var id = chosen.id, on = watched.some(function (w) { return w.id === id; });
    return button(on ? 'Stop telling me' : chosen.plane ? 'Tell me when it lands' : chosen.ship[5] > 0.5 ? 'Tell me when it stops' : 'Tell me when it leaves', function () {
      (on ? send('/radar/watches/' + id, { method: 'DELETE' }) : send('/radar/watches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ what: chosen.plane ? 'plane' : 'ship', id: id, name: name }) })).then(function (ws) { watched = ws; list2(); whole(); ui.toast(on ? 'Stopped' : 'Your phone will be told'); }).catch(function (e) { ui.toast(e.message, 'err'); }); });
  }
  function wind(w) { return w.wind == null ? '' : w.wind < 1 ? 'Calm' : (w.from == null ? 'Variable' : 'From the ' + way(w.from).toLowerCase()) + ', ' + Math.round(w.wind * NM) + ' mph' + (w.gusts ? ', gusting ' + Math.round(w.gusts * NM) : ''); }

  var PANES = {
    plane: { Now: function () {
      var c = function () { return chosen.cockpit || {}; };
      return [moving(function () { var p = chosen.plane, k = c(); return [['Where', k.over], ['Height', p[12] & 8 ? 'On the ground' : p[6] == null ? '' : num(p[6]) + ' ft'], ['Speed', p[7] == null ? '' : Math.round(p[7] * NM) + ' mph'], ['Heading', way(p[8])], ['Climbing', p[9] > 200 ? num(p[9]) + ' ft/min' : ''], ['Descending', p[9] < -200 ? num(-p[9]) + ' ft/min' : ''], ['From you', Math.round(miles(me || HOME, dead(p))) + ' miles'],
        ['Autopilot set to', k.set ? num(k.set) + ' ft' : ''], ['Mach', k.mach ? k.mach.toFixed(2) : ''], ['Wind up there', k.wind ? Math.round(k.wind[1] * NM) + ' mph from the ' + way(k.wind[0]).toLowerCase() : ''], ['Outside', k.outside != null ? k.outside + ' °C' : ''], ['Turning', Math.abs(k.roll || 0) > 3 ? Math.round(Math.abs(k.roll)) + '° ' + (k.roll < 0 ? 'left' : 'right') : ''], ['Squawk', p[10]]]; }),
        shot()];
    }, Flight: function () {
      var f = more && more.flight; if (!f) return [h('p', 'ui-dim', 'Loading')]; if (!f.path.length && !f.from) return [h('p', 'ui-dim', 'Nothing is known of this flight yet.')];
      return [moving(function () { var p = chosen.plane, left = f.to ? miles(dead(p), f.to.at) : null, eta = left != null && p[7] > 120 && !(p[12] & 8) ? Date.now() / 1000 + left / (p[7] * NM) * 3600 + 600 : null;
        return [['Took off', f.off ? clock(f.off) : ''], ['In the air', f.off ? span(Date.now() / 1000 - f.off) : ''], ['Lands about', eta ? clock(eta) : ''], ['Flown', f.path.length > 1 ? mi(f.flown) : ''], ['To go', left != null ? num(Math.round(left)) + ' miles' : ''], ['Highest so far', f.top ? num(f.top) + ' ft' : '']]; }),
        f.from ? h('p', '', (f.sure ? 'Seen taking off from ' : 'From ') + f.from.name + (f.to ? ', going to ' + f.to.name + '.' : '. Where it is going is not known.')) : null,
        chart(f.path.map(function (p) { return [p[0], p[3]]; }), 'ft')];
    }, Aircraft: function () {
      var a = more && more.aircraft, p = chosen.plane; if (!a) return [h('p', 'ui-dim', 'Loading')];
      return [rows([['Type', a.type || p[3]], ['Registration', a.reg || p[2]], ['Built', a.built ? a.built + ', ' + (new Date().getFullYear() - a.built) + ' years old' : ''], ['Run by', a.owner], ['Registered in', a.country], ['Engines', a.engines], ['Serial number', a.serial], ['Address', chosen.id.toUpperCase()]]),
        shot()];
    } },
    ship: { Now: function () {
      var to = more && more.to, sea = more && more.sea, b = more && more.ship || {};
      return [shot(), silent(chosen.ship) ? h('p', 'ui-dim', chosen.ship[5] > 0.5 ? 'Quiet since then, and she was under way, so she has moved on from here.' : 'Quiet since then. Navy ships switch their transmitters off in harbour, so she is most likely still here, but she could have left without it.') : null, moving(function () { var s = chosen.ship; if (silent(s)) return [['Last heard', new Date(s[10] * 1000).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })], ['Then', s[5] > 0.5 ? s[5].toFixed(1) + ' knots, ' + way(s[6]).toLowerCase() : 'Stopped'], ['From you', Math.round(miles(me || HOME, [s[3], s[4]])) + ' miles']]; var c2 = crew[s[0]]; return [['In the race', c2 ? c2[6] ? nth(c2[6]) + ' of those heard, ' + num(Math.round(c2[5])) + ' nautical miles to go' : 'Yes' : ''], ['Sail number', c2 ? c2[2] : ''], ['Design', c2 ? c2[3] : ''], ['Speed', s[5] == null ? '' : s[5] > 0.5 ? s[5].toFixed(1) + ' knots' : 'Stopped'], ['Heading', s[5] > 0.5 ? way(s[6]) : ''], ['Status', s[7]], ['Going to', to ? to.name + ', ' + to.country : s[8]], ['Straight line to go', to && to.left ? mi(to.left) : ''], ['Crew expect', b.eta ? b.eta.replace(/^(\d\d)-(\d\d) /, '$2/$1, ') + ' UTC' : ''], ['From you', Math.round(miles(me || HOME, [s[3], s[4]])) + ' miles'], ['Heard', clock(s[10])]]; }),
        sea && Object.keys(sea).length ? h('h3', '', 'The sea there now') : null, sea && Object.keys(sea).length ? rows([['Wind', wind(sea)], ['Waves', sea.waves != null ? sea.waves.toFixed(1) + ' m' + (sea.every ? ', every ' + Math.round(sea.every) + ' s' : '') : ''], ['Water', sea.water != null ? Math.round(sea.water) + ' °C' : ''], ['Air', sea.air != null ? Math.round(sea.air) + ' °C' : '']]) : null];
    }, Voyage: function () {
      if (!more || !more.track) return [h('p', 'ui-dim', 'Loading')];
      var seg = h('div', 'ui-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'How far back'); [[1, 'A day'], [7, 'A week'], [30, 'A month']].forEach(function (d) { var b = button(d[1], function () { voyage(d[0]); }, ''); b.setAttribute('aria-pressed', String(more.days === d[0])); seg.appendChild(b); });
      var stops = null; if (more.stops.length) { stops = h('div', 'ui-list'); more.stops.slice(0, 5).forEach(function (s) { stops.appendChild(add(h('div', 'ui-row'), h('span', 'when', new Date(s.from * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })), add(h('span', 'what', s.port ? 'Near ' + s.port : 'At anchor or drifting'), h('small', '', span(s.to - s.from))))); }); }
      return [seg, chart(more.track.map(function (t) { return [t[0], t[3]]; }), 'knots', 'sea') || h('p', 'ui-dim', 'Too few reports to draw.'), more.days > 1 ? h('h3', '', 'Stops') : null, more.days > 1 ? stops || h('p', 'ui-dim', 'No stop of two hours or more.') : null];
    }, Ship: function () {
      var b = more && more.ship; if (!b) return [h('p', 'ui-dim', 'Loading')]; var s = chosen.ship;
      return [rows([['Kind', s[2]], ['Built', b.built ? b.built + ', ' + (new Date().getFullYear() - b.built) + ' years old' : ''], ['Flag', b.flag], ['Owner', b.owner], ['Managed by', b.manager !== b.owner ? b.manager : ''], ['Home port', b.home], ['Length', s[9] ? s[9] + ' m' : ''], ['Width', b.beam ? b.beam + ' m' : ''], ['Draught', b.draught ? b.draught + ' m' : ''], ['Gross tonnage', b.gross ? num(b.gross) : ''], ['Can carry', b.dead ? num(b.dead) + ' tonnes' : ''], ['Call sign', b.call], ['IMO number', b.imo], ['MMSI', chosen.id], ['Yard number', b.yard]]),
        shot()];
    } },
    field: { Now: function () {
      var w = more && more.weather, a = more && more.around, traffic = function (title, xs) { if (!xs || !xs.length) return []; var l = h('div', 'ui-list'); xs.slice(0, 5).forEach(function (x) { var p = x[1], b = button('', function () { go('plane', p); }, 'ui-row two'); add(b, add(h('span', 'what', p[1] || p[2] || 'Unknown'), h('small', '', [p[3], num(Math.max(0, p[6])) + ' ft'].filter(Boolean).join(', '))), h('span', 'end ui-num', (x[0] * NM).toFixed(x[0] < 9 ? 1 : 0) + ' miles')); l.appendChild(b); }); return [h('h3', '', title), l]; };
      var best = w && w.from != null && w.wind > 4 && more.runways ? ends(more.runways, w.from) : '';
      return [w ? rows([['Wind', wind(w)], ['Into the wind', best ? 'Runway ' + best : ''], ['Temperature', w.air != null ? Math.round(w.air) + ' °C' : ''], ['Can see', w.see == null ? '' : typeof w.see === 'string' ? (w.see === '6+' ? 'Over 6 miles' : w.see + ' miles') : w.see > 16000 ? 'Over 10 miles' : (w.see / (w.own ? 1 : 1609)).toFixed(1) + ' miles'], ['Pressure', w.qnh ? Math.round(w.qnh) + ' hPa' : ''], [w.own ? 'Reported' : 'From', w.own ? (w.at ? clock(w.at) : '') : 'A forecast, not the airport']]) : h('p', 'ui-dim', 'Getting the weather')].concat(a ? traffic('Coming down nearby', a.down) : [h('p', 'ui-dim', 'Looking for planes')], a ? traffic('Climbing away nearby', a.up) : [], a && !a.down.length && !a.up.length ? [h('p', 'ui-dim', 'Nobody landing or leaving just now.')] : []);
    }, Runways: function () {
      if (!more || !more.runways) return [h('p', 'ui-dim', 'Loading')]; if (!more.runways.length) return [h('p', 'ui-dim', 'No runways listed.')];
      return [rows(more.runways.map(function (r) { return [r.name, (r.feet ? num(Math.round(r.feet * 0.3048)) + ' m' : 'Length not known') + (/GRA|GRS|TURF/i.test(r.surface) ? ', grass' : '')]; }).concat([['Height above sea', more.feet != null ? num(more.feet) + ' ft' : ''], ['Codes', [chosen.id, more.code !== chosen.id ? more.code : ''].filter(Boolean).join(', ')]]))];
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
    add(inn, add(h('div', 'rd-head'), add(h('div'), tag ? h('span', 'badge ' + (p && p[12] & 4 ? 'bg-red-lt' : 'bg-secondary-lt'), tag) : null, h('h2', '', name), h('p', '', sub)), button('Close', function () { pick(); }, 'btn btn-sm btn-ghost-secondary')));
    if (p && w && w.from && w.to) { var end = function (e) { var b = button(e.code, function () { go('field', [e.icao, e.code, e.name, e.at[0], e.at[1], 3]); }, 'btn btn-link p-0 text-reset fw-bold fs-3'); b.setAttribute('aria-label', e.name); return add(h('span'), b, h('small', '', e.town)); }, bar = h('div', 'progress'), done = h('div', 'progress-bar'); done.style.width = w.done + '%'; bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', w.done + '% of the way');
      add(inn, add(h('div', 'rd-way'), add(h('div'), end(w.from), end(w.to)), add(bar, done))); }
    var fb = p ? button(follow ? 'Stop following' : 'Follow', function () { follow = !follow; fb.textContent = follow ? 'Stop following' : 'Follow'; if (follow) map.panTo(dead(chosen.plane)); }) : null;
    var acts = add(h('div', 'rd-do'), fb, line && line.path.length > 1 ? button(p ? 'Whole flight' : 'Whole trail', fit) : null, bell(name), f && towers && towers.atc.some(function (t) { return t.icao === f[0]; }) ? button('Hear the tower', function () { listen(towers.atc.filter(function (t) { return t.icao === f[0]; })[0]); }, 'btn btn-sm btn-primary') : null); if (p || s) inn.appendChild(brief(p, s)); if (acts.children.length) inn.appendChild(acts);
    var panes = PANES[chosen.what], seg = h('div', 'ui-seg'), pane = h('div', 'rd-pane'); seg.setAttribute('role', 'tablist');
    Object.keys(panes).forEach(function (n) { var b = button(n, function () { tab = n; whole(); }, ''); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(tab === n)); seg.appendChild(b); });
    pane.setAttribute('role', 'tabpanel'); panes[tab]().forEach(function (e) { if (e) pane.appendChild(e); }); add(inn, seg, pane); inn.scrollTop = top; settle(); if (!follow) uncover();
  }
  // ---------- on a phone the card is a panel over the map: down, half way, or all the way up ----------
  var PHONE = window.matchMedia('(max-width: 40rem)'), size = 'peek', grip = $('grip'), stage = card.parentNode;
  function tall(w) { var s = stage.clientHeight, seg = inn.querySelector('.ui-seg'), low = grip.offsetHeight + (seg ? seg.offsetTop - inn.offsetTop + 4 : 150); return w === 'peek' ? Math.min(low, s * 0.6) : w === 'half' ? Math.max(low, s * 0.55) : s - 66; }
  function settle(now) {   // to its size, with the map's own buttons kept just above it
    card.dataset.size = size;   // first: what shows at this size is part of its height
    var on = PHONE.matches && !card.hidden, t = on ? tall(size) : 0; card.style.height = on ? size === 'peek' ? 'calc(' + t + 'px + env(safe-area-inset-bottom))' : t + 'px' : ''; stage.style.setProperty('--panel', (size === 'full' ? 0 : t) + 'px'); if (now) card.getBoundingClientRect();
    grip.setAttribute('aria-expanded', String(size !== 'peek'));
  }
  function resize(d) { var order = ['peek', 'half', 'full'], i = order.indexOf(size) + d; if (i < 0) { pick(); return; } size = order[Math.min(2, i)]; if (size === 'peek') inn.scrollTop = 0; settle(); }
  var held = null;
  function hold(e) { if (!PHONE.matches || e.button !== 0 || (e.target !== grip && e.target.closest('button, a'))) return; held = { y: e.clientY, from: card.offsetHeight, at: e.timeStamp, id: e.pointerId, moved: false }; }
  function drag(e) { if (!held || e.pointerId !== held.id) return; var up = held.y - e.clientY; if (!held.moved && Math.abs(up) < 5) return; if (!held.moved) { held.moved = true; card.classList.add('held'); try { card.setPointerCapture(e.pointerId); } catch (x) {} } card.style.height = Math.max(40, Math.min(tall('full'), held.from + up)) + 'px'; }
  function drop(e) {   // to the nearest size, or on to the next one if it was flicked
    if (!held || e.pointerId !== held.id) return; var g = held, up = g.y - e.clientY, fast = Math.abs(up) / Math.max(1, e.timeStamp - g.at) > 0.5; held = null; card.classList.remove('held'); if (!g.moved) return; grip.dataset.dragged = '1'; setTimeout(function () { delete grip.dataset.dragged; }, 50);
    if (e.type === 'pointercancel') { settle(); return; } if (fast) { resize(up > 0 ? 1 : -1); return; }
    var tallNow = g.from + up, order = ['peek', 'half', 'full']; if (tallNow < tall('peek') * 0.55) { pick(); return; } size = order.sort(function (a, b) { return Math.abs(tall(a) - tallNow) - Math.abs(tall(b) - tallNow); })[0]; if (size === 'peek') inn.scrollTop = 0; settle();
  }
  card.addEventListener('pointerdown', function (e) { if (e.target === grip || size === 'peek' || e.target.closest('.rd-head')) hold(e); }); card.addEventListener('pointermove', drag); card.addEventListener('pointerup', drop); card.addEventListener('pointercancel', drop);
  grip.addEventListener('click', function () { if (!grip.dataset.dragged) { if (size === 'full') { size = 'peek'; inn.scrollTop = 0; settle(); } else resize(1); } });
  grip.addEventListener('keydown', function (e) { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); resize(e.key === 'ArrowUp' ? 1 : -1); } });
  window.addEventListener('resize', function () { settle(); });
  // Choosing a tab on a panel that is down brings it up: the tabs are at its edge.
  inn.addEventListener('click', function (e) { if (PHONE.matches && size === 'peek' && e.target.closest('[role=tab]')) { size = 'half'; settle(); } });
  // What sits under the map on a wide screen goes behind More on a phone, where there is no under.
  function under() { var u = $('under'), to = PHONE.matches || SMALL.matches ? $('more-body') : document.querySelector('.rd-main'); if (u.parentNode !== to) { u.classList.toggle('container-xl', to !== $('more-body')); to.appendChild(u); if ($('more').open) $('more').close(); } settle(); map.invalidateSize(); }
  var SMALL = window.matchMedia('(max-height: 30rem)'); PHONE.addEventListener('change', under); SMALL.addEventListener('change', under); under();
  $('b-more').addEventListener('click', function () { $('more').showModal(); });

  // A phone's card covers part of the map: move the map so what was picked is not under it.
  function spot() { return chosen.plane ? dead(chosen.plane) : chosen.ship ? [chosen.ship[3], chosen.ship[4]] : [chosen.field[3], chosen.field[4]]; }
  var moved = '';
  function uncover() { if (moved === chosen.id) return; var q = map.latLngToContainerPoint(spot()), y = card.offsetTop - 40; if (q.y > y && q.x > card.offsetLeft - 20 && q.x < card.offsetLeft + card.offsetWidth + 20) { moved = chosen.id; map.panBy([0, q.y - y * 0.65], { animate: !ui.still() }); } }
  map.on('click', function (e) {
    var best = null, near = 24;
    var test = function (what, x, ll, max) { var d = map.latLngToContainerPoint(ll).distanceTo(e.containerPoint); if (d < near && d < (max || 24)) { near = d; best = [what, x]; } };
    fields.forEach(function (f) { test('field', f, [f[3], f[4]], 16); }); seen('ships').forEach(function (s) { test('ship', s, [s[3], s[4]]); }); seen('planes').forEach(function (p) { test('plane', p, dead(p)); });
    note(''); moved = ''; if (best) pick(best[0], best[1]); else pick();
  });
  map.on('dragstart', function () { if (follow) { follow = false; if (chosen) whole(); } });
  function go(what, x) { var pool = what === 'plane' ? planes : what === 'ship' ? ships : fields, now = pool.filter(function (y) { return y[0] === x[0]; })[0] || x; if (now === x) pool.push(x); var i = what === 'plane' ? 4 : 3; moved = ''; map.setView([now[i], now[i + 1]], Math.max(map.getZoom(), what === 'field' ? 11 : 9)); pick(what, now); if ($('more').open) $('more').close(); }

  // ---------- lists of planes and boats: [[row, who, where]], five at a time ----------
  function line2(r, what, name, fn) { var x = r[0]; return add(button('', fn, 'ui-row two'), add(h('span', 'what', name), h('small', '', [r[1], r[2]].filter(Boolean).join('. '))), h('span', 'end ui-num', what === 'plane' ? (x[6] == null ? '' : num(Math.max(0, x[6])) + ' ft') : x[5] > 0.5 ? x[5].toFixed(1) + ' knots' : 'Still')); }
  function pages(host, rows, page, turnTo, row) {
    page = Math.max(0, Math.min(page || 0, Math.ceil(rows.length / 5) - 1)); var l = h('div', 'ui-list'), foot = h('div'); rows.slice(page * 5, page * 5 + 5).forEach(function (r) { l.appendChild(row(r)); });
    host.appendChild(l); foot.innerHTML = ui.pager(page, rows.length, 5, 'data-o'); foot.querySelectorAll('[data-o]').forEach(function (b) { b.addEventListener('click', function () { turnTo(Number(b.dataset.o)); }); }); host.appendChild(foot);
  }

  // ---------- who is out ----------
  var outTab = 'Here', outs = {}, outPage = {};
  function drawOut() {
    var host = $('out-in'), d = outs[outTab]; host.textContent = ''; document.querySelectorAll('#out-tabs button').forEach(function (b) { b.setAttribute('aria-selected', String(b.textContent === outTab)); });
    if (!d) { host.appendChild(h('p', 'ui-empty', 'Asking round')); return; }
    var part = function (title, rows, what, name) {
      if (!rows.length) return; var id = outTab + title; host.appendChild(h('h3', 'mt-3', title + ', ' + rows.length));
      pages(host, rows, outPage[id], function (n) { outPage[id] = n; drawOut(); }, function (r) { return line2(r, what, name(r[0]), function () { $('out').close(); go(what, r[0]); }); }); };
    var plane = function (p) { return [p[1] || p[2] || p[0].toUpperCase(), p[3]].filter(Boolean).join(', '); }, boatName = function (s) { return s[1] || 'Boat ' + s[0]; }, ago = function (s) { return silent(s) ? 'Last heard ' + since(s) : ''; };
    var all = function (label, k, name) { host.appendChild(button(label, function () { $('out').close(); set(k, [name], true); }, 'btn mt-3 me-2')); };
    if (outTab !== 'Military worldwide') {
      var of = function (role) { return d.planes.filter(function (r) { return r[0][14] === role; }); }, at = function (role) { return d.ships.filter(function (s) { return s[11] === role; }).map(function (s) { return [s, s[2], ago(s)]; }); };
      [['Police in the air', 'police'], ['Air ambulances', 'ambulance'], ['Coastguard in the air', 'rescue'], ['Fire', 'fire'], ['Military in the air', 'military'], ['State flights', 'state']].forEach(function (t) { part(t[0], of(t[1]), 'plane', plane); });
      if (!d.planes.length) host.appendChild(h('p', 'ui-empty', outTab === 'Here' ? 'None of the services in the air within 290 miles of the middle of your map.' : 'Nobody in the air that can be heard.'));
      part('Navy at sea and in port', at('military'), 'ship', boatName); part('Lifeboats', at('rescue'), 'ship', boatName); part('Police, border and fishery patrol', at('police'), 'ship', boatName);
      host.appendChild(h('p', 'ui-dim small mt-3', 'Only what sends its position. Military and police can switch it off, and warships mostly do at sea.'));
    } else {
      all('Planes on the map', 'planes', 'Military, worldwide'); all('Warships on the map', 'ships', 'Warships, worldwide');
      d.planes.forEach(function (g) { part({ Other: 'Other military', Trainer: 'Trainers', Transport: 'Transports', Helicopter: 'Helicopters', Tiltrotor: 'Tiltrotors', Tanker: 'Tankers', Fighter: 'Fighters', Drone: 'Drones', Bomber: 'Bombers' }[g[0]] || g[0] + 's', g[1], 'plane', plane); });
      part('Warships heard this month', d.fleet.ships.map(function (s) { return [s, '', ago(s)]; }), 'ship', boatName); if (d.fleet.busy) host.appendChild(h('p', 'ui-dim mt-3', 'Still calling round the world\'s warships. It takes about half an hour the first time.'));
      host.appendChild(h('p', 'ui-dim small mt-3', 'Only what sends its position where somebody can hear it, so mostly America and Europe. It is a part of what is flying, never all of it.'));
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
  function reach(m) { return (m < 9.5 ? m.toFixed(1) : num(Math.round(m))) + ' miles'; }
  function paintSky() {
    if (!up) return; requestAnimationFrame(paintSky); if (document.hidden) return;
    var r = Math.min(2, window.devicePixelRatio || 1), w = sky.clientWidth, t = sky.clientHeight; if (skyPen.width !== Math.round(w * r) || skyPen.height !== Math.round(t * r)) { skyPen.width = Math.round(w * r); skyPen.height = Math.round(t * r); }
    sc.setTransform(r, 0, 0, r, 0, 0); sc.clearRect(0, 0, w, t); var k = up.scale = Math.max(w, t) / 2 / Math.tan(WIDE / 2 * RAD), at = pose();
    var spot = function (az, el) { var v = aim(az, el), z = dot(v, at.ahead); return z < 0.1 ? null : { x: w / 2 + dot(v, at.right) / z * k, y: t / 2 - dot(v, at.top) / z * k, off: Math.acos(Math.min(1, z)) / RAD }; };
    if ($('sky-cam').hidden) { var gx = at.right[2] / k, gy = -at.top[2] / k, slope = Math.max(1e-9, Math.hypot(gx, gy)); sc.save(); sc.translate(w / 2, t / 2); sc.rotate(Math.atan2(gy, gx)); sc.fillStyle = '#0f1f1a'; sc.fillRect(-1e5, -1e5, 1e5 - at.ahead[2] / slope, 2e5); sc.restore(); }   // the ground: the horizon is a straight line on a flat picture
    // The horizon with the points of the compass, and two fainter lines a third and two thirds of the way up.
    [[0, 'rgba(255,255,255,.75)', 1.5], [30, 'rgba(255,255,255,.18)', 1], [60, 'rgba(255,255,255,.18)', 1]].forEach(function (l) { sc.beginPath(); var pen = false; for (var a = 0; a <= 360; a += 3) { var p = spot(a, l[0]); if (!p) { pen = false; continue; } if (pen) sc.lineTo(p.x, p.y); else sc.moveTo(p.x, p.y); pen = true; } sc.strokeStyle = l[1]; sc.lineWidth = l[2]; sc.stroke(); });
    sc.textAlign = 'center'; sc.textBaseline = 'middle'; ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].forEach(function (n, i) { var p = spot(i * 45, 0); if (!p) return; sc.font = (n.length < 2 ? '700 16px ' : '600 12px ') + 'Inter, system-ui, sans-serif'; sc.fillStyle = '#fff'; sc.fillText(n, p.x, p.y + 16); });
    var all = up.all = overhead(), taken = [], mid = null; all.forEach(function (o) { o.on = spot(o.az, o.el); if (o.on && (o.on.x < -20 || o.on.y < -20 || o.on.x > w + 20 || o.on.y > t + 20)) o.on = null; if (o.on && o.on.off < 9 && (!mid || o.on.off < mid.on.off)) mid = o; });
    if (mid) taken.push(tell(mid, true)); all.forEach(function (o) { if (o.on && o !== mid) tell(o); });
    all.slice().reverse().forEach(function (o) {
      if (!o.on) return; var p = o.on, on = o === mid, plane = o.what === 'plane', role = ROLE[o.x[plane ? 14 : 11]], big = plane ? Math.max(0.8, Math.min(2.2, 14 / (o.far + 4))) : 0.9, next = plane && spot(o.then.az, o.then.el), a = next ? Math.atan2(next.x - p.x, p.y - next.y) : 0;
      if (on) { sc.beginPath(); sc.arc(p.x, p.y, 13 * big + 8, 0, 7); sc.strokeStyle = '#fff'; sc.lineWidth = 2; sc.stroke(); }
      if (role) { sc.beginPath(); sc.arc(p.x, p.y, 13 * big, 0, 7); sc.fillStyle = role[0]; sc.fill(); }
      sc.save(); sc.translate(p.x, p.y); sc.rotate(a); sc.scale(big, big); sc.lineWidth = 1.6 / big; sc.strokeStyle = 'rgba(8,14,26,.9)'; var shape = plane ? o.x[12] & 2 ? COPTER : PLANE : BOAT; sc.stroke(shape); sc.fillStyle = role ? '#fff' : plane ? tint(o.x) : crew[o.x[0]] ? crew[o.x[0]].hue : '#2dd4bf'; sc.fill(shape); sc.restore();
    });
    function tell(o, on) {   // its name and height under it, or over it if another's are there already, or not at all
      sc.font = '600 12px Inter, system-ui, sans-serif'; var wide = Math.max(sc.measureText(o.name).width, sc.measureText(o.says).width) + 14, x = o.on.x, y = o.on.y + 24, b = null; [y, y - 82].some(function (top) { var c = [x - wide / 2, top, x + wide / 2, top + 34]; if (!on && taken.some(function (q) { return c[0] < q[2] && c[2] > q[0] && c[1] < q[3] && c[3] > q[1]; })) return false; y = top; b = c; return true; }); if (!b) return; if (!on) taken.push(b);
      sc.fillStyle = on ? '#fff' : 'rgba(15,23,42,.82)'; sc.beginPath(); sc.roundRect(b[0], b[1], wide, 34, 8); sc.fill(); sc.fillStyle = on ? '#0f172a' : '#fff'; sc.fillText(o.name, x, y + 10); sc.font = '500 11px Inter, system-ui, sans-serif'; sc.fillStyle = on ? '#334155' : '#cbd5e1'; sc.fillText(o.says, x, y + 24); return b;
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
    if (towers.cameras.length) { host.appendChild(h('h3', 'mt-3', 'Cameras, sound not promised')); var c = h('div', 'ui-list'); (allCams ? towers.cameras : towers.cameras.slice(0, 5)).forEach(function (t) { c.appendChild(one(t)); }); host.appendChild(c); if (!allCams && towers.cameras.length > 5) host.appendChild(button('Show ' + (towers.cameras.length - 5) + ' more', function () { allCams = true; drawTowers(); }, 'ui-more')); }
  }
  $('b-atc').addEventListener('click', function () { $('atc').showModal(); getTowers().then(drawTowers).catch(function (e) { $('atc-in').textContent = ''; $('atc-in').appendChild(h('p', 'ui-empty', e.message)); }); });

  // ---------- what my phone will be told ----------
  function list2() { if (!ADMIN) return; $('watching').hidden = !watched.length; $('b-more').textContent = watched.length ? 'More, ' + watched.length + ' on watch' : 'More'; var host = $('watch-list'); host.textContent = ''; var l = h('div', 'ui-list'); watched.slice(0, 10).forEach(function (w) { l.appendChild(add(h('div', 'ui-row two'), add(h('span', 'what', w.name), h('small', '', w.what === 'plane' ? 'When it lands' : 'When it stops or leaves')), add(h('span', 'end'), button('Stop', function () { send('/radar/watches/' + w.id, { method: 'DELETE' }).then(function (ws) { watched = ws; list2(); whole(); }); })))); }); host.appendChild(l); }

  // ---------- the controls ----------
  ['planes', 'ships'].forEach(function (k) { var b = $('t-' + k); b.setAttribute('aria-pressed', String(show[k]));
    b.addEventListener('click', function () { show[k] = !show[k]; b.setAttribute('aria-pressed', String(show[k])); var o = {}; o[k] = show[k]; keep(o); if (!show[k] && chosen && chosen[k === 'planes' ? 'plane' : 'ship']) pick(); if (!show[k] && k === 'ships') boatNote(''); count(); draw(); if (show[k]) (k === 'planes' ? askPlanes : askShips)(); }); });
  $('here2').addEventListener('click', function () { $('here').click(); });
  function locate(yes, no) {   // where this phone is, or in words why not and what to do
    if (!window.isSecureContext) { no('Where you are is only given to a page on https'); return; } if (!navigator.geolocation) { no('This browser cannot say where you are'); return; }
    navigator.geolocation.getCurrentPosition(function (g) { me = [g.coords.latitude, g.coords.longitude]; yes(me); }, function (e) { no(e.code === 1 ? 'Location is off for this site. Allow it in the browser\'s settings, then try again.' : e.code === 3 ? 'Finding you took too long. Try again, outside or by a window.' : 'Your phone does not know where it is just now. Check that location is on, then try again.'); }, { timeout: 10000, maximumAge: 60000 });
  }
  $('here').addEventListener('click', function () { locate(function (ll) { map.setView(ll, 10); askPlanes(); askShips(); }, function (why) { ui.toast(why, 'err'); }); });
  var which = [];   // the boats a search came to, when it was more than one
  function drawWhich(page) { $('which-in').textContent = ''; pages($('which-in'), which, page, drawWhich, function (r) { return line2(r, 'ship', r[0][1] || 'Boat ' + r[0][0], function () { $('which').close(); go('ship', r[0]); }); }); }
  $('find').addEventListener('submit', function (e) {
    e.preventDefault(); var q = $('q').value.trim(), c = map.getCenter().wrap(); if (!q) return; $('q').blur(); note('Looking for ' + q);
    get('/radar/find?q=' + encodeURIComponent(q) + '&lat=' + c.lat.toFixed(2) + '&lon=' + c.lng.toFixed(2), 25000).then(function (d) {
      if (d.airport) { note(''); go('field', d.airport); }
      else if (d.plane) { note(''); go('plane', d.plane); }
      else if (d.ships.length === 1) { note(''); go('ship', d.ships[0]); }
      else if (d.ships.length) { note(''); var c2 = [c.lat, c.lng]; which = d.ships.map(function (s) { return [s, s[2], silent(s) ? 'Last heard ' + since(s) : reach(miles(c2, [s[3], s[4]])) + ' away']; }); drawWhich(0); $('which').showModal(); }
      else note(d.route ? (d.route.number || d.route.icao) + ' flies ' + d.route.from.town + ' to ' + d.route.to.town + '. It is not in the air just now, or no receiver can hear it.' : 'Nothing found for ' + q + '.');
    }).catch(function (e2) { note(/Timeout/.test(e2.name) ? 'That took too long. Try again.' : e2.message); });
  });

  place(); var later; map.on('moveend', function () { count(); clearTimeout(later); later = setTimeout(function () { askPlanes(); askShips(); askFields(); }, follow ? 4000 : 400); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { askPlanes(); askShips(); } });
  setInterval(askPlanes, 5000); setInterval(askShips, 20000); askPlanes(); askShips(); askFields();
  getTowers().catch(function () {}); if (ADMIN) get('/radar/watches').then(function (ws) { watched = ws; list2(); }).catch(function () {});
})();
