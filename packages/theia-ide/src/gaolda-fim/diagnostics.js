const { spawn } = require("node:child_process");
const path = require("node:path");
const vm = require("node:vm");

const PY_AST_ANALYZER = `
import ast, builtins, json, sys

BUILTIN_NAMES = set(dir(builtins)) | {
    "__name__", "__file__", "__doc__", "__package__", "__spec__",
    "__cached__", "__builtins__", "__annotations__", "__loader__",
}

def collect_assigned_targets(target, out):
    if isinstance(target, ast.Name):
        out.add(target.id)
    elif isinstance(target, (ast.Tuple, ast.List, ast.Starred)):
        elts = target.elts if hasattr(target, "elts") else [target.value]
        for elt in elts:
            collect_assigned_targets(elt, out)

def collect_match_pattern(pattern, out):
    if hasattr(ast, "MatchAs") and isinstance(pattern, ast.MatchAs):
        if pattern.name:
            out.add(pattern.name)
        if pattern.pattern:
            collect_match_pattern(pattern.pattern, out)
    elif hasattr(ast, "MatchStar") and isinstance(pattern, ast.MatchStar):
        if pattern.name:
            out.add(pattern.name)
    elif hasattr(ast, "MatchMapping") and isinstance(pattern, ast.MatchMapping):
        if pattern.rest:
            out.add(pattern.rest)
        for p in pattern.patterns:
            collect_match_pattern(p, out)
    elif hasattr(ast, "MatchSequence") and isinstance(pattern, ast.MatchSequence):
        for p in pattern.patterns:
            collect_match_pattern(p, out)
    elif hasattr(ast, "MatchClass") and isinstance(pattern, ast.MatchClass):
        for p in pattern.patterns:
            collect_match_pattern(p, out)
        for p in pattern.kwd_patterns:
            collect_match_pattern(p, out)
    elif hasattr(ast, "MatchOr") and isinstance(pattern, ast.MatchOr):
        for p in pattern.patterns:
            collect_match_pattern(p, out)

def collect_scope_bindings(stmts, allow_star=False):
    names = set()
    has_star = allow_star
    for stmt in stmts:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(stmt.name)
        elif isinstance(stmt, ast.Import):
            for alias in stmt.names:
                names.add(alias.asname if alias.asname else alias.name.split(".")[0])
        elif isinstance(stmt, ast.ImportFrom):
            for alias in stmt.names:
                if alias.name == "*":
                    has_star = True
                else:
                    names.add(alias.asname if alias.asname else alias.name)
        elif isinstance(stmt, ast.Assign):
            for t in stmt.targets:
                collect_assigned_targets(t, names)
        elif isinstance(stmt, ast.AnnAssign):
            collect_assigned_targets(stmt.target, names)
        elif isinstance(stmt, ast.AugAssign):
            collect_assigned_targets(stmt.target, names)
        elif isinstance(stmt, (ast.For, ast.AsyncFor)):
            collect_assigned_targets(stmt.target, names)
            sub_names, sub_star = collect_scope_bindings(stmt.body + stmt.orelse)
            names |= sub_names
            has_star = has_star or sub_star
        elif isinstance(stmt, ast.While):
            sub_names, sub_star = collect_scope_bindings(stmt.body + stmt.orelse)
            names |= sub_names
            has_star = has_star or sub_star
        elif isinstance(stmt, ast.If):
            sub_names, sub_star = collect_scope_bindings(stmt.body + stmt.orelse)
            names |= sub_names
            has_star = has_star or sub_star
        elif isinstance(stmt, (ast.With, ast.AsyncWith)):
            for item in stmt.items:
                if item.optional_vars:
                    collect_assigned_targets(item.optional_vars, names)
            sub_names, sub_star = collect_scope_bindings(stmt.body)
            names |= sub_names
            has_star = has_star or sub_star
        elif isinstance(stmt, ast.Try):
            sub_names, sub_star = collect_scope_bindings(stmt.body + stmt.orelse + stmt.finalbody)
            names |= sub_names
            has_star = has_star or sub_star
            for h in stmt.handlers:
                if h.name:
                    names.add(h.name)
                h_names, h_star = collect_scope_bindings(h.body)
                names |= h_names
                has_star = has_star or h_star
        elif hasattr(ast, "TryStar") and isinstance(stmt, ast.TryStar):
            sub_names, sub_star = collect_scope_bindings(stmt.body + stmt.orelse + stmt.finalbody)
            names |= sub_names
            has_star = has_star or sub_star
            for h in stmt.handlers:
                if h.name:
                    names.add(h.name)
                h_names, h_star = collect_scope_bindings(h.body)
                names |= h_names
                has_star = has_star or h_star
        elif hasattr(ast, "Match") and isinstance(stmt, ast.Match):
            for case in stmt.cases:
                collect_match_pattern(case.pattern, names)
                c_names, c_star = collect_scope_bindings(case.body)
                names |= c_names
                has_star = has_star or c_star
        elif isinstance(stmt, (ast.Global, ast.Nonlocal)):
            names.update(stmt.names)
    return names, has_star

def collect_walrus(node, out):
    if isinstance(node, ast.NamedExpr):
        out.add(node.target.id)
    for child in ast.iter_child_nodes(node):
        if not isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            collect_walrus(child, out)

def collect_arg_names(args):
    out = set()
    for a in list(getattr(args, "posonlyargs", [])) + list(args.args) + list(args.kwonlyargs):
        out.add(a.arg)
    if args.vararg:
        out.add(args.vararg.arg)
    if args.kwarg:
        out.add(args.kwarg.arg)
    return out

def analyze(source):
    issues = []
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        line = max(1, exc.lineno or 1)
        col = max(0, (exc.offset or 1) - 1)
        end_line = max(line, exc.end_lineno or line)
        end_col = max(col + 1, (exc.end_offset or (col + 2)) - 1) if exc.end_offset else col + 1
        issues.append({
            "line": line,
            "col": col,
            "endLine": end_line,
            "endCol": end_col,
            "message": exc.msg or "SyntaxError",
            "severity": "error",
            "code": type(exc).__name__,
        })
        return issues

    mod_names, mod_star = collect_scope_bindings(tree.body)
    collect_walrus(tree, mod_names)
    scopes = [set(BUILTIN_NAMES) | mod_names]
    star_active = [mod_star]

    def is_defined(name):
        if any(star_active):
            return True
        return any(name in s for s in scopes)

    class Visitor(ast.NodeVisitor):
        def visit_Name(self, node):
            if isinstance(node.ctx, ast.Load) and not is_defined(node.id):
                line = max(1, node.lineno)
                col = max(0, node.col_offset)
                end_line = max(line, node.end_lineno or line)
                end_col = max(col + 1, node.end_col_offset or (col + len(node.id)))
                issues.append({
                    "line": line,
                    "col": col,
                    "endLine": end_line,
                    "endCol": end_col,
                    "message": f'"{node.id}" is not defined',
                    "severity": "error",
                    "code": "reportUndefinedVariable",
                })
            self.generic_visit(node)

        def visit_FunctionDef(self, node):
            for dec in node.decorator_list:
                self.visit(dec)
            for d in node.args.defaults:
                self.visit(d)
            for d in node.args.kw_defaults:
                if d is not None:
                    self.visit(d)
            if node.returns:
                self.visit(node.returns)
            for a in list(getattr(node.args, "posonlyargs", [])) + list(node.args.args) + list(node.args.kwonlyargs):
                if a.annotation:
                    self.visit(a.annotation)
            fn_names, fn_star = collect_scope_bindings(node.body)
            fn_names |= collect_arg_names(node.args)
            for tp in getattr(node, "type_params", []):
                fn_names.add(tp.name)
            for s in node.body:
                collect_walrus(s, fn_names)
            scopes.append(fn_names)
            star_active.append(fn_star)
            for s in node.body:
                self.visit(s)
            scopes.pop()
            star_active.pop()

        visit_AsyncFunctionDef = visit_FunctionDef

        def visit_ClassDef(self, node):
            for dec in node.decorator_list:
                self.visit(dec)
            for b in node.bases:
                self.visit(b)
            for kw in node.keywords:
                self.visit(kw)
            cls_names, cls_star = collect_scope_bindings(node.body)
            for tp in getattr(node, "type_params", []):
                cls_names.add(tp.name)
            scopes.append(cls_names)
            star_active.append(cls_star)
            for s in node.body:
                self.visit(s)
            scopes.pop()
            star_active.pop()

        def visit_Lambda(self, node):
            for d in node.args.defaults:
                self.visit(d)
            for d in node.args.kw_defaults:
                if d is not None:
                    self.visit(d)
            scopes.append(collect_arg_names(node.args))
            star_active.append(False)
            self.visit(node.body)
            scopes.pop()
            star_active.pop()

        def _visit_comp(self, generators, exprs):
            comp_names = set()
            scopes.append(comp_names)
            star_active.append(False)
            for gen in generators:
                self.visit(gen.iter)
                collect_assigned_targets(gen.target, comp_names)
                for cond in gen.ifs:
                    self.visit(cond)
            for expr in exprs:
                self.visit(expr)
            scopes.pop()
            star_active.pop()

        def visit_ListComp(self, node):
            self._visit_comp(node.generators, [node.elt])

        def visit_SetComp(self, node):
            self._visit_comp(node.generators, [node.elt])

        def visit_GeneratorExp(self, node):
            self._visit_comp(node.generators, [node.elt])

        def visit_DictComp(self, node):
            self._visit_comp(node.generators, [node.key, node.value])

    Visitor().visit(tree)
    return issues

src = sys.stdin.read()
sys.stdout.write(json.dumps(analyze(src)))
`;

