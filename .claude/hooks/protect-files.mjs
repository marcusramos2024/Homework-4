#!/usr/bin/env node
// PreToolUse (Edit|Write|MultiEdit): block edits to protected files.
// Exit 2 + stderr tells Claude why the edit was refused.
import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";

const input = await new Promise((resolve) => {
  let data = "";
  process.stdin.on("data", (chunk) => (data += chunk));
  process.stdin.on("end", () => resolve(data));
});

let filePath;
try {
  filePath = JSON.parse(input || "{}")?.tool_input?.file_path;
} catch {
  process.exit(0); // bad input is not ours to block
}
if (typeof filePath !== "string" || filePath === "") process.exit(0);

const isLink = (p) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

// Follow symlinks (dangling ones too) so a link to .env is judged by its target.
// For a new file, resolve the nearest existing parent and re-append the rest.
function realish(p, depth = 0) {
  if (depth > 20) throw new Error("too many symlinks");
  let dir = p;
  const tail = [];
  while (!existsSync(dir)) {
    if (isLink(dir)) {
      const target = path.resolve(path.dirname(dir), readlinkSync(dir));
      return realish(path.join(target, ...tail), depth + 1);
    }
    const parent = path.dirname(dir);
    if (parent === dir) return p;
    tail.unshift(path.basename(dir));
    dir = parent;
  }
  return path.join(realpathSync(dir), ...tail);
}

try {
  const root = realish(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  const target = realish(path.resolve(root, filePath));
  // macOS (APFS) is case-insensitive, so .ENV is .env: compare lowercased.
  const rel = path.relative(root, target).split(path.sep).join("/").toLowerCase();
  const parts = rel.split("/");
  const base = parts[parts.length - 1];

  const rules = [
    [base.startsWith(".env"), "env files hold secrets and are off limits"],
    [
      rel.startsWith("prisma/migrations/") || rel.includes("/prisma/migrations/"),
      "migrations are generated; change prisma/schema.prisma and run `npx prisma migrate dev` instead",
    ],
    [
      base === "package-lock.json",
      "package-lock.json is managed by npm; run npm install instead of editing it",
    ],
    [parts.includes(".git"), "files under .git/ are git internals"],
    [
      rel.startsWith(".claude/hooks/") ||
        /^\.claude\/settings[^/]*\.json$/.test(rel) ||
        rel.startsWith(".githooks/"),
      "Claude Code hooks, settings and git hooks guard the repo; a human must change them outside Claude Code",
    ],
  ];

  const hit = rules.find(([matches]) => matches);
  if (hit) {
    process.stderr.write(`Blocked edit to ${rel}: ${hit[1]}.\n`);
    process.exit(2);
  }
} catch (err) {
  // fail closed: an unexpected error must not let a protected edit through
  process.stderr.write(
    `protect-files: could not check ${filePath} (${err instanceof Error ? err.message : String(err)}); edit blocked.\n`,
  );
  process.exit(2);
}
process.exit(0);
