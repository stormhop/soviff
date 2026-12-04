const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

(async () => {
  const root = path.resolve(__dirname, "../..");
  const scratch = await fs.mkdtemp(
    path.join(os.tmpdir(), "hunklo-parity-smoke-"),
  );
  const prefix = path.basename(scratch);
  const runs = [prefix + "-first", prefix + "-second"];
  const reports = runs.map((run) =>
    path.join(root, "reports/orca-ui/parity", run),
  );
  try {
    for (const run of runs) {
      execFileSync(
        "make",
        ["parity", "SCREENS=main", "STATE=" + scratch, "RUN=" + run],
        { cwd: root, stdio: "inherit" },
      );
    }
    const rows = JSON.parse(
      await fs.readFile(path.join(reports[0], "summary.json")),
    );
    assert.equal(rows.length, 4);
    for (const { shot } of rows) {
      const [a, b] = await Promise.all(
        reports.map((dir) => fs.readFile(path.join(dir, shot))),
      );
      assert.ok(a.equals(b), shot + " changed across independent previews");
    }
    console.log("Four byte-identical main screenshots across two previews");
  } finally {
    await Promise.all(
      [...reports, scratch].map((dir) =>
        fs.rm(dir, { recursive: true, force: true }),
      ),
    );
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
