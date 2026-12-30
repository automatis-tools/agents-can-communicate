import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";
import { hermeticEnv } from "../src/git-probe.mjs";

const run = promisify(execFile);
const binary = path.join(fileURLToPath(new URL("../../..", import.meta.url)), "bin", "acc.mjs");

// Claims as agents make them, each from its own worktree of one repository.
async function repository(t) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "acc-claim-")));
  t.after(() => removeFixture(base));
  const env = { ...hermeticEnv(), ACC_DATA_HOME: path.join(base, "data"), HOME: base, ACC_NO_UPDATE_CHECK: "1" };
  const repo = path.join(base, "repo"), other = path.join(base, "other");
  await mkdir(repo);
  const git = (...args) => run("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: repo, env });
  await git("init", "-q", "-b", "main");
  await git("commit", "-q", "--allow-empty", "-m", "base");
  await git("worktree", "add", "-q", "-b", "side", other);
  const acc = (cwd, ...args) => run(process.execPath, [binary, ...args], { cwd, env })
    .then(({ stdout }) => ({ code: 0, text: stdout }), error => ({ code: error.code, text: error.stderr }));
  const attach = async (cwd, name) => {
    const { data } = JSON.parse((await acc(cwd, "attach", "--participant", name, "--json")).text);
    const owner = ["--session", data.sessionId, "--generation", data.generation];
    return { id: data.sessionId, acc: (command, ...args) => acc(cwd, command, ...args, ...owner) };
  };
  return { repo, other, attach };
}

test("a file claimed in another worktree is claimed here too, and the text names the peer", async t => {
  const { repo, other, attach } = await repository(t);
  const a = await attach(repo, "a"), b = await attach(other, "b");
  assert.equal((await a.acc("claim", "--resource", "file:price.py")).text, "claimed file:price.py\n");

  const claimed = await b.acc("claim", "--resource", "file:price.py");

  assert.equal(claimed.code, 0);
  assert.equal(claimed.text, `claimed file:price.py. Also claimed in another checkout by a (session ${a.id}, `
    + "file:price.py): those are other files, so go on with yours\n");
});

test("a refused claim says how to wait, and the wait ends with the claim", async t => {
  const { repo, attach } = await repository(t);
  const a = await attach(repo, "a"), b = await attach(repo, "b");
  await a.acc("claim", "--resource", "file:price.py");
  const refused = await b.acc("claim", "--resource", "file:price.py");
  assert.equal(refused.code, 5);
  assert.match(refused.text, /is claimed by a \(session .*To wait for it, add --wait 60 to this command/);
  const late = await b.acc("claim", "--resource", "file:price.py", "--wait", "1");
  assert.equal(late.code, 5);
  assert.match(late.text, /It was not released within 1s\.\n$/);

  const started = Date.now();
  const waiting = b.acc("claim", "--resource", "file:price.py", "--wait", "300");
  await new Promise(resolve => setTimeout(resolve, 1_500));
  await a.acc("release", "--all");

  assert.equal((await waiting).text, "claimed file:price.py\n");
  assert.ok(Date.now() - started < 200_000, "it ended with the release");
  assert.equal((await b.acc("claim", "--resource", "file:a", "--wait", "0")).code, 2);
});
