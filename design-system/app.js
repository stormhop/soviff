(() => {
  const D = window.HK_DATA;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const clone = (o) => JSON.parse(JSON.stringify(o));

  const ICONS = {
    panelLeft: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M9 3v18"/>',
    panelRight: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M15 3v18"/>',
    compose: '<path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><path d="M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8 8 16l1.2-4z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    branch: '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
    commit: '<circle cx="12" cy="12" r="3"/><path d="M3 12h6M15 12h6"/>',
    folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    chevDown: '<path d="m6 9 6 6 6-6"/>',
    chevRight: '<path d="m9 6 6 6-6 6"/>',
    chevUp: '<path d="m18 15-6-6-6 6"/>',
    arrowLeft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    arrowUp: '<path d="M12 19V5M5 12l7-7 7 7"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    terminal: '<path d="m4 17 6-6-6-6M12 19h8"/>',
    bulb: '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2z"/>',
    tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    push: '<path d="M12 21V9M6 15l6-6 6 6M5 3h14"/>',
    pull: '<path d="M12 3v12M6 9l6 6 6-6M5 21h14"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 12 10 5 10-5M2 17l10 5 10-5"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    gauge: '<path d="m12 14 4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    paperclip: '<path d="m21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    pencil: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
    listChecks: '<path d="m3 17 2 2 4-4M3 7l2 2 4-4M13 6h8M13 12h8M13 18h8"/>',
    zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
    hand: '<path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>',
    keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    palette: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="10" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16" cy="10" r="1"/><path d="M12 21a3 3 0 0 1 0-6h2a3 3 0 0 0 3-3"/>',
    plug: '<path d="M12 22v-5M9 8V2M15 8V2M18 8v5a6 6 0 0 1-12 0V8z"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/>',
    diff: '<path d="M12 3v14M5 10h14M5 21h14"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
    archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
    pin: '<path d="M12 17v5M9 10.8V4h6v6.8l3 3.2v2H6v-2z"/>',
    fork: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7M12 12v5"/>',
    doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    wrap: '<path d="M3 6h18M3 12h15a3 3 0 0 1 0 6h-4M3 18h7"/><path d="m16 16-2 2 2 2"/>',
    external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'
  };
  const ic = (n, cls = "") => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;

  const MARK = `<svg class="app-mark" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6.5" fill="#1d1f24"/><rect x=".5" y=".5" width="23" height="23" rx="6" fill="none" stroke="rgba(255,255,255,.14)"/><path d="M7.5 6.5v11M16.5 6.5v11" stroke="#ececee" stroke-width="2.2" stroke-linecap="round"/><path d="M7.5 12H12" stroke="#f0646f" stroke-width="2.2" stroke-linecap="round"/><path d="M12 12h4.5" stroke="#56c27f" stroke-width="2.2" stroke-linecap="round"/></svg>`;

  const EFFORT = [
    { n: "Off", d: "No extended thinking. Fastest, cheapest." },
    { n: "Low", d: "Quick reasoning for small, local edits." },
    { n: "Medium", d: "Balanced default for everyday tasks." },
    { n: "High", d: "Deeper planning for multi-file changes." },
    { n: "Max", d: "Longest thinking. Slow and token-heavy." }
  ];
  const MODES = {
    plan: { n: "Plan", icon: "listChecks", d: "Read-only. Proposes a plan, changes nothing." },
    ask: { n: "Ask", icon: "hand", d: "Asks before every edit and every command." },
    auto: { n: "Auto-edit", icon: "pencil", d: "Edits files freely. Asks before commands outside the allowlist." },
    full: { n: "Full access", icon: "zap", d: "Never asks. Deny-list still applies. Use inside worktrees." }
  };
  const SLASH = [
    { c: "/plan", d: "Switch this turn to plan mode" },
    { c: "/review", d: "Review uncommitted changes and leave comments" },
    { c: "/test", d: "Run the project test command and fix failures" },
    { c: "/compact", d: "Summarize the conversation to free context" },
    { c: "/commit-msg", d: "Draft a commit message from staged changes" },
    { c: "/handoff", d: "Continue this thread with another provider" }
  ];

  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem("hk-ds-" + k);
        return v == null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem("hk-ds-" + k, JSON.stringify(v));
      } catch {}
    }
  };

  function parsePatch(p) {
    const hunks = [];
    let h = null;
    for (const raw of p.split("\n")) {
      const m = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/);
      if (m) {
        h = { oldStart: +m[1], newStart: +m[2], ctx: m[3], lines: [] };
        hunks.push(h);
        continue;
      }
      if (!h) continue;
      const t = raw[0];
      h.lines.push({ t: t === "+" || t === "-" ? t : " ", s: raw.slice(1) });
    }
    hunks.forEach(numberHunk);
    return hunks;
  }

  function numberHunk(h) {
    let o = h.oldStart;
    let n = h.newStart;
    for (const l of h.lines) {
      if (l.t === " ") {
        l.o = o++;
        l.n = n++;
      } else if (l.t === "-") {
        l.o = o++;
        l.n = null;
      } else {
        l.o = null;
        l.n = n++;
      }
      delete l.x;
    }
    for (let i = 0; i < h.lines.length; ) {
      if (h.lines[i].t !== "-") {
        i++;
        continue;
      }
      let j = i;
      while (j < h.lines.length && h.lines[j].t === "-") j++;
      let k = j;
      while (k < h.lines.length && h.lines[k].t === "+") k++;
      if (j - i === k - j) {
        for (let q = 0; q < j - i; q++) intraline(h.lines[i + q], h.lines[j + q]);
      }
      i = k > i ? k : i + 1;
    }
  }

  function intraline(a, b) {
    const x = a.s;
    const y = b.s;
    let p = 0;
    while (p < x.length && p < y.length && x[p] === y[p]) p++;
    let s = 0;
    while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s++;
    const ca = x.length - p - s;
    const cb = y.length - p - s;
    if (p + s < 6) return;
    if (ca > x.length * 0.7 || cb > y.length * 0.7) return;
    if (ca > 0) a.x = [p, x.length - s];
    if (cb > 0) b.x = [p, y.length - s];
  }

  function lineDiff(a, b) {
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        out.push({ t: " ", s: a[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ t: "-", s: a[i++] });
      else out.push({ t: "+", s: b[j++] });
    }
    while (i < n) out.push({ t: "-", s: a[i++] });
    while (j < m) out.push({ t: "+", s: b[j++] });
    return out;
  }

  const KW = new Set("func return if else for range type struct interface package import const var go defer map chan nil true false export function let new switch case break continue default from as await async typeof extends class this null undefined void".split(" "));
  function hl(src) {
    const re = /("(?:[^"\\]|\\.)*"|`[^`]*`|'(?:[^'\\]|\\.)*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)(\s*\()?|([\s\S])/g;
    let out = "";
    let m;
    while ((m = re.exec(src))) {
      if (m[1]) out += `<span class="tk-str">${esc(m[1])}</span>`;
      else if (m[2]) out += `<span class="tk-num">${m[2]}</span>`;
      else if (m[3]) {
        const w = m[3];
        if (KW.has(w)) out += `<span class="tk-kw">${w}</span>${m[4] ? esc(m[4]) : ""}`;
        else if (m[4]) out += `<span class="tk-fn">${esc(w)}</span>${esc(m[4])}`;
        else if (/^[A-Z]/.test(w)) out += `<span class="tk-type">${esc(w)}</span>`;
        else out += esc(w);
      } else out += esc(m[5]);
    }
    return out;
  }

  function codeHtml(l) {
    if (!l.x) return hl(l.s);
    const [a, b] = l.x;
    return hl(l.s.slice(0, a)) + `<span class="${l.t === "+" ? "x-add" : "x-del"}">${hl(l.s.slice(a, b))}</span>` + hl(l.s.slice(b));
  }

  function md(t) {
    return t
      .split("\n\n")
      .map((p) => `<p>${esc(p).replace(/`([^`]+)`/g, "<code>$1</code>")}</p>`)
      .join("");
  }

  const files = D.files.map((f, i) => ({ ...f, id: i, hunks: parsePatch(f.patch) }));

  const S = {
    os: store.get("os", "mac"),
    theme: store.get("theme", "dark"),
    screen: store.get("screen", "workspace"),
    mode: "normal",
    width: store.get("width", 0),
    drag: false,
    blurred: false,
    frame: "csd",
    gnome: "right-close",
    sidebar: true,
    sideW: 268,
    dock: true,
    dockW: 500,
    treeW: 290,
    active: "t1",
    threads: clone(D.threads),
    timelines: clone(D.timelines),
    collapsedProjects: {},
    drafts: { t4: "" },
    attach: {},
    folds: {},
    popover: null,
    palette: null,
    modal: null,
    dockTab: "diff",
    dockView: "unified",
    dockScope: "thread",
    rvView: "split",
    rvScope: "thread",
    rvFilter: "",
    rvFile: 0,
    rvCommit: true,
    wrap: false,
    fileCollapsed: {},
    viewed: { 1: true },
    staged: { "1:0": true },
    discarded: {},
    comments: [
      { id: "c1", key: "0:0:21", text: "Budget should count cached tokens at the discounted rate, otherwise long runs pause too early.", author: "You", when: "6m" },
      { id: "c2", key: "2:0:12", text: "Take the 75% threshold from harness settings instead of hard-coding it.", author: "You", when: "4m" }
    ],
    commentDraft: null,
    editing: null,
    commitMsg: "",
    amend: false,
    signoff: false,
    pushAfter: true,
    ahead: 2,
    behind: 0,
    pushing: false,
    commits: clone(D.commits),
    settingsTab: "providers",
    providerOpen: "claude",
    rules: clone(D.rules),
    harness: { effort: 2, mode: "auto", worktree: true, turns: 30, minutes: 45, budget: 2.5, warn: true, onLimit: "pause", compact: 80, pin: true, retry: true, loop: 3, checkpoints: true, fallback: "sonnet-5.5" },
    limits: { t1: { turns: 30, minutes: 45, budget: 2.5 } },
    ctx: { t1: 312, t2: 148, t3: 402, t5: 96, t6: 188 },
    toasts: [],
    titleEdit: false,
    denyNote: null,
    slashIdx: 0,
    snap: false,
    abort: {},
    queue: {}
  };

  const thread = (id = S.active) => S.threads.find((t) => t.id === id);
  const project = (t = thread()) => D.projects.find((p) => p.id === t.project);
  const provider = (id) => D.providers.find((p) => p.id === id);
  const modelOf = (t) => {
    const p = provider(t.provider);
    return p.models.find((m) => m.id === t.model) || p.models[0];
  };
  const limitsOf = (t) => S.limits[t.id] || (S.limits[t.id] = { turns: S.harness.turns, minutes: S.harness.minutes, budget: S.harness.budget });
  const isMac = () => S.os === "mac";
  const threadFiles = (t = thread()) => {
    const map = { t1: [0, 1, 2, 3, 4], t2: [0, 1], t3: [2, 3], t5: [3, 4], t6: [3, 4] };
    return (map[t.id] || []).map((i) => files[i]).filter((f) => liveHunks(f).length);
  };
  const liveHunks = (f) => f.hunks.map((h, hi) => ({ h, hi })).filter(({ hi }) => !S.discarded[f.id + ":" + hi]);
  const fileStats = (f) => {
    let a = 0;
    let d = 0;
    for (const { h } of liveHunks(f))
      for (const l of h.lines) {
        if (l.t === "+") a++;
        if (l.t === "-") d++;
      }
    return { a, d };
  };
  const setStats = (fs) => fs.reduce((acc, f) => {
    const s = fileStats(f);
    return { a: acc.a + s.a, d: acc.d + s.d };
  }, { a: 0, d: 0 });
  const threadStats = (t) => (t.id === "t1" || t.id === "t2" ? setStats(threadFiles(t)) : { a: t.add, d: t.del });
  const fileStage = (f) => {
    const hs = liveHunks(f);
    const n = hs.filter(({ hi }) => S.staged[f.id + ":" + hi]).length;
    return n === 0 ? "none" : n === hs.length ? "full" : "part";
  };
  const fileComments = (f) => S.comments.filter((c) => c.key.startsWith(f.id + ":") && !c.resolved);
  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  function kb(...keys) {
    if (isMac()) {
      const map = { mod: "⌘", shift: "⇧", alt: "⌥", ctrl: "⌃", enter: "↩", esc: "esc", up: "↑", down: "↓", backspace: "⌫" };
      return keys.map((k) => map[k] || k.toUpperCase()).join("");
    }
    const map = { mod: "Ctrl", shift: "Shift", alt: "Alt", ctrl: "Ctrl", enter: "Enter", esc: "Esc", up: "↑", down: "↓", backspace: "Backspace" };
    const order = ["mod", "ctrl", "shift", "alt"];
    const sorted = [...keys].sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9));
    return sorted.map((k) => map[k] || (k.length === 1 ? k.toUpperCase() : k)).join("+");
  }
  const K = (...keys) => `<span class="kbd">${esc(kb(...keys))}</span>`;
  const KB = (...keys) => `<span class="kbd box">${esc(kb(...keys))}</span>`;

  function tbtn(icon, act, tip, keys = "", cls = "") {
    const pop = act.startsWith("pop:") ? `data-pop="${act.slice(4)}"` : `data-act="${act}"`;
    return `<button class="ib nd ${cls}" ${pop} data-tip="${esc(tip)}" data-k="${keys}" aria-label="${esc(tip)}">${ic(icon)}</button>`;
  }

  function caps() {
    if ((S.os === "gnome" || S.os === "kde") && S.frame === "system") return "";
    if (S.os === "mac") {
      return `<div class="caps caps-mac nd">
        <button class="c-close" data-act="win-close" aria-label="Close"><svg viewBox="0 0 8 8"><path d="M2 2l4 4M6 2 2 6"/></svg></button>
        <button class="c-min" data-act="win-min" aria-label="Minimize"><svg viewBox="0 0 8 8"><path d="M1.5 4h5"/></svg></button>
        <button class="c-max" data-act="win-full" aria-label="Enter full screen"><svg viewBox="0 0 8 8"><path d="M2 6V3.4L4.6 6zM6 2v2.6L3.4 2z" fill="rgba(0,0,0,.6)" stroke="none"/></svg></button>
      </div>`;
    }
    if (S.os === "win") {
      const maxIcon = S.mode === "max" ? '<path d="M2.5 2.5V.5h7v7h-2"/><rect x=".5" y="2.5" width="7" height="7"/>' : '<rect x=".5" y=".5" width="9" height="9"/>';
      return `<div class="caps caps-win nd">
        <button data-act="win-min" aria-label="Minimize"><svg viewBox="0 0 10 10"><path d="M0 5h10"/></svg></button>
        <button data-act="win-max" data-snap="1" aria-label="${S.mode === "max" ? "Restore" : "Maximize"}"><svg viewBox="0 0 10 10">${maxIcon}</svg></button>
        <button class="c-close" data-act="win-close" aria-label="Close"><svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0 0 10"/></svg></button>
      </div>${S.snap ? snapFlyout() : ""}`;
    }
    if (S.os === "gnome") {
      const full = S.gnome !== "right-close";
      return `<div class="caps caps-gnome nd">
        ${full ? '<button data-act="win-min" aria-label="Minimize"><svg viewBox="0 0 10 10"><path d="M2 7.5h6"/></svg></button><button data-act="win-max" aria-label="Maximize"><svg viewBox="0 0 10 10"><rect x="2" y="2" width="6" height="6" rx="1"/></svg></button>' : ""}
        <button data-act="win-close" aria-label="Close"><svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2 2 8"/></svg></button>
      </div>`;
    }
    return `<div class="caps caps-kde nd">
      <button data-act="win-min" aria-label="Minimize"><svg viewBox="0 0 12 12"><path d="M3 4.5l3 3 3-3"/></svg></button>
      <button data-act="win-max" aria-label="Maximize"><svg viewBox="0 0 12 12"><path d="M3 7.5l3-3 3 3"/></svg></button>
      <button class="c-close" data-act="win-close" aria-label="Close"><svg viewBox="0 0 12 12"><path d="M3.5 3.5l5 5M8.5 3.5l-5 5"/></svg></button>
    </div>`;
  }

  function sysbar() {
    if (!((S.os === "gnome" || S.os === "kde") && S.frame === "system")) return "";
    const t = thread();
    return `<div class="sysbar sys-${S.os}" data-tb>
      <span class="sys-ico">${MARK}</span>
      <span class="sys-title">${esc(t ? t.title : "Hunklo")} — Hunklo</span>
      <span class="sys-caps"><button data-act="win-min" aria-label="Minimize"><svg viewBox="0 0 12 12"><path d="M3 4.5l3 3 3-3"/></svg></button><button data-act="win-max" aria-label="Maximize"><svg viewBox="0 0 12 12"><path d="M3 7.5l3-3 3 3"/></svg></button><button class="c-close" data-act="win-close" aria-label="Close"><svg viewBox="0 0 12 12"><path d="M3.5 3.5l5 5M8.5 3.5l-5 5"/></svg></button></span>
    </div>`;
  }

  function snapFlyout() {
    const cell = (n) => `<div class="snap-cell">${"<span></span>".repeat(n)}</div>`;
    return `<div class="snap" data-snap="1">${cell(2)}${cell(3)}${cell(2).replace("<span></span>", '<span style="flex:2"></span>')}${cell(1)}</div>`;
  }

  function appMenuBtn(compact) {
    return `<button class="crumb nd" data-pop="appmenu" aria-label="Application menu">${MARK}${compact ? "" : '<b style="font-weight:600;color:var(--fg)">Hunklo</b>'}${ic("chevDown", "s12 faint")}</button>`;
  }

  function sideTb() {
    if (isMac()) return `${tbtn("panelLeft", "toggle-sidebar", "Hide sidebar", "mod,B")}<div class="tb-spacer"></div>${tbtn("compose", "new-thread", "New thread", "mod,N")}`;
    return `${appMenuBtn(false)}<div class="tb-spacer"></div>${tbtn("panelLeft", "toggle-sidebar", "Hide sidebar", "mod,B")}${tbtn("compose", "new-thread", "New thread", "mod,N")}`;
  }

  function sideBody() {
    const approvals = S.threads.filter((t) => t.status === "approval").length;
    const reviewCount = files.filter((f) => liveHunks(f).length).length;
    let h = `<div class="side-top">
      <button class="nav-item" data-act="new-thread">${ic("compose")}<span class="grow">New thread</span>${K("mod", "N")}</button>
      <button class="nav-item" data-act="palette">${ic("search")}<span class="grow">Search</span>${K("mod", "K")}</button>
      <button class="nav-item ${S.screen === "review" ? "on" : ""}" data-act="open-review">${ic("diff")}<span class="grow">Review changes</span><span class="count">${reviewCount}</span></button>
      ${approvals ? `<button class="nav-item" data-act="jump-approval">${ic("inbox")}<span class="grow">Needs you</span><span class="count amber">${approvals}</span></button>` : ""}
    </div><div class="side-list scroll" id="sideScroll">`;
    for (const p of D.projects) {
      const ts = S.threads.filter((t) => t.project === p.id);
      const col = S.collapsedProjects[p.id];
      h += `<div class="proj ${col ? "collapsed" : ""}">
        <div class="proj-head" role="button" data-act="toggle-project" data-id="${p.id}">${ic("chevDown", "s12 chev")}<span class="grow">${esc(p.name)}</span>
          <button class="ib sm" data-act="new-thread" data-project="${p.id}" data-tip="New thread in ${esc(p.name)}" aria-label="New thread in ${esc(p.name)}">${ic("plus", "s14")}</button></div>`;
      for (const t of ts) {
        const st = threadStats(t);
        let meta = "";
        if (t.status === "approval") meta = `<span class="warn">Waiting for approval</span>`;
        else if (t.status === "error") meta = `<span class="err">${esc(t.errorText || "Failed")}</span>`;
        else if (t.status === "running") meta = `<span>Working · <span data-live="el-${t.id}">${fmtTime(t.elapsed)}</span></span>`;
        else if (st.a || st.d) meta = `<span class="num"><span class="add">+${st.a}</span> <span class="del">−${st.d}</span></span>${t.worktree ? `<span>${ic("layers", "s12")}</span>` : ""}`;
        else meta = `<span>${t.turn ? "No changes" : "Draft"}</span>`;
        h += `<button class="thread ${t.id === S.active && S.screen === "workspace" ? "on" : ""} ${t.unread ? "unread" : ""}" data-act="open-thread" data-id="${t.id}">
          <span class="dot ${t.status}"></span><span class="t-title">${esc(t.title)}</span><span class="t-when">${t.when}</span>
          <span class="t-meta">${meta}</span></button>`;
      }
      h += `</div>`;
    }
    h += `<button class="nav-item" style="margin-top:10px" data-act="welcome">${ic("plus")}<span class="grow">Add project</span>${K("mod", "O")}</button></div>`;
    h += `<div class="side-foot">
      <button class="usage-row" data-act="settings" data-tab="providers"><span class="pv-mono" style="background:#d97757">CC</span><span style="width:64px">5h window</span><span class="meter"><i style="width:62%"></i></span><span class="num faint">62%</span></button>
      <button class="usage-row" data-act="settings" data-tab="providers"><span class="pv-mono" style="background:#8b8f98">CX</span><span style="width:64px">Weekly</span><span class="meter"><i style="width:41%"></i></span><span class="num faint">41%</span></button>
      <button class="nav-item" data-act="settings">${ic("settings")}<span class="grow">Settings</span>${K("mod", ",")}</button>
    </div>`;
    return h;
  }

  function runPill(t) {
    if (t.status === "running") return `<button class="run-pill nd hide-680" data-act="scroll-bottom"><span class="dot running"></span><span data-live="el-${t.id}">${fmtTime(t.elapsed)}</span><span class="faint">·</span><span>$${t.spend.toFixed(2)}</span></button>`;
    if (t.status === "approval") return `<button class="run-pill amber nd hide-680" data-act="jump-approval"><span class="dot approval"></span>Needs approval</button>`;
    return "";
  }

  function mainTbWorkspace() {
    const t = thread();
    const p = project(t);
    let h = "";
    if (!S.sidebar) {
      if (!isMac()) h += appMenuBtn(true);
      h += tbtn("panelLeft", "toggle-sidebar", "Show sidebar", "mod,B") + tbtn("compose", "new-thread", "New thread", "mod,N");
    }
    const title = S.titleEdit
      ? `<input class="title-input nd" id="titleInput" value="${esc(t.title)}" aria-label="Thread title">`
      : `<button class="crumb title nd" data-act="rename" data-tip="Rename"><span>${esc(t.title)}</span></button>`;
    h += `<div class="crumbs">
      <button class="crumb nd hide-680" data-pop="project">${ic("folder", "s14")}<span class="lbl">${esc(p.name)}</span>${ic("chevDown", "s12 faint")}</button>
      <span class="crumb-sep hide-680">/</span>${title}
      <button class="chip nd hide-900 ${t.worktree ? "violet" : ""}" data-pop="branch" style="margin-left:4px">${ic(t.worktree ? "layers" : "branch", "s12")}${esc(t.worktree || p.branch)}</button>
    </div><div class="tb-spacer"></div>${runPill(t)}
    <button class="search-trigger nd" data-act="palette" aria-label="Search">${ic("search", "s14")}<span>Search</span>${K("mod", "K")}</button>
    ${tbtn("code", "pop:openin", "Open in editor", "mod,shift,O", "hide-520")}`;
    const st = threadStats(t);
    h += `<button class="diff-toggle nd ${S.dock ? "on" : ""}" data-act="toggle-dock" data-tip="${S.dock ? "Hide" : "Show"} changes" data-k="mod,D" aria-label="Toggle changes panel">${st.a || st.d ? `<span class="add">+${st.a}</span><span class="del">−${st.d}</span>` : ""}${ic("panelRight")}</button>`;
    return h;
  }

  function threadBody() {
    const t = thread();
    const tl = S.timelines[t.id] || [];
    let inner;
    if (!tl.length) {
      const p = project(t);
      inner = `<div class="timeline scroll" id="tl"><div class="empty-thread" style="height:100%;justify-content:center">
        <h1>What should we work on in ${esc(p.name)}?</h1>
        <div class="lead">Runs in ${t.worktree ? `a new worktree <span class="inline-code">${esc(t.worktree)}</span>` : `your checkout on <span class="inline-code">${esc(p.branch)}</span>`} with ${esc(modelOf(t).name)}. Changes show up on the right as they happen.</div>
        <div class="starters">
          <button class="starter" data-act="starter" data-text="Run the test suite and fix whatever fails."><b>Fix failing tests</b>Run the suite, fix, re-run until green</button>
          <button class="starter" data-act="starter" data-text="Review my uncommitted changes and leave comments on anything risky."><b>Review my changes</b>Comments land in the diff</button>
          <button class="starter" data-act="starter" data-text="Explain how the harness runner enforces limits."><b>Explain code</b>Read-only walkthrough</button>
          <button class="starter" data-act="starter" data-text="Write table tests for internal/harness/limits.go."><b>Write tests</b>Cover a file or package</button>
        </div></div></div>`;
    } else {
      inner = `<div class="timeline scroll" id="tl"><div class="timeline-inner">${tl.map((it, i) => item(t, it, i)).join("")}</div></div>`;
    }
    return `<div class="thread-wrap">${inner}<div class="composer-dock"><div class="composer-inner">${runStrip(t)}${composer(t)}</div></div></div>`;
  }

  function foldOpen(t, i, def) {
    const k = t.id + ":" + i;
    return k in S.folds ? S.folds[k] : def;
  }

  function item(t, it, i) {
    switch (it.k) {
      case "user":
        return `<div class="msg-user">${it.attach ? `<div style="display:flex;gap:6px;margin-bottom:6px">${it.attach.map((a) => `<span class="attach-chip" style="padding-right:8px">${ic("message", "s12")}${esc(a)}</span>`).join("")}</div>` : ""}${esc(it.text)}</div>`;
      case "thinking": {
        if (it.live) return `<div class="fold"><div class="fold-head">${ic("bulb", "s14")}<span class="shimmer">Thinking…</span></div></div>`;
        const open = foldOpen(t, i, false);
        return `<div class="fold ${open ? "open" : ""}"><button class="fold-head" data-act="fold" data-k="${t.id}:${i}">${ic("bulb", "s14")}<span>Thought for ${it.secs}s</span><span class="faint">${it.tokens || ""}</span>${ic("chevRight", "s12 chev")}</button>
          <div class="fold-body"><div class="thinking-text">${esc(it.text)}</div></div></div>`;
      }
      case "tools": {
        const edits = it.items.some((x) => x.add != null);
        const live = it.items.some((x) => x.live);
        const open = foldOpen(t, i, edits || live);
        let a = 0;
        let d = 0;
        it.items.forEach((x) => {
          a += x.add || 0;
          d += x.del || 0;
        });
        const rows = it.items
          .map((x) => `<button class="tool-row ${x.live ? "live" : ""}" ${x.file != null ? `data-act="open-file" data-f="${x.file}"` : ""}><span class="tool-name">${x.t}</span><span class="tool-arg">${esc(x.a)}</span>${x.add != null ? `<span class="tool-meta"><span class="add">+${x.add}</span> <span class="del">−${x.del}</span></span>` : `<span class="tool-meta">${esc(x.m || "")}</span>`}${x.file != null ? `<span class="tool-open">View diff</span>` : ""}</button>${x.out ? `<div class="tool-output">${esc(x.out)}</div>` : ""}`)
          .join("");
        return `<div class="fold ${open ? "open" : ""}"><button class="fold-head" data-act="fold" data-k="${t.id}:${i}">${ic(edits ? "pencil" : live ? "terminal" : "search", "s14")}<span class="${live ? "shimmer" : ""}">${esc(it.label)}</span>${edits ? `<span class="num" style="font-size:12px"><span class="add">+${a}</span> <span class="del">−${d}</span></span>` : ""}${ic("chevRight", "s12 chev")}</button><div class="fold-body">${rows}</div></div>`;
      }
      case "plan": {
        const done = it.steps.filter((s) => s.d).length;
        const cur = it.steps.findIndex((s) => !s.d);
        return `<div class="card"><div class="card-head">${ic("listChecks", "s14")}<span class="grow">${esc(it.title)}</span><span class="faint num" style="font-weight:400">${done} of ${it.steps.length}</span></div>
          <ul class="plan-steps">${it.steps.map((s, j) => `<li class="${s.d ? "d" : j === cur ? "cur" : ""}"><span class="plan-box">${s.d ? ic("check", "s12") : ""}</span><span class="pt">${esc(s.s)}</span></li>`).join("")}</ul></div>`;
      }
      case "checkpoint":
        return `<div class="checkpoint"><span>Checkpoint ${it.n} · ${it.time} · ${it.files} files</span><button data-act="restore" data-n="${it.n}">${ic("undo", "s12")}Restore</button></div>`;
      case "assistant":
        return `<div class="msg-assistant" ${it.live ? `id="stream-${t.id}"` : ""}>${md(it.text)}${it.live ? '<span class="caret"></span>' : ""}</div>`;
      case "approval": {
        const isEdit = it.risk === "edit";
        const cmd = it.diff ? `${esc(it.cmd)}\n${it.diff.split("\n").map((l) => `<span class="add">${esc(l)}</span>`).join("")}` : `<span class="faint">$ </span>${esc(it.cmd)}`;
        return `<div class="card approval" id="approval-${t.id}"><div class="card-head">${ic("shield", "s14")}<span class="grow">${isEdit ? "Allow this edit?" : "Allow this command?"}</span><span class="chip ${isEdit ? "violet" : "green"}">${isEdit ? "writes 1 file" : "low risk · read-only"}</span></div>
          <div class="approval-cmd">${cmd}</div>
          <div class="approval-why"><span>${esc(it.why)}</span><span class="faint mono" style="font-size:11px">${esc(it.cwd)}</span></div>
          ${S.denyNote === it.id ? `<textarea class="approval-note" id="denyNote" placeholder="Tell the agent what to do instead (optional)"></textarea>` : ""}
          <div class="approval-actions">
            ${S.denyNote === it.id ? `<button class="btn ghost" data-act="deny-cancel">Cancel</button><div class="grow"></div><button class="btn danger" data-act="deny" data-id="${it.id}">Deny with note</button>` : `<button class="btn ghost" data-act="deny-note" data-id="${it.id}">Deny ${K("esc")}</button><div class="grow"></div>
            <button class="btn outline" data-act="approve" data-id="${it.id}" data-how="always">Always allow <span class="mono" style="font-size:11px">${isEdit ? "edits in task" : "go test *"}</span></button>
            <button class="btn primary" data-act="approve" data-id="${it.id}" data-how="once">Allow once ${K("enter")}</button>`}
          </div></div>`;
      }
      case "resolved":
        return `<div class="resolved">${ic(it.ok ? "check" : "x", "s14")}<span>${esc(it.how)}</span><span class="mono">${esc(it.cmd)}</span>${it.note ? `<span class="faint">— ${esc(it.note)}</span>` : ""}</div>`;
      case "stopped":
        return `<div class="resolved">${ic("stop", "s14")}<span>Stopped by you</span><button class="btn sm ghost" data-act="resume">Resume</button></div>`;
      case "limit":
        return `<div class="card limit-card"><div class="card-head">${ic("alert", "s14")}<span class="grow">Paused at ${esc(it.reason.toLowerCase())} limit</span></div><p>${esc(it.text)}</p>
          <div class="approval-actions"><button class="btn primary" data-act="raise-limit">Add $2.00 and resume</button><button class="btn outline" data-act="switch-model" data-model="sonnet-5.5" data-provider="claude">Continue on Sonnet 5.5</button><div class="grow"></div><button class="btn ghost" data-act="open-review">Review changes</button></div></div>`;
      case "summary": {
        const fs = threadFiles(t).length ? threadFiles(t) : files.slice(2, 4);
        const st = setStats(fs);
        return `<div class="card"><div class="card-head">${ic("check", "s14")}<span class="grow">${fs.length} files changed</span><span class="num" style="font-weight:500"><span class="add">+${st.a}</span> <span class="del">−${st.d}</span></span></div>
          <div class="summary-files">${fs.map((f) => { const s = fileStats(f); return `<button class="summary-file" data-act="open-file" data-f="${f.id}"><span class="status-letter ${f.status}">${f.status}</span><span class="p">${esc(f.path)}</span><span class="num" style="font-size:11.5px"><span class="add">+${s.a}</span> <span class="del">−${s.d}</span></span></button>`; }).join("")}</div>
          <div class="summary-foot"><button class="btn primary" data-act="open-review">${ic("diff", "s14")}Review &amp; commit</button><button class="btn ghost" data-pop="openin">${ic("code", "s14")}Open in editor</button><div style="flex:1"></div><button class="btn ghost" data-act="restore" data-n="0">${ic("undo", "s14")}Undo all</button></div></div>`;
      }
      default:
        return "";
    }
  }

  function runStrip(t) {
    if (t.status === "running") {
      const L = limitsOf(t);
      return `<div class="run-strip"><span class="dot running"></span><span class="shimmer">Working</span><span class="sep"></span><span data-live="el-${t.id}">${fmtTime(t.elapsed)}</span><span class="sep"></span><span>turn ${t.turn} / ${L.turns}</span><span class="sep"></span><span>$${t.spend.toFixed(2)} / $${L.budget.toFixed(2)}</span><div class="grow"></div><span class="kbd hide-680">esc to interrupt</span><button class="btn sm ghost" data-act="stop">Stop</button></div>`;
    }
    if (t.status === "approval") return `<div class="run-strip amber"><span class="dot approval"></span><span>Waiting for your approval</span><div class="grow"></div><button class="btn sm ghost" data-act="jump-approval">Show</button></div>`;
    return "";
  }

  function ctxRing(t) {
    const used = S.ctx[t.id] || 0;
    const total = parseInt(modelOf(t).ctx) * (modelOf(t).ctx.endsWith("M") ? 1000 : 1);
    const pct = Math.min(100, Math.round((used / total) * 100));
    const c = 2 * Math.PI * 6;
    const col = pct >= S.harness.compact ? "var(--amber)" : "var(--fg-2)";
    return `<button class="ctx-ring nd ${S.popover?.id === "context" ? "open" : ""}" data-pop="context" data-tip="Context window" aria-label="Context window ${pct}%"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="none" stroke="var(--active)" stroke-width="2"/><circle cx="8" cy="8" r="6" fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-dasharray="${(c * pct) / 100} ${c}"/></svg><span>${pct}%</span></button>`;
  }

  function effortBars(e) {
    return `<span class="effort-bars">${[1, 2, 3, 4].map((i) => `<i style="${i <= e ? `background:var(--effort-${e})` : ""}"></i>`).join("")}</span>`;
  }

  function composer(t) {
    const m = modelOf(t);
    const p = provider(t.provider);
    const L = limitsOf(t);
    const draft = S.drafts[t.id] || "";
    const running = t.status === "running";
    const busy = running || t.status === "approval";
    const showStop = running && !draft.trim();
    const q = S.queue[t.id] || [];
    const mode = MODES[t.mode];
    const near = t.spend / L.budget >= 0.75;
    const att = S.attach[t.id] || [];
    const op = (id) => (S.popover?.id === id ? "open" : "");
    const slash = draft.startsWith("/") && !draft.includes(" ") ? SLASH.filter((s) => s.c.startsWith(draft)) : [];
    return `<div class="composer">
      ${slash.length ? `<div class="pop slash-menu">${slash.map((s, i) => `<button class="opt ${i === S.slashIdx % slash.length ? "kb" : ""}" data-act="slash" data-c="${s.c}"><span class="mono" style="width:96px">${s.c}</span><span class="grow faint">${s.d}</span></button>`).join("")}</div>` : ""}
      ${att.length ? `<div class="composer-attach">${att.map((a, i) => `<span class="attach-chip">${ic(a.icon, "s12")}${esc(a.label)}<button class="ib" data-act="unattach" data-i="${i}" aria-label="Remove">${ic("x", "s12")}</button></span>`).join("")}</div>` : ""}
      ${q.length ? `<div class="composer-attach">${q.map((x, i) => `<span class="attach-chip">${ic("clock", "s12")}Queued: ${esc(x.text.length > 48 ? x.text.slice(0, 46) + "…" : x.text)}<button class="ib" data-act="unqueue" data-i="${i}" aria-label="Remove from queue">${ic("x", "s12")}</button></span>`).join("")}</div>` : ""}
      <textarea id="composer" rows="1" placeholder="${busy ? "Queue a follow-up — sent when this step finishes" : `Ask ${esc(m.name)} to change something…`}">${esc(draft)}</textarea>
      <div class="composer-bar">
        ${tbtn("plus", "pop:attach", "Attach context", "")}
        <button class="pill nd ${op("model")}" data-pop="model" aria-label="Model"><span class="pv-mono" style="background:${p.tint}">${p.mono}</span><span class="lbl">${esc(m.name)}</span>${ic("chevDown", "s12 chev")}</button>
        <button class="pill p-effort nd ${op("effort")}" data-pop="effort" aria-label="Effort">${effortBars(t.effort)}<span class="lbl">${EFFORT[t.effort].n}</span>${ic("chevDown", "s12 chev")}</button>
        <button class="pill p-mode nd ${op("mode")} ${t.mode === "full" ? "danger" : ""}" data-pop="mode" aria-label="Approval mode">${ic(mode.icon, "s14")}<span class="lbl">${mode.n}</span>${ic("chevDown", "s12 chev")}</button>
        <button class="pill p-wt nd ${op("worktree")}" data-pop="worktree" aria-label="Isolation">${ic(t.worktree ? "layers" : "folder", "s14")}<span class="lbl">${t.worktree ? "Worktree" : "Local"}</span></button>
        <button class="pill p-limits nd ${op("limits")} ${near ? "warn" : ""}" data-pop="limits" aria-label="Limits">${ic("gauge", "s14")}<span class="lbl num">${L.turns} turns · $${L.budget.toFixed(2)}</span></button>
        <div class="grow"></div>
        ${ctxRing(t)}
        <button class="send ${showStop ? "stop" : ""}" data-act="${showStop ? "stop" : "send"}" ${!showStop && !draft.trim() ? "disabled" : ""} aria-label="${showStop ? "Stop" : busy ? "Queue" : "Send"}">${showStop ? ic("stop", "s14") : ic("arrowUp", "s14")}</button>
      </div></div>
      <div class="composer-hint"><span>${K("enter")} ${busy ? "queue" : "send"} · ${K("shift", "enter")} new line</span><span>/ commands · @ files</span></div>`;
  }

  function dockTb(overlay) {
    const n = threadFiles().length;
    return `<div class="tabs"><button class="tab nd ${S.dockTab === "diff" ? "on" : ""}" data-act="dock-tab" data-v="diff">Changes <span class="count">${n}</span></button><button class="tab nd ${S.dockTab === "terminal" ? "on" : ""}" data-act="dock-tab" data-v="terminal">Terminal</button></div>
      <div class="tb-spacer"></div>${tbtn("expand", "open-review", "Open full review", "shift,mod,D")}${tbtn("more", "pop:diffmore", "View options")}${overlay ? tbtn("panelRight", "toggle-dock", "Hide changes", "mod,D", "on") : ""}`;
  }

  const SCOPES = { thread: "All turns", turn: "Last turn", uncommitted: "Uncommitted", base: "Against main" };

  function dockBody() {
    if (S.dockTab === "terminal") {
      const t = thread();
      return `<div class="term scroll"><span class="p">~/…/${esc(t.worktree || project(t).name)} $</span> <span class="c">go test ./internal/harness/...</span>
ok   github.com/stormhop/hunklo/internal/harness   4.183s

<span class="p">~/…/${esc(t.worktree || project(t).name)} $</span> <span class="c">git status --short</span>
 M internal/harness/limits.go
 M internal/harness/limits_test.go
?? frontend/src/features/composer/ui/LimitsPopover.tsx

<span class="p">~/…/${esc(t.worktree || project(t).name)} $</span> <span class="caret"></span></div>`;
    }
    const fs = threadFiles();
    if (!fs.length) return `<div class="scroll" style="flex:1;display:grid;place-items:center;color:var(--fg-3);text-align:center;padding:24px"><div>${ic("diff", "s18")}<div style="margin-top:10px;font-size:13px;color:var(--fg-2)">No changes yet</div><div style="margin-top:4px;font-size:12px">Edits from this thread appear here live.</div></div></div>`;
    const strip = fs
      .map((f) => {
        const s = fileStats(f);
        const parts = f.path.split("/");
        const name = parts.pop();
        return `<button class="fs-row" data-act="scroll-file" data-f="${f.id}"><span class="status-letter ${f.status}">${f.status}</span><span class="p"><bdi>${esc(parts.join("/"))}/<b>${esc(name)}</b></bdi></span>${fileComments(f).length ? `<span class="cmt" style="color:var(--accent);font-size:11px;display:inline-flex;gap:3px;align-items:center">${ic("message", "s12")}${fileComments(f).length}</span>` : ""}<span class="num" style="font-size:11.5px"><span class="add">+${s.a}</span> <span class="del">−${s.d}</span></span></button>`;
      })
      .join("");
    return `<div class="dock-sub"><button class="select nd" data-pop="scope">${SCOPES[S.dockScope]}${ic("chevDown", "s12 faint")}</button><div class="grow"></div>
      <div class="seg-in"><button class="${S.dockView === "unified" ? "on" : ""}" data-act="dock-view" data-v="unified">Unified</button><button class="${S.dockView === "split" ? "on" : ""}" data-act="dock-view" data-v="split">Split</button></div>
</div>
      <div class="dock-body scroll ${S.wrap ? "wrap" : ""}" id="dockScroll"><div class="file-strip">${strip}</div>${fs.map((f) => fileDiff(f, S.dockView, "dock")).join("")}</div>${feedbackBar(fs)}`;
  }

  function feedbackBar(fs) {
    const cs = S.comments.filter((c) => !c.resolved && fs.some((f) => c.key.startsWith(f.id + ":")));
    if (!cs.length) return "";
    return `<div class="feedback-bar">${ic("message", "s14")}<span class="grow">${cs.length} review comment${cs.length > 1 ? "s" : ""}</span><button class="btn sm ghost" data-act="copy-md">${ic("copy", "s14")}Copy</button><button class="btn sm primary" data-act="send-feedback">Send to agent</button></div>`;
  }

  function fileDiff(f, view, where) {
    const s = fileStats(f);
    const parts = f.path.split("/");
    const name = parts.pop();
    const col = S.fileCollapsed[where + f.id] ?? (where === "review" && S.viewed[f.id]);
    const bars = Math.min(5, Math.ceil(((s.a + s.d) / 60) * 5)) || 1;
    const na = Math.round((s.a / Math.max(1, s.a + s.d)) * bars);
    const stage = fileStage(f);
    const cs = fileComments(f).length;
    return `<div class="dfile ${col ? "collapsed" : ""}" id="${where}-f${f.id}">
      <div class="dfile-head"><button class="ib sm" data-act="collapse-file" data-f="${f.id}" data-w="${where}" aria-label="Collapse">${ic("chevDown", "s14 chev")}</button>
        <span class="status-letter ${f.status}">${f.status}</span><span class="path">${esc(parts.join("/"))}/<b>${esc(name)}</b></span>
        <span class="num" style="font-size:11.5px;white-space:nowrap"><span class="add">+${s.a}</span> <span class="del">−${s.d}</span></span>
        <span class="stat-bar">${[0, 1, 2, 3, 4].map((i) => `<i class="${i < na ? "a" : i < bars ? "d" : ""}"></i>`).join("")}</span>
        <span class="grow"></span>
        ${cs ? `<span class="chip accent">${ic("message", "s12")}${cs}</span>` : ""}
        ${where === "review" ? `<button class="btn sm ${stage === "full" ? "outline" : "ghost"}" data-act="stage-file" data-f="${f.id}">${stage === "full" ? "Unstage file" : "Stage file"}</button>` : ""}
        <button class="viewed-box ${S.viewed[f.id] ? "on" : ""}" data-act="viewed" data-f="${f.id}"><span class="cb">${S.viewed[f.id] ? ic("check", "s12") : ""}</span>Viewed</button>
        ${tbtn("more", "pop:filemore:" + f.id, "File actions", "", "sm")}
      </div>
      <div class="dtable">${liveHunks(f).map(({ h, hi }) => hunkHtml(f, h, hi, view, where)).join("")}</div></div>`;
  }

  function hunkHtml(f, h, hi, view, where) {
    const key = f.id + ":" + hi;
    const staged = S.staged[key];
    const editing = S.editing && S.editing.f === f.id && S.editing.h === hi && where === "review";
    const oldLen = h.lines.filter((l) => l.t !== "+").length;
    const newLen = h.lines.filter((l) => l.t !== "-").length;
    const head = `<div class="hunk-head"><span class="ctx">@@ -${h.oldStart},${oldLen} +${h.newStart},${newLen} @@ <span style="color:var(--fg-2)">${esc(h.ctx)}</span></span>
      <span class="acts">${where === "review" && !editing ? `<button class="btn sm ghost" data-act="edit-hunk" data-f="${f.id}" data-h="${hi}">${ic("pencil", "s12")}Edit</button>` : ""}
      <button class="btn sm ghost" data-act="discard-hunk" data-f="${f.id}" data-h="${hi}">${ic("undo", "s12")}Discard</button>
      <button class="btn sm ${staged ? "outline" : ""}" data-act="stage-hunk" data-f="${f.id}" data-h="${hi}">${staged ? "Unstage" : "Stage"}</button></span></div>`;
    if (editing) {
      return `<div class="hunk ${staged ? "staged" : ""}">${head}<div class="inline-editor"><textarea id="inlineEditor" spellcheck="false">${esc(S.editing.text)}</textarea>
        <div class="bar">${ic("pencil", "s14")}<span class="grow">Editing working copy · lines ${h.newStart}–${h.newStart + newLen - 1}</span><button class="btn sm ghost" data-act="edit-cancel">Cancel ${K("esc")}</button><button class="btn sm outline" data-act="edit-save" data-stage="0">Save ${K("mod", "S")}</button><button class="btn sm primary" data-act="edit-save" data-stage="1">Save &amp; stage</button></div></div></div>`;
    }
    let rows = "";
    if (view === "split") {
      const out = [];
      for (let i = 0; i < h.lines.length; ) {
        const l = h.lines[i];
        if (l.t === " ") {
          out.push([l, l, i, i]);
          i++;
          continue;
        }
        const dels = [];
        const adds = [];
        while (i < h.lines.length && h.lines[i].t === "-") dels.push(i++);
        while (i < h.lines.length && h.lines[i].t === "+") adds.push(i++);
        for (let q = 0; q < Math.max(dels.length, adds.length); q++) out.push([h.lines[dels[q]], h.lines[adds[q]], dels[q], adds[q]]);
      }
      for (const [L, R, li, ri] of out) {
        const ck = `${f.id}:${hi}:${R ? ri : li}`;
        const side = (x, idx, which) => {
          if (!x) return `<div class="side e"><span class="ln"></span><span class="sg"></span><span class="code"></span></div>`;
          const cls = x.t === "+" ? "a" : x.t === "-" ? "d" : "";
          const num = which === "l" ? x.o : x.n;
          return `<div class="side ${cls}"><span class="ln" data-act="comment" data-key="${f.id}:${hi}:${idx}">${num ?? ""}</span><span class="sg">${x.t === " " ? "" : x.t}</span><span class="code">${codeHtml(x)}</span>${which === "r" || x.t === "-" ? `<button class="add-c" data-act="comment" data-key="${f.id}:${hi}:${idx}" aria-label="Comment">${ic("plus", "s12")}</button>` : ""}</div>`;
        };
        const sel = S.commentDraft === ck || S.comments.some((c) => c.key === ck && !c.resolved);
        rows += `<div class="dsplit ${sel ? "sel" : ""}">${side(L && L.t !== "+" ? L : null, li, "l")}${side(R && R.t !== "-" ? R : null, ri, "r")}</div>${commentsFor(ck)}`;
      }
    } else {
      h.lines.forEach((l, li) => {
        const ck = `${f.id}:${hi}:${li}`;
        const cls = l.t === "+" ? "a" : l.t === "-" ? "d" : "";
        const sel = S.commentDraft === ck || S.comments.some((c) => c.key === ck && !c.resolved);
        rows += `<div class="dl ${cls} ${sel ? "sel" : ""}"><span class="ln" data-act="comment" data-key="${ck}">${l.o ?? ""}</span><span class="ln" data-act="comment" data-key="${ck}">${l.n ?? ""}</span><span class="sg">${l.t === " " ? "" : l.t}</span><span class="code">${codeHtml(l)}</span><button class="add-c" data-act="comment" data-key="${ck}" aria-label="Comment">${ic("plus", "s12")}</button></div>${commentsFor(ck)}`;
      });
    }
    return `<div class="hunk ${staged ? "staged" : ""}" id="hunk-${where}-${key.replace(":", "-")}">${head}${rows}</div>`;
  }

  function commentsFor(ck) {
    const cs = S.comments.filter((c) => c.key === ck && !c.resolved);
    const draft = S.commentDraft === ck;
    if (!cs.length && !draft) return "";
    let h = `<div class="comment-thread">`;
    for (const c of cs) h += `<div class="comment"><span class="avatar" style="background:#4a6fd6">Y</span><div class="body"><div class="who"><b>${esc(c.author)}</b><span class="faint">${c.when}</span><span style="flex:1"></span><button class="btn sm ghost" data-act="resolve" data-id="${c.id}">Resolve</button></div>${esc(c.text)}</div></div>`;
    if (draft) h += `<div class="comment-edit"><textarea id="commentInput" placeholder="Leave a comment for the agent or yourself"></textarea><div class="row"><span class="faint" style="font-size:11.5px">Markdown supported</span><span class="grow"></span><button class="btn sm ghost" data-act="comment-cancel">Cancel</button><button class="btn sm primary" data-act="comment-save">Comment ${K("mod", "enter")}</button></div></div>`;
    return h + `</div>`;
  }

  function reviewCols() {
    const fsAll = files.filter((f) => liveHunks(f).length);
    const fs = fsAll.filter((f) => !S.rvFilter || f.path.toLowerCase().includes(S.rvFilter.toLowerCase()));
    const viewed = fsAll.filter((f) => S.viewed[f.id]).length;
    const groups = {};
    fs.forEach((f) => {
      const d = f.path.split("/").slice(0, -1).join("/");
      (groups[d] ||= []).push(f);
    });
    const tree = Object.entries(groups)
      .map(([dir, list]) => `<div class="tnode" style="padding-left:10px;color:var(--fg-3);cursor:default">${ic("folder", "s14")}<span class="nm" style="direction:rtl;text-align:left"><bdi>${esc(dir)}</bdi></span></div>` + list.map((f) => {
        const s = fileStats(f);
        const st = fileStage(f);
        const cs = fileComments(f).length;
        return `<button class="tnode ${S.rvFile === f.id ? "on" : ""} ${S.viewed[f.id] ? "viewed" : ""}" data-act="rv-select" data-f="${f.id}" style="padding-left:28px"><span class="stg ${st}" data-act="stage-file" data-f="${f.id}" role="checkbox" aria-checked="${st === "full"}" aria-label="Stage file">${st === "full" ? ic("check", "s12") : ""}</span><span class="status-letter ${f.status}">${f.status}</span><span class="nm">${esc(f.path.split("/").pop())}</span>${cs ? `<span class="cmt">${ic("message", "s12")}${cs}</span>` : ""}<span class="num" style="font-size:11px"><span class="add">+${s.a}</span> <span class="del">−${s.d}</span></span></button>`;
      }).join(""))
      .join("");
    const stagedFiles = fsAll.filter((f) => fileStage(f) !== "none");
    const t = thread();
    const p = project(t);
    const treeCol = {
      cls: "col-side",
      style: `width:${S.treeW}px`,
      resizer: "tree",
      tb: `${tbtn("arrowLeft", "back", "Back to thread", "esc")}<span style="font-weight:600;padding-left:2px">Review</span><div class="tb-spacer"></div>${tbtn("refresh", "refresh", "Refresh", "mod,R")}`,
      body: `<div class="rv-tree-head">
        <button class="select nd" data-pop="rvscope" style="justify-content:space-between;width:100%"><span style="display:inline-flex;gap:6px;align-items:center">${ic(S.rvScope === "thread" ? "layers" : "branch", "s14")}${{ thread: "Thread worktree", working: "Working tree", staged: "Staged only", base: "Branch vs main", commit: "Commit a41c9e2" }[S.rvScope]}</span>${ic("chevDown", "s12 faint")}</button>
        <div class="rv-progress"><span>${viewed} / ${fsAll.length} viewed</span><span class="meter"><i class="accent" style="width:${(viewed / Math.max(1, fsAll.length)) * 100}%"></i></span></div>
        <label class="filter">${ic("search", "s14")}<input id="rvFilter" placeholder="Filter files" value="${esc(S.rvFilter)}">${KB("/")}</label></div>
        <div class="tree-sec"><span class="grow">Changes · ${fsAll.length}</span><button class="btn sm ghost" data-act="stage-all">Stage all</button></div>
        <div class="scroll" style="flex:1">${tree || `<div class="faint" style="padding:16px;font-size:12px">No files match</div>`}</div>
        <div class="side-foot" style="font-size:11.5px;color:var(--fg-3);flex-direction:row;gap:12px;padding:10px 12px"><span>${K("j")} ${K("k")} files</span><span>${K("v")} viewed</span><span>${K("s")} stage</span></div>`
    };
    const mainCol = {
      cls: "col-main",
      tb: `<div class="crumbs"><span class="crumb" style="cursor:default">${ic("folder", "s14")}<span class="lbl">${esc(p.name)}</span></span><span class="crumb-sep">/</span><span class="chip violet">${ic("layers", "s12")}${esc(t.worktree || p.branch)}</span></div><div class="tb-spacer"></div>
        ${tbtn("chevUp", "rv-prev", "Previous file", "k")}${tbtn("chevDown", "rv-next", "Next file", "j")}
        <div class="seg-in nd"><button class="${S.rvView === "unified" ? "on" : ""}" data-act="rv-view" data-v="unified">Unified</button><button class="${S.rvView === "split" ? "on" : ""}" data-act="rv-view" data-v="split">Split</button></div>
        ${tbtn("more", "pop:diffmore", "View options")}
        ${tbtn("panelRight", "toggle-commit", S.rvCommit ? "Hide commit panel" : "Show commit panel", "mod,shift,C", S.rvCommit ? "on" : "")}`,
      body: `<div class="scroll ${S.wrap ? "wrap" : ""}" style="flex:1" id="rvScroll">${fs.map((f) => fileDiff(f, S.rvView, "review")).join("") || `<div class="faint" style="padding:40px;text-align:center">Nothing to review. Working tree is clean.</div>`}</div>${feedbackBar(fsAll)}`
    };
    const stagedHunks = Object.keys(S.staged).filter((k) => S.staged[k] && !S.discarded[k]).length;
    const canCommit = stagedHunks > 0 && S.commitMsg.trim().length > 0;
    const subj = S.commitMsg.split("\n")[0];
    const allCs = S.comments.filter((c) => !c.resolved);
    const commitCol = {
      cls: "col-dock",
      style: "width:320px",
      tb: `<span style="font-weight:600;padding-left:4px">Commit</span><div class="tb-spacer"></div><span class="faint num" style="font-size:12px">${stagedHunks} staged</span>`,
      body: `<div class="scroll" style="flex:1">
        <div class="rv-sec"><div class="branch-card">
          <div class="branch-line">${ic("layers", "s14")}<span class="grow mono">${esc(t.worktree || p.branch)}</span><span class="ab"><span>${ic("arrowUp", "s12")}${S.ahead}</span><span>${ic("pull", "s12")}${S.behind}</span></span></div>
          <div class="branch-line faint" style="font-size:12px">${ic("branch", "s14")}<span class="grow">from <span class="mono">main</span> · origin</span><button class="btn sm ghost" data-act="fetch">${ic("refresh", "s12")}Fetch</button></div>
        </div></div>
        <div class="rv-sec">
          <h3><span class="grow">Message</span><button class="btn sm ghost" data-act="gen-msg">${ic("pencil", "s12")}Draft from diff</button></h3>
          <textarea class="commit-msg" id="commitMsg" placeholder="Summary of the change&#10;&#10;Optional description">${esc(S.commitMsg)}</textarea>
          <div class="commit-meta"><span>${stagedHunks} hunks staged in ${stagedFiles.length} files</span><span class="${subj.length > 72 ? "warn" : ""} num">${subj.length}/72</span></div>
          <div class="commit-actions"><div class="btn-split"><button class="btn primary" data-act="commit" ${canCommit && !S.pushing ? "" : "disabled"} id="commitBtn">${S.pushing ? "Pushing…" : S.pushAfter ? "Commit &amp; push" : "Commit"} ${K("mod", "enter")}</button><button class="btn primary" data-pop="commitmore" ${S.pushing ? "disabled" : ""} aria-label="More commit options">${ic("chevDown", "s14")}</button></div></div>
          <div class="check-line" data-act="toggle-opt" data-k="amend"><span class="cb-sq ${S.amend ? "on" : ""}">${S.amend ? ic("check", "s12") : ""}</span>Amend last commit</div>
          <div class="check-line" data-act="toggle-opt" data-k="signoff"><span class="cb-sq ${S.signoff ? "on" : ""}">${S.signoff ? ic("check", "s12") : ""}</span>Sign off</div>
          <div class="faint" style="font-size:11.5px;margin-top:12px">Author: Hunklo &lt;releases@hunklo.dev&gt; · hooks run</div>
        </div>
        <div class="rv-sec"><h3><span class="grow">Review comments</span><span class="count">${allCs.length}</span></h3>
          ${allCs.map((c) => { const [fi, , li] = c.key.split(":"); const f = files[+fi]; const l = f.hunks[+c.key.split(":")[1]].lines[+li]; return `<div class="c-item" data-act="goto-comment" data-key="${c.key}"><span class="loc">${esc(f.path.split("/").pop())}:${l.n ?? l.o}</span>${esc(c.text)}</div>`; }).join("") || `<div class="faint" style="font-size:12px">Click a line number to comment.</div>`}
          ${allCs.length ? `<div style="display:flex;gap:6px;margin-top:10px"><button class="btn sm primary" data-act="send-feedback">Send to agent</button><button class="btn sm ghost" data-act="copy-md">Copy Markdown</button></div>` : ""}
        </div>
        <div class="rv-sec" style="border:0"><h3>History</h3>${S.commits.slice(0, 5).map((c) => `<div class="log-row">${ic("commit", "s14")}<span class="grow">${esc(c.msg)}</span><span class="mono faint" style="font-size:11px">${c.sha}</span></div>`).join("")}</div>
      </div>`
    };
    return S.rvCommit ? [treeCol, mainCol, commitCol] : [treeCol, mainCol];
  }

  const SET_NAV = [
    ["App", [["general", "General", "sliders"], ["appearance", "Appearance", "palette"], ["keyboard", "Keyboard", "keyboard"]]],
    ["Agents", [["providers", "Providers", "plug"], ["harness", "Harness defaults", "gauge"], ["permissions", "Permissions", "shield"], ["context", "Instructions & MCP", "doc"]]],
    ["Git", [["git", "Git & review", "branch"]]]
  ];

  function settingsCols() {
    const nav = SET_NAV.map(([sec, items]) => `<div class="sec">${sec}</div>` + items.map(([id, n, i]) => `<button class="nav-item ${S.settingsTab === id ? "on" : ""}" data-act="set-tab" data-tab="${id}">${ic(i)}<span class="grow">${n}</span></button>`).join("")).join("");
    return [
      { cls: "col-side", style: "width:232px", tb: `${tbtn("arrowLeft", "back", "Back", "esc")}<span style="font-weight:600;padding-left:2px">Settings</span><div class="tb-spacer"></div>`, body: `<div class="set-nav scroll">${nav}</div>` },
      { cls: "col-main", tb: `<div class="tb-spacer"></div><button class="search-trigger nd" data-act="palette">${ic("search", "s14")}<span>Search settings</span>${K("mod", "K")}</button>`, body: `<div class="set-body scroll"><div class="set-inner">${settingsPage()}</div></div>` }
    ];
  }

  const row = (t, d, ctl) => `<div class="set-row"><div class="grow"><div class="t">${t}</div>${d ? `<div class="d">${d}</div>` : ""}</div>${ctl}</div>`;
  const tog = (k, on) => `<button class="toggle ${on ? "on" : ""}" data-act="h-toggle" data-k="${k}" role="switch" aria-checked="${on}"></button>`;
  const sel = (label, pop = "") => `<button class="select" ${pop ? `data-pop="${pop}"` : ""}>${label}${ic("chevDown", "s12 faint")}</button>`;
  const slider = (k, min, max, step, val, fmt) => `<div style="display:flex;align-items:center;gap:12px;width:240px"><input type="range" data-h="${k}" min="${min}" max="${max}" step="${step}" value="${val}" style="--p:${((val - min) / (max - min)) * 100}%"><span class="num" style="width:56px;text-align:right" data-hv="${k}">${fmt(val)}</span></div>`;

  function settingsPage() {
    const H = S.harness;
    switch (S.settingsTab) {
      case "providers":
        return `<h1>Providers</h1><p class="lead">Use your own CLI subscriptions or API keys. Keys live in memory only and are cleared when Hunklo quits.</p>
          <div class="set-group"><h2>Coding agents</h2><div class="set-list">${D.providers.filter((p) => p.kind === "CLI").map(pvRow).join("")}</div></div>
          <div class="set-group"><h2>API &amp; local</h2><div class="set-list">${D.providers.filter((p) => p.kind !== "CLI").map(pvRow).join("")}</div>
          <button class="btn ghost" style="margin-top:10px" data-act="toast" data-msg="Add provider: OpenAI-compatible endpoint">${ic("plus", "s14")}Add OpenAI-compatible provider</button></div>`;
      case "harness":
        return `<h1>Harness defaults</h1><p class="lead">Applies to new threads. Every value can be overridden per project and per thread from the composer.</p>
          <div class="set-group"><h2>New threads</h2><div class="set-list">
            ${row("Model", "Used when a thread starts. Switching later hands off the context.", sel("Claude Code · Opus 5.5", "model"))}
            ${row("Effort", "", `<div class="seg-in">${EFFORT.map((e, i) => `<button class="${H.effort === i ? "on" : ""}" data-act="h-set" data-k="effort" data-v="${i}">${e.n}</button>`).join("")}</div>`)}
            ${row("Approval mode", MODES[H.mode].d, sel(MODES[H.mode].n, "hmode"))}
            ${row("Run in a new worktree", "Each thread gets <span class='inline-code'>hunklo/task-…</span> branched from the current HEAD.", tog("worktree", H.worktree))}
          </div></div>
          <div class="set-group"><h2>Limits</h2><div class="set-list">
            ${row("Turns per run", "Model ↔ tool round-trips before the run pauses.", slider("turns", 5, 100, 5, H.turns, (v) => v))}
            ${row("Run timeout", "", slider("minutes", 5, 120, 5, H.minutes, (v) => v + " min"))}
            ${row("Budget per run", "Estimated for subscriptions, exact for API keys.", slider("budget", 0.5, 20, 0.5, H.budget, (v) => "$" + (+v).toFixed(2)))}
            ${row("Warn at 75%", "Composer limit pill turns amber.", tog("warn", H.warn))}
            ${row("When a limit is hit", "", `<div class="seg-in"><button class="${H.onLimit === "pause" ? "on" : ""}" data-act="h-set" data-k="onLimit" data-v="pause">Pause &amp; ask</button><button class="${H.onLimit === "stop" ? "on" : ""}" data-act="h-set" data-k="onLimit" data-v="stop">Stop</button></div>`)}
          </div></div>
          <div class="set-group"><h2>Context &amp; recovery</h2><div class="set-list">
            ${row("Auto-compact at", "Summarize older turns when the context window fills up.", slider("compact", 50, 95, 5, H.compact, (v) => v + "%"))}
            ${row("Keep instruction files pinned", "CLAUDE.md and AGENTS.md survive compaction.", tog("pin", H.pin))}
            ${row("Fallback model", "Used on rate limits or quota errors.", sel("Sonnet 5.5"))}
            ${row("Retry transient errors", "429 and 5xx with backoff, up to 3 times.", tog("retry", H.retry))}
            ${row("Loop detection", "Pause after the same failing call repeats.", slider("loop", 2, 6, 1, H.loop, (v) => v + "×"))}
            ${row("Checkpoint every turn", "Snapshots live in <span class='inline-code'>refs/hunklo/checkpoints</span>, not in your history.", tog("checkpoints", H.checkpoints))}
          </div></div>`;
      case "permissions":
        return `<h1>Permissions</h1><p class="lead">What agents can do without asking. Writes outside the worktree and into <span class="inline-code">.git/</span> are always blocked.</p>
          <div class="set-group"><h2>Default mode</h2><div class="mode-grid">${Object.entries(MODES).map(([k, m]) => `<button class="mode-card ${S.harness.mode === k ? "on" : ""}" data-act="h-set" data-k="mode" data-v="${k}"><span class="h">${ic(m.icon, "s14")}${m.n}${k === "full" ? '<span class="chip red" style="margin-left:auto">risky</span>' : ""}</span><span class="d">${m.d}</span></button>`).join("")}</div></div>
          <div class="set-group"><h2>Rules</h2><div class="set-list"><table class="rules"><thead><tr><th>Pattern</th><th>Tool</th><th>Action</th><th>Scope</th><th></th></tr></thead><tbody>
            ${S.rules.map((r, i) => `<tr><td class="mono">${esc(r.pattern)}</td><td class="muted">${r.tool}</td><td><button class="chip ${r.action === "allow" ? "green" : r.action === "deny" ? "red" : "amber"}" data-act="rule-cycle" data-i="${i}">${r.action}</button></td><td class="muted">${esc(r.scope)}</td><td style="text-align:right"><button class="ib sm" data-act="rule-del" data-i="${i}" aria-label="Remove rule">${ic("trash", "s14")}</button></td></tr>`).join("")}
          </tbody></table>
          <div style="display:flex;gap:8px;padding:10px 14px;border-top:1px solid var(--line)"><input class="text-input mono" id="ruleInput" placeholder="e.g. make lint" style="flex:1"><button class="btn" data-act="rule-add">Add allow rule</button></div></div></div>`;
      case "appearance":
        return `<h1>Appearance</h1><p class="lead">The window frame follows your OS. On Linux you can switch to the system title bar.</p>
          <div class="set-group"><div class="set-list">
            ${row("Theme", "", `<div class="seg-in"><button class="${S.theme === "dark" ? "on" : ""}" data-act="theme" data-v="dark">Dark</button><button class="${S.theme === "light" ? "on" : ""}" data-act="theme" data-v="light">Light</button><button data-act="theme" data-v="${S.theme}">System</button></div>`)}
            ${row("Window frame", "Integrated puts tabs and actions into the title bar. System uses your desktop’s decorations — required on some tiling WMs.", `<div class="seg-in"><button class="${S.frame === "csd" ? "on" : ""}" data-act="frame" data-v="csd">Integrated</button><button class="${S.frame === "system" ? "on" : ""}" data-act="frame" data-v="system">System</button></div>`)}
            ${row("Default diff view", "", `<div class="seg-in"><button class="${S.rvView === "split" ? "on" : ""}" data-act="rv-view" data-v="split">Split</button><button class="${S.rvView === "unified" ? "on" : ""}" data-act="rv-view" data-v="unified">Unified</button></div>`)}
            ${row("Wrap long lines", "", tog("wrap", S.wrap))}
            ${row("Code font size", "", sel("12 px"))}
          </div></div>`;
      case "keyboard":
        return `<h1>Keyboard</h1><p class="lead">Shortcuts adapt to your platform. Showing ${isMac() ? "macOS" : "Windows / Linux"} bindings.</p>
          <div class="set-group"><div class="set-list"><table class="rules"><tbody>
          ${[["Command palette", ["mod", "K"]], ["New thread", ["mod", "N"]], ["Toggle sidebar", ["mod", "B"]], ["Toggle changes panel", ["mod", "D"]], ["Full review", ["shift", "mod", "D"]], ["Open project", ["mod", "O"]], ["Send message", ["enter"]], ["Interrupt agent", ["esc"]], ["Commit", ["mod", "enter"]], ["Next / previous file", ["j"], ["k"]], ["Mark file viewed", ["v"]], ["Stage file", ["s"]], ["Filter files", ["/"]], ["Settings", ["mod", ","]]].map(([n, a, b]) => `<tr><td>${n}</td><td style="text-align:right">${KB(...a)}${b ? " " + KB(...b) : ""}</td></tr>`).join("")}
          </tbody></table></div></div>`;
      case "context":
        return `<h1>Instructions &amp; MCP</h1><p class="lead">Files and tools every agent in this project sees.</p>
          <div class="set-group"><h2>Instruction files</h2><div class="set-list">
            ${row('<span class="mono">CLAUDE.md</span>', "Project root · 1.2k tokens · pinned", tog("pin", true))}
            ${row('<span class="mono">AGENTS.md</span>', "Not found · create to share rules with Codex", `<button class="btn sm">Create</button>`)}
          </div></div>
          <div class="set-group"><h2>MCP servers</h2><div class="set-list">
            ${row(`${ic("server", "s14")} kurlo`, "stdio · 13 tools · requests, environments, history", '<span class="chip green">connected</span>')}
            ${row(`${ic("server", "s14")} playwright`, "stdio · 21 tools", '<span class="chip">disabled</span>')}
          </div><button class="btn ghost" style="margin-top:10px">${ic("plus", "s14")}Add server</button></div>`;
      case "git":
        return `<h1>Git &amp; review</h1><p class="lead">Everything here runs locally and offline.</p>
          <div class="set-group"><div class="set-list">
            ${row("Author", "From git config in this repository.", '<span class="mono muted">Hunklo &lt;releases@hunklo.dev&gt;</span>')}
            ${row("Push after commit", "Default for the commit button.", tog("pushAfter", S.pushAfter))}
            ${row("Draft commit messages with", "Uses the staged diff only.", sel("Haiku 5.5"))}
            ${row("Mark file viewed collapses it", "", tog("x", true))}
            ${row("Fetch in background", "Keeps ahead / behind counters fresh.", sel("Every 5 min"))}
          </div></div>`;
      default:
        return `<h1>General</h1><p class="lead">Basics.</p><div class="set-group"><div class="set-list">
            ${row("Open files in", "", sel("GoLand"))}
            ${row("Notify when an agent needs approval", "System notification and a dock badge.", tog("notify", true))}
            ${row("Notify when a run finishes", "Only when Hunklo is in the background.", tog("notify2", true))}
            ${row("Worktrees location", '<span class="mono">~/Library/Application Support/Hunklo/worktrees</span>', `<button class="btn sm">Change…</button>`)}
          </div></div>`;
    }
  }

  function pvRow(p) {
    const open = S.providerOpen === p.id;
    const st = { ready: ['green', "Ready"], key: ['accent', "Key in memory"], offline: ['red', "Not reachable"] }[p.status];
    return `<div class="pv-row"><span class="pv-mono lg" style="background:${p.tint}">${p.mono}</span><div class="grow"><div class="nm">${esc(p.name)}<span class="chip ${st[0]}">${st[1]}</span><span class="chip">${p.kind}</span></div><div class="dt">${esc(p.detail)}</div></div>
      <span class="faint" style="font-size:12px">${esc(p.plan)}</span>
      ${p.status === "offline" ? `<button class="btn sm" data-act="toast" data-msg="Still not reachable at 127.0.0.1:11434">Retry</button>` : p.kind === "CLI" ? `<button class="btn sm ghost" data-act="toast" data-msg="Opened Terminal: ${p.id === "claude" ? "claude /login" : "codex login"}">Sign in…</button>` : `<button class="btn sm ghost" data-act="toast" data-msg="Connection OK · 212 ms">Test</button>`}
      <button class="ib sm" data-act="pv-open" data-id="${p.id}" aria-label="Details">${ic(open ? "chevUp" : "chevDown", "s14")}</button></div>
      ${open ? `<div class="pv-detail">${p.kind === "API" ? `<div class="field"><label>API key</label><input class="text-input mono" type="password" value="sk-or-v1-0000000000000000" style="width:100%"></div>` : `<div class="field"><label>Binary</label><input class="text-input mono" value="${esc(p.detail.split(" · ")[0])}" style="width:100%"></div>`}
        <table class="model-table"><tbody>${p.models.map((m) => `<tr><td>${esc(m.name)}${m.tag ? ` <span class="chip">default</span>` : ""}</td><td class="muted">${m.ctx} context</td><td class="muted">${m.efforts > 1 ? `${m.efforts} effort levels` : "no effort control"}</td><td class="muted num">${esc(m.price)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
  }

  function welcomeCols() {
    return [{
      cls: "col-main",
      tb: `${S.threads.length ? tbtn("arrowLeft", "back", "Back", "esc") : ""}<div class="tb-spacer"></div>`,
      body: `<div class="welcome scroll"><div class="welcome-inner">
        <div style="display:flex;gap:14px;align-items:center">${MARK.replace('class="app-mark"', 'class="app-mark" style="width:44px;height:44px"')}<div><h1>Open a project</h1><p class="lead" style="margin:2px 0 0">Review diffs, stage hunks and run coding agents — all locally.</p></div></div>
        <button class="drop" data-act="toast" data-msg="Folder picker opened">${ic("folder", "s18")}<span class="grow"><b style="color:var(--fg)">Choose a folder…</b><br><span style="font-size:12px">or drop it here. Hunklo finds the Git root, or offers <span class="inline-code">git init</span>.</span></span>${KB("mod", "O")}</button>
        <div><div class="pop-title" style="padding-left:10px">Recent</div><div class="recent">${D.projects.map((p) => `<button class="recent-row" data-act="open-project" data-id="${p.id}">${ic("folder")}<div class="grow"><div>${esc(p.name)}</div><div class="p">${esc(p.path)}</div></div><span class="chip">${ic("branch", "s12")}${esc(p.branch)}</span>${p.dirty ? `<span class="chip amber">${p.dirty} changed</span>` : ""}</button>`).join("")}</div></div>
        <div><div class="pop-title" style="padding-left:2px;margin-bottom:6px">Agents</div><div class="ready-grid">${D.providers.map((p) => `<div class="ready"><span class="pv-mono" style="background:${p.tint}">${p.mono}</span><div class="grow"><div>${esc(p.name)}</div><div class="s">${p.status === "offline" ? "Not running" : p.status === "key" ? "Key needed" : "Ready"}</div></div><span class="dot ${p.status === "offline" ? "error" : p.status === "key" ? "idle" : "done"}"></span></div>`).join("")}</div></div>
      </div></div>`
    }];
  }

  function specCols() {
    const zone = (cls, w, label) => `<div class="zone ${cls}" style="${w ? `flex:0 0 ${w}px` : ""}">${label}</div>`;
    const demos = [
      ["macOS", "Hidden inset title bar · 46 px · native menu bar", `${zone("cap", 76, "lights 76")}${zone("ctl", 28, "")}${zone("drag", 0, "drag")}${zone("ctl", 28, "")}`, `${zone("ctl", 230, "project / thread · branch")}${zone("drag", 0, "drag")}${zone("ctl", 210, "status · search · editor · diff")}`, `${zone("ctl", 150, "tabs")}${zone("drag", 0, "")}${zone("ctl", 56, "")}`, 46],
      ["Windows 11", "Frameless · 40 px · caption buttons 46×40 · in-window app menu", `${zone("ctl", 96, "≡ Hunklo")}${zone("drag", 0, "drag")}${zone("ctl", 56, "")}`, `${zone("ctl", 230, "project / thread · branch")}${zone("drag", 0, "drag")}${zone("ctl", 210, "status · search · editor · diff")}`, `${zone("ctl", 150, "tabs")}${zone("drag", 0, "")}${zone("ctl", 56, "")}${zone("cap", 138, "— ▢ ✕ 138")}`, 40],
      ["GNOME", "libadwaita header bar · 46 px · close only by default", `${zone("ctl", 96, "≡ Hunklo")}${zone("drag", 0, "drag")}${zone("ctl", 56, "")}`, `${zone("ctl", 230, "project / thread · branch")}${zone("drag", 0, "drag")}${zone("ctl", 210, "status · search · editor · diff")}`, `${zone("ctl", 150, "tabs")}${zone("drag", 0, "")}${zone("ctl", 56, "")}${zone("cap", 46, "✕ 46")}`, 46],
      ["KDE Plasma", "Breeze · 38 px · prefers server-side decorations", `${zone("ctl", 96, "≡ Hunklo")}${zone("drag", 0, "drag")}${zone("ctl", 56, "")}`, `${zone("ctl", 230, "project / thread · branch")}${zone("drag", 0, "drag")}${zone("ctl", 210, "status · search · editor · diff")}`, `${zone("ctl", 150, "tabs")}${zone("drag", 0, "")}${zone("ctl", 56, "")}${zone("cap", 100, "⌄ ⌃ ✕ 100")}`, 38]
    ];
    const demo = ([n, d, a, b, c, hgt]) => `<div class="os-demo"><div class="os-demo-head"><b>${n}</b><span>${d}</span></div><div class="mini-win"><div class="mini-tb" style="height:${hgt}px"><div style="display:flex;flex:0 0 268px;background:var(--bg-sidebar)">${a}</div><div style="display:flex;flex:1;border-left:1px solid var(--line)">${b}</div><div style="display:flex;flex:0 0 330px;border-left:1px solid var(--line)">${c}</div></div></div></div>`;
    const sw = (name, v) => `<div class="sw"><i style="background:var(${v})"></i><div>${name}<span>${v}</span></div></div>`;
    return [{
      cls: "col-main",
      tb: `${tbtn("arrowLeft", "back", "Back", "esc")}<span style="font-weight:600">Spec</span><div class="tb-spacer"></div>`,
      body: `<div class="spec scroll"><div class="spec-inner">
        <h1>Window chrome</h1>
        <p class="lead">There is no single title bar. Every column — sidebar, thread, changes — owns the top ${"<span class='inline-code'>--tb-h</span>"} of its own height, and the window controls sit on top of whichever column is first or last. That keeps the sidebar flush under the traffic lights on macOS, and the caption buttons above the changes panel on Windows and Linux. Switch OS in the bar above to see it live; turn on <b>Drag regions</b> to see what moves the window.</p>
        <h2>Zones per platform</h2>
        ${demos.map(demo).join("")}
        <div style="display:flex;gap:16px;font-size:12px;color:var(--fg-2);margin:4px 0 0"><span><i style="display:inline-block;width:12px;height:10px;background:var(--red-soft);outline:1px dashed var(--red);margin-right:6px"></i>window controls</span><span><i style="display:inline-block;width:12px;height:10px;background:var(--accent-soft);outline:1px dashed var(--accent);margin-right:6px"></i>no-drag controls</span><span><i style="display:inline-block;width:12px;height:10px;background-image:repeating-linear-gradient(135deg, rgba(232,173,79,.3) 0 3px, transparent 3px 6px);margin-right:6px"></i>drag area</span></div>
        <h2>Rules</h2>
        <table class="spec-table"><thead><tr><th style="width:220px">Rule</th><th>Detail</th></tr></thead><tbody>
          <tr><td>Reserve, don’t overlap</td><td><span class="inline-code">--reserve-l</span> / <span class="inline-code">--reserve-r</span> are added to the first / last visible column header only. macOS 76 px left (0 in full screen). Windows 138 px right. GNOME 46 or 104 px on the side set by <span class="inline-code">gtk-decoration-layout</span>. KDE 100 px right, or 0 with server-side decorations.</td></tr>
          <tr><td>Everything empty drags</td><td>The whole header strip is <span class="inline-code">--wails-draggable: drag</span>; every button, input and chip is <span class="inline-code">no-drag</span>. Double-click on empty header space maximizes (zooms on macOS).</td></tr>
          <tr><td>App menu</td><td>macOS uses the native menu bar. Windows and Linux get it from the logo button in the sidebar header — or from the compact logo when the sidebar is hidden.</td></tr>
          <tr><td>Sidebar toggle stays put</td><td>On macOS it sits right after the traffic lights whether the sidebar is open or not, so the hand never hunts for it. Elsewhere it lives next to the logo.</td></tr>
          <tr><td>Collapse order</td><td>As the thread column narrows: search field → icon (900 px), branch chip hides (900), project crumb and run pill hide (680), editor button hides (520). Title and the changes toggle never hide.</td></tr>
          <tr><td>Snap Layouts</td><td>On Windows 11 the maximize button must answer the native hit-test as <span class="inline-code">HTMAXBUTTON</span> so the snap flyout appears on hover.</td></tr>
          <tr><td>Shortcuts</td><td>Rendered per platform: <span class="inline-code">⌘K</span> on macOS, <span class="inline-code">Ctrl+K</span> elsewhere. Never hard-code the glyphs.</td></tr>
          <tr><td>Inactive window</td><td>Traffic lights go grey; nothing else in the header changes.</td></tr>
        </tbody></table>
        <h2>Tokens</h2>
        <div class="swatches">${[["Sidebar", "--bg-sidebar"], ["Canvas", "--bg-canvas"], ["Raised", "--bg-raised"], ["Overlay", "--bg-overlay"], ["Text", "--fg"], ["Text 2", "--fg-2"], ["Text 3", "--fg-3"], ["Accent", "--accent"], ["Added", "--green"], ["Removed", "--red"], ["Attention", "--amber"], ["Worktree", "--violet"], ["Diff add", "--diff-add-strong"], ["Diff del", "--diff-del-strong"], ["Effort low", "--effort-1"], ["Effort max", "--effort-4"]].map(([a, b]) => sw(a, b)).join("")}</div>
        <h2>Components</h2>
        <div class="kit-row"><div class="cap">Buttons</div><button class="btn primary">Commit ${K("mod", "enter")}</button><button class="btn accent">Accent</button><button class="btn">Default</button><button class="btn outline">Outline</button><button class="btn ghost">Ghost</button><button class="btn danger">Deny</button><button class="btn sm">Small</button></div>
        <div class="kit-row"><div class="cap">Composer pills</div><button class="pill"><span class="pv-mono" style="background:#d97757">CC</span>Opus 5.5${ic("chevDown", "s12 chev")}</button>${[0, 1, 2, 3, 4].map((e) => `<button class="pill">${effortBars(e)}${EFFORT[e].n}</button>`).join("")}<button class="pill warn">${ic("gauge", "s14")}30 turns · $2.50</button><button class="pill danger">${ic("zap", "s14")}Full access</button></div>
        <div class="kit-row"><div class="cap">Status</div><span class="chip"><span class="dot running"></span>Running</span><span class="chip"><span class="dot approval"></span>Needs approval</span><span class="chip"><span class="dot done"></span>Done</span><span class="chip"><span class="dot error"></span>Paused</span><span class="chip"><span class="dot idle"></span>Draft</span><span class="status-letter M">M</span><span class="status-letter A">A</span><span class="status-letter D">D</span><span class="status-letter R">R</span><span class="chip violet">${ic("layers", "s12")}hunklo/task-limits</span></div>
        <div class="kit-row"><div class="cap">Inputs</div><span class="toggle on"></span><span class="toggle"></span><div class="seg-in"><button class="on">Split</button><button>Unified</button></div><input class="text-input" placeholder="Text input"><span class="kbd box">${esc(kb("mod", "K"))}</span><span class="kbd box">${esc(kb("shift", "mod", "D"))}</span></div>
      </div></div>`
    }];
  }

  function columns() {
    if (S.screen === "review") return reviewCols();
    if (S.screen === "settings") return settingsCols();
    if (S.screen === "welcome") return welcomeCols();
    if (S.screen === "spec") return specCols();
    const cols = [];
    if (S.sidebar) cols.push({ cls: "col-side", resizer: "side", tb: sideTb(), body: sideBody() });
    cols.push({ cls: "col-main", tb: mainTbWorkspace(), body: threadBody() });
    if (S.dock) {
      const ww = $("#win").getBoundingClientRect().width || 1400;
      const overlay = ww - (S.sidebar ? S.sideW : 0) - S.dockW < 440;
      cols.push({ cls: "col-dock" + (overlay ? " overlay" : ""), resizer: "dock", tb: dockTb(overlay), body: dockBody() });
    }
    return cols;
  }

  function popover() {
    const P = S.popover;
    if (!P) return "";
    const t = thread();
    const pos = Object.entries(P.pos).map(([k, v]) => `${k}:${v}px`).join(";");
    const wrap = (cls, inner) => `<div class="pop ${cls}" style="${pos}">${inner}</div>`;
    const id = P.id.split(":")[0];
    switch (id) {
      case "model": {
        const q = (P.q || "").toLowerCase();
        const body = D.providers.map((p) => {
          const ms = p.models.filter((m) => !q || (p.name + " " + m.name).toLowerCase().includes(q));
          if (!ms.length) return "";
          return `<div class="pv-group"><span class="pv-mono" style="background:${p.tint}">${p.mono}</span><span class="grow">${esc(p.name)}</span><span class="st">${p.status === "offline" ? "not running" : esc(p.plan)}</span></div>` + ms.map((m) => `<button class="opt ${t.model === m.id ? "on" : ""}" data-act="pick-model" data-provider="${p.id}" data-model="${m.id}" ${p.status === "offline" ? "disabled" : ""}><span class="grow">${esc(m.name)}<span class="sub">${m.ctx} context · ${m.efforts > 1 ? m.efforts + " effort levels" : "no effort control"} · ${esc(m.price)}</span></span>${t.model === m.id ? ic("check", "s14 tick") : ""}</button>`).join("");
        }).join("");
        const handoff = (S.timelines[t.id] || []).length ? `<div class="pop-sep"></div><div class="faint" style="font-size:11.5px;padding:4px 8px 6px;line-height:1.4">Switching provider mid-thread hands off recent messages, the current diff and pinned instructions.</div>` : "";
        return wrap("model-pop", `<label class="pop-search">${ic("search", "s14")}<input id="popSearch" placeholder="Search models" value="${esc(P.q || "")}"></label>${body}${handoff}`);
      }
      case "effort": {
        const max = modelOf(t).efforts;
        return wrap("", `<div class="pop-title">Reasoning effort · ${esc(modelOf(t).name)}</div>` + EFFORT.map((e, i) => `<button class="opt ${t.effort === i ? "on" : ""}" data-act="pick-effort" data-v="${i}" ${i >= max ? "disabled" : ""} style="width:290px">${effortBars(i)}<span class="grow">${e.n}<span class="sub">${e.d}</span></span>${K(String(i + 1))}</button>`).join(""));
      }
      case "mode":
      case "hmode": {
        const cur = id === "hmode" ? S.harness.mode : t.mode;
        return wrap("", `<div class="pop-title">Approval mode</div>` + Object.entries(MODES).map(([k, m]) => `<button class="opt ${cur === k ? "on" : ""}" data-act="${id === "hmode" ? "h-set" : "pick-mode"}" data-k="mode" data-v="${k}" style="width:300px">${ic(m.icon, "s14")}<span class="grow">${m.n}<span class="sub">${m.d}</span></span>${cur === k ? ic("check", "s14 tick") : ""}</button>`).join("") + `<div class="pop-sep"></div><button class="opt" data-act="settings" data-tab="permissions">${ic("shield", "s14")}<span class="grow">Edit allow / deny rules…</span></button>`);
      }
      case "worktree":
        return wrap("", `<div class="pop-title">Where the agent works</div>
          <button class="opt ${t.worktree ? "on" : ""}" data-act="pick-wt" data-v="1" style="width:300px">${ic("layers", "s14")}<span class="grow">New worktree<span class="sub">Isolated branch <span class="mono">hunklo/task-…</span> from main. Safe for parallel threads.</span></span></button>
          <button class="opt ${!t.worktree ? "on" : ""}" data-act="pick-wt" data-v="0">${ic("folder", "s14")}<span class="grow">Local checkout<span class="sub">Edits your working tree on ${esc(project(t).branch)} directly.</span></span></button>`);
      case "limits": {
        const L = limitsOf(t);
        const sl = (k, label, min, max, step, val, used, fmt) => `<div class="slider-row"><div class="lab"><span>${label}</span><b data-lv="${k}">${fmt(val)}</b></div><input type="range" data-limit="${k}" min="${min}" max="${max}" step="${step}" value="${val}" style="--p:${((val - min) / (max - min)) * 100}%"><div class="used">${used}</div></div>`;
        return wrap("", `<div style="width:300px"><div class="pop-title">Limits for this thread</div>
          ${sl("turns", "Turns", 5, 100, 5, L.turns, `${t.turn} used`, (v) => v)}
          ${sl("minutes", "Time", 5, 120, 5, L.minutes, `${fmtTime(t.elapsed)} elapsed`, (v) => v + " min")}
          ${sl("budget", "Budget", 0.5, 20, 0.5, L.budget, `$${t.spend.toFixed(2)} spent${t.provider === "claude" || t.provider === "codex" ? " · estimated for subscriptions" : ""}`, (v) => "$" + (+v).toFixed(2))}
          <div class="pop-sep"></div><div class="opt" style="cursor:default"><span class="grow">Pause when a limit is hit<span class="sub">Otherwise the run stops.</span></span>${tog("onLimitPause", S.harness.onLimit === "pause")}</div></div>`);
      }
      case "context": {
        const used = S.ctx[t.id] || 0;
        const m = modelOf(t);
        const total = parseInt(m.ctx) * (m.ctx.endsWith("M") ? 1000 : 1);
        const parts = [["System & tools", 18, "var(--fg-3)"], ["Instructions", 4, "var(--violet)"], ["Files read", Math.round(used * 0.46), "var(--accent)"], ["Conversation", Math.round(used * 0.48) - 22, "var(--cyan)"]];
        return wrap("ctx-pop", `<div style="display:flex;justify-content:space-between;font-size:12.5px"><b style="font-weight:600">Context window</b><span class="num muted">${used}k / ${m.ctx}</span></div>
          <div class="ctx-stack">${parts.map(([, v, c]) => `<i style="flex:${v};background:${c}"></i>`).join("")}<i style="flex:${total - used};background:transparent"></i></div>
          <div class="ctx-legend">${parts.map(([n, v, c]) => `<i style="background:${c}"></i><span>${n}</span><span>${v}k</span>`).join("")}</div>
          <div class="pop-sep"></div><div style="display:flex;gap:6px;align-items:center"><span class="faint" style="font-size:11.5px;flex:1">Auto-compacts at ${S.harness.compact}%</span><button class="btn sm" data-act="compact">Compact now</button></div>`);
      }
      case "attach":
        return wrap("", `<button class="opt" data-act="attach" data-v="file">${ic("file", "s14")}<span class="grow">File or folder…</span>${K("@")}</button>
          <button class="opt" data-act="attach" data-v="diff">${ic("diff", "s14")}<span class="grow">Current diff</span><span class="right">${threadFiles().length} files</span></button>
          <button class="opt" data-act="attach" data-v="comments">${ic("message", "s14")}<span class="grow">Review comments</span><span class="right">${S.comments.filter((c) => !c.resolved).length}</span></button>
          <button class="opt" data-act="attach" data-v="image">${ic("paperclip", "s14")}<span class="grow">Image or screenshot</span></button>`);
      case "project":
        return wrap("", `<div class="pop-title">Projects</div>${D.projects.map((p) => `<button class="opt ${project().id === p.id ? "on" : ""}" data-act="open-project" data-id="${p.id}" style="width:280px">${ic("folder", "s14")}<span class="grow">${esc(p.name)}<span class="sub mono">${esc(p.path)}</span></span></button>`).join("")}<div class="pop-sep"></div><button class="opt" data-act="welcome">${ic("plus", "s14")}<span class="grow">Open project…</span>${K("mod", "O")}</button>`);
      case "branch":
        return wrap("", `<div class="pop-title">${t.worktree ? "Worktree" : "Branch"} · <span class="mono">${esc(t.worktree || project().branch)}</span></div>
          <div style="padding:0 8px 8px;font-size:12px;color:var(--fg-2);display:flex;gap:10px" class="num"><span>${ic("arrowUp", "s12")} ${S.ahead} ahead</span><span>${S.behind} behind main</span></div>
          <button class="opt" data-act="open-review" style="width:270px">${ic("diff", "s14")}<span class="grow">Review &amp; commit</span>${K("shift", "mod", "D")}</button>
          <button class="opt" data-act="toast" data-msg="Opened in Finder">${ic("folder", "s14")}<span class="grow">Reveal in ${isMac() ? "Finder" : "file manager"}</span></button>
          <button class="opt" data-act="toast" data-msg="Opened terminal in worktree">${ic("terminal", "s14")}<span class="grow">Open terminal here</span></button>
          ${t.worktree ? `<div class="pop-sep"></div><button class="opt" data-act="toast" data-msg="Merged ${esc(t.worktree)} into main (fast-forward)">${ic("branch", "s14")}<span class="grow">Merge into main</span></button><button class="opt" data-act="confirm-remove-wt" style="color:var(--red)">${ic("trash", "s14")}<span class="grow">Remove worktree…</span></button>` : ""}`);
      case "openin":
        return wrap("", `${["GoLand", "VS Code", "Zed", "Cursor"].map((e, i) => `<button class="opt" data-act="toast" data-msg="Opened in ${e}" style="width:220px">${ic("code", "s14")}<span class="grow">${e}</span>${i === 0 ? '<span class="right">default</span>' : ""}</button>`).join("")}<div class="pop-sep"></div><button class="opt" data-act="toast" data-msg="Opened terminal">${ic("terminal", "s14")}<span class="grow">Terminal</span></button><button class="opt" data-act="toast" data-msg="Revealed">${ic("folder", "s14")}<span class="grow">${isMac() ? "Finder" : "File manager"}</span></button>`);
      case "scope":
        return wrap("", `<div class="pop-title">Show changes from</div>${Object.entries(SCOPES).map(([k, v]) => `<button class="opt ${S.dockScope === k ? "on" : ""}" data-act="pick-scope" data-v="${k}" style="width:240px"><span class="grow">${v}<span class="sub">${{ thread: "Everything this thread changed", turn: "Only the latest agent turn", uncommitted: "Worktree vs its HEAD", base: "Merge-base with main" }[k]}</span></span></button>`).join("")}`);
      case "rvscope":
        return wrap("", `${[["thread", "Thread worktree", "layers"], ["working", "Working tree", "folder"], ["staged", "Staged only", "check"], ["base", "Branch vs main", "branch"], ["commit", "Commit a41c9e2", "commit"]].map(([k, n, i]) => `<button class="opt ${S.rvScope === k ? "on" : ""}" data-act="pick-rvscope" data-v="${k}" style="width:250px">${ic(i, "s14")}<span class="grow">${n}</span></button>`).join("")}<div class="pop-sep"></div><button class="opt">${ic("search", "s14")}<span class="grow">Compare revisions…</span></button>`);
      case "diffmore":
        return wrap("", `<button class="opt" data-act="toggle-wrap" style="width:230px">${ic("wrap", "s14")}<span class="grow">Wrap long lines</span>${S.wrap ? ic("check", "s14 tick") : ""}</button><button class="opt" data-act="toast" data-msg="Whitespace changes hidden">${ic("eye", "s14")}<span class="grow">Hide whitespace</span></button><button class="opt" data-act="collapse-all">${ic("chevUp", "s14")}<span class="grow">Collapse all files</span></button>`);
      case "filemore": {
        const fi = +P.id.split(":")[1];
        return wrap("", `<button class="opt" data-act="toast" data-msg="Opened ${esc(files[fi].path.split("/").pop())} in GoLand" style="width:220px">${ic("code", "s14")}<span class="grow">Open in editor</span></button><button class="opt" data-act="toast" data-msg="Path copied">${ic("copy", "s14")}<span class="grow">Copy path</span></button><button class="opt" data-act="attach-file" data-f="${fi}">${ic("message", "s14")}<span class="grow">Ask agent about this file</span></button><div class="pop-sep"></div><button class="opt" data-act="discard-file" data-f="${fi}" style="color:var(--red)">${ic("undo", "s14")}<span class="grow">Discard all changes</span></button>`);
      }
      case "commitmore":
        return wrap("", `<button class="opt" data-act="commit-mode" data-v="push" style="width:240px"><span class="grow">Commit &amp; push</span>${S.pushAfter ? ic("check", "s14 tick") : ""}</button><button class="opt" data-act="commit-mode" data-v="local"><span class="grow">Commit only</span>${!S.pushAfter ? ic("check", "s14 tick") : ""}</button><div class="pop-sep"></div><button class="opt" disabled><span class="grow">Commit &amp; open pull request<span class="sub">Coming with GitHub integration</span></span></button>`);
      case "appmenu":
        return wrap("", `<button class="opt" data-act="new-thread" style="width:250px">${ic("compose", "s14")}<span class="grow">New thread</span>${K("mod", "N")}</button><button class="opt" data-act="welcome">${ic("folder", "s14")}<span class="grow">Open project…</span>${K("mod", "O")}</button><div class="pop-sep"></div><button class="opt" data-act="open-review">${ic("diff", "s14")}<span class="grow">Review changes</span>${K("shift", "mod", "D")}</button><button class="opt" data-act="toggle-sidebar">${ic("panelLeft", "s14")}<span class="grow">Toggle sidebar</span>${K("mod", "B")}</button><button class="opt" data-act="theme" data-v="${S.theme === "dark" ? "light" : "dark"}">${ic(S.theme === "dark" ? "sun" : "moon", "s14")}<span class="grow">${S.theme === "dark" ? "Light" : "Dark"} theme</span></button><div class="pop-sep"></div><button class="opt" data-act="settings">${ic("settings", "s14")}<span class="grow">Settings</span>${K("mod", ",")}</button><button class="opt" data-act="settings" data-tab="keyboard">${ic("keyboard", "s14")}<span class="grow">Keyboard shortcuts</span></button><div class="pop-sep"></div><button class="opt" data-act="win-close"><span class="grow">Quit Hunklo</span>${K("mod", "Q")}</button>`);
      case "thread": {
        const tid = P.id.split(":")[1];
        return wrap("", `<button class="opt" data-act="rename" style="width:200px">${ic("pencil", "s14")}<span class="grow">Rename</span></button><button class="opt" data-act="toast" data-msg="Thread forked">${ic("fork", "s14")}<span class="grow">Fork from here</span></button><button class="opt" data-act="toast" data-msg="Pinned">${ic("pin", "s14")}<span class="grow">Pin</span></button><div class="pop-sep"></div><button class="opt" data-act="archive" data-id="${tid}">${ic("archive", "s14")}<span class="grow">Archive</span></button>`);
      }
      default:
        return "";
    }
  }

  const COMMANDS = () => {
    const t = thread();
    const list = [
      { g: "Actions", i: "compose", t: "New thread", k: ["mod", "N"], run: () => act("new-thread") },
      { g: "Actions", i: "panelRight", t: "Toggle changes panel", k: ["mod", "D"], run: () => act("toggle-dock") },
      { g: "Actions", i: "diff", t: "Review all changes", k: ["shift", "mod", "D"], run: () => act("open-review") },
      { g: "Actions", i: "commit", t: "Commit staged changes…", run: () => { act("open-review"); setTimeout(() => $("#commitMsg")?.focus(), 30); } },
      { g: "Actions", i: "folder", t: "Open project…", k: ["mod", "O"], run: () => act("welcome") },
      { g: "Actions", i: S.theme === "dark" ? "sun" : "moon", t: `Switch to ${S.theme === "dark" ? "light" : "dark"} theme`, run: () => setTheme(S.theme === "dark" ? "light" : "dark") },
      { g: "Actions", i: "settings", t: "Settings", k: ["mod", ","], run: () => act("settings") },
      { g: "Actions", i: "plug", t: "Providers", run: () => go("settings", "providers") },
      { g: "Actions", i: "shield", t: "Permissions & allow rules", run: () => go("settings", "permissions") }
    ];
    S.threads.forEach((x) => list.push({ g: "Threads", dot: x.status, t: x.title, sub: project(x).name, run: () => openThread(x.id) }));
    D.providers.forEach((p) => p.status !== "offline" && p.models.forEach((m) => list.push({ g: "Model", mono: p, t: `Use ${m.name}`, sub: p.name, run: () => { t.provider = p.id; t.model = m.id; toast(`${t.title}: ${m.name}`); } })));
    EFFORT.forEach((e, i) => list.push({ g: "Effort", bars: i, t: `Effort: ${e.n}`, run: () => { t.effort = i; } }));
    return list;
  };

  function paletteHtml() {
    if (!S.palette) return "";
    const q = S.palette.q.toLowerCase().split(/\s+/).filter(Boolean);
    const items = COMMANDS().filter((c) => q.every((w) => (c.t + " " + c.g + " " + (c.sub || "")).toLowerCase().includes(w)));
    S.palette.items = items;
    const idx = Math.min(S.palette.i, Math.max(0, items.length - 1));
    S.palette.i = idx;
    let g = "";
    let h = "";
    items.slice(0, 40).forEach((c, i) => {
      if (c.g !== g) {
        g = c.g;
        h += `<div class="pop-title">${g}</div>`;
      }
      const lead = c.dot ? `<span class="dot ${c.dot}" style="margin:0 4px"></span>` : c.mono ? `<span class="pv-mono" style="background:${c.mono.tint}">${c.mono.mono}</span>` : c.bars != null ? effortBars(c.bars) : ic(c.i, "s14");
      h += `<button class="opt ${i === idx ? "kb" : ""}" data-act="pal-run" data-i="${i}">${lead}<span class="grow">${esc(c.t)}${c.sub ? ` <span class="faint">· ${esc(c.sub)}</span>` : ""}</span>${c.k ? K(...c.k) : ""}</button>`;
    });
    return `<div class="scrim" data-act="pal-close"><div class="palette" data-stop="1"><div class="palette-input">${ic("search", "s18")}<input id="palInput" placeholder="Search threads, actions, models…" value="${esc(S.palette.q)}" autocomplete="off"></div><div class="palette-list scroll">${h || `<div class="faint" style="padding:18px;text-align:center">No results</div>`}</div><div class="palette-foot"><span>${K("up")} ${K("down")} navigate</span><span>${K("enter")} run</span><span>${K("esc")} close</span></div></div></div>`;
  }

  function modalHtml() {
    if (!S.modal) return "";
    if (S.modal.id === "remove-wt") {
      const t = thread();
      return `<div class="scrim" data-act="modal-close"><div class="modal" data-stop="1"><div class="modal-head">${ic("alert", "s18")}<h2>Remove worktree ${esc(t.worktree)}?</h2></div>
        <div class="modal-body" style="font-size:13px;line-height:1.55;color:var(--fg-2)">The folder and its branch are deleted. ${threadStats(t).a + threadStats(t).d} changed lines that were never committed will be lost. The thread stays in history as read-only.</div>
        <div class="modal-foot"><button class="btn ghost" data-act="modal-close">Cancel</button><button class="btn danger" data-act="remove-wt">Remove worktree</button></div></div></div>`;
    }
    return "";
  }

  function toastsHtml() {
    return `<div class="toasts">${S.toasts.map((t) => `<div class="toast">${ic(t.icon || "check", "s14")}<span>${esc(t.text)}</span>${t.action ? `<button class="btn sm" data-act="toast-act" data-id="${t.id}">${esc(t.actionLabel)}</button>` : ""}</div>`).join("")}</div>`;
  }

  function snapshot() {
    const keep = {};
    document.querySelectorAll("#win .scroll[id]").forEach((el) => (keep[el.id] = el.scrollTop));
    const a = document.activeElement;
    const focus = a && a.id && $("#win").contains(a) ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;
    return { keep, focus };
  }

  function restore({ keep, focus }) {
    for (const [id, top] of Object.entries(keep)) {
      const el = document.getElementById(id);
      if (el) el.scrollTop = top;
    }
    if (focus) {
      const el = document.getElementById(focus.id);
      if (el) {
        el.focus({ preventScroll: true });
        if (el.setSelectionRange && focus.s != null) {
          try {
            el.setSelectionRange(focus.s, focus.e);
          } catch {}
        }
      }
    }
    autosize();
  }

  function autosize() {
    const ta = $("#composer");
    if (ta) {
      ta.style.height = "auto";
      ta.style.height = Math.min(220, ta.scrollHeight) + "px";
    }
  }

  function render() {
    const keep = snapshot();
    const win = $("#win");
    win.dataset.os = S.os;
    win.dataset.theme = S.theme;
    win.dataset.mode = S.mode;
    win.dataset.frame = (S.os === "gnome" || S.os === "kde") && S.frame === "system" ? "system" : "csd";
    win.dataset.gnomeSide = S.gnome === "left-all" ? "left" : "right";
    win.dataset.gnomeButtons = S.gnome === "right-close" ? "close" : "full";
    win.classList.toggle("show-drag", S.drag);
    win.classList.toggle("blurred", S.blurred);
    win.style.setProperty("--sidebar-w", S.sideW + "px");
    win.style.setProperty("--dock-w", S.dockW + "px");
    win.style.setProperty("--win-w", S.width ? S.width + "px" : "100%");
    $("#stageArea").classList.toggle("max", S.mode !== "normal");
    document.body.dataset.pageTheme = S.theme;
    const cols = columns();
    const n = cols.length;
    const colsHtml = cols
      .map((c, i) => `<div class="col ${c.cls}" ${c.style ? `style="${c.style}"` : ""}>${c.resizer ? `<div class="resizer" data-resize="${c.resizer}"></div>` : ""}<div class="tb ${i === 0 ? "first" : ""} ${i === n - 1 ? "last" : ""}" data-tb>${c.tb}</div>${c.body}</div>`)
      .join("");
    win.innerHTML = `${sysbar()}${caps()}<div class="cols">${colsHtml}</div>${popover()}${paletteHtml()}${modalHtml()}${toastsHtml()}${S.drag ? `<div class="drag-legend"><span><i style="background-image:repeating-linear-gradient(135deg, rgba(232,173,79,.5) 0 3px, transparent 3px 6px)"></i>drags window</span><span><i style="background:var(--accent-soft);outline:1px dashed var(--accent)"></i>no-drag control</span><span><i style="background:var(--red-soft);outline:1px dashed var(--red)"></i>window controls</span></div>` : ""}`;
    renderStudio();
    restore(keep);
    store.set("os", S.os);
    store.set("theme", S.theme);
    store.set("screen", S.screen);
    store.set("width", S.width);
  }

  function renderStudio() {
    const seg = (key, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(S[key]) === String(v) ? "on" : ""}" data-studio="${key}" data-v="${v}">${l}</button>`).join("")}</div>`;
    const linux = S.os === "gnome" || S.os === "kde";
    $("#studio").innerHTML = `<span class="studio-brand">${MARK}<b>Hunklo</b> design system</span><span class="studio-sep"></span>
      <span class="studio-group">${seg("screen", [["workspace", "Workspace"], ["review", "Review"], ["settings", "Settings"], ["welcome", "Welcome"], ["spec", "Spec"]])}</span><span class="studio-sep"></span>
      <span class="studio-group"><span class="studio-label">OS</span>${seg("os", [["mac", "macOS"], ["win", "Windows"], ["gnome", "GNOME"], ["kde", "KDE"]])}</span>
      ${linux ? `<span class="studio-group">${seg("frame", [["csd", "Integrated"], ["system", "System frame"]])}</span>` : ""}
      ${S.os === "gnome" && S.frame === "csd" ? `<span class="studio-group">${seg("gnome", [["right-close", "✕ right"], ["right-all", "— ▢ ✕ right"], ["left-all", "left"]])}</span>` : ""}
      <span class="studio-group">${seg("theme", [["dark", "Dark"], ["light", "Light"]])}</span>
      <span class="studio-group"><span class="studio-label">Window</span>${seg("mode", [["normal", "Normal"], ["max", "Maximized"], ...(S.os === "mac" ? [["full", "Full screen"]] : [])])}</span>
      <span class="studio-group"><span class="studio-label">Width</span>${seg("width", [[0, "Fill"], [1440, "1440"], [1180, "1180"], [960, "960"]])}</span>
      <label class="studio-check"><input type="checkbox" data-studio-check="drag" ${S.drag ? "checked" : ""}>Drag regions</label>
      <label class="studio-check"><input type="checkbox" data-studio-check="blurred" ${S.blurred ? "checked" : ""}>Inactive</label>`;
  }

  let toastSeq = 0;
  function toast(text, opts = {}) {
    const id = ++toastSeq;
    S.toasts.push({ id, text, ...opts });
    render();
    setTimeout(() => {
      S.toasts = S.toasts.filter((t) => t.id !== id);
      render();
    }, opts.action ? 5000 : 2600);
  }

  function setTheme(v) {
    S.theme = v;
  }

  function go(screen, tab) {
    S.screen = screen;
    if (tab) S.settingsTab = tab;
    S.popover = null;
  }

  function openThread(id) {
    S.active = id;
    S.screen = "workspace";
    const t = thread();
    t.unread = false;
    S.titleEdit = false;
    S.popover = null;
    render();
    scrollTimeline(true);
  }

  function scrollTimeline(force) {
    const tl = $("#tl");
    if (!tl) return;
    if (force || tl.scrollHeight - tl.scrollTop - tl.clientHeight < 160) tl.scrollTop = tl.scrollHeight;
  }

  function newThread(projectId) {
    const p = projectId || thread().project;
    const id = "n" + Date.now();
    const pr = D.projects.find((x) => x.id === p);
    S.threads.unshift({ id, project: p, title: "New thread", status: "idle", provider: "claude", model: "opus-5.5", effort: S.harness.effort, mode: S.harness.mode, worktree: S.harness.worktree ? `${pr.name}/task-${Math.random().toString(36).slice(2, 6)}` : null, add: 0, del: 0, files: 0, when: "now", turn: 0, spend: 0, elapsed: 0 });
    S.timelines[id] = [];
    S.active = id;
    S.screen = "workspace";
    S.popover = null;
    render();
    $("#composer")?.focus();
  }

  async function streamText(tid, text) {
    const it = { k: "assistant", text: "", live: true };
    S.timelines[tid].push(it);
    render();
    scrollTimeline();
    for (let i = 0; i <= text.length; i += 3) {
      if (S.abort[tid]) return false;
      it.text = text.slice(0, i);
      const el = document.getElementById("stream-" + tid);
      if (el) {
        el.innerHTML = md(it.text) + '<span class="caret"></span>';
        scrollTimeline();
      }
      await wait(14);
    }
    it.text = text;
    it.live = false;
    render();
    return true;
  }

  function finish(tid) {
    const t = S.threads.find((x) => x.id === tid);
    t.status = "done";
    t.when = "now";
    const q = S.queue[tid];
    if (q && q.length) {
      const next = q.shift();
      S.timelines[tid].push({ k: "user", text: next.text, attach: next.att.length ? next.att.map((a) => a.label) : undefined });
      runAgent(tid, "message", { text: next.text, feedback: next.att.some((a) => a.kind === "comments") });
      return;
    }
    if (tid !== S.active || S.screen !== "workspace") {
      t.unread = true;
      toast(`${t.title} finished`, { icon: "check", action: () => openThread(tid), actionLabel: "Open" });
    }
    render();
  }

  async function runAgent(tid, kind, payload) {
    const t = S.threads.find((x) => x.id === tid);
    S.abort[tid] = false;
    t.status = "running";
    const tl = S.timelines[tid];
    render();
    scrollTimeline(true);
    const step = async (ms) => {
      await wait(ms);
      if (S.abort[tid]) throw new Error("abort");
      t.turn++;
      t.spend += 0.04;
    };
    try {
      if (kind === "approved") {
        const tool = { k: "tools", label: "Running go test", items: [{ t: "Bash", a: payload.cmd, live: true }] };
        tl.push(tool);
        render();
        scrollTimeline();
        await step(1800);
        tool.label = "Ran 1 command";
        tool.items[0].live = false;
        tool.items[0].m = "exit 0 · 4.2s";
        tool.items[0].out = "ok   github.com/stormhop/hunklo/internal/harness   4.183s   9 tests";
        const plan = tl.find((x) => x.k === "plan");
        if (plan) plan.steps.forEach((s) => (s.d = true));
        render();
        if (!(await streamText(tid, "All 9 harness tests pass, including the new `budget` and `zero means unlimited` cases. The frontend builds cleanly.\n\nThe changes are on the right — two review comments are still open on `limits.go` and `LimitsPopover.tsx`."))) return;
        tl.push({ k: "summary" });
      } else if (kind === "approved-edit") {
        tl.push({ k: "tools", label: "Edited 2 files", items: [{ t: "Write", a: "internal/review/fingerprint.go", add: 9, del: 2, file: 0 }, { t: "Edit", a: "frontend/src/widgets/review-panel/ui/ReviewPanel.tsx", add: 14, del: 3, file: 1 }] });
        render();
        await step(900);
        if (!(await streamText(tid, "Comments now store a per-hunk fingerprint. Editing another hunk in the same file leaves them alone; touching the commented hunk marks them `stale` with a one-click jump to the new position."))) return;
        tl.push({ k: "summary" });
      } else if (kind === "denied") {
        if (!(await streamText(tid, payload.note ? `Understood — ${payload.note.replace(/\.$/, "")}. I'll leave that step for you and stop here.` : "Okay, I won't run that. The edits are in place; run the tests yourself when ready."))) return;
      } else {
        const think = { k: "thinking", live: true };
        tl.push(think);
        render();
        scrollTimeline();
        await step(1300);
        Object.assign(think, { live: false, secs: 2, tokens: "640", text: "Start from the files the request mentions, check how they are tested, then make the smallest change that satisfies it." });
        const tool = { k: "tools", label: "Exploring", items: [] };
        tl.push(tool);
        const reads = payload.feedback
          ? [{ t: "Read", a: "internal/harness/limits.go", m: "92 lines" }, { t: "Read", a: "frontend/src/features/composer/ui/LimitsPopover.tsx", m: "38 lines" }]
          : [{ t: "Read", a: "README.md", m: "88 lines" }, { t: "Grep", a: "Limits", m: "11 matches" }, { t: "Read", a: "internal/harness/runner.go", m: "212 lines" }];
        for (const r of reads) {
          tool.items.push({ ...r, live: true });
          render();
          scrollTimeline();
          await step(550);
          tool.items[tool.items.length - 1].live = false;
        }
        tool.label = `Explored ${reads.length} files`;
        render();
        if (payload.feedback) {
          tl.push({ k: "tools", label: "Edited 2 files", items: [{ t: "Edit", a: "internal/harness/limits.go", add: 4, del: 1, file: 0 }, { t: "Edit", a: "frontend/src/features/composer/ui/LimitsPopover.tsx", add: 3, del: 1, file: 2 }] });
          render();
          await step(700);
          S.comments.forEach((c) => (c.resolved = true));
          if (!(await streamText(tid, "Addressed both comments: spend now counts cached input tokens at the cache-read rate, and the warning threshold comes from `harness.warnAt` (default 0.75). I resolved the comments in the diff."))) return;
        } else {
          if (!(await streamText(tid, `Here's the short version: limits are checked once per step in \`Runner.step\`, before the next model call. ${payload.text.length > 60 ? "I'd start by adding a failing test for the case you described, then make the change in `limits.go`." : "Want me to make a change, or keep this read-only?"}`))) return;
        }
      }
      finish(tid);
    } catch {
      render();
    }
  }

  function send() {
    const t = thread();
    const text = (S.drafts[t.id] || "").trim();
    if (!text) return;
    const att = S.attach[t.id] || [];
    if (t.status === "running" || t.status === "approval") {
      (S.queue[t.id] ||= []).push({ text, att });
      S.drafts[t.id] = "";
      S.attach[t.id] = [];
      render();
      return;
    }
    S.timelines[t.id].push({ k: "user", text, attach: att.length ? att.map((a) => a.label) : undefined });
    if (t.title === "New thread") t.title = text.length > 42 ? text.slice(0, 40) + "…" : text;
    S.drafts[t.id] = "";
    S.attach[t.id] = [];
    runAgent(t.id, "message", { text, feedback: att.some((a) => a.kind === "comments") });
  }

  function approve(id, how) {
    const t = S.threads.find((x) => (S.timelines[x.id] || []).some((it) => it.k === "approval" && it.id === id));
    const tl = S.timelines[t.id];
    const idx = tl.findIndex((it) => it.k === "approval" && it.id === id);
    const ap = tl[idx];
    tl[idx] = { k: "resolved", ok: true, how: how === "always" ? "Always allowed" : "Allowed once", cmd: ap.cmd };
    if (how === "always" && ap.risk !== "edit") S.rules.unshift({ pattern: "go test *", tool: "Bash", action: "allow", scope: project(t).name });
    if (how === "always") toast(ap.risk === "edit" ? "Edits allowed for this task" : "Added allow rule: go test *", { icon: "shield" });
    runAgent(t.id, ap.risk === "edit" ? "approved-edit" : "approved", { cmd: ap.cmd });
  }

  function deny(id, note) {
    const t = S.threads.find((x) => (S.timelines[x.id] || []).some((it) => it.k === "approval" && it.id === id));
    const tl = S.timelines[t.id];
    const idx = tl.findIndex((it) => it.k === "approval" && it.id === id);
    tl[idx] = { k: "resolved", ok: false, how: "Denied", cmd: tl[idx].cmd, note };
    S.denyNote = null;
    runAgent(t.id, "denied", { note });
  }

  function stop() {
    const t = thread();
    if (t.status !== "running") return;
    S.abort[t.id] = true;
    const tl = S.timelines[t.id];
    tl.forEach((it) => {
      if (it.live) it.live = false;
      if (it.items) it.items.forEach((x) => (x.live = false));
    });
    tl.push({ k: "stopped" });
    t.status = "idle";
    render();
  }

  function popPos(trigger, id) {
    const wr = $("#win").getBoundingClientRect();
    const r = trigger.getBoundingClientRect();
    const up = !!trigger.closest(".composer-bar, .commit-actions");
    const pos = {};
    const rightAlign = r.left - wr.left > wr.width * 0.55;
    if (rightAlign) pos.right = Math.max(8, wr.right - r.right);
    else pos.left = Math.max(8, r.left - wr.left);
    if (up) pos.bottom = wr.bottom - r.top + 6;
    else pos.top = r.bottom - wr.top + 6;
    if (id === "commitmore") {
      delete pos.bottom;
      pos.top = r.bottom - wr.top + 6;
    }
    return pos;
  }

  function act(a, el = document.body) {
    const d = el.dataset || {};
    const t = thread();
    switch (a) {
      case "toggle-sidebar":
        S.sidebar = !S.sidebar;
        if (S.screen !== "workspace") S.screen = "workspace";
        break;
      case "toggle-dock":
        S.dock = !S.dock;
        S.screen = "workspace";
        break;
      case "new-thread":
        S.popover = null;
        return newThread(d.project);
      case "palette":
        S.palette = { q: "", i: 0 };
        S.popover = null;
        render();
        $("#palInput")?.focus();
        return;
      case "open-thread":
        return openThread(d.id);
      case "toggle-project":
        S.collapsedProjects[d.id] = !S.collapsedProjects[d.id];
        break;
      case "open-review":
        S.screen = "review";
        S.popover = null;
        S.rvFile = threadFiles()[0]?.id ?? 0;
        break;
      case "back":
        S.screen = "workspace";
        S.editing = null;
        break;
      case "jump-approval": {
        const ap = S.threads.find((x) => x.status === "approval");
        if (ap) {
          openThread(ap.id);
          const el2 = $("#approval-" + ap.id);
          if (el2) {
            el2.scrollIntoView({ block: "center", behavior: "smooth" });
            el2.classList.add("hl-flash");
          }
        }
        return;
      }
      case "settings":
        go("settings", d.tab || S.settingsTab);
        break;
      case "set-tab":
        S.settingsTab = d.tab;
        break;
      case "welcome":
        go("welcome");
        break;
      case "open-project": {
        const first = S.threads.find((x) => x.project === d.id);
        S.popover = null;
        if (first) return openThread(first.id);
        return newThread(d.id);
      }
      case "rename":
        S.titleEdit = true;
        S.popover = null;
        render();
        $("#titleInput")?.select();
        return;
      case "fold":
        S.folds[d.k] = !el.closest(".fold").classList.contains("open");
        break;
      case "open-file":
        S.dock = true;
        S.dockTab = "diff";
        S.screen = "workspace";
        render();
        scrollToFile(+d.f, "dock");
        return;
      case "scroll-file":
        return scrollToFile(+d.f, "dock");
      case "dock-tab":
        S.dockTab = d.v;
        break;
      case "dock-view":
        S.dockView = d.v;
        break;
      case "rv-view":
        S.rvView = d.v;
        S.dockView = S.dockView;
        break;
      case "collapse-file": {
        const k = d.w + d.f;
        const cur = S.fileCollapsed[k] ?? (d.w === "review" && S.viewed[d.f]);
        S.fileCollapsed[k] = !cur;
        break;
      }
      case "collapse-all":
        files.forEach((f) => {
          S.fileCollapsed["dock" + f.id] = true;
          S.fileCollapsed["review" + f.id] = true;
        });
        S.popover = null;
        break;
      case "viewed": {
        const f = +d.f;
        S.viewed[f] = !S.viewed[f];
        delete S.fileCollapsed["review" + f];
        if (S.viewed[f] && S.screen === "review") {
          const next = files.find((x) => x.id > f && !S.viewed[x.id] && liveHunks(x).length);
          if (next) {
            S.rvFile = next.id;
            render();
            scrollToFile(next.id, "review");
            return;
          }
        }
        break;
      }
      case "stage-hunk": {
        const k = d.f + ":" + d.h;
        S.staged[k] = !S.staged[k];
        break;
      }
      case "stage-file": {
        const f = files[+d.f];
        const full = fileStage(f) === "full";
        liveHunks(f).forEach(({ hi }) => (S.staged[f.id + ":" + hi] = !full));
        break;
      }
      case "stage-all":
        files.forEach((f) => liveHunks(f).forEach(({ hi }) => (S.staged[f.id + ":" + hi] = true)));
        break;
      case "discard-hunk": {
        const k = d.f + ":" + d.h;
        S.discarded[k] = true;
        delete S.staged[k];
        toast("Hunk discarded · saved to checkpoint", { icon: "undo", action: () => { delete S.discarded[k]; render(); }, actionLabel: "Undo" });
        return;
      }
      case "discard-file": {
        const f = files[+d.f];
        const keys = liveHunks(f).map(({ hi }) => f.id + ":" + hi);
        keys.forEach((k) => (S.discarded[k] = true));
        S.popover = null;
        toast(`Discarded ${f.path.split("/").pop()} · saved to checkpoint`, { icon: "undo", action: () => { keys.forEach((k) => delete S.discarded[k]); render(); }, actionLabel: "Undo" });
        return;
      }
      case "edit-hunk": {
        const h = files[+d.f].hunks[+d.h];
        S.editing = { f: +d.f, h: +d.h, text: h.lines.filter((l) => l.t !== "-").map((l) => l.s).join("\n") };
        render();
        $("#inlineEditor")?.focus();
        return;
      }
      case "edit-cancel":
        S.editing = null;
        break;
      case "edit-save":
        return saveEdit(d.stage === "1");
      case "comment":
        S.commentDraft = d.key;
        render();
        $("#commentInput")?.focus();
        return;
      case "comment-cancel":
        S.commentDraft = null;
        break;
      case "comment-save": {
        const v = $("#commentInput")?.value.trim();
        if (v) S.comments.push({ id: "c" + Date.now(), key: S.commentDraft, text: v, author: "You", when: "now" });
        S.commentDraft = null;
        break;
      }
      case "resolve":
        S.comments.find((c) => c.id === d.id).resolved = true;
        break;
      case "goto-comment": {
        const [fi] = d.key.split(":");
        S.fileCollapsed["review" + fi] = false;
        render();
        scrollToFile(+fi, "review");
        return;
      }
      case "copy-md":
        toast(`Copied ${S.comments.filter((c) => !c.resolved).length} comments as Markdown`, { icon: "copy" });
        return;
      case "send-feedback": {
        const target = S.threads.find((x) => x.id === "t1");
        S.active = target.id;
        S.screen = "workspace";
        const n = S.comments.filter((c) => !c.resolved).length;
        S.attach[target.id] = [{ icon: "message", label: `${n} review comments`, kind: "comments" }];
        S.drafts[target.id] = "Please address these review comments.";
        render();
        $("#composer")?.focus();
        return;
      }
      case "send":
        return send();
      case "stop":
        return stop();
      case "resume":
        S.drafts[t.id] = "Continue where you left off.";
        return send();
      case "starter":
        S.drafts[t.id] = d.text;
        render();
        $("#composer")?.focus();
        return;
      case "slash":
        S.drafts[t.id] = d.c + " ";
        render();
        $("#composer")?.focus();
        return;
      case "approve":
        return approve(d.id, d.how);
      case "deny-note":
        S.denyNote = d.id;
        render();
        $("#denyNote")?.focus();
        return;
      case "deny-cancel":
        S.denyNote = null;
        break;
      case "deny":
        return deny(d.id, $("#denyNote")?.value.trim());
      case "restore":
        toast(d.n === "0" ? "Worktree restored to before this thread" : `Restored checkpoint ${d.n}`, { icon: "undo", action: () => toast("Restore undone"), actionLabel: "Undo" });
        return;
      case "raise-limit": {
        const L = limitsOf(t);
        L.budget += 2;
        S.timelines[t.id] = S.timelines[t.id].filter((x) => x.k !== "limit");
        t.errorText = null;
        S.drafts[t.id] = "Continue.";
        return send();
      }
      case "switch-model":
        t.provider = d.provider;
        t.model = d.model;
        toast(`Handed off to ${modelOf(t).name}`, { icon: "refresh" });
        return;
      case "pick-model":
        t.provider = d.provider;
        t.model = d.model;
        t.effort = Math.min(t.effort, modelOf(t).efforts - 1);
        S.popover = null;
        break;
      case "pick-effort":
        t.effort = +d.v;
        S.popover = null;
        break;
      case "pick-mode":
        t.mode = d.v;
        S.popover = null;
        if (d.v === "full" && !t.worktree) toast("Full access in your checkout — consider a worktree", { icon: "alert" });
        break;
      case "pick-wt":
        t.worktree = d.v === "1" ? `${project(t).name}/task-${Math.random().toString(36).slice(2, 6)}` : null;
        S.popover = null;
        break;
      case "pick-scope":
        S.dockScope = d.v;
        S.popover = null;
        break;
      case "pick-rvscope":
        S.rvScope = d.v;
        S.popover = null;
        break;
      case "compact":
        S.ctx[t.id] = Math.round((S.ctx[t.id] || 0) * 0.35);
        S.popover = null;
        toast("Compacted conversation · instructions kept", { icon: "check" });
        return;
      case "attach": {
        const map = { file: { icon: "file", label: "limits.go" }, diff: { icon: "diff", label: `Diff · ${threadFiles().length} files` }, comments: { icon: "message", label: `${S.comments.filter((c) => !c.resolved).length} review comments`, kind: "comments" }, image: { icon: "paperclip", label: "screenshot.png" } };
        (S.attach[t.id] ||= []).push(map[d.v]);
        S.popover = null;
        render();
        $("#composer")?.focus();
        return;
      }
      case "attach-file":
        (S.attach[t.id] ||= []).push({ icon: "file", label: files[+d.f].path.split("/").pop() });
        S.screen = "workspace";
        S.popover = null;
        render();
        $("#composer")?.focus();
        return;
      case "unqueue":
        S.queue[t.id].splice(+d.i, 1);
        break;
      case "unattach":
        S.attach[t.id].splice(+d.i, 1);
        break;
      case "toggle-wrap":
        S.wrap = !S.wrap;
        S.popover = null;
        break;
      case "toggle-commit":
        S.rvCommit = !S.rvCommit;
        break;
      case "rv-select":
        S.rvFile = +d.f;
        render();
        scrollToFile(+d.f, "review");
        return;
      case "rv-next":
      case "rv-prev":
        return navFile(a === "rv-next" ? 1 : -1);
      case "gen-msg":
        return genMsg();
      case "commit":
        return commit();
      case "commit-mode":
        S.pushAfter = d.v === "push";
        S.popover = null;
        break;
      case "toggle-opt":
        S[d.k] = !S[d.k];
        break;
      case "fetch":
        toast("Fetched origin · up to date", { icon: "refresh" });
        return;
      case "refresh":
        toast("Refreshed · 5 files changed", { icon: "refresh" });
        return;
      case "confirm-remove-wt":
        S.modal = { id: "remove-wt" };
        S.popover = null;
        break;
      case "modal-close":
        S.modal = null;
        break;
      case "remove-wt":
        S.modal = null;
        toast(`Removed worktree ${t.worktree}`, { icon: "trash" });
        t.worktree = null;
        return;
      case "archive": {
        const id = d.id;
        S.threads = S.threads.filter((x) => x.id !== id);
        S.popover = null;
        if (S.active === id) S.active = S.threads[0].id;
        toast("Thread archived", { icon: "archive" });
        return;
      }
      case "toast":
        S.popover = null;
        toast(d.msg);
        return;
      case "toast-act": {
        const tt = S.toasts.find((x) => x.id === +d.id);
        S.toasts = S.toasts.filter((x) => x.id !== +d.id);
        if (tt?.action) tt.action();
        render();
        return;
      }
      case "pal-close":
        S.palette = null;
        break;
      case "pal-run": {
        const c = S.palette.items[+d.i];
        S.palette = null;
        c.run();
        break;
      }
      case "theme":
        setTheme(d.v);
        S.popover = null;
        break;
      case "frame":
        S.frame = d.v;
        break;
      case "h-toggle":
        if (d.k === "wrap") S.wrap = !S.wrap;
        else if (d.k === "pushAfter") S.pushAfter = !S.pushAfter;
        else if (d.k === "onLimitPause") S.harness.onLimit = S.harness.onLimit === "pause" ? "stop" : "pause";
        else S.harness[d.k] = !S.harness[d.k];
        break;
      case "h-set":
        S.harness[d.k] = d.k === "effort" ? +d.v : d.v;
        S.popover = null;
        break;
      case "rule-cycle": {
        const r = S.rules[+d.i];
        r.action = { allow: "ask", ask: "deny", deny: "allow" }[r.action];
        break;
      }
      case "rule-del":
        S.rules.splice(+d.i, 1);
        break;
      case "rule-add": {
        const v = $("#ruleInput").value.trim();
        if (v) S.rules.push({ pattern: v, tool: "Bash", action: "allow", scope: project().name });
        break;
      }
      case "pv-open":
        S.providerOpen = S.providerOpen === d.id ? null : d.id;
        break;
      case "scroll-bottom":
        return scrollTimeline(true);
      case "win-close":
        S.popover = null;
        toast(isMac() ? "Closing the window keeps agents running in the background" : "Hunklo would quit · running agents ask first", { icon: "x" });
        return;
      case "win-min": {
        const w = $("#win");
        w.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(40%) scale(.2)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 900, easing: "cubic-bezier(.2,0,0,1)" });
        return;
      }
      case "win-max":
        S.mode = S.mode === "max" ? "normal" : "max";
        S.snap = false;
        break;
      case "win-full":
        S.mode = S.mode === "full" ? "normal" : "full";
        break;
      default:
        return;
    }
    render();
  }

  function scrollToFile(fi, where) {
    const box = where === "dock" ? $("#dockScroll") : $("#rvScroll");
    const el = document.getElementById(`${where}-f${fi}`);
    if (box && el) {
      box.scrollTo({ top: el.offsetTop - (where === "dock" ? 0 : 0), behavior: "smooth" });
      el.querySelector(".dfile-head")?.classList.add("hl-flash");
    }
  }

  function navFile(dir) {
    const list = files.filter((f) => liveHunks(f).length && (!S.rvFilter || f.path.includes(S.rvFilter)));
    const i = list.findIndex((f) => f.id === S.rvFile);
    const n = list[Math.max(0, Math.min(list.length - 1, i + dir))];
    if (!n) return;
    S.rvFile = n.id;
    render();
    scrollToFile(n.id, "review");
  }

  function saveEdit(stage) {
    const { f, h: hi } = S.editing;
    const text = $("#inlineEditor").value;
    const h = files[f].hunks[hi];
    const oldSide = h.lines.filter((l) => l.t !== "+").map((l) => l.s);
    h.lines = lineDiff(oldSide, text.split("\n"));
    numberHunk(h);
    S.editing = null;
    if (stage) S.staged[f + ":" + hi] = true;
    toast(stage ? "Saved and staged" : "Saved to working copy", { icon: "check" });
  }

  async function genMsg() {
    const msg = "feat: pause agent runs at turn, time and budget limits\n\nRuns now pause with a recovery card instead of failing when a\nlimit trips. The composer gets a limits popover with turns and\nbudget sliders that warn at 75%.";
    S.commitMsg = "";
    render();
    const ta = $("#commitMsg");
    for (let i = 0; i <= msg.length; i += 4) {
      S.commitMsg = msg.slice(0, i);
      if (ta) ta.value = S.commitMsg;
      await wait(10);
    }
    S.commitMsg = msg;
    render();
  }

  async function commit() {
    const keys = Object.keys(S.staged).filter((k) => S.staged[k] && !S.discarded[k]);
    if (!keys.length || !S.commitMsg.trim()) return;
    const sha = Math.random().toString(16).slice(2, 9);
    S.commits.unshift({ sha, msg: S.commitMsg.split("\n")[0], when: "now", author: "Hunklo" });
    keys.forEach((k) => {
      S.discarded[k] = true;
      delete S.staged[k];
    });
    S.commitMsg = "";
    S.ahead++;
    if (!S.pushAfter) return toast(`Committed ${sha}`, { icon: "commit", action: () => pushNow(), actionLabel: "Push" });
    await pushNow(sha);
  }

  async function pushNow(sha) {
    S.pushing = true;
    render();
    await wait(1100);
    S.pushing = false;
    S.ahead = 0;
    toast(`${sha ? `Committed ${sha} · ` : ""}Pushed to origin/${thread().worktree || "main"}`, { icon: "push" });
  }

  document.addEventListener("click", (e) => {
    const studio = e.target.closest("[data-studio]");
    if (studio) {
      const k = studio.dataset.studio;
      let v = studio.dataset.v;
      if (k === "width") v = +v;
      S[k] = v;
      if (k === "os" && v !== "mac" && S.mode === "full") S.mode = "max";
      if (k === "width") requestAnimationFrame(render);
      S.popover = null;
      render();
      return;
    }
    if (!e.target.closest("#win")) return;
    if (e.target.closest("[data-stop]") && !e.target.closest("[data-act]")) return;
    const popT = e.target.closest("[data-pop]");
    if (popT) {
      const id = popT.dataset.pop;
      if (S.popover?.id === id) S.popover = null;
      else S.popover = { id, pos: popPos(popT, id) };
      render();
      $("#popSearch")?.focus();
      return;
    }
    const a = e.target.closest("[data-act]");
    if (a) {
      if (a.dataset.act === "pal-close" && e.target.closest(".palette")) return;
      if (a.dataset.act === "modal-close" && e.target.closest(".modal") && !e.target.closest("button")) return;
      e.stopPropagation();
      if (S.popover && !a.closest(".pop")) S.popover = null;
      act(a.dataset.act, a);
      return;
    }
    if (S.popover && !e.target.closest(".pop")) {
      S.popover = null;
      render();
    }
  });

  document.addEventListener("contextmenu", (e) => {
    const th = e.target.closest(".thread");
    if (!th) return;
    e.preventDefault();
    const wr = $("#win").getBoundingClientRect();
    S.popover = { id: "thread:" + th.dataset.id, pos: { left: e.clientX - wr.left, top: e.clientY - wr.top } };
    render();
  });

  document.addEventListener("change", (e) => {
    const c = e.target.closest("[data-studio-check]");
    if (c) {
      S[c.dataset.studioCheck] = c.checked;
      render();
    }
  });

  document.addEventListener("dblclick", (e) => {
    const tb = e.target.closest("[data-tb]");
    if (!tb || e.target.closest("button, input, .nd")) return;
    S.mode = S.mode === "normal" ? (isMac() ? "max" : "max") : "normal";
    render();
  });

  document.addEventListener("input", (e) => {
    const el = e.target;
    if (el.id === "composer") {
      const t = thread();
      const was = S.drafts[t.id] || "";
      S.drafts[t.id] = el.value;
      autosize();
      const send = $(".send");
      if (t.status === "running" && !was.trim() !== !el.value.trim()) return render();
      if (send) send.toggleAttribute("disabled", !el.value.trim());
      const slashNow = el.value.startsWith("/") && !el.value.includes(" ");
      const slashWas = was.startsWith("/") && !was.includes(" ");
      if (slashNow || slashWas) {
        S.slashIdx = 0;
        render();
      }
    } else if (el.id === "palInput") {
      S.palette.q = el.value;
      S.palette.i = 0;
      render();
    } else if (el.id === "popSearch") {
      S.popover.q = el.value;
      render();
    } else if (el.id === "rvFilter") {
      S.rvFilter = el.value;
      render();
    } else if (el.id === "commitMsg") {
      S.commitMsg = el.value;
      const keys = Object.keys(S.staged).filter((k) => S.staged[k] && !S.discarded[k]);
      $("#commitBtn")?.toggleAttribute("disabled", !(keys.length && el.value.trim()));
      const meta = el.parentElement.querySelector(".commit-meta .num");
      const subj = el.value.split("\n")[0];
      if (meta) {
        meta.textContent = `${subj.length}/72`;
        meta.classList.toggle("warn", subj.length > 72);
      }
    } else if (el.dataset.limit) {
      const L = limitsOf(thread());
      L[el.dataset.limit] = +el.value;
      el.style.setProperty("--p", ((el.value - el.min) / (el.max - el.min)) * 100 + "%");
      const lv = document.querySelector(`[data-lv="${el.dataset.limit}"]`);
      if (lv) lv.textContent = el.dataset.limit === "budget" ? "$" + (+el.value).toFixed(2) : el.dataset.limit === "minutes" ? el.value + " min" : el.value;
      const pill = document.querySelector('[data-pop="limits"] .lbl');
      if (pill) pill.textContent = `${L.turns} turns · $${L.budget.toFixed(2)}`;
    } else if (el.dataset.h) {
      S.harness[el.dataset.h] = +el.value;
      el.style.setProperty("--p", ((el.value - el.min) / (el.max - el.min)) * 100 + "%");
      const k = el.dataset.h;
      const hv = document.querySelector(`[data-hv="${k}"]`);
      if (hv) hv.textContent = k === "budget" ? "$" + (+el.value).toFixed(2) : k === "minutes" ? el.value + " min" : k === "compact" ? el.value + "%" : k === "loop" ? el.value + "×" : el.value;
    }
  });

  document.addEventListener("focusout", (e) => {
    if (e.target.id === "titleInput" && S.titleEdit) {
      const v = e.target.value.trim();
      if (v) thread().title = v;
      S.titleEdit = false;
      setTimeout(render, 0);
    }
  });

  document.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    const ae = document.activeElement;
    const inField = ae && /INPUT|TEXTAREA/.test(ae.tagName);

    if (S.palette) {
      if (e.key === "Escape") {
        S.palette = null;
        render();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        S.palette.i = Math.max(0, Math.min((S.palette.items?.length || 1) - 1, S.palette.i + (e.key === "ArrowDown" ? 1 : -1)));
        render();
        document.querySelector(".palette .opt.kb")?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        e.preventDefault();
        const c = S.palette.items?.[S.palette.i];
        S.palette = null;
        if (c) c.run();
        render();
      }
      return;
    }

    if (ae?.id === "titleInput") {
      if (e.key === "Enter") ae.blur();
      if (e.key === "Escape") {
        S.titleEdit = false;
        render();
      }
      return;
    }

    if (ae?.id === "composer") {
      const t = thread();
      const draft = S.drafts[t.id] || "";
      const slash = draft.startsWith("/") && !draft.includes(" ") ? SLASH.filter((s) => s.c.startsWith(draft)) : [];
      if (slash.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        S.slashIdx = (S.slashIdx + (e.key === "ArrowDown" ? 1 : slash.length - 1)) % slash.length;
        render();
        return;
      }
      if (slash.length && (e.key === "Enter" || e.key === "Tab")) {
        e.preventDefault();
        S.drafts[t.id] = slash[S.slashIdx % slash.length].c + " ";
        render();
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send();
        return;
      }
    }

    if (ae?.id === "commentInput" && mod && e.key === "Enter") {
      e.preventDefault();
      act("comment-save");
      return;
    }
    if (ae?.id === "inlineEditor" && mod && k === "s") {
      e.preventDefault();
      saveEdit(false);
      render();
      return;
    }
    if (ae?.id === "commitMsg" && mod && e.key === "Enter") {
      e.preventDefault();
      commit();
      return;
    }

    if (e.key === "Escape") {
      if (S.popover) S.popover = null;
      else if (S.modal) S.modal = null;
      else if (S.commentDraft) S.commentDraft = null;
      else if (S.editing) S.editing = null;
      else if (S.denyNote) S.denyNote = null;
      else if (S.screen === "workspace" && thread().status === "running") return stop();
      else if (S.screen === "workspace" && thread().status === "approval" && !inField) {
        const ap = (S.timelines[S.active] || []).find((x) => x.k === "approval");
        if (ap) {
          S.denyNote = ap.id;
          render();
          $("#denyNote")?.focus();
          return;
        }
      } else if (S.screen !== "workspace") S.screen = "workspace";
      else if (inField) ae.blur();
      render();
      return;
    }

    if (mod && k === "k") {
      e.preventDefault();
      return act("palette");
    }
    if (mod && k === "b") {
      e.preventDefault();
      return act("toggle-sidebar");
    }
    if (mod && k === "d") {
      e.preventDefault();
      return act(e.shiftKey ? (S.screen === "review" ? "back" : "open-review") : "toggle-dock");
    }
    if (mod && k === ",") {
      e.preventDefault();
      return act("settings");
    }
    if (mod && k === "o") {
      e.preventDefault();
      return act("welcome");
    }
    if (mod && k === "n") {
      e.preventDefault();
      return act("new-thread");
    }
    if (inField) return;

    if (S.popover?.id === "effort" && /^[1-5]$/.test(e.key)) {
      thread().effort = +e.key - 1;
      S.popover = null;
      return render();
    }
    if (S.screen === "workspace" && e.key === "Enter" && thread().status === "approval") {
      const ap = (S.timelines[S.active] || []).find((x) => x.k === "approval");
      if (ap) return approve(ap.id, "once");
    }
    if (S.screen === "review") {
      if (k === "j") return navFile(1);
      if (k === "k") return navFile(-1);
      if (k === "v") return act("viewed", { dataset: { f: String(S.rvFile) } });
      if (k === "s") return act("stage-file", { dataset: { f: String(S.rvFile) } });
      if (e.key === "/") {
        e.preventDefault();
        $("#rvFilter")?.focus();
      }
    }
  });

  let drag = null;
  document.addEventListener("mousedown", (e) => {
    const r = e.target.closest(".resizer");
    if (!r) return;
    e.preventDefault();
    const which = r.dataset.resize;
    drag = { which, x: e.clientX, start: which === "side" ? S.sideW : which === "dock" ? S.dockW : S.treeW, el: r };
    r.classList.add("dragging");
    document.body.style.cursor = "col-resize";
  });
  document.addEventListener("mousemove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const win = $("#win");
    if (drag.which === "side") {
      S.sideW = Math.max(220, Math.min(400, drag.start + dx));
      win.style.setProperty("--sidebar-w", S.sideW + "px");
    } else if (drag.which === "dock") {
      S.dockW = Math.max(360, Math.min(900, drag.start - dx));
      win.style.setProperty("--dock-w", S.dockW + "px");
    } else {
      S.treeW = Math.max(220, Math.min(420, drag.start + dx));
      drag.el.parentElement.style.width = S.treeW + "px";
    }
  });
  document.addEventListener("mouseup", () => {
    if (!drag) return;
    drag.el.classList.remove("dragging");
    document.body.style.cursor = "";
    drag = null;
  });

  const tip = document.createElement("div");
  tip.className = "tip";
  tip.style.position = "fixed";
  tip.style.display = "none";
  document.body.appendChild(tip);
  let tipTimer = null;
  let tipFor = null;
  let snapTimer = null;
  document.addEventListener("mouseover", (e) => {
    const sn = e.target.closest("[data-snap]");
    if (S.os === "win") {
      if (sn && !S.snap) {
        clearTimeout(snapTimer);
        snapTimer = setTimeout(() => {
          S.snap = true;
          render();
        }, 450);
      } else if (!sn && S.snap) {
        clearTimeout(snapTimer);
        snapTimer = setTimeout(() => {
          S.snap = false;
          render();
        }, 250);
      } else if (!sn) clearTimeout(snapTimer);
      else if (sn && S.snap) clearTimeout(snapTimer);
    }
    const t = e.target.closest("[data-tip]");
    if (t === tipFor) return;
    tipFor = t;
    clearTimeout(tipTimer);
    tip.style.display = "none";
    if (!t || S.popover) return;
    tipTimer = setTimeout(() => {
      if (!document.body.contains(t)) return;
      const r = t.getBoundingClientRect();
      const keys = t.dataset.k ? t.dataset.k.split(",") : [];
      tip.dataset.theme = S.theme;
      tip.style.fontFamily = getComputedStyle($("#win")).fontFamily;
      tip.innerHTML = `${esc(t.dataset.tip)}${keys.length ? `<span class="kbd">${esc(kb(...keys))}</span>` : ""}`;
      tip.style.display = "flex";
      const tw = tip.offsetWidth;
      let left = r.left + r.width / 2 - tw / 2;
      left = Math.max(6, Math.min(window.innerWidth - tw - 6, left));
      const below = r.bottom + 6 + 28 < window.innerHeight;
      tip.style.left = left + "px";
      tip.style.top = (below ? r.bottom + 6 : r.top - 6 - tip.offsetHeight) + "px";
    }, 420);
  });
  document.addEventListener("mousedown", () => {
    clearTimeout(tipTimer);
    tip.style.display = "none";
  });

  setInterval(() => {
    for (const t of S.threads) {
      if (t.status !== "running") continue;
      t.elapsed++;
      document.querySelectorAll(`[data-live="el-${t.id}"]`).forEach((el) => (el.textContent = fmtTime(t.elapsed)));
    }
  }, 1000);

  function applyHash() {
    const q = new URLSearchParams(location.hash.slice(1));
    for (const [k, v] of q) {
      if (k === "thread") S.active = v;
      else if (k === "tab") S.settingsTab = v;
      else if (["sidebar", "dock", "drag", "blurred", "rvCommit", "wrap"].includes(k)) S[k] = v === "1";
      else if (k === "width") S.width = +v;
      else if (k in S && typeof S[k] === "string") S[k] = v;
    }
  }

  function applyHashUi() {
    const q = new URLSearchParams(location.hash.slice(1));
    if (q.get("pop")) {
      const el = document.querySelector(`[data-pop="${q.get("pop")}"]`);
      if (el) {
        S.popover = { id: q.get("pop"), pos: popPos(el, q.get("pop")) };
        render();
      }
    }
    if (q.get("palette") != null) {
      S.palette = { q: q.get("palette"), i: 0 };
      render();
    }
    if (q.get("act")) act(q.get("act"));
  }

  let resizeRaf = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(render);
  });

  applyHash();
  window.addEventListener("hashchange", () => {
    applyHash();
    render();
    applyHashUi();
  });
  render();
  scrollTimeline(true);
  applyHashUi();
})();
