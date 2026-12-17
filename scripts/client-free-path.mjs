// The suite must not start the clients installed on the machine that runs it.
// CI has none, so no test needs one, and a real client keeps working after a
// probe has stopped waiting for it: one was still unpacking itself into a
// fixture's home while the test removed it.
//
// A client shares its directory with other commands: an npm install puts it
// beside node. Such a directory is replaced by one with everything else in it.
import { accessSync, closeSync, constants, lstatSync, mkdirSync, mkdtempSync, openSync, readSync,
  readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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

// `#!/usr/bin/node`, or the command that env starts after its own options and
// assignments: `#!/usr/bin/env -S NODE_PATH=/opt/lib node --flag`.
function interpreter(shebang) {
  const [program, ...words] = shebang.slice(2).trim().replace(/ -S(?=\S)/, " -S ").split(/\s+/);
  if (path.basename(program) !== "env") return path.basename(program);
  while (/^-|=/.test(words[0])) words.splice(0, /^-[uCP]$/.test(words[0]) ? 2 : 1);
  return path.basename(words[0] ?? "");
}

function needsItsPath(file) {
  let descriptor;
  try {
    // Opening a pipe would wait for its writer.
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    descriptor = openSync(file, "r");
    const head = Buffer.alloc(256);
    const [first] = head.toString("latin1", 0, readSync(descriptor, head)).split("\n");
    return first.startsWith("#!") && !["node", "nodejs"].includes(interpreter(first));
  } catch { return false; } finally { if (descriptor !== undefined) closeSync(descriptor); }
}

const shellWord = value => `'${value.replaceAll("'", "'\\''")}'`;

// A script finds its own files from the path it was started by, so it is started
// by its real one. A program gets a link: it can act on the name it was called. So
// does a script for Node, which follows the link itself, and which ACC starts as
// `node <npm on PATH>`.
function stand(file, replacement) {
  if (needsItsPath(file)) {
    writeFileSync(replacement, `#!/bin/sh\nexec ${shellWord(file)} "$@"\n`, { mode: 0o755 });
  } else symlinkSync(file, replacement);
}

function newDirectory(links) {
  mkdirSync(links, { recursive: true });
  return mkdtempSync(path.join(links, "path-"));
}

/**
 * `searchPath` without the clients. The replacement directories go into `links`,
 * which belongs to the caller; a directory with no client stays as it is.
 *
 * An empty or relative entry is left out: it names a directory of whichever
 * process searches it, and a test starts processes where a client may be.
 */
export function clientFreePath(searchPath, { links }) {
  const entries = searchPath.split(path.delimiter).filter(entry => path.isAbsolute(entry));
  const replaced = new Map();
  for (const entry of new Set(entries)) {
    if (!holdsClient(entry)) continue;
    const directory = newDirectory(links);
    for (const name of readdirSync(entry)) {
      if (!CLIENT_COMMANDS.includes(name.toLowerCase())) stand(entryFile(entry, name), path.join(directory, name));
    }
    replaced.set(entry, directory);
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
