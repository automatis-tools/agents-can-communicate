import { constants } from "node:fs";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { COMMIT_ID, gitIn, NO_PROGRAMS } from "./landing-git.mjs";

// Whether a branch and a commit merge, as Git in the repository finds. Like every other read of
// landing, it writes no object to the repository and runs none of its programs.

// Settings that change what a merge finds or whether it runs: a driver, the default one, renames,
// renormalizing, fast-forward only, attributes from elsewhere.
const MERGE_SETTINGS = "^(merge\\.(default|ff|renormalize|renames|directoryrenames|renamelimit)"
  + "|merge\\..+\\.(driver|recursive)|core\\.attributesfile|diff\\.(renames|renamelimit))$";
// A pipe is opened without waiting for a writer, and a link is not followed.
const AT_ONCE = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
// More than this of a file is no attributes file or shallow boundary a person keeps.
const FILE_BYTES = 1 << 20;

/**
 * Whether the commits `ours` and `theirs` merge without a conflict in both orders, as Git in the
 * repository finds: null when that is not known. Git runs in a temporary repository of ACC's own, which
 * borrows the repository's objects, its shallow boundary and its own attributes file, and is removed
 * after: the repository gets no object, and no configuration is read, so no driver or filter it names
 * runs. Where a setting would change what the merge finds, nothing is known. Each order takes the
 * attributes of the commit it starts at, and merges both with and without the person's and the system's.
 */
export async function mergesCleanly({ worktree, commonDir, deadlineAt }, ours, theirs) {
  if (!COMMIT_ID.test(ours) || !COMMIT_ID.test(theirs) || ours.length !== theirs.length) return null;
  let dir = null;
  try {
    // Exit code 1: none of them is set.
    if (await (await gitIn(worktree, deadlineAt)).ask("config", "--get-regexp", MERGE_SETTINGS) !== null) return null;
    dir = await mkdtemp(path.join(tmpdir(), "acc-landing-trial-"));
    for (const sub of ["objects", "refs", "info"]) await mkdir(path.join(dir, sub));
    await writeFile(path.join(dir, "HEAD"), "ref: refs/heads/acc-trial\n");
    await writeFile(path.join(dir, "config"), "[core]\n\trepositoryformatversion = 1\n\tbare = true\n"
      + `[extensions]\n\tobjectFormat = ${ours.length === 40 ? "sha1" : "sha256"}\n`);
    // A path with no file stands for the person's settings, and for their attributes in one check: Git
    // skips a missing file, while Git for Windows cannot open os.devNull (\\.\nul).
    const none = path.join(dir, "none"), outsideFile = path.join(dir, "attributes");
    const isolated = { GIT_DIR: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: none };
    // The system's and the person's attributes, read as the repository's own are: Git gets a copy.
    const where = await gitIn(dir, deadlineAt, NO_PROGRAMS, isolated), outside = [];
    for (const name of ["GIT_ATTR_SYSTEM", "GIT_ATTR_GLOBAL"]) {
      // Exit code 1: Git knows no such file, as without a home.
      const at = await where.ask("var", name);
      const text = at === null ? Buffer.alloc(0) : await readPlain(at.replace(/\r?\n$/, ""));
      if (text === null) return null;
      // Git skips a byte order mark at the start of each file, which would sit inside the copy. A line end
      // before each file parts them, and before the first keeps Git from taking a path's mark for the copy's own.
      if (text.length > 0) outside.push(Buffer.from("\n"), text.subarray(0, 3).equals(BOM) ? text.subarray(3) : text);
    }
    if (outside.length > 0) await writeFile(outsideFile, Buffer.concat(outside));
    for (const file of [["info", "attributes"], ["shallow"]]) {
      if (!await copyPlain(path.join(commonDir, ...file), path.join(dir, ...file))) return null;
    }
    const clean = async (from, to, theirAttributes) => {
      // Quoted, a path can hold the list separator and a line end.
      const git = await gitIn(dir, deadlineAt, [...NO_PROGRAMS, ["core.attributesFile", theirAttributes ? outsideFile : none]], {
        ...isolated, GIT_ATTR_NOSYSTEM: "1", GIT_ATTR_SOURCE: from, GIT_ALTERNATE_OBJECT_DIRECTORIES: quoted(path.join(commonDir, "objects")) });
      // Exit code 1: a conflict. Without --quiet: with it, Git 2.56 crashes where two merge bases need one of their own.
      return await git.ask("merge-tree", "--write-tree", "--no-messages", from, to) !== null;
    };
    // A pair merges for every session only if it merges with the person's own attributes and without them.
    for (const theirAttributes of outside.length > 0 ? [false, true] : [false]) {
      if (!await clean(ours, theirs, theirAttributes) || !await clean(theirs, ours, theirAttributes)) return false;
    }
    return true;
  } catch {
    return null;
  } finally {
    if (dir !== null) await rm(dir, { recursive: true, force: true });
  }
}

// A file of the repository's own, copied if it is there: false for anything but a plain file of
// at most FILE_BYTES.
async function copyPlain(from, to) {
  const text = await readPlain(from);
  if (text?.length > 0) await writeFile(to, text);
  return text !== null;
}

// What a file holds, empty where there is none: null for anything but a plain file of at most
// FILE_BYTES, counted as it is read.
async function readPlain(from) {
  const file = await open(from, AT_ONCE).catch(error => error.code === "ENOENT" || error.code === "ENOTDIR" ? undefined : null);
  if (file === undefined) return Buffer.alloc(0);
  if (file === null) return null;
  try {
    if (!(await file.stat()).isFile()) return null;
    const buffer = Buffer.alloc(FILE_BYTES + 1);
    let length = 0;
    for (let read = -1; read !== 0 && length <= FILE_BYTES; length += read) {
      ({ bytesRead: read } = await file.read(buffer, length, buffer.length - length, length));
    }
    return length > FILE_BYTES ? null : buffer.subarray(0, length);
  } finally {
    await file.close();
  }
}

// A path as Git reads a C-quoted one.
const quoted = value => `"${value.replace(/[\\"]/g, char => `\\${char}`).replace(/\n/g, "\\n").replace(/\t/g, "\\t")
  .replace(/\r/g, "\\r")}"`;
