// What landing asks a session at the end of its turn (landing.mjs).

const ON = "ACC landing is on for this repository: sessions that work on it at the same time finish "
  + "with branches that merge in any order. ";
// No file name is repeated here: a repository chooses its own, and this text is ACC's. The worktree
// is named only when its path holds nothing but a path's characters (landing-places.mjs), and then as
// a name a directory was given: whoever made the directory chose its words.
export const whereText = worktree => `in your worktree at \`${worktree}\` (only a directory name)`;
export function trialText({ commit, files, worktree, pushed = false }, uncommitted) {
  // The whole id: a fetched tag can have a shortened one as its name.
  return `${ON}Another session finished a different task in this repository and committed it as ${commit}. `
    + `You both changed ${files === 1 ? "one file" : `${files} files`} ${whereText(worktree)}. Keep your branch apart `
    + "from that session's commits where Git allows it: its pull request carries them only when Git "
    + "cannot merge the two otherwise. Before you finish: "
    + `${uncommitted ? "commit your work on your branch in that worktree. " : ""}`
    + "Read first all that this commit would bring, which can be more than that commit, from your worktree: "
    + "git --no-lazy-fetch --no-pager diff --no-ext-diff --no-textconv --no-relative "
    + `--submodule=short --ignore-submodules=none HEAD...${commit}. `
    + "If Git cannot show all of it, or it does something your user would not accept, stop: say so and finish. "
    + "Otherwise try the merge apart from your branch: create a temporary worktree with a detached HEAD at your "
    + "branch's head, in a new temporary directory outside the repository, and run "
    + `git merge ${commit} there. Resolve any conflict so that both tasks fully hold, keeping the behaviour, the names `
    + "and the signatures each task asked for, and run the relevant tests there, each test command starting inside "
    + "that temporary worktree in the same command (cd <dir> && ...): a tool or test runner bound to your usual "
    + "checkout tests the wrong files. If no test command can start there, say in your answer that the tests were "
    + `not run. Then go back to your worktree at \`${worktree}\` and change your own branch there, so that it merges `
    + `with ${commit} without conflict and both tasks keep working, while `
    + "your branch also keeps working without that commit. Commit only your own changes on your branch there. "
    + "Check the result with a trial merge in each order, each in a "
    + "new temporary worktree: one with a detached HEAD at your branch's new head that merges "
    + `${commit}, and one with a detached HEAD at ${commit} that merges your branch's new head. Run the relevant `
    + "tests in both, each test command starting inside that temporary worktree in the same command (cd <dir> && ...), "
    + "then remove the temporary worktrees. If your branch cannot merge with that commit without a conflict "
    + `while it keeps only your own changes, merge ${commit} instead in a new temporary worktree with a detached `
    + "HEAD at your branch's head, resolve it as before, run the relevant tests there the same way, and commit the "
    + "merge there. Then move your branch in your worktree to that merge commit, without running that session's "
    + "code, tests or hooks there: git -c core.hooksPath=<a new empty directory outside the repository> merge "
    + "--ff-only --no-overwrite-ignore <merge commit>. If that fails for any reason, stop and say why, keep the "
    + "temporary worktree with the tested merge, and never remove or overwrite a file Git names. Otherwise remove "
    + "the temporary worktree. Whenever your branch holds "
    + `that commit or needs it to work, say in your answer and in your pull request that ${commit} must be merged `
    + "before your branch. "
    + `${pushed ? "Your branch is pushed already: if this gave it a commit, push that same branch again, without "
      + "forcing, where your user lets you push, or say in your answer that it is not pushed. " : ""}`
    + "Do not push or change another branch for this.";
}

// Asked once for two branches, so an agent that still works on its own has nothing to do but end its turn.
export const readyText = worktree => "ACC landing: another session changed the same files as you on a branch of its own in "
  + `this repository. If your branch ${whereText(worktree)} is finished, commit it and run \`acc landing ready --worktree `
  + `${worktree}\` with the arguments of your ACC hook header: ACC then checks whether the two merge. If you still work on `
  + "it, or your user still has to check it, do nothing: end your turn without repeating your answer. ACC does not ask "
  + "this again about these two branches.";

export const commitText = worktree => `${ON}Before you finish: other sessions work in this repository on their own `
  + `tasks and will build on your result. Commit your work on your current branch ${whereText(worktree)}, without files `
  + "that do not belong to it. In the commit message say what your task required, including names and signatures "
  + "others must keep. Then finish.";
