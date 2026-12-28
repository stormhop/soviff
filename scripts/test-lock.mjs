import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function acquireTestLock(path) {
  const owner = String(process.pid);
  const claim = () => writeFileSync(path, owner, { flag: "wx" });
  mkdirSync(dirname(path), { recursive: true });
  try {
    claim();
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const pid = Number(readFileSync(path, "utf8"));
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("Another local test run is starting.");
    try {
      process.kill(pid, 0);
      throw new Error(`Local tests are already running (PID ${pid}). Wait for them to finish.`);
    } catch (check) {
      if (check.code !== "ESRCH") throw check;
    }
    if (readFileSync(path, "utf8") === String(pid)) unlinkSync(path);
    claim();
  }
  return () => {
    try {
      if (readFileSync(path, "utf8") === owner) unlinkSync(path);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  };
}
