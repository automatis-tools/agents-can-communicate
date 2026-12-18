import { readlink, realpath } from "node:fs/promises";
import path from "node:path";

// The places a session's tool calls name to write outside its home (landing.mjs). Such a write counts
// as a visit where it lands, from when the call is noted until the call is known to be over.

// Where a write to `file` lands, also where it does not exist yet: found as the system finds it, one
// name after another, each link read before it is followed and before a ".." that comes after it, and
// each name that is there spelt as the system keeps it. Null after more links than any system
// follows, and for a place on another machine, which is never opened, not even through a link: on
// Windows, opening a share can hand the user's credentials to whoever serves it.
export async function realDir(file, platform = process.platform) {
  if (remote(file, platform)) return null;
  const namesOf = value => value.split(path.sep).filter(name => name !== "" && name !== ".");
  let at = path.parse(file).root, links = 0;
  const names = namesOf(file.slice(at.length));
  while (names.length > 0) {
    const name = names.shift();
    if (name === "..") { at = path.dirname(at); continue; }
    const target = await readlink(path.join(at, name)).catch(() => null);
    if (target === null) {
      at = await realpath(path.join(at, name)).catch(() => path.join(at, name));
      continue;
    }
    if (++links > LINKS || remote(target, platform)) return null;
    if (path.isAbsolute(target)) at = path.parse(target).root;
    names.unshift(...namesOf(path.isAbsolute(target) ? target.slice(at.length) : target));
  }
  return at;
}
const LINKS = 40;

/** A UNC or device path on Windows: `\\server\share`, `\\?\…`, `\\.\…`, in either slash. */
export const remote = (value, platform) => platform === "win32" && /^[\\/]{2}/.test(value);
