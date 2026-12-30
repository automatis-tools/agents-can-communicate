import { isLandingOn, writeLandingEnabled } from "./landing-settings.mjs";

/** `acc landing on|off|status`: the choice belongs to the workspace, not to one session. `ready` is a session's. */
export async function runLandingCommand({ options, context }) {
  if (options.subcommand === "ready") return (await import("./landing-ready.mjs")).runLandingReady({ options, context });
  const { root } = context.paths;
  if (options.subcommand !== "status") await writeLandingEnabled(root, options.subcommand === "on");
  const enabled = await isLandingOn(root);
  return { data: { enabled }, text: enabled
    ? "landing on: sessions here make their branches merge with each other's finished work once a branch is pushed or a session says it is ready"
    : "landing off" };
}