let cachedTypeScript = undefined;
function loadTypeScriptCompiler() {
  if (cachedTypeScript !== undefined) {
    return cachedTypeScript;
  }
  const candidates = [
    "typescript",
    path.resolve(__dirname, "../../../../node_modules/typescript"),
    path.resolve(__dirname, "../../../node_modules/typescript"),
  ];
  for (const candidate of candidates) {
    try {
      cachedTypeScript = require(candidate);
      return cachedTypeScript;
    } catch {
      // Try next candidate
    }
  }
  cachedTypeScript = null;
  return null;
}

function offsetToLineCol(text, offset) {
  const safeOffset = Math.max(0, Math.min(text.length, offset));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < safeOffset; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, col: safeOffset - lastNewline - 1 };
}

function analyzeJson(text) {
  if (!text.trim()) {
    return [];
  }
  try {
    JSON.parse(text);
    return [];
  } catch (err) {
    const msg = err?.message ? String(err.message) : "Invalid JSON";
    const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(msg);
    if (lineColMatch) {
      const line = Math.max(1, Number.parseInt(lineColMatch[1], 10));
      const col = Math.max(0, Number.parseInt(lineColMatch[2], 10) - 1);
      return [
        {
          line,
          col,
          endLine: line,
          endCol: col + 1,
          message: msg,
          severity: "error",
          code: "JSON",
        },
      ];
    }
    const posMatch = /position\s+(\d+)/i.exec(msg);
    if (posMatch) {
      const pos = Number.parseInt(posMatch[1], 10);
      const start = offsetToLineCol(text, pos);
      return [
        {
          line: start.line,
          col: start.col,
          endLine: start.line,
          endCol: start.col + 1,
          message: msg,
          severity: "error",
          code: "JSON",
        },
      ];
    }
    return [
      { line: 1, col: 0, endLine: 1, endCol: 1, message: msg, severity: "error", code: "JSON" },
    ];
  }
}

