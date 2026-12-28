import type * as monaco from "monaco-editor";
import { detectLanguageFromPath, normalizeLanguage } from "../../shared/highlight/languages";
import { SEMANTIC_TOKEN_TYPES } from "./monaco-semantic-legend";

const EXTRA_LANGUAGES: readonly {
  id: string;
  extensions?: string[];
  filenames?: string[];
  aliases?: string[];
}[] = [
  { id: "toml", extensions: [".toml"], filenames: ["Cargo.lock"], aliases: ["TOML", "toml"] },
  { id: "vue", extensions: [".vue"], aliases: ["Vue", "vue"] },
  { id: "svelte", extensions: [".svelte"], aliases: ["Svelte", "svelte"] },
  { id: "astro", extensions: [".astro"], aliases: ["Astro", "astro"] },
  { id: "zig", extensions: [".zig"], aliases: ["Zig", "zig"] },
  { id: "jsonl", extensions: [".jsonl", ".ndjson"], aliases: ["JSON Lines", "jsonl"] },
  { id: "dotenv", extensions: [".env"], filenames: [".env"], aliases: ["Dotenv", "dotenv"] },
  { id: "nix", extensions: [".nix"], aliases: ["Nix", "nix"] },
  { id: "prisma", extensions: [".prisma"], aliases: ["Prisma", "prisma"] },
  {
    id: "protobuf",
    extensions: [".proto"],
    aliases: ["Protocol Buffers", "protobuf", "proto"],
  },
  {
    id: "terraform",
    extensions: [".tf", ".tfvars", ".hcl"],
    aliases: ["Terraform", "terraform", "HCL", "hcl"],
  },
  { id: "groovy", extensions: [".groovy", ".gradle"], aliases: ["Groovy", "groovy"] },
  { id: "cmake", extensions: [".cmake"], filenames: ["CMakeLists.txt"], aliases: ["CMake", "cmake"] },
  {
    id: "makefile",
    extensions: [".mk"],
    filenames: ["Makefile", "makefile", "GNUmakefile"],
    aliases: ["Makefile", "makefile", "make"],
  },
];

const SPECIAL_BASENAMES: Record<string, string> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
  "cmakelists.txt": "cmake",
  ".env": "dotenv",
  "tsconfig.json": "json",
  "jsconfig.json": "json",
  "go.mod": "go",
  "go.work": "go",
  "cargo.lock": "toml",
  gemfile: "ruby",
  rakefile: "ruby",
  podfile: "ruby",
  vagrantfile: "ruby",
  ".bashrc": "shell",
  ".zshrc": "shell",
  ".bash_profile": "shell",
  ".zprofile": "shell",
  ".gitignore": "ini",
  ".editorconfig": "ini",
};

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescript",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  json: "json",
  jsonc: "json",
  jsonl: "jsonl",
  ndjson: "jsonl",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  go: "go",
  rs: "rust",
  py: "python",
  rb: "ruby",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  cs: "csharp",
  php: "php",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ps1: "powershell",
  pwsh: "powershell",
  sql: "sql",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  sass: "scss",
  less: "less",
  xml: "xml",
  svg: "xml",
  plist: "xml",
  md: "markdown",
  mdx: "markdown",
  vue: "vue",
  svelte: "svelte",
  astro: "astro",
  zig: "zig",
  nix: "nix",
  prisma: "prisma",
  proto: "protobuf",
  tf: "terraform",
  tfvars: "terraform",
  hcl: "terraform",
  graphql: "graphql",
  gql: "graphql",
  lua: "lua",
  pl: "perl",
  scala: "scala",
  m: "objective-c",
  mm: "objective-c",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  properties: "ini",
  groovy: "groovy",
  gradle: "groovy",
  cmake: "cmake",
};

const MONACO_TO_SHIKI: Record<string, string> = {
  shell: "bash",
  "objective-c": "objc",
  dockerfile: "docker",
  makefile: "make",
  dotenv: "ini",
  jsonl: "json",
};

const SEMANTIC_LANGUAGES = [
  "typescript",
  "javascript",
  "cmake",
  "groovy",
  "astro",
  "json",
  "jsonl",
  "html",
  "css",
  "scss",
  "less",
  "markdown",
  "go",
  "rust",
  "python",
  "ruby",
  "java",
  "kotlin",
  "swift",
  "c",
  "cpp",
  "csharp",
  "php",
  "shell",
  "powershell",
  "sql",
  "xml",
  "yaml",
  "toml",
  "ini",
  "dotenv",
  "dockerfile",
  "makefile",
  "vue",
  "svelte",
  "zig",
  "nix",
  "prisma",
  "protobuf",
  "terraform",
  "graphql",
  "lua",
  "perl",
  "scala",
  "objective-c",
];

