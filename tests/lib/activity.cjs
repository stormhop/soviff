const { execFileSync } = require("node:child_process");
const { readdirSync, existsSync } = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

function demoActivity(preview, entries, history = 0, replace = true) {
  const name = readdirSync(preview.state).find((s) => s.startsWith("demo-"));
  assert.ok(name && path.dirname(preview.state) === preview.dir);
  const db = path.join(preview.state, name, "soviff.db");
  assert.ok(existsSync(db));
  const quote = (value) => "'" + String(value ?? "").replaceAll("'", "''") + "'";
  const insert = entries.map((e) =>
    e.service
      ? "INSERT INTO service_activity (id,space_id,service,account_id,project_id,kind,context,item,actor,title,body,url,count,created_at,read_at) VALUES (" +
        [
          e.id,
          e.spaceId,
          e.service,
          e.accountId,
          e.projectId,
          e.kind,
          e.context,
          e.item,
          e.actor,
          e.title,
          e.body,
          e.url,
          e.count || 1,
          e.createdAt,
          e.readAt,
        ]
          .map(quote)
          .join(",") +
        ");"
      : "INSERT INTO activity (id,workspace_id,thread_id,tab_id,kind,title,body,created_at,read_at,resolved_at) VALUES (" +
        [e.id, e.workspaceId, e.threadId, e.tabId, e.kind, e.title, e.body, e.createdAt, e.readAt, e.resolvedAt]
          .map(quote)
          .join(",") +
        ");",
  );
  assert.ok(Number.isInteger(history) && history >= 0);
  execFileSync("sqlite3", [db], {
    input: [
      ".bail on",
      ".timeout 5000",
      "PRAGMA trusted_schema=ON;",
      "BEGIN;",
      replace ? "DELETE FROM activity; DELETE FROM service_activity;" : "",
      ...insert,
      history
        ? "WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<" +
          history +
          ") INSERT INTO activity (id,workspace_id,kind,title,body,created_at,read_at) SELECT 'old-'||i,'retry-checks','completed','History '||i,'Agent finished a turn',strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 days','-'||i||' minutes'),strftime('%Y-%m-%dT%H:%M:%SZ','now') FROM seq;"
        : "",
      "COMMIT;",
    ].join("\n"),
  });
}
module.exports = { demoActivity };
