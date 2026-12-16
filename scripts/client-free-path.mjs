// The suite must not start the clients installed on the machine that runs it.
// CI has none, so no test needs one, and a real client keeps working after a
// probe has stopped waiting for it: one was still unpacking itself into a
// fixture's home while the test removed it.
//
// A client shares its directory with other commands: an npm install puts it
// beside node. Such a directory is replaced by one of links to everything else.
import { mkdir, readdir, symlink } from "node:fs/promises";
import path from "node:path";

import { ADAPTER_IDS, loadAdapters } from "../packages/cli/src/adapter-catalog.mjs";

export async function clientCommands() {
  return Object.values(await loadAdapters(ADAPTER_IDS)).map(adapter => adapter.client.command);
}

/** `searchPath` without `commands`. The directories of links go into `links`,
 * which belongs to the caller; a directory with no client stays as it is. */
export async function clientFreePath(searchPath, { commands, links }) {
  const replaced = new Map();
  for (const entry of new Set(searchPath.split(path.delimiter))) {
    // An empty entry is the working directory, and many PATHs name a missing one.
    const names = entry === "" ? [] : await readdir(entry).catch(() => []);
    if (!names.some(name => commands.includes(name))) continue;
    const directory = path.join(links, String(replaced.size));
    await mkdir(directory, { recursive: true });
    await Promise.all(names.filter(name => !commands.includes(name))
      .map(name => symlink(path.resolve(entry, name), path.join(directory, name))));
    replaced.set(entry, directory);
  }
  return searchPath.split(path.delimiter).map(entry => replaced.get(entry) ?? entry)
    .join(path.delimiter);
}

/**
 * The environment for the test processes. Windows keeps its PATH: a link needs a
 * privilege there, and its CI has no clients. ACC_REAL_CLIENTS=1 asks for the
 * clients on PATH, so it keeps them.
 */
export async function withoutClients(env, { links, platform = process.platform }) {
  if (platform === "win32" || env.ACC_REAL_CLIENTS === "1" || !env.PATH) return env;
  return { ...env, PATH: await clientFreePath(env.PATH, { commands: await clientCommands(), links }) };
}