function analyzeJsOrTs(text, fileName) {
  const ts = loadTypeScriptCompiler();
  if (ts) {
    const isTs = /\.(?:ts|tsx|mts|cts)$/i.test(fileName);
    const isJsx = /\.(?:jsx|tsx)$/i.test(fileName);
    const scriptKind = isTs
      ? isJsx
        ? ts.ScriptKind.TSX
        : ts.ScriptKind.TS
      : isJsx
        ? ts.ScriptKind.JSX
        : ts.ScriptKind.JS;
    const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKind);
    const parseDiags = sf.parseDiagnostics || [];
    return parseDiags.slice(0, 50).map((diag) => {
      const startPos = typeof diag.start === "number" ? diag.start : 0;
      const len = typeof diag.length === "number" && diag.length > 0 ? diag.length : 1;
      const start = offsetToLineCol(text, startPos);
      const end = offsetToLineCol(text, startPos + len);
      return {
        line: start.line,
        col: start.col,
        endLine: end.line,
        endCol: Math.max(end.line === start.line ? start.col + 1 : 1, end.col),
        message: ts.flattenDiagnosticMessageText(diag.messageText, "\n"),
        severity: "error",
        code: `TS${diag.code}`,
      };
    });
  }

  // Fallback for plain JS when TypeScript package is absent
  if (/\.(?:js|cjs)$/i.test(fileName)) {
    try {
      new vm.Script(text, { filename: fileName });
      return [];
    } catch (err) {
      const msg = err?.message ? String(err.message) : "SyntaxError";
      const stackLine = /:(\d+)(?::(\d+))?/m.exec(String(err?.stack ? err.stack : ""));
      const line = stackLine ? Math.max(1, Number.parseInt(stackLine[1], 10)) : 1;
      return [
        {
          line,
          col: 0,
          endLine: line,
          endCol: 80,
          message: msg,
          severity: "error",
          code: "SyntaxError",
        },
      ];
    }
  }
  return [];
}

