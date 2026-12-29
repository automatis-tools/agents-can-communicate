import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { checksOf } from "../src/landing-decide.mjs";
import { mergesCleanly } from "../src/landing-merge.mjs";
import { OLD_GIT, repository } from "./landing-fixture.mjs";

// After a trial merge the branch never holds the other's commit: what was checked is remembered.

async function trial(t) {
  const fixture = await repository(t);
  const { write, commit, stop } = fixture;
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const landed = await commit("a");
  assert.equal(await stop("a"), "");
  await write("b", "shared.txt", "uno\ntwo\nthree\n");
  await commit("b");
  assert.ok((await stop("b")).includes(`git merge ${landed} there`));
  return { ...fixture, landed };
}

test("a branch checked against a commit is not asked about it again while its new commits leave the common files alone", { skip: OLD_GIT }, async t => {
  const { write, commit, stop, turn, landed } = await trial(t);
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  await turn("b");
  await write("b", "other.txt", "b's\n");
  await commit("b");
  assert.equal(await stop("b"), "");
  await turn("b");
  await write("b", "shared.txt", "uno\ndos\nthree\n");
  await commit("b");
  assert.ok((await stop("b")).includes(`git merge ${landed} there`), "a new change to a common file is checked again");
});

test("a declined trial is no check: the other side is asked about it later", { skip: OLD_GIT }, async t => {
  const { write, commit, stop, turn, git, side } = await trial(t);
  assert.equal(await stop("b"), "", "a session that ends again without doing it decided so");
  const declined = (await git(side.b, "rev-parse", "HEAD")).trim();
  await turn("a");
  await write("a", "other.txt", "a's\n");
  await commit("a");
  assert.ok((await stop("a")).includes(`git merge ${declined} there`), "nobody checked the two branches");
});

test("after one side made its branch merge with the other, the other is not asked about it", { skip: OLD_GIT }, async t => {
  const { write, commit, stop, turn } = await trial(t);
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  const kept = await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  await turn("a");
  await write("a", "other.txt", "a's\n");
  await commit("a");
  assert.equal(await stop("a"), "", "b checked a's branch, and a changed no common file since");
  await turn("a");
  await write("a", "shared.txt", "ONE\nTWO\nthree\n");
  await commit("a");
  assert.equal(await stop("a"), "", "a new change to a common file that Git still merges asks nothing");
  await turn("a");
  await write("a", "shared.txt", "ONE\nTWO\nTHREE\n");
  await commit("a");
  assert.ok((await stop("a")).includes(`git merge ${kept} there`), "a new change that conflicts is checked again");
});

test("after a check, the other side's later commits on other files ask nothing again", { skip: OLD_GIT }, async t => {
  const { write, commit, stop, turn } = await trial(t);
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  await turn("a");
  await write("a", "other.txt", "a's\n");
  await commit("a");
  assert.equal(await stop("a"), "");
  await turn("b");
  await write("b", "b.txt", "b's\n");
  await commit("b");
  assert.equal(await stop("b"), "", "a's new commit changed none of b's files");
});

// The loose objects of a repository: what a command that writes objects adds.
const objectsOf = async repo => (await readdir(path.join(repo, ".git", "objects"), { recursive: true }))
  .filter(name => /^[0-9a-f]{2}[\\/][0-9a-f]+$/.test(name)).sort();

test("checking a pair writes no object to the repository", { skip: OLD_GIT }, async t => {
  const { repo, write, commit, stop, state } = await trial(t);
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  const kept = await commit("b", "keep apart");
  const before = await objectsOf(repo);
  assert.equal(await stop("b"), "");
  assert.deepEqual(await objectsOf(repo), before);
  assert.ok(Object.values((await state()).sessions).some(item => item.checked.some(pair => pair.head === kept)));
});

