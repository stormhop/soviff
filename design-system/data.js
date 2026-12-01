window.HK_DATA = (() => {
  const providers = [
    { id: "claude", name: "Claude Code", kind: "CLI", mono: "CC", tint: "#d97757", status: "ready", detail: "~/.local/bin/claude · 2.4.1", plan: "Max plan · 5h window 62%", models: [
      { id: "opus-5.5", name: "Opus 5.5", ctx: "1M", price: "subscription", efforts: 5, tag: "default" },
      { id: "sonnet-5.5", name: "Sonnet 5.5", ctx: "1M", price: "subscription", efforts: 5 },
      { id: "haiku-5.5", name: "Haiku 5.5", ctx: "200k", price: "subscription", efforts: 3 }
    ] },
    { id: "codex", name: "Codex CLI", kind: "CLI", mono: "CX", tint: "#8b8f98", status: "ready", detail: "/opt/homebrew/bin/codex · 0.71", plan: "Pro plan · weekly 41%", models: [
      { id: "gpt-5-codex", name: "gpt-5-codex", ctx: "400k", price: "subscription", efforts: 4 },
      { id: "gpt-5-codex-mini", name: "gpt-5-codex-mini", ctx: "400k", price: "subscription", efforts: 3 }
    ] },
    { id: "openrouter", name: "OpenRouter", kind: "API", mono: "OR", tint: "#6ea0ff", status: "key", detail: "Key in memory only · cleared on quit", plan: "$4.12 today", models: [
      { id: "or-sonnet", name: "anthropic/sonnet-5.5", ctx: "1M", price: "$3 / $15", efforts: 5 },
      { id: "or-qwen", name: "qwen/qwen3-coder", ctx: "256k", price: "$0.4 / $1.6", efforts: 1 }
    ] },
    { id: "ollama", name: "Ollama", kind: "Local", mono: "OL", tint: "#56c27f", status: "offline", detail: "http://127.0.0.1:11434 · not reachable", plan: "Local · free", models: [
      { id: "ol-qwen", name: "qwen3-coder:30b", ctx: "128k", price: "local", efforts: 1 }
    ] }
  ];

  const projects = [
    { id: "hunklo", name: "hunklo", path: "~/GolandProjects/hunklo", branch: "main", ahead: 2, behind: 0, dirty: 5 },
    { id: "kurlo", name: "kurlo", path: "~/GolandProjects/kurlo", branch: "main", ahead: 0, behind: 3, dirty: 0 },
    { id: "site", name: "stormhop.dev", path: "~/Projects/stormhop.dev", branch: "redesign", ahead: 0, behind: 0, dirty: 1 }
  ];

  const threads = [
    { id: "t1", project: "hunklo", title: "Budget & turn limits in composer", status: "approval", provider: "claude", model: "opus-5.5", effort: 3, mode: "auto", worktree: "hunklo/task-limits", add: 142, del: 38, files: 5, when: "now", turn: 7, spend: 0.84, elapsed: 252 },
    { id: "t2", project: "hunklo", title: "Detect stale review comments", status: "approval", provider: "codex", model: "gpt-5-codex", effort: 2, mode: "ask", worktree: "hunklo/task-stale", add: 64, del: 11, files: 3, when: "3m", turn: 4, spend: 0, elapsed: 98 },
    { id: "t3", project: "hunklo", title: "Virtualize split diff rows", status: "done", provider: "claude", model: "sonnet-5.5", effort: 2, mode: "auto", worktree: null, add: 211, del: 97, files: 4, when: "2h", turn: 12, spend: 0, elapsed: 611 },
    { id: "t4", project: "hunklo", title: "Hunk staging for renamed files", status: "idle", provider: "claude", model: "opus-5.5", effort: 2, mode: "plan", worktree: null, add: 0, del: 0, files: 0, when: "1d", turn: 0, spend: 0, elapsed: 0 },
    { id: "t5", project: "kurlo", title: "Collection runner retries", status: "done", provider: "codex", model: "gpt-5-codex", effort: 2, mode: "auto", worktree: "kurlo/task-retries", add: 88, del: 20, files: 3, when: "1d", turn: 9, spend: 0, elapsed: 402 },
    { id: "t6", project: "kurlo", title: "Env variable autocomplete", status: "error", provider: "openrouter", model: "or-sonnet", effort: 3, mode: "auto", worktree: "kurlo/task-env", add: 31, del: 4, files: 2, when: "2d", turn: 18, spend: 2.5, elapsed: 1290, errorText: "Paused at budget cap $2.50" },
    { id: "t7", project: "site", title: "Landing hero copy", status: "idle", provider: "claude", model: "sonnet-5.5", effort: 1, mode: "plan", worktree: null, add: 0, del: 0, files: 0, when: "5d", turn: 0, spend: 0, elapsed: 0 }
  ];

  const files = [
    { path: "internal/harness/limits.go", status: "M", patch: `@@ -12,18 +12,24 @@ type RunStats struct {
     Turns     int
-    StartedAt time.Time
+    Elapsed   time.Duration
+    SpendUSD  float64
 }

 type Limits struct {
     MaxTurns    int
     MaxDuration time.Duration
+    MaxSpendUSD float64
 }

 func (l Limits) Exceeded(s RunStats) (Reason, bool) {
-    if s.Turns > l.MaxTurns {
+    if l.MaxTurns > 0 && s.Turns >= l.MaxTurns {
         return ReasonTurns, true
     }
-    if time.Since(s.StartedAt) > l.MaxDuration {
+    if l.MaxDuration > 0 && s.Elapsed >= l.MaxDuration {
         return ReasonDuration, true
     }
+    if l.MaxSpendUSD > 0 && s.SpendUSD >= l.MaxSpendUSD {
+        return ReasonBudget, true
+    }
     return "", false
 }
@@ -48,7 +54,10 @@ func (r *Runner) step(ctx context.Context) error {
     stats := r.snapshot()
-    if reason, hit := r.limits.Exceeded(stats); hit {
-        return fmt.Errorf("limit reached: %s", reason)
+    if reason, hit := r.limits.Exceeded(stats); hit {
+        r.emit(Event{Kind: EventPaused, Reason: reason, Stats: stats})
+        return ErrPaused
     }
+    r.warnIfNear(stats)
     return r.turn(ctx)
 }` },
    { path: "internal/harness/limits_test.go", status: "M", patch: `@@ -31,6 +31,13 @@ func TestLimitsExceeded(t *testing.T) {
         {"turns", Limits{MaxTurns: 3}, RunStats{Turns: 3}, ReasonTurns},
         {"duration", Limits{MaxDuration: time.Minute}, RunStats{Elapsed: 2 * time.Minute}, ReasonDuration},
+        {"budget", Limits{MaxSpendUSD: 2.5}, RunStats{SpendUSD: 2.5}, ReasonBudget},
+        {"zero means unlimited", Limits{}, RunStats{Turns: 999, SpendUSD: 99}, ""},
     }
     for _, tc := range cases {
         t.Run(tc.name, func(t *testing.T) {` },
    { path: "frontend/src/features/composer/ui/LimitsPopover.tsx", status: "A", patch: `@@ -0,0 +1,38 @@
+import { useState } from "react";
+import type { Limits } from "@/entities/harness/model/types";
+import { Slider } from "@/shared/ui/Slider";
+
+type Props = {
+  value: Limits;
+  spent: { turns: number; usd: number; seconds: number };
+  onChange: (next: Limits) => void;
+};
+
+export function LimitsPopover({ value, spent, onChange }: Props) {
+  const [draft, setDraft] = useState(value);
+  const near = spent.usd / draft.maxSpendUSD >= 0.75;
+
+  return (
+    <div className="limits-popover" role="dialog" aria-label="Run limits">
+      <Slider
+        label="Turns"
+        min={5}
+        max={100}
+        value={draft.maxTurns}
+        used={spent.turns}
+        onChange={(maxTurns) => setDraft({ ...draft, maxTurns })}
+      />
+      <Slider
+        label="Budget"
+        min={0.5}
+        max={20}
+        step={0.5}
+        value={draft.maxSpendUSD}
+        used={spent.usd}
+        tone={near ? "warning" : "default"}
+        onChange={(maxSpendUSD) => setDraft({ ...draft, maxSpendUSD })}
+      />
+      <button onClick={() => onChange(draft)}>Apply to this run</button>
+    </div>
+  );
+}` },
    { path: "frontend/src/features/composer/ui/Composer.tsx", status: "M", patch: `@@ -4,9 +4,10 @@ import { EffortPicker } from "./EffortPicker";
 import { ModePicker } from "./ModePicker";
-import { TurnLimitInput } from "./TurnLimitInput";
+import { LimitsPopover } from "./LimitsPopover";
 import { ContextMeter } from "./ContextMeter";
+import { formatUSD } from "@/shared/lib/format";

 export function Composer({ thread, onSend }: ComposerProps) {
   const [text, setText] = useState(thread.draft ?? "");
-  const [maxTurns, setMaxTurns] = useState(30);
+  const [limits, setLimits] = useState(thread.limits);
   const running = thread.status === "running";
@@ -41,12 +42,16 @@ export function Composer({ thread, onSend }: ComposerProps) {
         <ModePicker value={thread.mode} />
-        <TurnLimitInput value={maxTurns} onChange={setMaxTurns} />
+        <Popover
+          trigger={<Pill icon="gauge">{limits.maxTurns} turns · {formatUSD(limits.maxSpendUSD)}</Pill>}
+        >
+          <LimitsPopover value={limits} spent={thread.spent} onChange={setLimits} />
+        </Popover>
         <span className="composer-spacer" />
         <ContextMeter used={thread.context.used} total={thread.context.total} />
-        <SendButton disabled={!text.trim()} onClick={() => onSend(text, { maxTurns })} />
+        <SendButton disabled={!text.trim()} onClick={() => onSend(text, { limits })} />
       </div>` },
    { path: "frontend/src/shared/lib/format.ts", status: "M", patch: `@@ -18,3 +18,9 @@ export function formatTokens(value: number) {
   if (value >= 1000) return \`\${Math.round(value / 100) / 10}k\`;
   return String(value);
 }
+
+export function formatUSD(value: number) {
+  if (value === 0) return "no cap";
+  return \`$\${value.toFixed(2)}\`;
+}
+` }
  ];

  const timelines = {
    t1: [
      { k: "user", text: "Add a budget cap next to the turn limit in the composer. When a run hits any limit it should pause, not fail, and show a recovery card. Keep the Go side covered by tests." },
      { k: "thinking", secs: 9, tokens: "2.1k", text: "Limits live in internal/harness/limits.go and are checked once per step. Today Exceeded returns an error which the runner turns into a failed run. I need a third dimension (spend), zero-means-unlimited semantics, and a Paused event instead of an error. On the front, TurnLimitInput becomes a popover with both sliders." },
      { k: "tools", label: "Explored 6 files, searched 2 patterns", items: [
        { t: "Read", a: "internal/harness/limits.go", m: "84 lines" },
        { t: "Read", a: "internal/harness/runner.go", m: "212 lines" },
        { t: "Grep", a: "TurnLimitInput", m: "3 matches" },
        { t: "Read", a: "frontend/src/features/composer/ui/Composer.tsx", m: "131 lines" },
        { t: "Grep", a: "formatTokens|formatUSD", m: "2 matches" },
        { t: "Read", a: "internal/harness/limits_test.go", m: "58 lines" }
      ] },
      { k: "plan", title: "Plan", steps: [
        { s: "Add SpendUSD to RunStats and MaxSpendUSD to Limits", d: true },
        { s: "Return Paused event instead of error when a limit trips", d: true },
        { s: "Table tests for budget and zero-means-unlimited", d: true },
        { s: "LimitsPopover with turns and budget sliders", d: true },
        { s: "Run go test ./internal/harness/... and frontend build", d: false }
      ] },
      { k: "tools", label: "Edited 5 files", items: [
        { t: "Edit", a: "internal/harness/limits.go", add: 18, del: 9, file: 0 },
        { t: "Edit", a: "internal/harness/limits_test.go", add: 7, del: 0, file: 1 },
        { t: "Write", a: "frontend/src/features/composer/ui/LimitsPopover.tsx", add: 38, del: 0, file: 2 },
        { t: "Edit", a: "frontend/src/features/composer/ui/Composer.tsx", add: 9, del: 3, file: 3 },
        { t: "Edit", a: "frontend/src/shared/lib/format.ts", add: 6, del: 0, file: 4 }
      ] },
      { k: "checkpoint", n: 3, time: "14:22", files: 5 },
      { k: "assistant", text: "Go side is done: `Limits` gained `MaxSpendUSD`, zero now means unlimited for every dimension, and a tripped limit emits `EventPaused` so the run can be resumed. The composer swaps the bare turn input for a popover with turns and budget sliders that turn amber at 75%.\n\nI want to run the harness tests now." },
      { k: "approval", id: "ap1", cmd: "go test -race ./internal/harness/...", why: "Bash is not on the allowlist for Auto-edit mode", cwd: "~/…/worktrees/hunklo/task-limits", risk: "low" }
    ],
    t2: [
      { k: "user", text: "Review comments should be marked stale when the hunk they point to changes after the comment was written." },
      { k: "tools", label: "Explored 4 files", items: [
        { t: "Read", a: "internal/review/comments.go", m: "140 lines" },
        { t: "Read", a: "internal/review/fingerprint.go", m: "61 lines" },
        { t: "Grep", a: "Fingerprint(", m: "7 matches" },
        { t: "Read", a: "frontend/src/widgets/review-panel/ui/ReviewPanel.tsx", m: "235 lines" }
      ] },
      { k: "assistant", text: "Each comment already stores a fingerprint of the whole file diff. I'll narrow it to the hunk so editing an unrelated hunk does not invalidate the comment, then surface a stale badge in the panel." },
      { k: "approval", id: "ap2", cmd: "Write internal/review/fingerprint.go", why: "Ask mode requires approval for every edit", cwd: "~/…/worktrees/hunklo/task-stale", risk: "edit", diff: "+func HunkFingerprint(h Hunk) string {\n+    sum := sha1.Sum([]byte(h.Header + strings.Join(h.Lines, \"\\n\")))\n+    return hex.EncodeToString(sum[:8])\n+}" }
    ],
    t3: [
      { k: "user", text: "Split view drops frames on files over 5k lines. Virtualize rows." },
      { k: "tools", label: "Explored 5 files, ran 3 commands", items: [
        { t: "Read", a: "frontend/src/widgets/diff-viewer/ui/DiffView.tsx", m: "412 lines" },
        { t: "Bash", a: "npm run build", m: "exit 0 · 6.1s" },
        { t: "Bash", a: "node tests/split-perf.cjs", m: "exit 0 · 58 fps" }
      ] },
      { k: "assistant", text: "Rows are now windowed with a fixed 20px line height and a 30-row overscan. A 12k-line lockfile scrolls at a steady 58–60 fps, and hunk navigation still jumps to the exact line." },
      { k: "summary" }
    ],
    t4: [],
    t5: [
      { k: "user", text: "Retry failed requests in the collection runner with backoff, configurable per collection." },
      { k: "assistant", text: "Added `retry: { attempts, backoff }` to collection YAML, retries 429 and 5xx with jittered exponential backoff, and the run report shows attempts per request." },
      { k: "summary" }
    ],
    t6: [
      { k: "user", text: "Autocomplete {{variables}} from the active environment inside URL and header fields." },
      { k: "tools", label: "Explored 9 files, edited 2", items: [
        { t: "Edit", a: "src/features/request-editor/ui/UrlInput.tsx", add: 24, del: 3 },
        { t: "Edit", a: "src/shared/ui/Autocomplete.tsx", add: 7, del: 1 }
      ] },
      { k: "limit", reason: "Budget", text: "Run paused at the $2.50 budget cap after 18 turns. Work so far is kept in the worktree." }
    ],
    t7: []
  };

  const rules = [
    { pattern: "go test *", tool: "Bash", action: "allow", scope: "hunklo" },
    { pattern: "npm run build", tool: "Bash", action: "allow", scope: "All projects" },
    { pattern: "git status|diff|log *", tool: "Bash", action: "allow", scope: "All projects" },
    { pattern: "git push --force*", tool: "Bash", action: "deny", scope: "All projects" },
    { pattern: "rm -rf *", tool: "Bash", action: "deny", scope: "All projects" },
    { pattern: "curl * | sh", tool: "Bash", action: "deny", scope: "All projects" },
    { pattern: ".env*", tool: "Read", action: "ask", scope: "All projects" }
  ];

  const commits = [
    { sha: "a41c9e2", msg: "feat: pause runs at limits instead of failing", when: "12m", author: "Hunklo" },
    { sha: "f287935", msg: "feat: initial Hunklo desktop application", when: "1d", author: "Hunklo" }
  ];

  return { providers, projects, threads, files, timelines, rules, commits };
})();
