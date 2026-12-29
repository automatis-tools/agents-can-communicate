import { isLandingOn, writeLandingEnabled } from "./landing-settings.mjs";

/** `acc landing on|off|status`: the choice belongs to the workspace, not to one session. */
export async function runLandingCommand({ options, context }) {
  const { root } = context.paths;
  if (options.subcommand !== "status") await writeLandingEnabled(root, options.subcommand === "on");
  const enabled = await isLandingOn(root);
  return { data: { enabled }, text: enabled
    ? "landing on: sessions here make their branches merge with each other's finished work once they are pushed (without a remote, at the end of a turn)"
    : "landing off" };
}
