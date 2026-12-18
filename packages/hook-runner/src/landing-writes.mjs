import { readlink, realpath } from "node:fs/promises";
import path from "node:path";

// The places a session's tool calls name to write outside its home (landing.mjs). Such a write counts
// as a visit where it lands, from when the call is noted until the call is known to be over.

// Where a write to `file` lands, also where it does not exist yet: found as the system finds it, one
// name after another, each link followed before a ".." that comes after it, and each name that is
// there spelt as the system keeps it. Null after more links than any system follows.
export async function realDir(file) {
  const existing = await realpath(file).catch(() => null);
  if (existing !== null) return existing;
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

// What a new turn keeps of the places the session named to write: nothing of a turn it knows to be
// another, and otherwise all of them, carried into it.
export function retired(known, turnId) {
  const writing = known?.writing ?? [];
  if (turnId !== null && known?.writingIn != null && known.writingIn !== turnId) return { writing: [], writingCarried: false };
  return { writing, writingCarried: writing.length > 0 };
}
