import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { CLIENT_COMMANDS, clientFreePath, entryFile, holdsClient, nodeOnlyDirectory }
  from "../../scripts/client-free-path.mjs";

// Windows runs a client through an extension, and a link there needs a privilege:
// a directory with a client is left out whole.
const windows = process.platform === "win32";
const windowsCommands = CLIENT_COMMANDS.flatMap(command => [command, `${command}.cmd`, `${command}.exe`]);

// A test started without the suite's runner can have clients on its PATH. What
// stands in for their directories lasts as long as this process. mkdtemp gives the
// parent to this user alone: whoever could write there could put a client back.
const links = windows ? null : mkdtempSync(path.join(tmpdir(), "acc-test-path-"));
if (links !== null) process.once("exit", () => rmSync(links, { recursive: true, force: true }));

/** A directory that runs this Node and holds no client, although an npm install
 * puts a client beside node. Windows has only Node's own. */
export function nodeDirectory(env = process.env, { execPath = process.execPath } = {}) {
  const own = path.dirname(execPath);
  if (windows || !holdsClient(own)) return own;
  const runsThisNode = directory => {
    try { return realpathSync(entryFile(directory, "node")) === realpathSync(execPath); } catch { return false; }
  };
  return (env.PATH ?? "").split(path.delimiter).find(directory => path.isAbsolute(directory)
    && !holdsClient(directory) && runsThisNode(directory)) ?? nodeOnlyDirectory(links, execPath);
}

/**
 * A PATH for a test that runs `acc install` in a throwaway home.
 *
 * Live delivery is on by default, so an install that detects a real Codex starts
 * that client's service, and the service outlives the test and writes into the
 * home it is removing. CI has no clients; this makes a developer machine match.
 */
export function pathWithoutClients(env = process.env) {
  const searchPath = env.PATH ?? "";
  const kept = windows ? searchPath.split(path.delimiter)
    .filter(directory => path.isAbsolute(directory) && !holdsClient(directory, windowsCommands))
    : [clientFreePath(searchPath, { links })].filter(Boolean);
  return [nodeDirectory(env), ...kept].join(path.delimiter);
}
