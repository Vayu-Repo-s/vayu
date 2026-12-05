// Builds the Vayu MCP pages into mcp/view/, each one self-contained HTML file (JS and CSS inlined), separate from the
// Next app's bundle: dashboard.html (ui://vayu/dashboard.html), import.html (ui://vayu/import.html) and upload.html
// (GET /upload on the local MCP server). The single-file plugin needs one input per build, so VAYU_VIEW picks the
// page; `npm run mcp:view` builds all three.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const here = fileURLToPath(new URL(".", import.meta.url));
const VIEWS = ["dashboard", "import", "upload"];
const view = process.env.VAYU_VIEW ?? "dashboard";
if (!VIEWS.includes(view)) throw new Error(`VAYU_VIEW must be one of ${VIEWS.join(", ")}`);

export default defineConfig({
  root: here,
  base: "./",
  plugins: [viteSingleFile()],
  resolve: { alias: { "@": repoRoot } },
  css: { postcss: repoRoot },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  oxc: { jsx: { runtime: "automatic" } },
  build: {
    outDir: fileURLToPath(new URL("../view", import.meta.url)),
    emptyOutDir: false,
    rollupOptions: { input: fileURLToPath(new URL(`./${view}.html`, import.meta.url)) },
    chunkSizeWarningLimit: 10_000,
  },
});