test("a repository with merge settings of its own runs none of them and records no check", { skip: OLD_GIT }, async t => {
  const { repo, base, git, write, commit, stop, state } = await trial(t);
  const marker = path.join(base, "driver-ran");
  await git(repo, "config", "merge.mark.driver", `touch '${marker}'; false`);
  await writeFile(path.join(repo, ".git", "info", "attributes"), "* merge=mark\n");
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  assert.equal(existsSync(marker), false, "Git reads none of the repository's configuration for it");
  assert.ok(Object.values((await state()).sessions).every(item => item.checked.length === 0),
    "a merge the check cannot make as the repository would is no check");
});

test("a repository whose default merge is binary records no check", { skip: OLD_GIT }, async t => {
  const { repo, git, write, commit, stop, state } = await trial(t);
  await git(repo, "config", "merge.default", "binary");
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  assert.ok(Object.values((await state()).sessions).every(item => item.checked.length === 0));
});

test("an attributes file that is a pipe leaves the merge unknown and the check on time", { skip: OLD_GIT || process.platform === "win32" }, async t => {
  const { repo, side, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", "shared.txt", "one\ntwo\nTHREE\n");
  const theirs = await commit("b");
  await mkdir(path.join(repo, ".git", "info"), { recursive: true });
  await promisify(execFile)("mkfifo", [path.join(repo, ".git", "info", "attributes")]);
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 3_000 };
  const outcome = await Promise.race([mergesCleanly(here, ours, theirs),
    new Promise(resolve => setTimeout(resolve, 10_000, "stuck").unref())]);
  assert.equal(outcome, null);
});

test("a repository that merges only by fast-forward records no check", { skip: OLD_GIT }, async t => {
  const { repo, git, write, commit, stop, state } = await trial(t);
  await git(repo, "config", "merge.ff", "only");
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  assert.ok(Object.values((await state()).sessions).every(item => item.checked.length === 0));
});

test("an attributes file larger than one a person keeps leaves the merge unknown", { skip: OLD_GIT }, async t => {
  const { repo, side, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", "shared.txt", "one\ntwo\nTHREE\n");
  const theirs = await commit("b");
  const attributes = path.join(repo, ".git", "info", "attributes");
  await mkdir(path.dirname(attributes), { recursive: true });
  await writeFile(attributes, "");
  await truncate(attributes, 2 << 20);
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, ours, theirs), null);
  await truncate(attributes, 0);
  assert.equal(await mergesCleanly(here, ours, theirs), true);
});

test("the check reads none of the person's own Git settings", { skip: OLD_GIT }, async t => {
  const { repo, side, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", "shared.txt", "one\ntwo\nTHREE\n");
  const theirs = await commit("b");
  // A value Git refuses to read: a check that read this file would end in an error.
  const home = path.join(repo, "..", "home");
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, ".gitconfig"), "[core]\n\tabbrev = nonsense\n");
  const before = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (before === undefined) delete process.env.HOME; else process.env.HOME = before; });
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, ours, theirs), true);
});