const MODEL_PATHS = new WeakMap<monaco.editor.ITextModel, string>();

const MAX_SESSIONS = 16;
const MAX_MODEL_CHARS = 500_000;
const MAX_MODEL_LINES = 20_000;
const WORKER_IDLE_MS = 10 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

export function fitsSyntaxCache(model: monaco.editor.ITextModel) {
  return model.getValueLength() <= MAX_MODEL_CHARS && model.getLineCount() <= MAX_MODEL_LINES;
}

let semanticOverlayRegistered = false;

export function registerExtraLanguages(monacoInstance: typeof monaco): void {
  const known = new Set(monacoInstance.languages.getLanguages().map((lang) => lang.id));
  for (const spec of EXTRA_LANGUAGES) {
    if (known.has(spec.id)) continue;
    monacoInstance.languages.register({
      id: spec.id,
      extensions: spec.extensions,
      filenames: spec.filenames,
      aliases: spec.aliases,
    });
    known.add(spec.id);
  }
}

export function detectMonacoLanguage(
  path: string | null | undefined,
  registeredLanguages?: readonly { id: string; extensions?: string[]; filenames?: string[] }[],
): string | undefined {
  if (!path) return undefined;
  const normalized = path.replace(/\\/g, "/");
  const base = (normalized.split("/").pop() || "").toLowerCase();
  if (!base) return undefined;

  const special = SPECIAL_BASENAMES[base];
  if (special) return special;
  if (base.startsWith("dockerfile.")) return "dockerfile";
  if (base.startsWith(".env.")) return "dotenv";

  const dot = base.lastIndexOf(".");
  const ext = dot > 0 && dot < base.length - 1 ? base.slice(dot + 1) : "";
  if (ext && EXTENSION_LANGUAGE_MAP[ext]) {
    return EXTENSION_LANGUAGE_MAP[ext];
  }

  if (registeredLanguages) {
    const dotted = ext ? `.${ext}` : "";
    for (const lang of registeredLanguages) {
      if (lang.filenames?.some((name) => name.toLowerCase() === base)) return lang.id;
      if (dotted && lang.extensions?.some((candidate) => candidate.toLowerCase() === dotted)) {
        return lang.id;
      }
    }
  }

  return undefined;
}

export function setModelFilePath(model: monaco.editor.ITextModel, path: string): void {
  MODEL_PATHS.set(model, path);
}

export function getModelFilePath(model: monaco.editor.ITextModel): string | undefined {
  return MODEL_PATHS.get(model);
}

export function resolveShikiLanguage(monacoLangId: string, filePath?: string): string | null {
  if (filePath) {
    const fromPath = detectLanguageFromPath(filePath);
    if (fromPath !== "text") return fromPath;
  }
  const direct = MONACO_TO_SHIKI[monacoLangId] ?? monacoLangId;
  const normalized = normalizeLanguage(direct);
  return normalized !== "text" ? normalized : null;
}

type WorkerResponse = {
  id?: number;
  session: number;
  data: Uint32Array | null;
};

type ModelSession = {
  id: number;
  lang: string;
  versionId: number;
  disposables: monaco.IDisposable[];
};

