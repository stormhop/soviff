const SUPPORTED_LANGS = new Set([
  "bash",
  "c",
  "cpp",
  "csharp",
  "css",
  "diff",
  "docker",
  "go",
  "groovy",
  "less",
  "cmake",
  "astro",
  "graphql",
  "hcl",
  "html",
  "ini",
  "java",
  "javascript",
  "json",
  "jsonc",
  "jsx",
  "kotlin",
  "lua",
  "make",
  "markdown",
  "nix",
  "objc",
  "perl",
  "php",
  "powershell",
  "prisma",
  "protobuf",
  "python",
  "ruby",
  "rust",
  "sass",
  "scala",
  "scss",
  "sql",
  "svelte",
  "swift",
  "terraform",
  "toml",
  "tsx",
  "typescript",
  "vue",
  "xml",
  "yaml",
  "zig",
]);

const ALIASES: Record<string, string> = {
  sh: "bash",
  shell: "bash",
  shellscript: "bash",
  zsh: "bash",
  console: "bash",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  h: "c",
  "c#": "csharp",
  cs: "csharp",
  dockerfile: "docker",
  golang: "go",
  gql: "graphql",
  htm: "html",
  cfg: "ini",
  conf: "ini",
  env: "ini",
  properties: "ini",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json5: "jsonc",
  jsonl: "json",
  ndjson: "json",
  pyi: "python",
  psql: "sql",
  gradle: "groovy",
  kt: "kotlin",
  kts: "kotlin",
  makefile: "make",
  mk: "make",
  md: "markdown",
  mdx: "markdown",
  "objective-c": "objc",
  m: "objc",
  mm: "objc",
  pl: "perl",
  ps1: "powershell",
  pwsh: "powershell",
  proto: "protobuf",
  py: "python",
  rb: "ruby",
  rs: "rust",
  tf: "terraform",
  tfvars: "terraform",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  patch: "diff",
  svg: "xml",
  plist: "xml",
  yml: "yaml",
};

const SPECIAL_FILES: Record<string, string> = {
  dockerfile: "docker",
  makefile: "make",
  gnumakefile: "make",
  "cmakelists.txt": "cmake",
  "go.mod": "go",
  "go.work": "go",
  "cargo.lock": "toml",
  gemfile: "ruby",
  rakefile: "ruby",
  podfile: "ruby",
  vagrantfile: "ruby",
  ".bashrc": "bash",
  ".zshrc": "bash",
  ".bash_profile": "bash",
  ".zprofile": "bash",
  ".env": "ini",
  ".gitignore": "ini",
  ".editorconfig": "ini",
  "tsconfig.json": "jsonc",
  "jsconfig.json": "jsonc",
};

export function normalizeLanguage(raw?: string | null): string {
  if (!raw) return "text";
  const cleaned = raw.trim().toLowerCase().replace(/^language-/, "");
  if (!cleaned || cleaned === "text" || cleaned === "txt" || cleaned === "plain" || cleaned === "plaintext") {
    return "text";
  }
  const canonical = ALIASES[cleaned] ?? cleaned;
  return SUPPORTED_LANGS.has(canonical) ? canonical : "text";
}

export function detectLanguageFromPath(filePath?: string | null): string {
  if (!filePath) return "text";
  const normalized = filePath.replace(/\\/g, "/");
  const base = (normalized.split("/").pop() || "").toLowerCase();
  if (!base) return "text";
  if (SPECIAL_FILES[base]) return SPECIAL_FILES[base];
  if (base.startsWith("dockerfile.")) return "docker";
  if (base.startsWith(".env.")) return "ini";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "text";
  return normalizeLanguage(base.slice(dot + 1));
}
