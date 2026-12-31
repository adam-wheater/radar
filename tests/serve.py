"""The real app on the small world of world.py: `python tests/serve.py [port]`, then http://127.0.0.1:18230/radar. No internet, nothing
kept, always the same, so a feature can be proved on it (tests/prove.mjs) or looked at by hand."""
import os, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]
os.environ["RADAR_DATA"] = tempfile.mkdtemp(prefix="radar-")
os.environ["RADAR_PELYR_KEY"] = "made-up"
import world
world.book(os.environ["RADAR_DATA"] + "/radar.db")
import radar
radar._get = world.get
radar._muster = lambda: None   # the sweep round the world's navies is half an hour of questions; what it would keep is here already
radar._fleet.update(at=time.time(), ships=[b for b in map(radar.boat, map(world.vessel, world.BOATS)) if b[11] == "military"], busy=False)

import app as service
import uvicorn

ago = lambda h: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - h * 3600))
radar.RACE = {**radar.RACE, "from": ago(48), "start": ago(5), "until": ago(-48)}   # always five hours into it

radar.tile = lambda layer, z, x, y: world.png((214, 222, 230, 255))


class Door:
    """What a proxy in front may add: this is the admin, and home is off Cardiff."""
    def __init__(self, app): self.app = app
    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            if scope["path"] == "/radar":   # every visit begins with nothing being watched, so one proof does not find another's
                radar._save_watches([])
                radar._save_watches([world.lost()] if scope["query_string"] == b"lost" else [], radar.MINE)
            scope["headers"] = [*scope["headers"], (b"x-radar-admin", b"1"), (b"x-radar-home", b"%f,%f" % world.HOME)]
        await self.app(scope, receive, send)


if __name__ == "__main__":
    uvicorn.run(Door(service.app), host="127.0.0.1", port=int((sys.argv[1:] or ["18230"])[0]), log_level="warning")
