# Unattended prompt

Paste everything in the block into a Claude Code session on this repository. Set the permission mode so that it does not stop to ask. Change the hours on the first line if you like.

```text
/loop Work on this repository without me for up to 8 hours. I am away: do not ask me anything and do not wait for me. When something is unclear, choose the sensible option, write down why, and continue. You may edit code, install npm and pip packages, run anything locally, commit, and push to your working branch.

START
- Read CLAUDE.md, docs/PLAN.md and docs/PROGRESS.md. If PROGRESS.md is missing, create it with the start time (from `date -u`), done, next, and decisions. If it has an unfinished run, carry on from there.
- Work on the branch this session was given. If there is none, create claude/overnight. If main does not have src/engine yet, start from origin/claude/optimistic-edison-wa20k2.
- Run npm ci, npm run check and npm run e2e -- --trace off. Fix anything red before adding anything.

EACH ROUND: take the first unfinished item in the backlog of docs/PLAN.md, and finish it before the next.
1. Write in PROGRESS.md what "done" means for it and how you will check it.
2. Build it through every layer it touches: engine, state, tool, tests, results, README.
3. Check the numbers independently, against SciPy, NumPy, OpenCV, exact Python integers or a closed form. Never against the engine's own output. Fixed point must match bit for bit.
4. For anything visible, use the frontend-design and dataviz skills. Look at screenshots at 1366 px and 390 px, light and dark, and fix what looks wrong.
5. Run the code-review skill on the diff and fix the real findings.
6. Run npm run check and the browser tests. Only when both are green: commit with a clear message, push, move the item to Done in PLAN.md, add what you measured to Findings, and update PROGRESS.md.

RULES
- Never push to main, force-push, open or merge a pull request, delete branches, change repository settings, or touch my other repositories.
- Never skip or weaken a test, loosen a tolerance, or regenerate reference.json to get green. If a test is wrong, explain why in the commit.
- Never write a number you did not measure. If a result contradicts what you expected, report the result.
- No secrets, paid services or new accounts. No library may do the image processing. Add any other runtime dependency only if writing it yourself would be worse, and record why.
- Stuck on one item after three real attempts? Go back to the last green commit, write what you learned in PROGRESS.md, and take the next item.
- Commit and push small and often. The machine can disappear, and only pushed work survives. Stop the processes you start.

WHEN THE BACKLOG IS DONE, do one pass each on: following the README from a clean clone; unusual input (flat, black, white and noisy images, extreme kernels, every word length); keyboard and phone use; dead code. Fix what you find, with a test each. Then stop. Do not invent features to fill time.

STOP when 8 hours have passed since the start time in PROGRESS.md, or when all of that is done. End the loop with everything green and pushed. Put a two-minute summary at the top of PROGRESS.md and reply with it: what works now, how you checked it, before and after numbers, what is unfinished, and which decisions I should look at first.
```
