# MCP setup - GitHub MCP server

server: GitHub's official remote MCP server (`https://api.githubcopilot.com/mcp/`)


## why github and not playwright

was going to do playwright but fixture doesnt have a UI yet (`src/app/page.tsx` is still the next.js starter) so theres nothing to click through.  github made more sense since `/fix-issue` is built around issues anyway, and in v1 just *reading* the issue was the thing that broke (no gh on my mac + curl on the deny list, see `CHANGELOG.md`)


## what you need
- claude code installed
- a github account w/ access to the repo
- no docker, no gh cli. its a hosted server over http


## setup (how to reproduce)

**1. make a fine-grained token**  at github.com/settings/personal-access-tokens/new
- name: `fixture-mcp`, expiration: 7 days
- repository access: only select repositories, pick `Homework-4`
- permissions: Issues = read and write,  Contents = read-only,  Metadata = read-only (required)

**2. add the server**  - in a normal terminal, in the repo folder, NOT inside claude code

```
read -s "GITHUB_PAT?Paste token: "
claude mcp add --transport http github https://api.githubcopilot.com/mcp/ --header "Authorization: Bearer $GITHUB_PAT"
```

`read -s` keeps the token off the screen and out of shell history.  default scope is local, so it gets saved to `~/.claude.json` under this project and **never ends up in the repo**. dont put it in a `.mcp.json`

**3. check it**
```
claude mcp list
```
should show `github: https://api.githubcopilot.com/mcp/ (HTTP) - ✔ Connected`.  inside claude code `/mcp` lists it too (47 tools for me)

**if it says failed / auth error:**  some newer claude code versions dont pass `--header` right. github's install guide has a backup:
```
claude mcp remove github
claude mcp add-json github '{"type":"http","url":"https://api.githubcopilot.com/mcp/","headers":{"Authorization":"Bearer '"$GITHUB_PAT"'"}}'
```

**when youre done:** revoke the token at github.com/settings/personal-access-tokens


## the demo task

after the 3 `/fix-issue` runs, the issues were still open and #3's summary had flagged 2 bugs under "found but didnt fix". so one prompt in a fresh claude code session:

```
use the github mcp tools for this, not curl or gh. repo is marcusramos2024/Homework-4

1. issues #1, #2, #3 are fixed and merged to main. for each one, look up its red + green commits in git log, comment on the issue with the commit hashes and a one line summary of the fix, then close it
2. when we fixed #3 the summary flagged two things we didnt fix: division and team ids arent trimmed in salvage(), and an all-spaces venue id becomes "" in the salvage path. open a new issue for each with repro / actual / expected / acceptance criteria, same format as #3
3. after that, list all issues in the repo with their state so i can confirm everything worked
```

what happened (12 github tool calls, ~1 min):
- used local git only to find the commits, checked all 6 red/green commits were on origin/main before closing anything
- commented on #1 #2 #3 with the hashes + a summary, closed all three
- opened **#4** (salvage path doesnt trim division/team ids) and **#5** (all-spaces venue id becomes "") in the same format as #3, after checking both against `validateLeague.ts`
- listed all 5 issues w/ state to confirm

evidence:
- `logs/mcp-github-demo.txt` - full session export
- `screenshots/mcp-setup-list.png` - `claude mcp add` + `claude mcp list` (token blacked out)
- `screenshots/mcp-slash-mcp.png` - `/mcp` inside claude code
- `screenshots/mcp-github-demo.png` - the prompt + final summary


## what it enables
- claude can read, comment on, close, and open issues directly. no gh install, no curl permission juggling
- closes the loop on `/fix-issue`: fix the bug, close the issue with the commits, and anything it flagged but didnt fix becomes a new issue instead of getting lost in a log
- #4 and #5 are now real tasks the skill can pick up next
