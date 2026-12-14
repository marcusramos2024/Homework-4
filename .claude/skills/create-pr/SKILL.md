---
name: create-pr
description: opens a github PR for the current branch in fixture. runs typecheck / lint / test, pushes, opens the PR with Closes #N, what, how to test and an AI disclosure. use when i ask to open or create a PR
argument-hint: <issue-number>
disable-model-invocation: true
---

# create pr for #$ARGUMENTS

go by CLAUDE.md for conventions / commands / commit style. gh is at `/opt/homebrew/bin/gh` if `gh` isnt on PATH

## steps

0. `git status --porcelain`. if ANYTHING shows up, stop and list it for me. dont commit it for me, dont stash it
1. check the branch. `git branch --show-current`
   - on `main`: STOP, never open a PR from main
   - issue number = $ARGUMENTS. if i didnt give one, take it from the branch name (`feat/<n>-...`, `fix/<n>-...`, `chore/<n>-...`). if theres no number anywhere, ask me
   - `gh issue view <n>` and read the acceptance criteria
2. `gh pr list --head <branch>`. if a PR already exists, give me its URL and stop
3. run `npm run typecheck && npm run lint && npm run test`. if any of them fail, STOP and show me the output. dont fix things here, dont skip a check
4. `git log --oneline main..HEAD` and `git diff --stat main...HEAD` so you know what actually goes in the PR
5. push: `git push -u origin HEAD`. never force push
6. write the body to a temp file outside the repo (`mktemp`) using the template below, then
   `gh pr create --base main --head <branch> --title '<type>: <short lowercase summary>' --body-file <file>`
   title follows Conventional Commits like the commits do. keep the title in single quotes so `$(...)` or backticks from issue text are never expanded by the shell; if the title itself has a `'`, write it to a temp file and pass `--title "$(cat <file>)"`
7. tell me the PR URL, then tell me to open a **separate** claude code session and run the pr-reviewer agent on it (e.g. "use the pr-reviewer agent on PR <n>"), so the review isnt done by the same session that wrote the code

## body template

```
Closes #<n>

## What
- bullet per logical change, matched to the issue's acceptance criteria

## How to test
1. exact commands / steps a reviewer can run to check each criterion
2. include what output to expect

## Checks
- [x] npm run typecheck
- [x] npm run lint
- [x] npm run test

## AI disclosure
- **Tool + model:** Claude Code (<model name + id from this session>)
- **% AI-generated:** ~<estimate>% (rough share of the diff written by Claude vs. typed by a human)
- **Human review:** <what the human actually read, ran or changed>
```

## rules

- never write that a human reviewed something unless i told you i did. if i havent said, put `_to be filled in by <author> before merge_` under Human review and point it out when you give me the URL
- no Co-Authored-By or Claude lines in commits. the disclosure section is the only AI attribution
- dont merge, dont approve, dont close the issue
- dont push to main, dont force push
- if push or `gh pr create` gets denied, STOP and tell me. dont find a way around it
