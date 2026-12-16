import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

import { clientCommands } from "../../scripts/client-free-path.mjs";

const CLIENTS = await clientCommands();
const holdsClient = dir => CLIENTS.some(client =>
  [client, `${client}.cmd`, `${client}.exe`].some(name => existsSync(path.join(dir, name))));
const directoriesOf = env => (env.PATH ?? "").split(path.delimiter).filter(dir => dir !== "");

/**
 * A PATH directory that runs this Node and holds no client. An npm install puts
 * a client beside node, so this Node's own directory can hold one; the suite's
 * runner puts a directory without it on PATH. Only a test started without the
 * runner can fall back to the directory that holds one.
 */
export function nodeDirectory(env = process.env, { execPath = process.execPath } = {}) {
  const own = path.dirname(execPath);
  if (!holdsClient(own)) return own;
  const runsThisNode = dir => {
    try { return realpathSync(path.join(dir, "node")) === realpathSync(execPath); } catch { return false; }
  };
  return directoriesOf(env).find(dir => !holdsClient(dir) && runsThisNode(dir)) ?? own;
}

/**
 * A PATH for a test that runs `acc install` in a throwaway home.
 *
 * Live delivery is on by default, so an install that detects a real Codex starts
 * that client's service, and the service outlives the test and writes into the
 * home it is removing. CI has no clients; this makes a developer machine match.
 */
export function pathWithoutClients(env = process.env) {
  return [nodeDirectory(env), ...directoriesOf(env).filter(dir => !holdsClient(dir))].join(path.delimiter);
}
