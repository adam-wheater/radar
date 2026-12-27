# Working on Radar

Run `npm test` before you send anything. If you touch a feature, change its entry in `prowl.features.cjs` too. A new feature gets a new entry, and a
new feed gets its answer in `tests/world.py`, the small made-up world the tests run on.

- **Free, with no key.** No feed that costs money, or has to be asked more often than its rules allow. Everything works with no account anywhere; a feed
  that wants one may only add to that, with the runner's own key from the environment, as Pelyr does. Ask only while somebody is
  looking, keep whatever may be kept, and leave a feed alone for a while when it says no.
- **Never a wrong picture or a guess passed off as fact.** A photo of another plane or a sister ship says so. A place a ship was last heard says when.
- **No air traffic audio from the UK**, played or linked to a player: it is illegal to listen to there.
- **A phone first**, 390 px wide, then a desktop. The map is the whole screen and everything lies over it. Try it in Safari as well as Chrome: a CSS
  filter goes on each map tile, not on Leaflet's pane. Nothing may depend on hover.
- **Plain, short words** on the page, and no code without its meaning. An empty map says why and offers a way out. A list longer than five rows has a pager.
- One idea holds the look together, in `static/radar.css`: everything speaks as it does in life. A plane by the split-flap board, a boat by her signal
  flags, an airport by its taxiway signs, the controls by the yellow signs over them. A plane's height is the colour of the sky at dusk. Use the parts
  that are there (`rd-sign`, `rd-chip`, `ui-row`, `ui-seg`, `ui-sheet`, `btn`) before making new ones. The map stays still while something is being read.
- `tests/fence.py` says what the page and the server may do: the page talks to `/radar` and nothing else, the server runs no program and reads nothing
  outside its folder. A change that needs it loosened needs talking about first.
- The contact in `RADAR_CONTACT` goes to the three services in `NAMED_TO` and nobody else.
