---
name: fix-issue
description: fixes a github issue in fixture start to finish. read the issue, write a failing test that shows the bug, do the smallest fix, make sure everything passes. use when i ask to fix an issue by number
argument-hint: <issue-number>
disable-model-invocation: true
---

# fix issue $ARGUMENTS

go by CLAUDE.md for conventions / commands / commit style


## steps

0. run `git status --porcelain` first.  if ANYTHING shows up, stop and list it for me. dont branch with uncommitted stuff, it just rides along onto the fix branch
1. read the issue. check `command -v gh` first.
   - gh installed: `gh issue view $ARGUMENTS`
   - no gh: run exactly  `curl -s https://api.github.com/repos/marcusramos2024/homework-4/issues/$ARGUMENTS`  on its own. no `||`, no pipes, no redirects, otherwise it wont match the allow rule in .claude/settings.json and gets blocked
   - if that fails or gets denied, STOP and tell me.  dont try wget / python / some other way around it
   then tell me what the bug is + the acceptance criteria in like 2-3 lines
2. make a branch off main called `fix/$ARGUMENTS-<short-name>`
3. find the code thats actually involved. only read what you need to get the bug, dont go reading the whole repo
4. write a test next to the code that reproduces it.  run it and make sure it FAILS, and fails because of the bug (assertion failing, not a typo or import error). commit it as `test: <what> (red)`
5. smallest change that gets the test passing. commit as `fix: <what> (green)`

6. run  `npm run typecheck && npm run lint && npm run test`
7. sum up what you did


## rules
- only fix what the acceptance criteria cover.   if you notice a related gap (same bug somewhere else etc) dont fix it, put it under "found but didnt fix" in the summary and ill decide
- make code changes with the Edit tool only. no python / sed / heredoc scripts that rewrite files, i want to see the diffs
- dont touch files that have nothing to do with the bug
- dont weaken or delete existing tests to get things green
- dont push, open a PR, or close the issue unless i say so


## when youre done give me
- root cause (1-2 sentences max)
- branch + commits
- files changed
- tests added
- typecheck / lint / test results
- found but didnt fix  (or "nothing")
