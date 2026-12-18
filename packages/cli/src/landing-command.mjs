import { readLandingPeriod, writeLandingEnabled } from "./landing-settings.mjs";

/** `acc landing on|off|status`: the choice belongs to the workspace, not to one session. */
export async function runLandingCommand({ options, context }) {
  const { root } = context.paths;
  if (options.subcommand !== "status") await writeLandingEnabled(root, options.subcommand === "on");
  const enabled = await readLandingPeriod(root) !== null;
  return { data: { enabled }, text: enabled
    ? "landing on: sessions here commit and merge each other's finished work before they end a turn"
    : "landing off" };
}
