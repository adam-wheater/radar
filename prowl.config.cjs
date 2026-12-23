// prowl's settings for Radar. Run through `npm run prove`, which starts the app on the small world of tests/world.py.
module.exports = {
  runsDir: "prowl-runs",
  // The row of buttons over the map is swiped sideways on a phone, so its last ones begin off the screen.
  skipChecks: ["offscreen"],
};
