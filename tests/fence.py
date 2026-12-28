"""What Radar may do, whoever wrote the change. It is often put behind a sign-in on an address that has other things on it, so the page
may talk to /radar and nothing else, and the server may run nothing, read nothing outside its folder, and hold no key of its own (one may come from the environment, for one address)."""
import ast, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
read = lambda name: open(os.path.join(ROOT, name), encoding="utf-8").read()
bad = []

# ── The page ──
js, page = read("static/radar.js"), read("templates/radar.html")
code = re.sub(r"(?m)(^|\s)//.*$", "", js)
for what, why in ((r"\beval\s*\(|\bnew\s+Function\b|\bimport\s*\(|\bdocument\.write\b", "runs text as code"), (r"\bdocument\.cookie\b", "reads the sign-in"),
                  (r"\bXMLHttpRequest\b|\bsendBeacon\b|\bWebSocket\b|\bEventSource\b|\bserviceWorker\b", "talks by another road than get() and send()"),
                  (r"\.innerHTML\s*=(?!\s*ui\.)|\binsertAdjacentHTML\b|\bouterHTML\b", "writes markup (use textContent and h())")):
    for m in re.finditer(what, code):
        bad.append(f"static/radar.js: {m[0]!r} {why}")
calls = len(re.findall(r"\bfetch\s*\(", code))
if calls != 1:
    bad.append(f"static/radar.js: fetch is called in {calls} places, not only in send()")
for m in re.finditer(r"\b(?:get|send)\(\s*([^)\s][^,)]{0,40})", code):
    if not re.match(r"""['"]/radar/|t === 'Britain' \? '/radar/|(url|path|u)\b""", m[1]):
        bad.append(f"static/radar.js: asks for {m[1]!r}, which does not begin with '/radar/'")
for m in re.finditer(r"""['"`](/(?!radar/|login\?next|static/|weather['"]|around['"]|/)[a-z][^'"`]*)['"`]""", code):
    bad.append(f"static/radar.js: the address {m[1]!r} is not Radar's")
for m in re.finditer(r"<script\b[^>]*>", page):
    if not re.search(r'src="/(static/leaflet/leaflet\.js|static/ui\.js\?v=\{\{ v \}\}|radar/static/radar\.js\?v=\{\{ v \}\})"', m[0]):
        bad.append(f"templates/radar.html: {m[0]}")
if re.search(r"\son[a-z]+\s*=\s*[\"']", page) or re.search(r"\|\s*safe\b", page):
    bad.append("templates/radar.html: a script in an attribute, or text let through as markup")

# ── The server ──
own = [f for f in os.listdir(ROOT) if f.endswith(".py") and not f.startswith("test_")]
FINE = set("collections concurrent.futures csv datetime fastapi fastapi.responses fastapi.staticfiles gzip hashlib html io jinja2 json math os pydantic re sqlite3 sys threading time unicodedata zoneinfo urllib.error urllib.parse urllib.request zipfile".split()) | {f[:-3] for f in own}
OS = set("path environ replace makedirs stat".split())
for name in own + ["radar-data"]:
    for n in ast.walk(ast.parse(read(name))):
        for g in [a.name for a in n.names] if isinstance(n, ast.Import) else [n.module or "."] if isinstance(n, ast.ImportFrom) else []:
            if g not in FINE:
                bad.append(f"{name}:{n.lineno}: imports {g}")
        if isinstance(n, ast.Name) and n.id in ("eval", "exec", "compile", "__import__", "globals", "vars", "breakpoint"):
            bad.append(f"{name}:{n.lineno}: {n.id}")
        if isinstance(n, ast.Attribute) and (n.attr.startswith("__") or isinstance(n.value, ast.Name) and n.value.id == "os" and n.attr not in OS):
            bad.append(f"{name}:{n.lineno}: .{n.attr}")
        if isinstance(n, ast.Constant) and isinstance(n.value, str) and re.match(r"/(etc|root|home|proc|sys|run|srv|boot|dev)\b|/var/(?!lib/radar)", n.value):
            bad.append(f"{name}:{n.lineno}: the path {n.value[:60]!r}")

# ── The contact goes to the three who ask for one ──
sys.path.insert(0, ROOT)
import radar
if radar.NAMED_TO != ("openwaters.io", "planespotters.net", "plnspttrs.net", "wikimedia.org", "wikipedia.org", "wikidata.org"):
    bad.append("radar.py: the contact is given to somebody new, which is for whoever runs this to say")

print("\n".join(bad) or "fence ok")
sys.exit(bool(bad))
