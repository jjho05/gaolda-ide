import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PKG_ROOT = path.resolve(import.meta.dirname, "..");
const OUT_DIR = path.join(PKG_ROOT, "lib", "plugins", "gaolda-languages");
const GRAMMARS_OUT = path.join(OUT_DIR, "grammars");
const CONFIGS_OUT = path.join(OUT_DIR, "configurations");

const LANGUAGE_CONFIGS = {
  "c-style.json": {
    comments: { lineComment: "//", blockComment: ["/*", "*/"] },
    brackets: [
      ["{", "}"],
      ["[", "]"],
      ["(", ")"],
    ],
    autoClosingPairs: [
      { open: "{", close: "}" },
      { open: "[", close: "]" },
      { open: "(", close: ")" },
      { open: '"', close: '"', notIn: ["string"] },
      { open: "'", close: "'", notIn: ["string", "comment"] },
      { open: "`", close: "`", notIn: ["string", "comment"] },
    ],
    surroundingPairs: [
      ["{", "}"],
      ["[", "]"],
      ["(", ")"],
      ['"', '"'],
      ["'", "'"],
      ["`", "`"],
    ],
  },
  "hash-style.json": {
    comments: { lineComment: "#" },
    brackets: [
      ["{", "}"],
      ["[", "]"],
      ["(", ")"],
    ],
    autoClosingPairs: [
      { open: "{", close: "}" },
      { open: "[", close: "]" },
      { open: "(", close: ")" },
      { open: '"', close: '"', notIn: ["string"] },
      { open: "'", close: "'", notIn: ["string", "comment"] },
    ],
    surroundingPairs: [
      ["{", "}"],
      ["[", "]"],
      ["(", ")"],
      ['"', '"'],
      ["'", "'"],
    ],
  },
  "markup-style.json": {
    comments: { blockComment: ["<!--", "-->"] },
    brackets: [
      ["<!--", "-->"],
      ["{", "}"],
      ["[", "]"],
      ["(", ")"],
      ["<", ">"],
    ],
    autoClosingPairs: [
      { open: "{", close: "}" },
      { open: "[", close: "]" },
      { open: "(", close: ")" },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
      { open: "<!--", close: "-->" },
    ],
    surroundingPairs: [
      ["{", "}"],
      ["[", "]"],
      ["(", ")"],
      ['"', '"'],
      ["'", "'"],
      ["<", ">"],
    ],
  },
  "dash-style.json": {
    comments: { lineComment: "--", blockComment: ["/*", "*/"] },
    brackets: [
      ["{", "}"],
      ["[", "]"],
      ["(", ")"],
    ],
    autoClosingPairs: [
      { open: "{", close: "}" },
      { open: "[", close: "]" },
      { open: "(", close: ")" },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
    ],
    surroundingPairs: [
      ["{", "}"],
      ["[", "]"],
      ["(", ")"],
      ['"', '"'],
      ["'", "'"],
    ],
  },
};

/**
 * Curated set of permissive-licensed (MIT / Apache-2.0 / BSD / MPL-2.0 / TextMate)
 * grammars bundled offline inside Gaolda IDE for immediate Day-1 syntax highlighting.
 */
