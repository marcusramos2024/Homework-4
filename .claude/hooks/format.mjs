#!/usr/bin/env node
// PostToolUse (Edit|Write|MultiEdit): prettier --write the edited file, eslint --fix for .ts/.tsx.
// Never blocks: always exits 0.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const PRETTIER_EXTS = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".json",
  ".jsonc",
  ".css",
  ".scss",
  ".md",
  ".mdx",
  ".yml",
  ".yaml",
  ".html",
]);
const ESLINT_EXTS = new Set([".ts", ".tsx"]);

try {
  const input = await new Promise((resolve) => {
    let data = "";
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
  });
  const filePath = JSON.parse(input || "{}")?.tool_input?.file_path;
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (typeof filePath === "string" && filePath !== "") {
    const abs = path.resolve(root, filePath);
    const ext = path.extname(abs).toLowerCase();
    const bin = (name) => path.join(root, "node_modules", ".bin", name);
    const run = (cmd, args) => {
      const r = spawnSync(cmd, args, { cwd: root, encoding: "utf8" });
      const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
      console.log(
        `${path.basename(cmd)}: ${r.status === 0 ? "ok" : `exit ${r.status}`}${out ? `\n${out}` : ""}`,
      );
    };
    const rel = path.relative(root, abs);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      console.log(`format: ${filePath} is outside the repo, skipped`);
    } else if (!existsSync(abs)) {
      console.log(`format: ${filePath} does not exist, skipped`);
    } else if (!PRETTIER_EXTS.has(ext)) {
      console.log(`format: ${ext || "no extension"} not supported, skipped`);
    } else {
      run(bin("prettier"), ["--write", "--ignore-unknown", abs]);
      if (ESLINT_EXTS.has(ext)) run(bin("eslint"), ["--fix", abs]);
    }
  }
} catch (err) {
  console.log(`format: skipped (${err instanceof Error ? err.message : String(err)})`);
}
process.exit(0);
