import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";

/**
 * Work around an esbuild/Rollup minification quirk on `@xterm/xterm@6.0.0` where
 * `requestMode(e,i){let r;(...PERMANENTLY_RESET...)(r||={});` gets lowered into
 * `(void 0||(l={}))` without declaring `l`, throwing `ReferenceError: l is not defined`
 * under strict ES modules whenever modern TUI CLIs (`opencode`, `agy`, `claude`, `codex`)
 * query DECRQM (`\x1b[?2026$p`).
 */
function fixXtermDecrqmEnum(): Plugin {
  return {
    name: "fix-xterm-decrqm-enum",
    transform(code, id) {
      if (!id.includes("@xterm/xterm") || !code.includes("PERMANENTLY_RESET")) {
        return null;
      }
      const patched = code
        .replace(/requestMode\((\w+),(\w+)\)\{let (\w+);/g, "requestMode($1,$2){let $3={};")
        .replace(/(PERMANENTLY_RESET=4\]="PERMANENTLY_RESET"\)\)\()(\w+)\|\|=\{\}\)/g, "$1$2)");
      return patched !== code ? { code: patched, map: null } : null;
    },
  };
}

export default defineConfig({
  plugins: [fixXtermDecrqmEnum(), react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