const BUNDLED_LANGUAGES = [
  {
    id: "python",
    grammar: "python",
    aliases: ["Python", "py"],
    extensions: [".py", ".pyw", ".pyi", ".rpy", ".gyp"],
    firstLine: "^#!.*\\bpython[0-9.-]*\\b",
    config: "hash-style.json",
  },
  {
    id: "javascript",
    grammar: "javascript",
    aliases: ["JavaScript", "js"],
    extensions: [".js", ".mjs", ".cjs", ".es6"],
    firstLine: "^#!.*\\bnode\\b",
    config: "c-style.json",
  },
  {
    id: "javascriptreact",
    grammar: "jsx",
    aliases: ["JavaScript React", "jsx"],
    extensions: [".jsx"],
    config: "c-style.json",
  },
  {
    id: "typescript",
    grammar: "typescript",
    aliases: ["TypeScript", "ts"],
    extensions: [".ts", ".mts", ".cts"],
    config: "c-style.json",
  },
  {
    id: "typescriptreact",
    grammar: "tsx",
    aliases: ["TypeScript React", "tsx"],
    extensions: [".tsx"],
    config: "c-style.json",
  },
  {
    id: "html",
    grammar: "html",
    aliases: ["HTML", "htm"],
    extensions: [".html", ".htm", ".xhtml", ".shtml"],
    config: "markup-style.json",
  },
  {
    id: "css",
    grammar: "css",
    aliases: ["CSS"],
    extensions: [".css"],
    config: "c-style.json",
  },
  {
    id: "scss",
    grammar: "scss",
    aliases: ["SCSS"],
    extensions: [".scss"],
    config: "c-style.json",
  },
  {
    id: "less",
    grammar: "less",
    aliases: ["Less"],
    extensions: [".less"],
    config: "c-style.json",
  },
  {
    id: "json",
    grammar: "json",
    aliases: ["JSON"],
    extensions: [".json", ".webmanifest", ".code-workspace"],
    config: "c-style.json",
  },
  {
    id: "jsonc",
    grammar: "jsonc",
    aliases: ["JSON with Comments", "jsonc"],
    extensions: [".jsonc"],
    filenames: [
      "tsconfig.json",
      "jsconfig.json",
      "settings.json",
      "keybindings.json",
      "tasks.json",
      "launch.json",
    ],
    config: "c-style.json",
  },
  {
    id: "markdown",
    grammar: "markdown",
    aliases: ["Markdown", "md"],
    extensions: [".md", ".markdown", ".mdown", ".mkd", ".mdx"],
    config: "markup-style.json",
  },
  {
    id: "rust",
    grammar: "rust",
    aliases: ["Rust", "rs"],
    extensions: [".rs"],
    config: "c-style.json",
  },
  {
    id: "go",
    grammar: "go",
    aliases: ["Go", "golang"],
    extensions: [".go"],
    config: "c-style.json",
  },
  {
    id: "c",
    grammar: "c",
    aliases: ["C"],
    extensions: [".c", ".h"],
    config: "c-style.json",
  },
  {
    id: "cpp",
    grammar: "cpp",
    aliases: ["C++", "cpp"],
    extensions: [".cpp", ".cc", ".cxx", ".hpp", ".hh", ".hxx", ".inl"],
    config: "c-style.json",
  },
  {
    id: "csharp",
    grammar: "csharp",
    aliases: ["C#", "csharp"],
    extensions: [".cs", ".csx"],
    config: "c-style.json",
  },
  {
    id: "java",
    grammar: "java",
    aliases: ["Java"],
    extensions: [".java"],
    config: "c-style.json",
  },
  {
    id: "kotlin",
    grammar: "kotlin",
    aliases: ["Kotlin", "kt"],
    extensions: [".kt", ".kts"],
    config: "c-style.json",
  },
  {
    id: "swift",
    grammar: "swift",
    aliases: ["Swift"],
    extensions: [".swift"],
    config: "c-style.json",
  },
  {
    id: "dart",
    grammar: "dart",
    aliases: ["Dart"],
    extensions: [".dart"],
    config: "c-style.json",
  },
  {
    id: "php",
    grammar: "php",
    aliases: ["PHP"],
    extensions: [".php", ".phtml", ".php5"],
    config: "c-style.json",
  },
  {
    id: "ruby",
    grammar: "ruby",
    aliases: ["Ruby", "rb"],
    extensions: [".rb", ".gemspec", ".rake"],
    filenames: ["Gemfile", "Rakefile", "Podfile"],
    config: "hash-style.json",
  },
  {
    id: "r",
    grammar: "r",
    aliases: ["R"],
    extensions: [".r", ".R", ".rmd", ".Rmd"],
    config: "hash-style.json",
  },
  {
    id: "shellscript",
    grammar: "shellscript",
    aliases: ["Shell Script", "bash", "sh", "zsh"],
    extensions: [".sh", ".bash", ".zsh", ".ksh", ".command"],
    filenames: [".bashrc", ".zshrc", ".bash_profile", ".zprofile", ".profile"],
    firstLine: "^#!.*\\b(ba|z|k)?sh\\b",
    config: "hash-style.json",
  },
  {
    id: "powershell",
    grammar: "powershell",
    aliases: ["PowerShell", "ps1"],
    extensions: [".ps1", ".psm1", ".psd1"],
    config: "hash-style.json",
  },
  {
    id: "bat",
    grammar: "bat",
    aliases: ["Windows Bat", "bat"],
    extensions: [".bat", ".cmd"],
    config: "c-style.json",
  },
  {
    id: "sql",
    grammar: "sql",
    aliases: ["SQL"],
    extensions: [".sql", ".ddl", ".dml"],
    config: "dash-style.json",
  },
  {
    id: "yaml",
    grammar: "yaml",
    aliases: ["YAML", "yml"],
    extensions: [".yml", ".yaml"],
    config: "hash-style.json",
  },
  {
    id: "toml",
    grammar: "toml",
    aliases: ["TOML"],
    extensions: [".toml"],
    filenames: ["Cargo.toml", "pyproject.toml"],
    config: "hash-style.json",
  },
  {
    id: "xml",
    grammar: "xml",
    aliases: ["XML", "svg"],
    extensions: [".xml", ".svg", ".plist", ".xsd", ".xsl", ".csproj", ".pom"],
    config: "markup-style.json",
  },
  {
    id: "graphql",
    grammar: "graphql",
    aliases: ["GraphQL", "gql"],
    extensions: [".graphql", ".gql"],
    config: "hash-style.json",
  },
  {
    id: "dockerfile",
    grammar: "docker",
    aliases: ["Dockerfile", "docker"],
    extensions: [".dockerfile"],
    filenames: ["Dockerfile", "Containerfile"],
    config: "hash-style.json",
  },
  {
    id: "makefile",
    grammar: "make",
    aliases: ["Makefile", "make"],
    extensions: [".mk", ".mak"],
    filenames: ["Makefile", "makefile", "GNUmakefile"],
    config: "hash-style.json",
  },
  {
    id: "ini",
    grammar: "ini",
    aliases: ["INI", "Properties"],
    extensions: [".ini", ".cfg", ".conf", ".properties", ".editorconfig"],
    config: "hash-style.json",
  },
  {
    id: "dotenv",
    grammar: "dotenv",
    aliases: ["Dotenv", "env"],
    extensions: [".env"],
    filenames: [".env", ".env.local", ".env.example", ".env.development", ".env.production"],
    config: "hash-style.json",
  },
  {
    id: "lua",
    grammar: "lua",
    aliases: ["Lua"],
    extensions: [".lua"],
    config: "dash-style.json",
  },
  {
    id: "perl",
    grammar: "perl",
    aliases: ["Perl"],
    extensions: [".pl", ".pm"],
    config: "hash-style.json",
  },
  {
    id: "diff",
    grammar: "diff",
    aliases: ["Diff", "patch"],
    extensions: [".diff", ".patch"],
    config: "hash-style.json",
  },
  {
    id: "vue",
    grammar: "vue",
    aliases: ["Vue"],
    extensions: [".vue"],
    config: "markup-style.json",
  },
  {
    id: "svelte",
    grammar: "svelte",
    aliases: ["Svelte"],
    extensions: [".svelte"],
    config: "markup-style.json",
  },
  {
    id: "astro",
    grammar: "astro",
    aliases: ["Astro"],
    extensions: [".astro"],
    config: "markup-style.json",
  },
  {
    id: "prisma",
    grammar: "prisma",
    aliases: ["Prisma"],
    extensions: [".prisma"],
    config: "c-style.json",
  },
  {
    id: "proto",
    grammar: "proto",
    aliases: ["Protocol Buffers", "protobuf"],
    extensions: [".proto"],
    config: "c-style.json",
  },
  {
    id: "zig",
    grammar: "zig",
    aliases: ["Zig"],
    extensions: [".zig"],
    config: "c-style.json",
  },
  {
    id: "groovy",
    grammar: "groovy",
    aliases: ["Groovy"],
    extensions: [".groovy", ".gradle"],
    filenames: ["Jenkinsfile"],
    config: "c-style.json",
  },
  {
    id: "latex",
    grammar: "latex",
    aliases: ["LaTeX", "tex"],
    extensions: [".tex", ".ltx", ".sty", ".cls"],
    config: "hash-style.json",
  },
  {
    id: "hcl",
    grammar: "hcl",
    aliases: ["HCL"],
    extensions: [".hcl"],
    config: "hash-style.json",
  },
  {
    id: "terraform",
    grammar: "terraform",
    aliases: ["Terraform", "tf"],
    extensions: [".tf", ".tfvars"],
    config: "hash-style.json",
  },
];

