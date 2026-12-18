import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { writeLandingEnabled } from "../../cli/src/landing-settings.mjs";
import { repository } from "./landing-fixture.mjs";

// Landing on a Git older than 2.44, which knows no --no-lazy-fetch and ignores GIT_NO_LAZY_FETCH.
const NO_SH = process.platform === "win32" && "no sh";

async function oldGit(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "acc-old-git-"));
  await writeFile(path.join(dir, "git"), "#!/bin/sh\n"
    + 'for a in "$@"; do [ "$a" = --no-lazy-fetch ] && exit 129; done\n'
    + 'unset GIT_NO_LAZY_FETCH\nexec "$ACC_TEST_REAL_GIT" "$@"\n', { mode: 0o755 });
  const kept = { path: process.env.PATH, real: process.env.ACC_TEST_REAL_GIT };
  process.env.ACC_TEST_REAL_GIT = execFileSync("sh", ["-c", "command -v git"]).toString().trim();
  process.env.PATH = `${dir}${path.delimiter}${kept.path}`;
  t.after(async () => {
    process.env.PATH = kept.path;
    if (kept.real === undefined) delete process.env.ACC_TEST_REAL_GIT;
    else process.env.ACC_TEST_REAL_GIT = kept.real;
    await rm(dir, { recursive: true, force: true });
  });
}

test("no merge is asked for where Git cannot show it without fetching", { skip: NO_SH }, async t => {
  await oldGit(t);
  const { write, commit, stop } = await repository(t);
  await write("a", "shared.txt", "ONE\n");
  await commit("a");
  assert.equal(await stop("a"), "");
  await write("b", "shared.txt", "uno\n");
  await commit("b");
  assert.equal(await stop("b"), "");
});

test("landing starts no transport a partial clone names, even on a Git that fetches lazily", { skip: NO_SH }, async t => {
  await oldGit(t);
  const { base, repo, side, git, hook } = await repository(t);
  const clone = path.join(base, "c"), ran = path.join(base, "ran");
  await git(repo, "config", "uploadpack.allowFilter", "true");
  // Without a checkout the tree of HEAD stays on the server, and reading the status needs it.
  await git(base, "clone", "-q", "--no-checkout", "--filter=tree:0", pathToFileURL(repo).href, clone);
  await git(clone, "update-ref", "refs/heads/side-c", "origin/main");
  await git(clone, "symbolic-ref", "HEAD", "refs/heads/side-c");
  await git(clone, "config", "remote.origin.url", `ext::sh -c touch% ${ran}`);
  await git(clone, "config", "protocol.ext.allow", "always");
  side.c = clone;
  // Another repository is another workspace, with landing of its own.
  await writeLandingEnabled((await hook("sessionStart", "c")).service.store.root, true);
  await hook("beforeTurn", "c");
  await hook("turnEnd", "c");
  await assert.rejects(access(ran), "the transport never ran");
});
