const path = require("node:path");
const { runEntry } = require("./lib/temp-preview.cjs");

runEntry(path.join(__dirname, "checkpoints-screens-smoke.cjs")).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
