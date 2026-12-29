import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { AccError, EXIT } from "@agents-can-communicate/protocol";
import { runExecutable } from "@agents-can-communicate/adapter-sdk";

import { hermeticEnv, installedGit } from "./git-probe.mjs";
import { landingDir, readLandingPeriod, isLandingOn, withLandingWriter, writeLandingFile } from "./landing-settings.mjs";

// `acc landing ready`: a session says that its branch is finished. Git shows that only for a branch that is
// pushed (docs/design/2026-12-29-landing-when-ready.md). The end of this turn judges the branch; a new turn
// takes the word back.

const refuse = (code, message, reasonCode, details = {}) => new AccError(code, message, { reasonCode, ...details });
const fold = value => process.platform === "win32" ? value.toLowerCase() : value;
const same = (one, other) => typeof one === "string" && fold(one) === fold(other);

/** The worktree and the branch at `dir`, as the hooks name them. */
async function branchAt(dir) {
  const git = async (...args) => (await runExecutable(await installedGit(), args,
    { cwd: dir, env: hermeticEnv(), windowsHide: true })).stdout.replace(/\r?\n$/, "");
  let worktree, branch;
  try {
    worktree = await realpath(await git("rev-parse", "--show-toplevel"));
    branch = await git("symbolic-ref", "--quiet", "HEAD");
  } catch {
    throw refuse(EXIT.CONFLICT, `${dir} is not on a branch of a Git repository; name its worktree with --worktree`,
      "landing_no_branch");
  }
  return { worktree, branch };
}

/** Note in the session's running turn that its branch in `worktree` is finished. */
export async function markReady(root, { sessionId, worktree, branch }) {
  await withLandingWriter(root, async () => {
    const file = path.join(landingDir(root), "state.json");
    let state = null;
    try { state = JSON.parse(await readFile(file, "utf8")); }
    catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
    const entry = state?.sessions?.[sessionId], turn = entry?.turn;
    if (!turn || turn.period !== await readLandingPeriod(root)) {
      throw refuse(EXIT.CONFLICT, "ACC has not noted this session's running turn, so its end judges nothing; "
        + "try again in your next turn", "landing_turn_unnoted");
    }
    if (!(turn.places ?? []).some(place => same(place.worktree, worktree))) {
      throw refuse(EXIT.CONFLICT, `ACC has not seen this session work in ${worktree}; run a command from that `
        + "directory, then repeat this one", "landing_place_unnoted", { worktree });
    }
    const ready = [...(turn.ready ?? []).filter(item => !same(item.worktree, worktree)), { worktree, branch }];
    await writeLandingFile(file, { ...state, sessions: { ...state.sessions, [sessionId]: { ...entry, turn: { ...turn, ready } } } });
  });
}

export async function runLandingReady({ options, context, cwd = process.cwd() }) {
  const { root } = context.paths;
  const session = await context.service.locateSession(options.session);
  if (session?.record.state !== "open" || session.record.generation !== options.generation) {
    throw refuse(EXIT.CONFLICT, "this session is closed or was replaced; use the latest ACC hook header",
      "caller_generation_mismatch", { sessionId: options.session });
  }
  if (!await isLandingOn(root)) throw refuse(EXIT.CONFLICT, "landing is off in this workspace", "landing_off");
  const at = await branchAt(path.resolve(cwd, options.worktree ?? "."));
  await markReady(root, { sessionId: options.session, ...at });
  const branch = at.branch.replace(/^refs\/heads\//, "");
  return { data: { ready: true, worktree: at.worktree, branch }, text: `ready: ${branch}. End your turn when you are `
    + "done: ACC then compares this branch with the finished branches of other sessions, and asks for a trial merge "
    + "only where both changed the same file." };
}
