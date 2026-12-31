// The feature map: what Radar does from where the user sits, how they get there, and what on the screen proves it worked.
// `npm run prove` runs each one on a phone and a desktop against the small world in tests/world.py, and leaves a video and a
// picture of each in prowl-runs/latest-prove/evidence. Touch a feature, then prove it: `npm run prove -- photo`. A new feature
// gets an entry here in the same change. The planes and boats are painted on a canvas, so a step cannot click one: it finds
// them by name in the search box, as people do too.
const start = [{ goto: "/radar" }, { waitFor: "#n-planes:not(:empty)" }, { waitFor: "#n-ships:not(:empty)" }];
const find = (what) => [...start, { fill: "#q", value: what }, { click: "#q" }, { press: "Enter" }, { waitFor: ".rd-head h2" }];
const even = [1, 2, 3].map((n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)).find((d) => d.slice(-2) % 2 === 0);   // the made-up board has its flight on even days
const tab = (name) => ({ click: `.ui-seg button:has-text("${name}")` });

module.exports = [
  {
    name: "Planes and boats are on the map with how many are in view",
    where: "Radar, as it opens",
    steps: start,
    proof: [{ visible: "#map canvas:not(.rd-gloom)" }, { count: "#t-planes[aria-pressed=true]", is: 1 }, { count: "#t-ships[aria-pressed=true]", is: 1 }, { noText: "The feed did not answer" }],
  },
  {
    name: "A plane found by its registration shows its flight",
    where: "Radar, the search box, a registration",
    steps: find("EI-AAA"),
    proof: [{ text: "FR101" }, { text: "Ryanair" }, { text: "STN" }, { text: "DUB" }, { text: "Boeing 737-800" }],
  },
  {
    name: "A plane's card has its photo and who took it",
    where: "Radar, a plane's card",
    steps: [...find("EI-AAA"), { waitFor: ".rd-shot img" }],
    proof: [{ visible: ".rd-shot img" }, { text: "P. Spotter" }, { noText: "Not this one" }],
  },
  {
    name: "A followed plane stays in sight: the card draws back and the map moves along",
    where: "Radar, a plane's card, Follow",
    steps: [...find("EI-AAA"), { waitFor: ".rd-way" }, { click: '.rd-do button:text-is("Follow")' }, { wait: 1500 }],
    proof: [{ count: '.rd-aim[aria-pressed="true"]', is: 1 }, { visible: ".rd-big" }, { visible: '.rd-head h2[aria-label="FR101"]' }],
  },
  {
    name: "You can ride along behind a plane, over the ground it is over",
    where: "Radar, a plane's card, Ride along",
    steps: [...find("EI-AAA"), { waitFor: ".rd-way" }, { click: '.rd-do button:text-is("Ride along")' }, { waitFor: "#ride-near .leaflet-tile-loaded" }, { wait: 1200 }],
    proof: [{ visible: "#ride-pen" }, { visible: '#ride-name[aria-label="FR101"]' }, { visible: "#ride-figs .rd-big" }, { count: "#ride-far .leaflet-tile-loaded", min: 4 }],
  },
  {
    name: "Riding along, you can look out from the cockpit",
    where: "Radar, a plane's card, Ride along, From the cockpit",
    steps: [...find("EI-AAA"), { waitFor: ".rd-way" }, { click: '.rd-do button:text-is("Ride along")' }, { click: "#ride-seat" }, { wait: 1500 }],
    proof: [{ visible: "#ride.front #ride-pen" }, { hidden: "#ride-in" }, { count: '#ride-seat:text-is("From behind")', is: 1 }, { count: 'img.leaflet-tile[src*="/radar/tile/sat/"]', min: 1 }],
  },
  {
    name: "The whole flight is fitted into the map that is left clear",
    where: "Radar, a plane's card, Whole flight",
    steps: [...find("EI-AAA"), { waitFor: ".rd-way" }, { click: '.rd-do button:text-is("Whole flight")' }, { wait: 1200 }],
    proof: [{ visible: ".rd-big" }, { count: '.rd-aim[aria-pressed="false"]', is: 1 }],
  },
  {
    name: "Where there is no photo of a plane, one of its type is shown and says so",
    where: "Radar, the card of a plane nobody has photographed",
    steps: [...find("G-CABC"), { waitFor: ".rd-shot img" }],
    proof: [{ visible: ".rd-shot img" }, { text: "Not this one: another Cessna 152" }],
  },
  {
    name: "A plane's aircraft tab says when it was built",
    where: "Radar, a plane's card, Aircraft",
    steps: [...find("EI-AAA"), { waitFor: ".rd-shot img" }, tab("Aircraft")],
    proof: [{ text: "2015" }, { text: "CFM56-7B" }],
  },
  {
    name: "What is on the map is offered while its name is typed",
    where: "Radar, the search box",
    steps: [...start, { fill: "#q", value: "sev" }, { waitFor: '#hits .ui-row:has-text("SEVERN TRADER")' }, { click: '#hits .ui-row:has-text("SEVERN TRADER")' }, { waitFor: '.rd-head h2:has-text("SEVERN TRADER")' }],
    proof: [{ hidden: "#hits" }, { text: "11.2 knots" }],
  },
  {
    name: "A flight can be played back along the way it came",
    where: "Radar, a plane's card, Flight, Play it back",
    steps: [...find("EI-AAA"), { waitFor: ".rd-way" }, tab("Flight"), { click: 'button:text-is("Play it back")' }, { wait: 2500 }],
    proof: [{ visible: ".rd-seek-at" }, { visible: '.rd-axis + .btn:text-is("Stop")' }, { count: '.rd-axis span:text-matches("^[0-9:]{5}, .* ft$")', is: 1 }],
  },
  {
    name: "A link to a plane opens on it",
    where: "Radar, an address with a plane in it",
    steps: [{ goto: "/radar#plane/4ca001/RYR1AB" }, { waitFor: ".rd-head h2" }],
    proof: [{ visible: '.rd-head h2[aria-label="FR101"]' }],
  },
  {
    name: "Several kinds of plane can be shown at once",
    where: "Radar, Filter, Police and Air ambulance, Show on the map",
    steps: [...start, { click: "#b-filter" }, { click: '#f-planes button:has-text("Police")' }, { click: '#f-planes button:has-text("Air ambulance")' }, { click: "#f-done" }, { waitFor: '#n-planes:has-text("2")' }],
    proof: [{ hidden: "#filter" }, { text: "Only police and air ambulance" }, { count: '#n-planes:has-text("2")', is: 1 }],
  },
  {
    name: "Clear all brings every plane and boat back",
    where: "Radar, Filter, a kind chosen, Clear all",
    steps: [...start, { click: "#b-filter" }, { click: '#f-planes button:has-text("Police")' }, { click: "#f-clear" }, { click: "#f-done" }],
    proof: [{ count: '#b-filter:text-is("Filter")', is: 1 }, { hidden: "#filter" }],
  },
  {
    name: "A map with nothing of the kind chosen says so and offers the way out",
    where: "Radar, Filter, In trouble",
    steps: [...start, { click: "#b-filter" }, { click: '#f-planes button:has-text("In trouble")' }, { click: "#f-done" }, { waitFor: "#note button" }],
    proof: [{ text: "No planes in trouble" }, { visible: "#note button" }],
  },
  {
    name: "A warship is found by the number on her side, where she was last heard",
    where: "Radar, the search box, P281",
    steps: [...find("P281"), { waitFor: ".rd-shot img" }],
    proof: [{ text: "HMS Tyne (P281)" }, { text: "Last heard" }, { text: "switch their transmitters off in harbour" }, { visible: ".rd-shot img" }],
  },
  {
    name: "A warship whose name gives her country is found by her number",
    where: "Radar, the search box, SPANISH WARSHIP F105",
    steps: [...find("SPANISH WARSHIP F105"), { waitFor: ".rd-shot img" }],
    proof: [{ text: "SPANISH WARSHIP F105" }, { visible: ".rd-shot img" }, { noText: "Not this one" }],
  },
  {
    name: "A boat's card says how fast and where to",
    where: "Radar, the search box, a boat's name",
    steps: find("SEVERN TRADER"),
    proof: [{ text: "11.2 knots" }, { text: "Avonmouth" }],
  },
  {
    name: "A boat's voyage can be seen",
    where: "Radar, a boat's card, Voyage",
    steps: [...find("SEVERN TRADER"), tab("Voyage"), { waitFor: 'button:has-text("A week")' }],
    proof: [{ text: "A day" }, { text: "A month" }],
  },
  {
    name: "An airport's card has its weather, runways and radio",
    where: "Radar, the search box, CWL, then Runways",
    steps: [...find("CWL"), tab("Runways")],
    proof: [{ text: "Cardiff Airport" }, { text: "12/30" }],
  },
  {
    name: "Who's out lists the police and ambulance aircraft near the map",
    where: "Radar, Who's out",
    steps: [...start, { click: "#b-out" }, { waitFor: "#out-in .ui-row" }],
    proof: [{ text: "Police in the air" }, { text: "National Police Air Service" }, { text: "Wales Air Ambulance" }],
  },
  {
    name: "Military planes the world over are listed by what they do",
    where: "Radar, Who's out, Military worldwide",
    steps: [...start, { click: "#b-out" }, { click: '#out-tabs button:has-text("Military worldwide")' }, { waitFor: '#out-in h3:has-text("Drones")' }],
    proof: [{ text: "Drones" }, { text: "Transports" }, { text: "Near Kaiserslautern, Germany" }],
  },
  {
    name: "A boat only the second feed hears is on the map, with its credit",
    where: "Radar with a key for Pelyr, the search box, then Voyage",
    steps: [...find("CHANNEL GANNET"), tab("Voyage"), { waitFor: ".rd-chart" }],
    proof: [{ text: "CHANNEL GANNET" }, { visible: ".rd-chart" }, { count: '.leaflet-control-attribution:has-text("AIS data from Pelyr (pelyr.com), Pelyr Data Licence 2.0")', is: 1 }],
  },
  {
    name: "When several boats have the name, you say which one",
    where: "Radar, the search box, the start of a name two boats share",
    steps: [...start, { fill: "#q", value: "SEVERN" }, { click: "#q" }, { press: "Enter" }, { waitFor: "#which-in .ui-row" }, { click: '#which-in .ui-row:has-text("SEVERN TRADER")' }, { waitFor: '.rd-head h2:has-text("SEVERN TRADER")' }],
    proof: [{ hidden: "#which" }, { count: '.rd-head h2:has-text("SEVERN TRADER")', is: 1 }],
  },
  {
    name: "Look up shows which plane is where in the sky, and opens it",
    where: "Radar, Look up",
    steps: [...start, { click: "#b-sky" }, { waitFor: "#sky-pick" }, { wait: 1500 }, { click: "#sky-pick" }, { waitFor: ".rd-head h2" }],
    proof: [{ hidden: "#sky" }, { visible: ".rd-head h2" }, { text: "Follow" }],
  },
  {
    name: "Look up says which way to turn when nothing is in front of you",
    where: "Radar, Look up, turned away with the arrow keys",
    steps: [...start, { click: "#b-sky" }, { waitFor: "#sky-pick" }, ...Array(14).fill({ press: "ArrowUp" }), { wait: 700 }],
    proof: [{ visible: "#sky-pen" }, { count: '#sky-say:has-text("lower down")', is: 1 }, { hidden: "#sky-pick" }],
  },
  {
    name: "A yacht race has its own map, with the boats in order",
    where: "Radar, Hobart race, then a boat",
    steps: [...start, { click: "#b-race" }, { waitFor: "#race-in .ui-row" }, { click: '#race-in .ui-row:has-text("InfoTrack")' }, { waitFor: '.rd-head h2:has-text("InfoTrack")' }],
    proof: [{ hidden: "#race" }, { count: "#b-race[aria-pressed=true]", is: 1 }, { text: "1st of those heard" }, { text: "Juan-K 100" }],
  },
  {
    name: "Every boat comes back when you leave the race",
    where: "Radar, Hobart race, Every boat again",
    steps: [...start, { click: "#b-race" }, { waitFor: "#race-in .ui-row" }, { click: '#race-in button:has-text("Every boat again")' }, { wait: 800 }],
    proof: [{ hidden: "#race" }, { count: "#b-race[aria-pressed=false]", is: 1 }],
  },
  {
    name: "Zoomed right out, every plane in the world is on the map",
    where: "Radar, More, See the whole world",
    steps: [...start, { click: "#b-more" }, { click: "#b-world" }, { waitFor: '#n-planes:text-matches("^[1-9][0-9]$")' }],
    proof: [{ hidden: "#more" }, { count: '#n-planes:text-matches("^[1-9][0-9]$")', is: 1 }, { visible: "#map canvas.rd-gloom" }],
  },
  {
    name: "An emergency anywhere in the world is at the top of Who's out",
    where: "Radar, Who's out",
    steps: [...start, { click: "#b-out" }, { waitFor: ".rd-sos" }],
    proof: [{ visible: '.rd-sos:has-text("Emergency")' }, { visible: '#out-in .ui-row:has-text("RCH451")' }],
  },
  {
    name: "The phone can be told when something rare flies over",
    where: "Radar, More, Tell me when it flies over",
    steps: [...start, { click: "#b-more" }, { waitFor: "#overhead" }, { click: '#over-in button[aria-pressed="false"]' }, { waitFor: '#over-in button[aria-pressed="true"]' }],
    proof: [{ count: '#over-in button[aria-pressed="true"]', min: 1 }, { text: "Your phone is told when one comes within 15 miles" }],
  },
  {
    name: "Rain can be laid over the map",
    where: "Radar, Rain",
    steps: [...start, { click: "#t-rain" }, { wait: 800 }],
    proof: [{ count: "#t-rain[aria-pressed=true]", is: 1 }, { count: 'img.leaflet-tile[src*="/radar/rain/"]', min: 1 }],
  },
  {
    name: "The phone can be told when a plane lands",
    where: "Radar, a plane's card, Tell me when it lands",
    steps: [...find("G-STBA"), { waitFor: ".rd-in :text('No free photo found'), .rd-shot img" }, { click: 'button[aria-label="Tell me when it lands"]' }, { wait: 800 }],
    proof: [{ count: '.rd-bell[aria-pressed="true"]', is: 1 }, { count: 'button[aria-label="Stop telling me"]', is: 1 }],
  },
  {
    name: "A flight number that is not in the air shows its coming days and codeshares",
    where: "Radar, the search box, a flight number",
    steps: [...start, { fill: "#q", value: "NZ9998" }, { click: "#q" }, { press: "Enter" }, { waitFor: "#days-in .ui-row" }],
    proof: [{ text: "QF9999, Qantas" }, { text: "also sold as EK9997, NZ9998" }, { count: "#days-in .ui-row", min: 3 }, { text: "Leaves Sydney T3 for Melbourne" }],
  },
  {
    name: "My flights keeps a flight I add, by any number it is sold under, until I take it off",
    where: "Radar, My flights",
    steps: [...start, { click: "#b-mine" }, { fill: "#mine-no", value: "nz9998" }, { fill: "#mine-day", value: even }, { click: "#mine-go" }, { waitFor: "#mine-in .ui-row" }],
    proof: [{ text: "NZ9998, Sydney to Melbourne" }, { text: "Leaves Sydney T3 at 14:45" }, { text: "Also QF9999, EK9997" }, { count: "#mine-in .rd-x", is: 1 }],
  },
  {
    name: "A day on the board can be added to My flights",
    where: "Radar, the search box, a flight number, Add",
    steps: [...start, { fill: "#q", value: "NZ9998" }, { click: "#q" }, { press: "Enter" }, { waitFor: "#days-in .ui-row" }, { click: "#days-in .ui-row .btn" }, { waitFor: "#days-in .btn:has-text('Added')" }, { click: "#days .rd-x" }, { click: "#b-mine" }, { waitFor: "#mine-in .ui-row" }],
    proof: [{ text: "QF9999, Sydney to Melbourne" }, { count: "#mine-in .ui-row", is: 1 }],
  },
  {
    name: "A flight that is not using its own number is found by where it took off",
    where: "Radar, the search box, a flight number",
    steps: [...start, { fill: "#q", value: "BA9999" }, { click: "#q" }, { press: "Enter" }, { waitFor: "#which-in .ui-row" }, { wait: 800 }, { click: "#which-in .ui-row" }, { waitFor: ".rd-head h2" }],
    proof: [{ text: "BAW7ND" }, { count: "#which[open]", is: 0 }],
  },
  {
    name: "One of My flights that goes by another name can be found and followed",
    where: "Radar, My flights, Find it",
    steps: [...start, { click: "#b-mine" }, { fill: "#mine-no", value: "BA09999" }, { click: "#mine-go" }, { waitFor: "#mine-in .btn:has-text('Find it')" }, { click: "#mine-in .btn:has-text('Find it')" }, { waitFor: "#which-in .ui-row" }, { wait: 800 }, { click: "#which-in .ui-row" }, { waitFor: ".rd-head h2" }, { press: "Escape" }, { wait: 500 }, { click: "#b-mine" }, { waitFor: "#mine-in .btn:has-text('Map')" }],
    proof: [{ text: "BA9999, London to New York" }, { text: "In the air" }],
  },
  {
    name: "A flight of mine that nobody can hear is shown where it should be by now",
    where: "Radar, the search box, a flight number of mine over the sea",
    steps: [{ goto: "/radar?lost" }, { waitFor: "#n-planes:not(:empty)" }, { wait: 800 }, { fill: "#q", value: "BA8888" }, { click: "#q" }, { press: "Enter" }, { waitFor: ".rd-guess" }, { waitFor: ".rd-way" }, { wait: 6000 }],
    proof: [{ text: "Out of range since" }, { count: "button:has-text('Show it')", is: 0 }, { text: "JFK" }, { count: ".rd-guess", is: 1 }, { count: ".rd-do .btn:has-text('Ride along')", is: 0 }],
  },
  {
    name: "A flight comes off My flights",
    where: "Radar, My flights, the cross",
    steps: [...start, { click: "#b-mine" }, { fill: "#mine-no", value: "BA117" }, { click: "#mine-go" }, { waitFor: "#mine-in .ui-row" }, { click: "#mine-in .rd-x" }, { waitFor: "#mine-in .ui-empty" }],
    proof: [{ text: "None yet" }, { count: "#mine-in .ui-row", is: 0 }],
  },
];
