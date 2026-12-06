# /fix-issue changelog

v1 is saved at `docs/hw5/skill-v1.md` (same as commit 9e68356). v2 is the live one in `.claude/skills/fix-issue/SKILL.md`


## v1  (tested on issue #2)

first draft. read the issue, branch, red test, smallest fix, typecheck/lint/test, summary

ran it on #2 (validateLeague drops duplicate id errors when another field is invalid). log is `logs/v1-issue-2.txt`, screenshots `screenshots/v1-issue-2-start.png` + `screenshots/v1-issue-2-summary.png`

the fix itself was good, red + green commits, everything passing.  but 4 things went wrong:

1. **issue fetch got blocked.**  no gh on my mac so it fell back to curl, but curl is on the deny list in `.claude/settings.json`. had to stop, edit the allow/deny list to allow that exact curl command, and reword step 1 before it could even read the issue
2. **edited code with a python script** (`python3 - <<EOF`) instead of the Edit tool. worked but i couldnt really see / approve the diff as it happened
3. **went past the acceptance criteria.**  issue was only about duplicate slot ids. it also added division + team id recovery, a second test, and changed the `findDuplicateIds` signature. probably the right call honestly but it never asked, and the skill literally says smallest change
4. **branched with a dirty tree.**  my uncommitted settings.json + SKILL.md edits came along onto `fix/2-...`. nothing in v1 checks for that


## v2

what changed and why (numbers match above):

- **step 0 added** - `git status --porcelain` before anything, stop if dirty  (fixes 4)
- **step 1 rewritten** - check for gh, otherwise run the exact curl that matches the allow rule, no chaining. if its blocked just stop and tell me instead of trying workarounds  (fixes 1)
- **new rule: Edit tool only** for code changes, no scripts  (fixes 2)
- **new rule: stick to the acceptance criteria** - related stuff goes under "found but didnt fix" in the summary instead of getting fixed silently  (fixes 3)
- **step 4** - the red test has to fail because of the bug, not a typo/import error. v1 got this right on its own but i want it written down
- **output** - added branch + commits and "found but didnt fix"

tested v2 on #1 and #3, see below


## v2 results

ran v2 on #1 and #3, fresh session each, didnt have to step in on either

**#1 round robin dup team ids**  (`logs/v2-issue-1.txt`, `screenshots/v2-issue-1-*.png`)
- step 0 caught a clean tree, curl read the issue first try, nothing blocked
- both code changes were Edit tool diffs, no scripts
- confirmed the red tests failed on the assertion (ok: true with self-play games) not a typo
- stayed inside the AC. "found but didnt fix: nothing"

**#3 salvage path untrimmed ids**  (`logs/v2-issue-3.txt`, `screenshots/v2-issue-3-*.png`)
- same clean start, one line fix (`venue.id.trim()`)
- this is the one that shows the scope rule working. it noticed division/team ids arent trimmed in salvage either, and that an all-spaces venue id turns into "" - and instead of fixing them like v1 did on #2, it listed both under "found but didnt fix" and left it to me

**still not perfect:**  `command -v gh` shows up as a "failed" command every run since gh isnt installed. harmless, its just the check working, but it looks like an error in the log. a v3 could check it quieter or i could just install gh
