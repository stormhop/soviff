import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { build, defineConfig, type Plugin } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { speechAssets, speechVersion } from "./scripts/speech-assets.ts";
import { slowHasSelectors } from "./scripts/slow-has-selectors.ts";

const chunkBudget = 500_000;
const lazyVendorAsset =
  /^(css-language-data|cpp-grammar|diagram-parser|elk-layout|pdf\.worker\.min|pdfjs-core|ts\.worker)-[\w-]+\.m?js$/;

function checkChunkBudget(): Plugin {
  return {
    name: "check-chunk-budget",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const initial = new Set<string>();
        const visit = (file: string) => {
          const chunk = bundle[file];
          if (initial.has(file) || chunk?.type !== "chunk") return;
          initial.add(file);
          chunk.imports.forEach(visit);
        };
        for (const chunk of Object.values(bundle)) {
          if (chunk.type === "chunk" && chunk.isEntry) visit(chunk.fileName);
        }
        for (const asset of Object.values(bundle)) {
          const file = asset.fileName;
          if (!/\.m?js$/.test(file)) continue;
          const size = Buffer.byteLength(
            asset.type === "chunk" ? asset.code : asset.source,
          );
          if (size <= chunkBudget) continue;
          if (
            !initial.has(file) &&
            lazyVendorAsset.test(file.split("/").pop()!)
          )
            continue;
          this.error(`${file} is ${size} bytes (limit ${chunkBudget})`);
        }
      },
    },
  };
}

function checkHasSelectors(): Plugin {
  return {
    name: "check-has-selectors",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        for (const asset of Object.values(bundle)) {
          if (asset.type !== "asset" || !asset.fileName.endsWith(".css")) continue;
          const [selector] = slowHasSelectors(String(asset.source));
          if (selector)
            this.error(`${asset.fileName}: a bare span, div or *, or a descendant selector inside :is(), :where() or :not(), within :has() makes WebKit restyle the page on every DOM change: ${selector}`);
        }
      },
    },
  };
}

function pdfSelectionLifetime(): Plugin {
  return {
    name: "pdf-selection-lifetime",
    enforce: "pre",
    transform: {
      filter: { id: /\/pdfjs-dist\/legacy\/web\/pdf_viewer\.mjs(?:\?.*)?$/ },
      handler(source) {
        return source.replace(
          "TextLayerBuilder.#enableGlobalSelectionListener(abortSignal);",
          "TextLayerBuilder.#enableGlobalSelectionListener();",
        );
      },
    },
  };
}

function monacoDiff() {
  return {
    name: "monaco-diff",
    transform: {
      filter: { id: /\/monaco-editor\/esm\/vs\/editor\/(?:browser\/widget\/diffEditor\/(?:components\/diffEditorViewZones\/diffEditorViewZones|utils\/editorGutter)|contrib\/inlineCompletions\/browser\/view\/inlineCompletionsView)\.js(?:\?.*)?$/ },
      handler(source: string, id: string) {
        if (id.includes("/inlineCompletionsView.js")) {
          const sheet = "this._register(createStyleSheetFromObservable(derived(";
          if (!source.includes(sheet)) throw new Error("Check Monaco ghost text styles after upgrading");
          return source.replace(sheet, "void ((derived(");
        }
        if (id.includes("/utils/editorGutter.js")) {
          const reset = "reset(this._domNode);";
          if (!source.includes(reset) || !source.includes("view.gutterItemView.dispose()"))
            throw new Error("Check Monaco gutter toolbar disposal after upgrading");
          return source.replace(reset, "for (const view of this.views.values()) view.gutterItemView.dispose(); this.views.clear(); " + reset);
        }
        const original = "() => m.model.original.tokenization.backgroundTokenizationState";
        if (!source.includes(original)) throw new Error("Check Monaco inline diff token updates after upgrading");
        return source.replace(original, "event => event?.semanticTokensApplied ? event : m.model.original.tokenization.backgroundTokenizationState");
      },
    },
  };
}