function analyzeBalancedDelimiters(text, ext) {
  const issues = [];
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const closingToOpen = { ")": "(", "]": "[", "}": "{" };
  const supportsSlashComments = ![".sql"].includes(ext);
  const supportsDashComments = ext === ".sql";

  let line = 1;
  let col = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1] || "";

    if (ch === "\n") {
      line += 1;
      col = 0;
      i += 1;
      continue;
    }

    if (supportsSlashComments && ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        i += 1;
      }
      continue;
    }
    if (supportsDashComments && ch === "-" && next === "-") {
      while (i < text.length && text[i] !== "\n") {
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      const startLine = line;
      const startCol = col;
      i += 2;
      col += 2;
      let closed = false;
      while (i < text.length) {
        if (text[i] === "*" && text[i + 1] === "/") {
          i += 2;
          col += 2;
          closed = true;
          break;
        }
        if (text[i] === "\n") {
          line += 1;
          col = 0;
        } else {
          col += 1;
        }
        i += 1;
      }
      if (!closed) {
        issues.push({
          line: startLine,
          col: startCol,
          endLine: startLine,
          endCol: startCol + 2,
          message: "Unclosed block comment /* ... */",
          severity: "error",
          code: "unclosed-comment",
        });
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      // Rust lifetimes ('a, 'static, '_) are not char literals; skip unless a closing quote follows on the same line.
      if (ch === "'" && ext === ".rs") {
        let j = i + 1;
        if (text[j] === "\\") {
          j += 2;
          while (j < text.length && text[j] !== "'" && text[j] !== "\n") {
            j += 1;
          }
          if (text[j] === "'") {
            col += j - i + 1;
            i = j + 1;
            continue;
          }
        } else if (i + 2 < text.length && text[i + 2] === "'" && text[i + 1] !== "\n") {
          i += 3;
          col += 3;
          continue;
        }
        i += 1;
        col += 1;
        continue;
      }
      const quote = ch;
      const startLine = line;
      const startCol = col;
      i += 1;
      col += 1;
      let closed = false;
      while (i < text.length) {
        const cur = text[i];
        if (cur === "\\" && ext !== ".sql") {
          if (text[i + 1] === "\n") {
            line += 1;
            col = 0;
            i += 2;
            continue;
          }
          i += 2;
          col += 2;
          continue;
        }
        if (cur === quote) {
          if (ext === ".sql" && text[i + 1] === quote) {
            i += 2;
            col += 2;
            continue;
          }
          i += 1;
          col += 1;
          closed = true;
          break;
        }
        if (cur === "\n") {
          break;
        }
        i += 1;
        col += 1;
      }
      if (!closed) {
        issues.push({
          line: startLine,
          col: startCol,
          endLine: startLine,
          endCol: startCol + 1,
          message: `Unclosed string literal (${quote})`,
          severity: "error",
          code: "unclosed-string",
        });
      }
      continue;
    }

    if (pairs[ch]) {
      stack.push({ ch, line, col });
    } else if (closingToOpen[ch]) {
      const expectedOpen = closingToOpen[ch];
      const top = stack[stack.length - 1];
      if (!top || top.ch !== expectedOpen) {
        issues.push({
          line,
          col,
          endLine: line,
          endCol: col + 1,
          message: `Unexpected closing '${ch}'`,
          severity: "error",
          code: "unexpected-delimiter",
        });
      } else {
        stack.pop();
      }
    }

    i += 1;
    col += 1;
  }

  for (const unclosed of stack) {
    issues.push({
      line: unclosed.line,
      col: unclosed.col,
      endLine: unclosed.line,
      endCol: unclosed.col + 1,
      message: `Unclosed '${unclosed.ch}' (expected '${pairs[unclosed.ch]}')`,
      severity: "error",
      code: "unclosed-delimiter",
    });
  }
  return issues;
}

