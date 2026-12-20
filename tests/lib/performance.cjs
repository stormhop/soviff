const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function repo(dir, count, env) {
  fs.mkdirSync(dir);
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { env });
  git("init", "-qb", "main");
  if (count) {
    for (let i = 0; i < count; i++) {
      const folder = path.join(dir, "src", "p" + Math.floor(i / 100));
      if (i % 100 === 0) fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(
        path.join(folder, i + ".ts"),
        "export const value = 1;\n",
      );
    }
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "Fixture",
    );
    for (let i = 0; i < 10; i++)
      fs.writeFileSync(
        path.join(dir, "src/p0", i + ".ts"),
        "export const value = 2;\n",
      );
  }
  return fs.realpathSync(dir);
}

function seed(db, id, n) {
  execFileSync("sqlite3", [db], {
    input:
      ".bail on\n.timeout 5000\nPRAGMA trusted_schema=ON; BEGIN;\n" +
      "WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i+1<" +
      n / 10 +
      ") " +
      "INSERT INTO turns(id,thread_id,turn_index,status,started_at,ended_at) SELECT '" +
      id +
      "-t'||i,'" +
      id +
      "',i,'completed','2026-01-01T10:00:00Z','2026-01-01T10:01:00Z' FROM seq;\n" +
      "WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i+1<" +
      n +
      ") " +
      "INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json) SELECT '" +
      id +
      "-'||i,'" +
      id +
      "','" +
      id +
      "-t'||(i/10),i,CASE WHEN i%10=0 THEN 'user_message' ELSE 'assistant_message' END,'completed',json_object('text','Sample '||i||' unique-row '||'" +
      id +
      " " +
      "ABC def ghi jklm. ".repeat(50) +
      "') FROM seq;\nCOMMIT;\n",
  });
}

module.exports = { repo, seed };
