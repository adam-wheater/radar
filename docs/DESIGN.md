# Radar: design

## The idea

Look up, wonder what that is, find out in two taps. Then the same for the boat on the horizon. Free, on your own machine, with nobody watching what you look at.

## The choices that shape it

| Choice | Why | Turned down |
|---|---|---|
| The page asks only this server | visitors are not shown to the feeds, and one answer serves everybody | the browser asking the feeds |
| Open feeds, no key needed | anyone can run it today | paid data |
| Ask only while somebody is looking | the feeds are run by volunteers | collecting all day |
| One canvas over the map | hundreds of moving things, smooth on a phone | an element for each plane |
| Say what is not known | a wrong route or photo is worse than none | showing the best guess as fact |
| Ride along is the browser's own tilt and one canvas | no 3D library, works in Safari, a phone keeps up | WebGL and a megabyte of library |
| One process, one folder, SQLite | easy to run, easy to move | a database server, a queue |
| Signs nobody in | whatever you already use will do it better | accounts of its own |

## How it looks

Each thing speaks as it does in life: a plane by a split-flap board, a boat by signal flags, an airport by its taxiway signs. A plane's height is the colour of the sky at dusk. The map is the whole screen and stays still while something is being read.

## How a question is answered

1. The page sends the corners of the map it can see.
2. `radar.py` looks for an answer a few seconds old. If there is one, that is the answer.
3. Otherwise it asks the first feed that is not resting, within that feed's limit.
4. If the feed fails it rests, the next is asked, and the last picture stays up.
5. `app.py` adds what this person may see, and sends it.

## What is kept

| In `RADAR_DATA` | Can it be made again |
|---|---|
| Lists of airports, ports, aircraft and ships | yes, `radar-data` |
| Photos | yes, they are fetched when asked for |
| What is being watched, voyages, warships last heard | no: back this up |

## Limits

- It shows what receivers near the coast and the airports hear. Mid-ocean is mostly empty.
- It is for one household or a few friends. The feeds' limits would not carry a public site.
- Not for navigation or safety.

## When it breaks

| You see | Likely |
|---|---|
| An empty map | a feed is down or asked for a rest. It comes back by itself |
| Planes but no boats | the boat feed wants a contact: set `RADAR_CONTACT` |
| No photos | the same |
| Names and airports missing | `radar-data` was never run |
| Look up does nothing | it needs https, and the browser's leave to use motion and position |
