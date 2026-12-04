const path = require("node:path");
const { runEntry } = require("./lib/temp-preview.cjs");

async function main() {
  for (const script of ["provider-runtime-smoke.cjs", "chat-smoke.cjs", "sidebar-smoke.cjs"]) {
    await runEntry(path.join(__dirname, script));
    if (process.exitCode) throw new Error(`${script} failed`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