export function registerSemanticSyntaxOverlay(monacoInstance: typeof monaco): () => void {
  if (semanticOverlayRegistered) return () => {};
  semanticOverlayRegistered = true;

  let worker: Worker | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let nextSessionId = 0;
  let nextRequestId = 0;

  const modelSessions = new Map<monaco.editor.ITextModel, ModelSession>();
  const pending = new Map<number, (data: Uint32Array | null) => void>();

  const postToWorker = (message: unknown) => {
    try {
      worker?.postMessage(message);
    } catch {
      terminateWorker();
    }
  };

  const dropModelSession = (model: monaco.editor.ITextModel) => {
    const session = modelSessions.get(model);
    if (!session) return;
    modelSessions.delete(model);
    session.disposables.forEach((d) => d.dispose());
    postToWorker({ type: "close", session: session.id });
  };

  const terminateWorker = () => {
    clearTimeout(idleTimer);
    idleTimer = undefined;
    const current = worker;
    worker = null;
    current?.terminate();
    for (const session of modelSessions.values()) {
      session.disposables.forEach((d) => d.dispose());
    }
    modelSessions.clear();
    for (const resolve of pending.values()) {
      resolve(null);
    }
    pending.clear();
  };

  const touchIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(terminateWorker, WORKER_IDLE_MS);
  };

  const ensureWorker = (): Worker | null => {
    if (worker) return worker;
    if (typeof Worker === "undefined") return null;
    try {
      const created = new Worker(new URL("./monaco-tokens.worker.ts", import.meta.url), {
        type: "module",
      });
      created.onmessage = ({ data: response }: MessageEvent<WorkerResponse>) => {
        if (response.data === null) {
          for (const [model, session] of modelSessions) {
            if (session.id === response.session) {
              dropModelSession(model);
              break;
            }
          }
        }
        if (response.id !== undefined) {
          pending.get(response.id)?.(response.data);
        }
      };
      created.onerror = () => {
        if (worker === created) terminateWorker();
      };
      created.onmessageerror = () => {
        if (worker === created) terminateWorker();
      };
      worker = created;
      return worker;
    } catch {
      return null;
    }
  };

  const ensureModelSession = (
    model: monaco.editor.ITextModel,
    lang: string,
  ): { session: ModelSession; needsCode: boolean } => {
    const existing = modelSessions.get(model);
    if (existing && existing.lang === lang) {
      modelSessions.delete(model);
      modelSessions.set(model, existing);
      const needsCode = existing.versionId !== model.getVersionId();
      return { session: existing, needsCode };
    }
    if (existing) dropModelSession(model);
    if (modelSessions.size >= MAX_SESSIONS) {
      const oldest = modelSessions.keys().next().value;
      if (oldest) dropModelSession(oldest);
    }
    const id = ++nextSessionId;
    const created: ModelSession = {
      id,
      lang,
      versionId: -1,
      disposables: [
        model.onWillDispose(() => dropModelSession(model)),
        model.onDidChangeLanguage(() => dropModelSession(model)),
      ],
    };
    modelSessions.set(model, created);
    return { session: created, needsCode: true };
  };

  const legend: monaco.languages.SemanticTokensLegend = {
    tokenTypes: [...SEMANTIC_TOKEN_TYPES],
    tokenModifiers: [],
  };

  monacoInstance.languages.registerDocumentRangeSemanticTokensProvider(SEMANTIC_LANGUAGES, {
    getLegend: () => legend,
    async provideDocumentRangeSemanticTokens(model, range, token) {
      if (token.isCancellationRequested || model.isDisposed()) {
        return null;
      }
      const filePath = getModelFilePath(model) ?? model.uri.path;
      const monacoLangId = model.getLanguageId();
      const shikiLang = resolveShikiLanguage(monacoLangId, filePath);
      if (!shikiLang) return null;

      const versionId = model.getVersionId();
      const stale = () =>
        token.isCancellationRequested ||
        model.isDisposed() ||
        model.getVersionId() !== versionId ||
        model.getLanguageId() !== monacoLangId;

      const activeWorker = ensureWorker();
      if (!activeWorker || stale()) return null;
      touchIdleTimer();

      const { session, needsCode } = ensureModelSession(model, shikiLang);
      const whole = fitsSyntaxCache(model);
      const start = Math.max(0, range.startLineNumber - 1);
      const offset = whole ? 0 : Math.max(0, start - 60);
      let code: string | undefined;
      if (whole) {
        if (needsCode) code = model.getValue();
      } else {
        const last = Math.min(range.endLineNumber, model.getLineCount());
        if (last - offset > 1600) return null;
        const window = { startLineNumber: offset + 1, startColumn: 1, endLineNumber: last, endColumn: model.getLineMaxColumn(last) };
        if (model.getValueLengthInRange(window) > MAX_MODEL_CHARS) return null;
        code = model.getValueInRange(window);
      }
      session.versionId = whole ? versionId : -1;
      const requestId = ++nextRequestId;

      const data = await new Promise<Uint32Array | null>((resolve) => {
        let settled = false;
        const finish = (result: Uint32Array | null) => {
          if (settled) return;
          settled = true;
          pending.delete(requestId);
          cancelSub.dispose();
          clearTimeout(timeout);
          resolve(result);
        };
        const cancelSub = token.onCancellationRequested(() => finish(null));
        const timeout = setTimeout(() => finish(null), REQUEST_TIMEOUT_MS);
        pending.set(requestId, finish);
        try {
          activeWorker.postMessage({
            type: "range",
            id: requestId,
            session: session.id,
            lang: shikiLang,
            code,
            startLine: start - offset,
            endLine: range.endLineNumber - offset,
          });
        } catch {
          terminateWorker();
          finish(null);
        }
      });

      if (!data || stale()) return null;
      if (offset && data.length) data[0] += offset;
      return { data };
    },
  });

  return () => {
    if (ensureWorker()) touchIdleTimer();
  };
}
