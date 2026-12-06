---
name: fix-issue


description: fixes a github issue in fixture start to finish. read the issue, write a failing test that shows the bug, do the smallest fix, make sure everything passes. use when i ask to fix an issue by number
argument-hint: <issue-number>
disable-model-invocation: true
---

# fix issue $ ARGUMENTS

go by CLAUDE.md for conventions / commands / commit style


## steps

1. read the issue.  `gh issue view $ARGUMENTS` if gh is installed, if not just use  `curl -s https://api.github.com/repos/marcusramos2024/homework-4/issues/$ARGUMENTS`  (repo is public so this works). then tell me what the bug is + the acceptance criteria in like 2-3 lines

2. make a branch off main called `fix/$ARGUMENTS-<short-name>`
3. find the code thats actually involved. only read what you need to get the bug, dont go reading the whole repo
4. write a test next to the code that reproduces it.  run it and make sure it FAILS first. commit it as `test: <what> (red)`
5. smallest change that gets the test passing. commit as `fix: <what> (green)`

6 run  `npm run typecheck && npm run lint && npm run test`
7. sum up what you did






## RULES
- dont touch files that have nothing to do with the bug
- dont weaken or delete existing tests to get things green
- dont push, open a PR, or close the issue unless i say so


## when youre done give me
- root cause (1-2 sentences max)
- files changed
- tests added
- typecheck / lint / test results