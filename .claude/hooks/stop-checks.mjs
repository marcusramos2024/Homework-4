#!/usr/bin/env node
// Stop: if src/ or tests/ changed, run typecheck, lint and tests before Claude finishes.
// Exit 2 with the failing output on stderr so Claude keeps fixing.
import { spawnSync } from "node:child_process";

const input = await new Promise((resolve) => {
  let data = "";
  process.stdin.on("data", (chunk) => (data += chunk));
  process.stdin.on("end", () => resolve(data));
});

let payload = {};
try {
  payload = JSON.parse(input || "{}");
} catch {
  // treat unparsable input as a normal stop
}
if (payload.stop_hook_active === true) process.exit(0); // already continuing from a stop hook; avoid loops

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const status = spawnSync("git", ["status", "--porcelain", "--", "src", "tests"], {
  cwd: root,
  encoding: "utf8",
});
if (status.status !== 0 || status.stdout.trim() === "") process.exit(0);

for (const script of ["typecheck", "lint", "test"]) {
  const r = spawnSync("npm", ["run", script], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) {
    const tail = `${r.stdout ?? ""}${r.stderr ?? ""}`.trimEnd().split("\n").slice(-40).join("\n");
    process.stderr.write(`npm run ${script} failed (exit ${r.status}). Last 40 lines:\n${tail}\n`);
    process.exit(2);
  }
}
process.exit(0);
