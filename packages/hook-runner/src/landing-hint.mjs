import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";

import { gitIn, nearestCheckout, seesPushes } from "./landing-git.mjs";

// Where Git cannot show a push, only the session knows when its branch is finished, so it is told once how to
// say it (docs/design/2026-12-29-landing-when-ready.md).
export const HINT = "ACC landing: other sessions can work in other worktrees of this repository. When your task on a "
  + "branch in its own worktree is done and your user has nothing left to check, finish it so that it can merge with "
  + "theirs: commit it there, then run `acc landing ready --worktree <that worktree>` with the arguments above, before you "
  + "end the turn. Until then ACC asks you for no commit and no merge.";

/** Whether a repository has more than one worktree, seen from the checkout `dir` without starting Git. */
async function hasWorktrees(dir) {
  const own = path.join(dir, ".git");
  // A linked worktree has a file there.
  if (!(await stat(own)).isDirectory()) return true;
  return (await readdir(path.join(own, "worktrees")).catch(() => [])).length > 0;
}

/** The hint for a session last seen in `whereIn`, or else opened in `cwd`; null where it needs none. */
export async function landingHint({ entry, cwd, deadlineAt }) {
  if (entry?.hinted) return null;
  const checkout = entry?.whereIn ?? await nearestCheckout(await realpath(cwd));
  if (checkout === null || !await hasWorktrees(checkout)) return null;
  return await seesPushes({ git: await gitIn(checkout, deadlineAt) }) ? null : HINT;
}
