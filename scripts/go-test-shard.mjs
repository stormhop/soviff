import { spawnSync } from "node:child_process";

const [target, position, amount, ...flags] = process.argv.slice(2);
const shard = Number(position);
const total = Number(amount);
if (!target || !Number.isInteger(shard) || !Number.isInteger(total) || shard < 1 || shard > total) {
  console.error("Usage: node go-test-shard.mjs <package> <shard> <total> [go test flags]");
  process.exit(2);
}

const listed = spawnSync("go", ["test", ...flags, "-list", ".", target], { encoding: "utf8", maxBuffer: 16 << 20 });
if (listed.status !== 0) {
  process.stderr.write(listed.stdout + listed.stderr);
  process.exit(1);
}
const names = listed.stdout.split(/\r?\n/).filter((line) => /^(Test|Example|Fuzz)\w*$/.test(line));
const selected = names.filter((_, index) => index % total === shard - 1);
if (!selected.length) {
  console.error(`No tests for part ${shard} of ${total}`);
  process.exit(1);
}
console.log(`Part ${shard} of ${total}: ${selected.length} of ${names.length} tests`);
const result = spawnSync("go", ["test", ...flags, "-run", `^(${selected.join("|")})$`, target], { stdio: "inherit" });
process.exit(result.status ?? 1);
