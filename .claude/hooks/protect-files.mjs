#!/usr/bin/env node
// PreToolUse (Edit|Write|MultiEdit): block edits to protected files.
// Exit 2 + stderr tells Claude why the edit was refused.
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

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const rel = path.relative(root, path.resolve(root, filePath)).split(path.sep).join("/");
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
];

const hit = rules.find(([matches]) => matches);
if (hit) {
  process.stderr.write(`Blocked edit to ${rel}: ${hit[1]}.\n`);
  process.exit(2);
}
process.exit(0);
