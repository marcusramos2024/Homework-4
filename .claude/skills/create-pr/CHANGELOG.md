# create-pr changelog

## v1 (2026-12-13)

- first version
- refuses to run with uncommitted changes or from `main`, and stops if a PR already exists for the branch
- runs `typecheck`, `lint` and `test` before pushing; stops on failure instead of fixing
- takes the issue number from the argument or the branch name
- PR body: `Closes #N`, What, How to test, Checks, AI disclosure (tool + model, % AI-generated, what the human reviewed)
- never claims a human review that didnt happen; leaves a placeholder instead
- ends by telling you to run the `pr-reviewer` agent in a separate session

## v1.1 (2026-12-13)

- PR title goes in single quotes so issue text with `$(...)` or backticks can't run in the shell (security review on #17)