function remoteReader(): Plugin {
  let root: string;
  return {
    name: "remote-reader",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    async writeBundle(options) {
      if (!options.dir) throw new Error("Missing frontend output directory");
      const outDir = options.dir + "/remote";
      const sourceDir = root + "/src/remote";
      const names = (await readdir(sourceDir)).filter((name) =>
        /\.tsx?$/.test(name),
      );
      const source = (
        await Promise.all(
          [
            ...names.map((name) => sourceDir + "/" + name),
            root + "/src/features/voice-input/capture.ts",
            root + "/src/entities/harness/model/types.ts",
          ].map((file) => readFile(file, "utf8")),
        )
      ).join("\n");
      await build({
        root,
        plugins: [
          {
            name: "remote-translations",
            enforce: "pre",
            async load(id) {
              if (!id.endsWith("/shared/i18n/ru.json")) return;
              const messages = JSON.parse(await readFile(id, "utf8"));
              const selected = Object.entries(messages).filter(([key]) =>
                source.includes(JSON.stringify(key)),
              );
              return JSON.stringify(Object.fromEntries(selected));
            },
          },
        ],
        configFile: false,
        publicDir: false,
        logLevel: "warn",
        define: {
          "process.env.NODE_ENV": JSON.stringify("production"),
          "import.meta.env.VITE_SPEECH_VERSION": JSON.stringify(speechVersion),
        },
        worker: {
          format: "es",
          rolldownOptions: { output: { entryFileNames: "[name].js" } },
        },
        build: {
          outDir,
          emptyOutDir: true,
          rolldownOptions: {
            input: {
              reader: "src/remote/Reader.tsx",
              scan: "src/remote/scan.ts",
            },
            preserveEntrySignatures: "strict",
            external: ["/stream.js", "/secure.js"],
            output: {
              entryFileNames: "[name].js",
              chunkFileNames: "[name].js",
              assetFileNames: "reader.[ext]",
            },
          },
        },
      });
      for (const name of [
        "manifest.webmanifest",
        "secure.js",
        "stream.js",
        "delta.js",
        "pair.js",
        "pair.css",
        "relays.json",
        "icons/icon-192.png",
        "icons/icon-512.png",
        "icons/icon-maskable.png",
      ]) {
        await copyFile(
          root + "/../internal/remote/" + name,
          outDir + "/" + name.split("/").at(-1),
        );
      }
      const page = await readFile(
        root + "/../internal/remote/pair.html",
        "utf8",
      );
      await writeFile(
        outDir + "/index.html",
        page.replace('<html lang="en">', '<html lang="en" data-app>'),
      );
      const shell = (await readdir(outDir)).sort();
      const digest = createHash("sha256");
      for (const name of shell)
        digest.update(name).update(await readFile(outDir + "/" + name));
      const worker = await readFile(root + "/../internal/remote/sw.js", "utf8");
      digest.update(worker);
      await writeFile(
        outDir + "/sw.js",
        worker
          .replace("__VERSION__", digest.digest("hex").slice(0, 16))
          .replace(
            "__FILES__",
            JSON.stringify(
              shell.map((name) => (name === "index.html" ? "/" : "/" + name)),
            ),
          ),
      );
      for (const name of ["reader.js", "terminal-engine.js"]) {
        const entry = outDir + "/" + name;
        await writeFile(entry + ".gz", gzipSync(await readFile(entry)));
      }
    },
  };
}

export default defineConfig({
  plugins: [remoteReader(), speechAssets(), tailwindcss(), pdfSelectionLifetime(), monacoDiff(), checkChunkBudget(), checkHasSelectors()],
  optimizeDeps: {
    rolldownOptions: { plugins: [monacoDiff()] },
    entries: [
      "index.html",
      "src/shared/highlight/highlight.worker.ts",
      "src/widgets/diff/diff-preview.worker.ts",
      "src/widgets/editor/monaco-tokens.worker.ts",
    ],
    exclude: ["pdfjs-dist/legacy/web/pdf_viewer.mjs"],
  },
  resolve: {
    alias: Object.fromEntries(
      ["components/ui", "lib", "i18n"].map((name) => [
        "@/" + name,
        new URL(
          "./src/shared/" + name.replace("components/", ""),
          import.meta.url,
        ).pathname,
      ]),
    ),
  },
  worker: {
    format: "es",
    rolldownOptions: {
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            {
              name: "css-language-data",
              priority: 1,
              test: /vscode-css-languageservice\/.*\/webCustomData\.js$/,
            },
            {
              name: "language-service",
              test: /monaco-editor\/esm\/external\//,
              maxSize: 480_000,
            },
            {
              name: "cpp-macro",
              test: /@shikijs\/langs\/dist\/cpp-macro\.mjs$/,
            },
            { name: "cpp-grammar", test: /@shikijs\/langs\/dist\/cpp\.mjs$/ },
          ],
        },
      },
    },
  },
  build: {
    chunkSizeWarningLimit: Infinity,
    rolldownOptions: {
      onwarn(warning, warn) {
        if (
          warning.code === "MODULE_LEVEL_DIRECTIVE" &&
          warning.message.includes('"use client"')
        )
          return;
        warn(warning);
      },
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          maxSize: 860_000,
          includeDependenciesRecursively: false,
          groups: [
            { name: "workspace-sidebar", priority: 1, test: /[\\/]widgets[\\/]sidebar[\\/]/ },
            { name: "native-chat", priority: 1, test: /[\\/]widgets[\\/]native-chat[\\/]/ },
            { name: "workspace", tags: ["$initial"], test: /\.[cm]?[jt]sx?$/ },
            {
              name: "monaco",
              test: /monaco-editor\/esm\/vs\/(base|editor|platform)\//,
            },
            { name: "terminal", maxSize: 480_000, test: /@xterm\// },
            { name: "pdfjs-viewer", test: /pdfjs-dist\/(legacy\/)?web\// },
            { name: "pdfjs-core", maxSize: 480_000, test: /pdfjs-dist\/(legacy\/)?build\// },
            {
              name: "diagram-parser",
              test: /@mermaid-js\/parser\//,
              minModuleSize: 500_000,
            },
            { name: "elk-layout", test: /elkjs\/lib\/elk\.bundled\.js$/ },
            {
              debugName: "mermaid-diagram",
              name: (id) => id.split("/").pop()!.replace(".mjs", ""),
              test: /mermaid\/dist\/chunks\/mermaid\.core\/chunk-/,
              minModuleSize: 150_000,
            },
          ],
        },
      },
    },
  },
});