test("the person's own attributes make no conflicting pair clean", { skip: OLD_GIT }, async t => {
  const { repo, side, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", "shared.txt", "uno\ntwo\nthree\n");
  const theirs = await commit("b");
  // Git reads this file when no core.attributesFile is set: here it would join both edits.
  const home = path.join(repo, "..", "home");
  await mkdir(path.join(home, ".config", "git"), { recursive: true });
  await writeFile(path.join(home, ".config", "git", "attributes"), "shared.txt merge=union\n");
  const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  t.after(() => {
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, ours, theirs), false);
});

test("a pair the person's own attributes keep from merging is not clean", { skip: OLD_GIT }, async t => {
  const { repo, side, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", "shared.txt", "one\ntwo\nTHREE\n");
  const theirs = await commit("b");
  // As text the two edits join; the person's Git merges this file as a whole and stops.
  const home = path.join(repo, "..", "home");
  await mkdir(path.join(home, ".config", "git"), { recursive: true });
  await writeFile(path.join(home, ".config", "git", "attributes"), "shared.txt -merge\n");
  const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  t.after(() => {
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, ours, theirs), false);
});

test("a pipe at the person's attributes file leaves the merge unknown and the check on time", { skip: OLD_GIT || process.platform === "win32" }, async t => {
  const { repo, side, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", "shared.txt", "one\ntwo\nTHREE\n");
  const theirs = await commit("b");
  const home = path.join(repo, "..", "home");
  await mkdir(path.join(home, ".config", "git"), { recursive: true });
  await promisify(execFile)("mkfifo", [path.join(home, ".config", "git", "attributes")]);
  const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  t.after(() => {
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const began = Date.now();
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: began + 20_000 };
  assert.equal(await mergesCleanly(here, ours, theirs), null);
  assert.ok(Date.now() - began < 10_000, "no Git waits for a writer of the pipe");
});

test("the merge checks of a turn's end keep to the time they are given", { skip: OLD_GIT }, async t => {
  const { repo, side, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", "shared.txt", "one\ntwo\nTHREE\n");
  const theirs = await commit("b");
  // The worktree was read with the turn's whole time; the checks get only their share of it.
  const places = new Map([[side.a, { worktree: side.a, commonDir: path.join(repo, ".git"), head: ours, deadlineAt: Date.now() + 60_000 }]]);
  const requests = [{ worktree: side.a, merge: theirs }];
  assert.deepEqual(await checksOf(requests, places, Date.now() - 1), []);
  assert.equal((await checksOf(requests, places, Date.now() + 60_000)).length, 1);
});

test("the person's attributes count from their first line, a byte order mark before it", { skip: OLD_GIT }, async t => {
  const { repo, side, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", "shared.txt", "one\ntwo\nTHREE\n");
  const theirs = await commit("b");
  const home = path.join(repo, "..", "home");
  await mkdir(path.join(home, ".config", "git"), { recursive: true });
  await writeFile(path.join(home, ".config", "git", "attributes"), "\uFEFFshared.txt -merge\n");
  const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  t.after(() => {
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, ours, theirs), false);
});

test("a rule whose path begins with a byte order mark keeps it in the copy", { skip: OLD_GIT }, async t => {
  const { repo, side, git, write, commit } = await repository(t);
  const name = "\uFEFFshared.txt";
  await write("a", name, "one\ntwo\nthree\n");
  await git(side.b, "merge", "-q", "--ff-only", await commit("a"));
  await write("a", name, "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", name, "one\ntwo\nTHREE\n");
  const theirs = await commit("b");
  // Git takes off the file's own mark only: the rule still names a path that begins with one.
  const home = path.join(repo, "..", "home");
  await mkdir(path.join(home, ".config", "git"), { recursive: true });
  await writeFile(path.join(home, ".config", "git", "attributes"), `\uFEFF${name} -merge\n`);
  const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  t.after(() => {
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, ours, theirs), false);
});

test("without a home for the person's attributes a pair is still checked", { skip: OLD_GIT || process.platform === "win32" }, async t => {
  const { repo, side, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  await write("b", "shared.txt", "one\ntwo\nTHREE\n");
  const theirs = await commit("b");
  const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  delete process.env.HOME;
  delete process.env.XDG_CONFIG_HOME;
  t.after(() => {
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, ours, theirs), true);
});

test("attributes the repository keeps outside its commits still hold in the check", { skip: OLD_GIT }, async t => {
  const { repo, write, commit, stop, state } = await trial(t);
  await writeFile(path.join(repo, ".git", "info", "attributes"), "shared.txt -merge\n");
  await write("b", "shared.txt", "one\ntwo\nthree\nuno\n");
  await commit("b", "keep apart");
  assert.equal(await stop("b"), "");
  assert.ok(Object.values((await state()).sessions).every(item => item.checked.length === 0),
    "a file marked not to merge conflicts as Git in the repository finds");
});

test("a pair merges only if it merges in both orders, each with its own attributes", { skip: OLD_GIT }, async t => {
  const { repo, side, git, write, commit } = await repository(t);
  await write("a", "shared.txt", "ONE\ntwo\nthree\n");
  const ours = await commit("a");
  // Only the peer's commit marks the file as one not to merge line by line.
  await write("b", "shared.txt", "one\ntwo\nTHREE\n");
  await write("b", ".gitattributes", "shared.txt -merge\n");
  const theirs = await commit("b");
  const here = { worktree: side.a, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, ours, theirs), false);
  assert.ok(git);
});

test("a shallow clone's branches are checked from where its history ends", { skip: OLD_GIT }, async t => {
  const { base, repo, gitWith } = await repository(t);
  const git = gitWith({});
  const clone = path.join(base, "shallow");
  // A history longer than the clone keeps: the parent of where it ends is missing there.
  await git(repo, "commit", "-q", "--allow-empty", "-m", "more history");
  await git(base, "clone", "-q", "--depth", "1", `file://${repo}`, clone);
  for (const [branch, text] of [["x", "X\ntwo\nthree\n"], ["y", "one\ntwo\nY\n"]]) {
    await git(clone, "checkout", "-q", "-b", branch, "main");
    await writeFile(path.join(clone, "shared.txt"), text);
    await git(clone, "commit", "-q", "-am", branch);
  }
  const [x, y] = await Promise.all(["x", "y"].map(branch => git(clone, "rev-parse", branch)));
  const here = { worktree: clone, commonDir: path.join(clone, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, x, y), true);
});

test("a repository whose path holds a list separator or a line end is checked too", { skip: OLD_GIT || process.platform === "win32" }, async t => {
  const { base, gitWith } = await repository(t);
  const git = gitWith({});
  const repo = path.join(base, "pro:ject\nnext");
  await git(base, "init", "-q", "-b", "main", repo);
  await writeFile(path.join(repo, "f.txt"), "1\n2\n3\n4\n5\n");
  await git(repo, "add", "-A");
  await git(repo, "commit", "-q", "-m", "base");
  await git(repo, "checkout", "-q", "-b", "x");
  await writeFile(path.join(repo, "f.txt"), "1\nX\n3\n4\n5\n");
  const x = (await git(repo, "commit", "-q", "-am", "x"), await git(repo, "rev-parse", "HEAD"));
  await git(repo, "checkout", "-q", "main");
  await writeFile(path.join(repo, "f.txt"), "1\n2\n3\n4\nM\n");
  const main = (await git(repo, "commit", "-q", "-am", "m"), await git(repo, "rev-parse", "HEAD"));
  const here = { worktree: repo, commonDir: path.join(repo, ".git"), deadlineAt: Date.now() + 60_000 };
  assert.equal(await mergesCleanly(here, main, x), true);
});

test("a merge that needs a merge base of its own writes its objects outside the repository", { skip: OLD_GIT }, async t => {
  const { repo, side, git, write, commit } = await repository(t);
  // Criss-cross: each side merged the other's first commit, so the two have two merge bases.
  await write("a", "shared.txt", "one\ntwo\nthree\nA\n");
  const a1 = await commit("a");
  await write("b", "shared.txt", "B\none\ntwo\nthree\n");
  const b1 = await commit("b");
  await git(side.a, "merge", "-q", "--no-edit", b1);
  await git(side.b, "merge", "-q", "--no-edit", a1);
  await write("a", "other.txt", "a's\n");
  const a3 = await commit("a");
  await write("b", "b.txt", "b's\n");
  const b3 = await commit("b");
  assert.equal((await git(repo, "merge-base", "--all", a3, b3)).split("\n").length, 2);
  const before = await objectsOf(repo);
  const commonDir = path.join(repo, ".git");
  assert.equal(await mergesCleanly({ worktree: side.b, commonDir, deadlineAt: Date.now() + 60_000 }, b3, a3), true);
  assert.deepEqual(await objectsOf(repo), before);
});
