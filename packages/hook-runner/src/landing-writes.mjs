import { readlink, realpath } from "node:fs/promises";
import path from "node:path";

// The places a session's tool calls name to write outside its home (landing.mjs). Such a write counts
// as a visit where it lands, from when the call is noted until the call is known to be over.

// Where a write to `target`, named from `dir`, lands, also where it does not exist yet: found as the system finds it, one
// name after another, each link followed before a ".." that comes after it, and each name that is
// there spelt as the system keeps it. Null after more links than any system follows.
export async function realDir(dir, target, platform = process.platform) {
  if (platform === "win32") return windowsPlace(dir, target);
  // Joined as written: a ".." after a link is taken where the link leads, as the system takes it.
  const file = path.isAbsolute(target) ? target : dir + path.sep + target;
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
    if (++links > LINKS) return null;
    if (path.isAbsolute(target)) at = path.parse(target).root;
    names.unshift(...namesOf(path.isAbsolute(target) ? target.slice(at.length) : target));
  }
  return at;
}
const LINKS = 40;

// On Windows a write target is read by its name alone, and nothing on the way is opened: a directory
// there can become a link to another machine at any time, and opening a share can hand the user's
// credentials to whoever serves it. So a link in the target is not followed. A local path in the
// `\\?\C:\` or `\\.\C:\` form is that path; a share or a device is no place in any home.
function windowsPlace(dir, target) {
  const local = target.replace(/^[\\/]{2}[?.][\\/](?=[A-Za-z]:[\\/])/, "");
  return /^[\\/]{2}/.test(local) ? null : path.win32.resolve(dir, local);
}
