// The suite must not start the clients installed on the machine that runs it.
// CI has none, so no test needs one, and a real client keeps working after a
// probe has stopped waiting for it: one was still unpacking itself into a
// fixture's home while the test removed it.
//
// A client shares its directory with other commands: an npm install puts it
// beside node. Such a directory is replaced by one with links to everything else.
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync,
  unlinkSync } from "node:fs";
import path from "node:path";

/** The command of every adapter's client. A test compares it with the adapters;
 * the runner does not load them for seven names. */
export const CLIENT_COMMANDS = Object.freeze(["agy", "claude", "codex", "gemini", "grok", "kimi", "pi"]);

/** `name` in a PATH entry, as an exec finds it. path.join would take `link/..` out
 * before the file system has followed the link, and so name another directory. */
export const entryFile = (entry, name) => `${entry}${path.sep}${name}`;

// Looked up as an exec would: a directory can be searched without being readable,
// and macOS finds `Codex` under `codex`. A broken link counts; it may be repaired.
const holds = (directory, command) => {
  try { return lstatSync(entryFile(directory, command)) !== undefined; } catch { return false; }
};
export const holdsClient = (directory, commands = CLIENT_COMMANDS) =>
  commands.some(command => holds(directory, command));

function newDirectory(links) {
  mkdirSync(links, { recursive: true });
  return mkdtempSync(path.join(links, "path-"));
}

/** Link `name`, or call `taken` where `links` does not tell it from a name that is there already. */
function link(target, name, taken) {
  try { symlinkSync(target, name); } catch (error) {
    if (error.code !== "EEXIST") throw error;
    taken();
  }
}

/**
 * A directory with links to what `entry` holds, without the clients. A command can
 * look for its own files from the path it was started by, as `../../lib`, so the
 * replacement has the same directories above it, with links to all that is in them.
 */
function standIn(entry, links, commands) {
  // The system's own: realpathSync takes `link/..` out of the text first.
  const real = realpathSync.native(entry);
  const top = newDirectory(links);
  // A link can lead to a directory that PATH itself cannot name.
  const inside = directory => path.join(top, directory.replaceAll(path.delimiter, "_"));
  mkdirSync(inside(real), { recursive: true });
  for (const name of readdirSync(entry)) {
    if (commands.includes(name.toLowerCase())) continue;
    // One of two commands must never run in place of the other.
    link(entryFile(entry, name), path.join(inside(real), name), () => {
      throw new Error(`${entry} has two commands that ${links} cannot tell apart: ${name}`);
    });
  }
  for (let below = real; below !== path.dirname(below); below = path.dirname(below)) {
    const above = path.dirname(below);
    let names = [];
    try { names = readdirSync(above); } catch { /* Only what may be listed can be linked. */ }
    for (const name of names) {
      if (name === path.basename(below)) continue;
      const at = path.join(inside(above), name);
      link(path.join(above, name), at, () => {
        // Neither is there, rather than one under the other's name.
        if (!lstatSync(at).isSymbolicLink()) return;
        unlinkSync(at);
        symlinkSync("ambiguous", at);
      });
    }
  }
  return inside(real);
}

/**
 * `searchPath` without the clients. The replacement directories go into `links`,
 * which belongs to the caller; a directory with no client stays as it is.
 *
 * An empty or relative entry is left out: it names a directory of whichever
 * process searches it, and a test starts processes where a client may be.
 */
export function clientFreePath(searchPath, { links, commands = CLIENT_COMMANDS }) {
  const entries = searchPath.split(path.delimiter).filter(entry => path.isAbsolute(entry));
  const replaced = new Map();
  for (const entry of new Set(entries)) {
    if (holdsClient(entry, commands)) replaced.set(entry, standIn(entry, links, commands));
  }
  return entries.map(entry => replaced.get(entry) ?? entry).join(path.delimiter);
}

/** A directory in `links` with `node` alone, which runs `execPath`. */
export function nodeOnlyDirectory(links, execPath = process.execPath) {
  const directory = newDirectory(links);
  symlinkSync(execPath, path.join(directory, "node"));
  return directory;
}

/**
 * The environment for the test processes. The last entry of its PATH runs this
 * Node: a runner started by its path need not have it on PATH, and Node's own
 * directory can hold a client. Where nothing is set, exec searches /usr/bin and
 * /bin.
 *
 * Windows keeps its PATH: a link needs a privilege there, and its CI has no
 * clients. ACC_REAL_CLIENTS=1 asks for the clients on PATH, so it keeps them.
 */
export function withoutClients(env, { links, platform = process.platform, execPath = process.execPath }) {
  if (platform === "win32" || env.ACC_REAL_CLIENTS === "1") return env;
  const searchPath = clientFreePath(env.PATH ?? "/usr/bin:/bin", { links });
  return { ...env, PATH: [searchPath, nodeOnlyDirectory(links, execPath)].filter(Boolean).join(path.delimiter) };
}