// Auxiliary embedded grammars referenced by HTML, Python, etc. (no top-level language ID needed)
const AUX_GRAMMARS = ["regexp", "html-derivative", "tex", "json5"];

function resolveTmGrammarsDir() {
  const candidates = [
    path.join(PKG_ROOT, "node_modules", "tm-grammars"),
    path.resolve(PKG_ROOT, "..", "..", "node_modules", "tm-grammars"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "index.js"))) {
      return candidate;
    }
  }
  throw new Error(
    `tm-grammars package not found. Run "pnpm install" from repo root before building @gaolda/theia-ide.`,
  );
}

async function main() {
  const tmDir = resolveTmGrammarsDir();
  const { grammars } = await import(pathToFileURL(path.join(tmDir, "index.js")).href);
  const metaByName = new Map(grammars.map((g) => [g.name, g]));

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(GRAMMARS_OUT, { recursive: true });
  fs.mkdirSync(CONFIGS_OUT, { recursive: true });

  for (const [fileName, cfg] of Object.entries(LANGUAGE_CONFIGS)) {
    fs.writeFileSync(path.join(CONFIGS_OUT, fileName), `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
  }

  const contributesLanguages = [];
  const contributesGrammars = [];
  const copiedGrammars = new Set();

  function copyGrammar(grammarName) {
    const srcPath = path.join(tmDir, "grammars", `${grammarName}.json`);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing tm-grammars file: ${srcPath}`);
    }
    const meta = metaByName.get(grammarName);
    const raw = JSON.parse(fs.readFileSync(srcPath, "utf8"));
    const scopeName = raw.scopeName || meta?.scopeName;
    if (!scopeName) {
      throw new Error(`Grammar "${grammarName}" is missing scopeName`);
    }
    const relPath = `./grammars/${grammarName}.tmLanguage.json`;
    if (!copiedGrammars.has(grammarName)) {
      fs.copyFileSync(srcPath, path.join(GRAMMARS_OUT, `${grammarName}.tmLanguage.json`));
      copiedGrammars.add(grammarName);
    }
    return { scopeName, relPath };
  }

  for (const lang of BUNDLED_LANGUAGES) {
    const { scopeName, relPath } = copyGrammar(lang.grammar);
    const langEntry = {
      id: lang.id,
      aliases: lang.aliases,
      extensions: lang.extensions,
      ...(lang.filenames ? { filenames: lang.filenames } : {}),
      ...(lang.firstLine ? { firstLine: lang.firstLine } : {}),
      configuration: `./configurations/${lang.config}`,
    };
    contributesLanguages.push(langEntry);
    contributesGrammars.push({
      language: lang.id,
      scopeName,
      path: relPath,
    });
  }

  for (const aux of AUX_GRAMMARS) {
    const srcPath = path.join(tmDir, "grammars", `${aux}.json`);
    if (!fs.existsSync(srcPath)) continue;
    const { scopeName, relPath } = copyGrammar(aux);
    contributesGrammars.push({
      scopeName,
      path: relPath,
    });
  }

  const manifest = {
    name: "gaolda-languages",
    displayName: "Gaolda Built-in Syntax Highlighting (49 Languages)",
    description:
      "Offline-ready TextMate syntax highlighting and language configurations for Python, JS/TS, HTML, CSS, Rust, Go, C/C++, Java, Dart, SQL, YAML, Markdown, and 35+ more languages.",
    version: "0.1.0",
    publisher: "gaolda",
    license: "MIT",
    engines: {
      vscode: "^1.80.0",
    },
    contributes: {
      languages: contributesLanguages,
      grammars: contributesGrammars,
    },
  };

  fs.writeFileSync(
    path.join(OUT_DIR, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );

  // Copy tm-grammars NOTICE/LICENSE for clean attribution
  for (const attrFile of ["LICENSE", "NOTICE"]) {
    const srcAttr = path.join(tmDir, attrFile);
    if (fs.existsSync(srcAttr)) {
      fs.copyFileSync(srcAttr, path.join(OUT_DIR, `${attrFile}.tm-grammars`));
    }
  }

  console.log(
    `[gaolda-languages] Built ${contributesLanguages.length} languages and ${contributesGrammars.length} TextMate grammars in ${OUT_DIR}`,
  );
}

main().catch((err) => {
  console.error("[gaolda-languages] Failed:", err);
  process.exit(1);
});
