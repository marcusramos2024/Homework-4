[![CI](https://github.com/marcusramos2024/Homework-4/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/marcusramos2024/Homework-4/actions/workflows/ci.yml)

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## CI

GitHub Actions runs on every pull request and every push to `main`.

| Workflow      | File                                  | What it does                                                                                                                                                                                                                                                                                   |
| ------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI            | `.github/workflows/ci.yml`            | Separate jobs: `lint` (ESLint + Prettier check), `typecheck`, `test` (Vitest with coverage, report uploaded as an artifact), `e2e` (Playwright against `next build` + `next start`, report uploaded on failure), `security` (`npm audit --audit-level=high` + gitleaks over the full history). |
| Claude review | `.github/workflows/claude-review.yml` | Claude Code reviews the PR diff with C.L.E.A.R. and the security rules in `CLAUDE.md`, and posts one comment.                                                                                                                                                                                  |
| Deploy        | `.github/workflows/deploy.yml`        | After CI passes: a Vercel preview deploy for PRs (URL posted as a PR comment) and a production deploy for pushes to `main`. Vercel's own git deploys are off in `vercel.json`.                                                                                                                 |

Secrets live in GitHub Actions secrets and Vercel env vars, never in the workflow files: `CLAUDE_CODE_OAUTH_TOKEN`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, and (for the e2e build) `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from the Clerk dev instance.

Run the same checks locally before pushing:

```bash
npm run lint && npm run format:check && npm run typecheck && npm run test
npm run build && CI=1 npm run test:e2e
```

## Local setup

`.env.local` (git-ignored) needs:

| Variable                            | What                                                                |
| ----------------------------------- | ------------------------------------------------------------------- |
| `DATABASE_URL`                      | Neon dev branch, pooled connection string (host contains `-pooler`) |
| `DATABASE_URL_UNPOOLED`             | Neon dev branch, direct connection string (used by Prisma migrate)  |
| `DATABASE_URL_TEST`                 | Neon branch `test`, direct connection string (integration tests)    |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk dev instance                                                  |
| `CLERK_SECRET_KEY`                  | Clerk dev instance                                                  |

Then `npm install` (generates the Prisma client), `npm run db:migrate:test` once, and `npm run test`.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
