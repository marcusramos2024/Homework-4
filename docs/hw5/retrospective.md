HW5 retrospective

ok so how the custom skill changed my workflow. before this, fixing a bug with claude code meant typing the same instructions over and over every single time. read the issue, write a test first, make sure it actually fails, dont touch other files, run typecheck/lint/test before committing. and honestly id forget like half of it depending on the day lol. /fix-issue just turns all of that into one command so every fix goes through the same process even when my brain doesnt

stuff that got way easier:
starting. i just type /fix-issue 2 and it goes. it reads the issue, says back what the acceptance criteria are, makes a branch, and gets to a red test all on its own

TDD actually stuck. every run gave me a "test: ... (red)" commit and then a "fix: ... (green)" commit, and it even checked that the test failed because of the real bug and not some typo. which is lowkey the habit i only half do when im doing it by hand

reviewing. the summary at the end (root cause, commits, files, tests, results) meant i could check each fix in like a minute instead of scrolling thru the whole session

speed. all 3 runs took under a minute each which is kind of crazy

the bigger lesson tho was the iterating part. v1 looked totally fine on paper but when i ran it on a real issue it hit 4 problems i never would have guessed. the issue fetch got blocked by my own settings.json deny list (my bad), it rewrote code with a python script instead of using the Edit tool, it fixed more than the issue even asked for, and it made a branch while there were uncommitted changes. none of these were "the instructions are confusing" problems, they were "the skill doesnt match how this repo is actually set up" problems. v2 fixed all 4 (its all in CHANGELOG.md) and for the next 2 runs i didnt have to jump in even once

the scope rule is the one im most hyped about. on #2, v1 went past the acceptance criteria and changed a function signature without asking me first. on #3, v2 found 2 related bugs and just listed them under "found but didnt fix" instead. same instinct from claude, but now i get to make the call. basically writing a skill is less about telling claude how to code and more about deciding where it has to stop and check in with me

what MCP let me do


the github MCP server let claude mess with the repo's issues directly. before that it couldnt even reliably READ an issue because i dont have gh installed and curl was on my deny list, which is literally what broke v1. with MCP hooked up, one prompt closed #1 thru #3 with comments linking their red/green commits, and turned the 2 "found but didnt fix" bugs from #3 into real issues (#4 and #5) in the same format. it also checked that the commits were actually on origin/main before closing anything which was smart

this kinda closes the loop that the skill leaves open. /fix-issue stops before touching github on purpose, and MCP handles the step after that. so the issue tracker matches the code and anything claude flags doesnt just die in a log file somewhere

i was originally gonna do playwright but fixture doesnt have a UI yet so there was nothing to test in a browser. github ended up being a better fit anyway since it plugs straight into the skill

one thing i learned the hard way: my setup screenshot had part of my access token showing. oops. i pasted the token straight into claude mcp add instead of reading it into a variable first. the setup doc uses read -s now, and the token was only scoped to this repo with a 7 day expiry so its fine, but yeah. MCP servers that need credentials are SO easy to leak thru screenshots and shell history, definately gonna be more careful

what id build next





/fix-issue v3 on github MCP. swap out the gh/curl step for the MCP tools so the fetch cant get blocked anymore, and add an optional last step that comments on the issue with the commits after i say ok

a /triage skill. take a "found but didnt fix" list and open issues from it. its basically what i did by hand in the MCP demo so it should just be a command

hooks. a PreToolUse hook that blocks Bash commands that rewrite source files (python/sed heredocs) so the Edit tool rule is actually enforced and not just written down somewhere. plus a hook that blocks commits if typecheck/lint/test fail, so that doesnt depend on the skill remembering

a reviewer sub-agent. before the green commit, a seperate agent that only sees the diff and the issue checks it against the acceptance criteria. right now the same session writes the fix AND grades it which is kinda sus

playwright MCP once theres a UI. same red/green idea but for UI bugs: reproduce it in the browser, fix it, confirm it in the browser




