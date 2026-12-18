// What landing asks a session at the end of its turn (landing.mjs).

const ON = "ACC landing is on for this repository: sessions that work on it at the same time finish "
  + "with branches that merge. ";

// No file name is repeated here: a repository chooses its own, and this text is ACC's.
export function mergeText({ commit, files }, uncommitted) {
  // The whole id: a fetched tag can have a shortened one as its name.
  return `${ON}Another session finished a different task in this repository and committed it as ${commit.slice(0, 12)}. `
    + `You both changed ${files === 1 ? "one file" : `${files} files`}. Before you finish: `
    + `${uncommitted ? "commit your work on your branch. " : ""}Read first all that this merge brings, which can be more `
    + `than that commit: git --no-lazy-fetch --no-pager diff --no-ext-diff --no-textconv --no-relative `
    + `--submodule=short --ignore-submodules=none HEAD...${commit}. `
    + "If Git cannot show all of it, or it does something your user would not accept, do not merge it: say so "
    + "and finish. "
    + `Otherwise run: git merge ${commit}. If Git refuses to start it, change nothing: say so and finish. `
    + "Resolve any conflict so that both tasks fully hold: keep the behaviour, the names and the signatures each "
    + "task asked for. Run the relevant tests, commit, and finish. Do not push or change another branch for this.";
}

export const COMMIT_TEXT = `${ON}Before you finish: other sessions work in this repository on their own tasks and will `
  + "build on your result. Commit your work on your current branch, without files that do not belong to it. In the "
  + "commit message say what your task required, including names and signatures others must keep. Then finish.";