const MAX_PYTHON_DIAG_BYTES = 512 * 1024;
const activePythonChildren = new Map();

function analyzePython(text, pythonExecutable, docKey = "__default__") {
  if (text.length > MAX_PYTHON_DIAG_BYTES) {
    return Promise.resolve([]);
  }
  const prev = activePythonChildren.get(docKey);
  if (prev) {
    try {
      prev.kill();
    } catch {}
    activePythonChildren.delete(docKey);
  }

  const candidates = pythonExecutable
    ? [pythonExecutable]
    : process.platform === "win32"
      ? ["python", "py"]
      : ["python3", "python"];

  return new Promise((resolve) => {
    let idx = 0;
    const tryNext = () => {
      if (idx >= candidates.length) {
        resolve([]);
        return;
      }
      const exe = candidates[idx++];
      const args = exe === "py" ? ["-3", "-c", PY_AST_ANALYZER] : ["-c", PY_AST_ANALYZER];
      let child;
      try {
        child = spawn(exe, args, {
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch {
        tryNext();
        return;
      }
      activePythonChildren.set(docKey, child);
      const stdoutChunks = [];
      let settled = false;
      const cleanupRef = () => {
        if (activePythonChildren.get(docKey) === child) {
          activePythonChildren.delete(docKey);
        }
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanupRef();
        try {
          child.kill();
        } catch {}
        resolve([]);
      }, 3000);
      timer.unref?.();

      child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
      child.once("error", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanupRef();
        tryNext();
      });
      child.once("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanupRef();
        if (code !== 0) {
          resolve([]);
          return;
        }
        try {
          const raw = Buffer.concat(stdoutChunks).toString("utf8").trim();
          const parsed = raw ? JSON.parse(raw) : [];
          resolve(Array.isArray(parsed) ? parsed : []);
        } catch {
          resolve([]);
        }
      });

      child.stdin.end(text, "utf8");
    };
    tryNext();
  });
}

async function analyzeDocumentText(opts) {
  const text = typeof opts.text === "string" ? opts.text : "";
  const filePath = typeof opts.filePath === "string" ? opts.filePath : "";
  const languageId = typeof opts.languageId === "string" ? opts.languageId.toLowerCase() : "";
  const ext = path.extname(filePath).toLowerCase();

  if (languageId === "python" || ext === ".py") {
    return analyzePython(text, opts.pythonExecutable, filePath || "__default__");
  }
  if (languageId === "json" || ext === ".json") {
    return analyzeJson(text);
  }
  if (
    languageId === "javascript" ||
    languageId === "javascriptreact" ||
    languageId === "typescript" ||
    languageId === "typescriptreact" ||
    [".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts"].includes(ext)
  ) {
    return analyzeJsOrTs(text, filePath || `file${ext || ".js"}`);
  }
  if (
    [
      ".c",
      ".cpp",
      ".cc",
      ".cxx",
      ".h",
      ".hpp",
      ".java",
      ".cs",
      ".go",
      ".rs",
      ".css",
      ".scss",
      ".sql",
    ].includes(ext)
  ) {
    return analyzeBalancedDelimiters(text, ext);
  }
  return [];
}

module.exports = {
  analyzeDocumentText,
  analyzeBalancedDelimiters,
  analyzeJsOrTs,
  analyzeJson,
  analyzePython,
};
