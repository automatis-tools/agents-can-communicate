import assert from "node:assert/strict";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { openNoFollow, removeTree, renameEntry, renameReplacing, syncEntry }
  from "../src/portable-fs.mjs";
import { removeFixture } from "../../../tests/helpers/fixture-cleanup.mjs";

// Each Windows rule below was measured on a windows-latest runner (see
// docs/design/2026-09-30-native-windows-support.md). The fakes replay those
// error codes so the Windows branch runs on every host, and the real-disk
// cases at the end run whatever the host is.
const failing = (code, times, then = async () => {}) => {
  let calls = 0;
  const operation = async (...args) => {
    calls += 1;
    if (calls <= times) throw Object.assign(new Error(code), { code });
    return then(...args);
  };
  operation.calls = () => calls;
  return operation;
};
const noSleep = async () => {};
const later = () => Date.now() + 60_000;

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "acc-portable-")));
  t.after(() => removeFixture(root));
  return root;
}

test("windows: a rename over a file some reader holds is retried until it lands", async () => {
  const rename = failing("EPERM", 3);
  await renameReplacing("a", "b", { platform: "win32", rename, sleep: noSleep,
    deadlineAt: later() });
  assert.equal(rename.calls(), 4);
});

test("windows: a busy rename that outlasts the deadline reports the busy error", async () => {
  const rename = failing("EBUSY", Number.POSITIVE_INFINITY);
  await assert.rejects(renameReplacing("a", "b", { platform: "win32", rename, sleep: noSleep,
    deadlineAt: Date.now() - 1 }), { code: "EBUSY" });
});

test("posix: a failed rename over a file is reported at once", async () => {
  const rename = failing("EPERM", 1);
  await assert.rejects(renameReplacing("a", "b", { platform: "linux", rename, sleep: noSleep,
    deadlineAt: later() }), { code: "EPERM" });
  assert.equal(rename.calls(), 1);
});

test("windows: a directory renamed onto an existing name reports EEXIST, as POSIX does", async () => {
  const rename = failing("EPERM", Number.POSITIVE_INFINITY);
  const lstat = async () => ({ isDirectory: () => true });
  await assert.rejects(renameEntry("candidate", "writer.lock", { platform: "win32", rename,
    lstat, sleep: noSleep, deadlineAt: later() }), { code: "EEXIST" });
  assert.equal(rename.calls(), 1);
});

test("windows: a directory rename refused by an open file inside is retried", async () => {
  const rename = failing("EPERM", 2);
  const lstat = async () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); };
  await renameEntry("writer.lock", "writer.released.lock", { platform: "win32", rename,
    lstat, sleep: noSleep, deadlineAt: later() });
  assert.equal(rename.calls(), 3);
});

test("windows: a file symlink is refused although the open itself would follow it", async () => {
  const lstat = async () => ({ isSymbolicLink: () => true });
  const opened = [];
  await assert.rejects(openNoFollow("record.json", 0, { platform: "win32", lstat,
    open: async (...args) => { opened.push(args); } }), { code: "ELOOP" });
  assert.deepEqual(opened, []);
});

test("windows: a name swapped between the check and the open is refused", async () => {
  const lstat = async () => ({ isSymbolicLink: () => false, dev: 1n, ino: 7n });
  let closed = false;
  const handle = { stat: async () => ({ dev: 1n, ino: 8n }), close: async () => { closed = true; } };
  await assert.rejects(openNoFollow("record.json", 0, { platform: "win32", lstat,
    open: async () => handle }), { code: "ELOOP" });
  assert.equal(closed, true);
});

test("windows: an open refused by a scanner without read sharing is retried", async () => {
  const lstat = async () => ({ isSymbolicLink: () => false, dev: 1n, ino: 7n });
  const handle = { stat: async () => ({ dev: 1n, ino: 7n }), close: async () => {} };
  const openFile = failing("EBUSY", 2, async () => handle);
  assert.equal(await openNoFollow("record.json", 0, { platform: "win32", lstat, open: openFile,
    sleep: noSleep, deadlineAt: later() }), handle);
  assert.equal(openFile.calls(), 3);
});

test("windows: a file that does not exist yet is created, then checked", async () => {
  let created = false;
  const lstat = async () => {
    if (!created) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return { isSymbolicLink: () => false, dev: 1n, ino: 9n };
  };
  const handle = { stat: async () => ({ dev: 1n, ino: 9n }), close: async () => {} };
  assert.equal(await openNoFollow("new.json", 0, { platform: "win32", lstat,
    open: async () => { created = true; return handle; } }), handle);
});

test("windows: a directory is never opened for a flush; a published file is", async () => {
  const opened = [];
  const open = async (target, flags) => {
    opened.push([target, flags]);
    return { sync: async () => {}, close: async () => {} };
  };
  await syncEntry("locks", "locks\\writer.lock", { platform: "win32", open,
    lstat: async () => ({ isDirectory: () => true }) });
  assert.deepEqual(opened, []);
  await syncEntry("state", "state\\a.json", { platform: "win32", open,
    lstat: async () => ({ isDirectory: () => false }) });
  assert.deepEqual(opened, [["state\\a.json", "r+"]]);
});

test("posix: the directory holding the entry is synced", async () => {
  const opened = [];
  const open = async (target, flags) => {
    opened.push([target, flags]);
    return { sync: async () => {}, close: async () => {} };
  };
  await syncEntry("state", "state/a.json", { platform: "darwin", open });
  assert.equal(opened.length, 1);
  assert.equal(opened[0][0], "state");
});

test("windows: a tree still in use is removed with retries", async () => {
  const calls = [];
  await removeTree("generation", { platform: "win32", rm: async (...args) => { calls.push(args); } });
  assert.equal(calls[0][1].maxRetries > 0, true);
  await removeTree("generation", { platform: "linux", rm: async (...args) => { calls.push(args); } });
  assert.equal(calls[1][1].maxRetries, 0);
});

test("this host: a rename replaces a file a reader holds open", async t => {
  const root = await fixture(t);
  const target = path.join(root, "state.json");
  const next = path.join(root, "next.json");
  await writeFile(target, "old");
  await writeFile(next, "new");
  const reader = await open(target, "r");
  setTimeout(() => { reader.close(); }, 50);
  await renameReplacing(next, target, { deadlineAt: later() });
  assert.equal(await readFile(target, "utf8"), "new");
});

test("this host: a symlinked record is refused", async t => {
  const root = await fixture(t);
  const real = path.join(root, "real.json");
  const link = path.join(root, "link.json");
  await writeFile(real, "{}");
  try {
    await symlink(real, link, "file");
  } catch (error) {
    // Creating a symlink needs Developer Mode or an elevated token on Windows.
    if (error.code === "EPERM") { t.skip("this account may not create symlinks"); return; }
    throw error;
  }
  await assert.rejects(openNoFollow(link, 0), { code: "ELOOP" });
  const handle = await openNoFollow(real, 0);
  await handle.close();
});

test("this host: a directory rename onto an existing directory reports EEXIST or ENOTEMPTY", async t => {
  const root = await fixture(t);
  const from = path.join(root, "candidate");
  const to = path.join(root, "writer.lock");
  await mkdir(from);
  await writeFile(path.join(from, "owner.json"), "{}");
  await mkdir(to);
  await writeFile(path.join(to, "owner.json"), "{}");
  await assert.rejects(renameEntry(from, to, { deadlineAt: later() }),
    error => ["EEXIST", "ENOTEMPTY"].includes(error.code));
});

// Measured on windows-latest: opening a file in a directory another process is
// removing fails EPERM, and the name is gone right after. That is the file
// being absent, as ENOENT says on Linux. A file that is still there keeps EPERM.
test("windows: an open refused because the name is being deleted reads as absent", async () => {
  let deleted = false;
  const lstat = async () => {
    if (deleted) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return { isSymbolicLink: () => false, dev: 1n, ino: 7n };
  };
  const open = async () => {
    deleted = true;
    throw Object.assign(new Error("EPERM: operation not permitted, open"), { code: "EPERM" });
  };
  await assert.rejects(openNoFollow("owner.json", 0, { platform: "win32", lstat, open }),
    error => error.code === "ENOENT" && error.cause?.code === "EPERM");

  const present = async () => ({ isSymbolicLink: () => false, dev: 1n, ino: 7n });
  await assert.rejects(openNoFollow("owner.json", 0, { platform: "win32", lstat: present, open }),
    { code: "EPERM" });
});

// A lock changing hands renames a new owner record in between the check and the
// open: the open gets the new file, which is no link and is what the name now
// names. POSIX's O_NOFOLLOW open takes it; Windows refused it as a swapped link,
// and a writer waiting for the lock failed instead of looking again.
test("windows: a file replaced between the check and the open is the one now named", async () => {
  let checks = 0;
  const lstat = async () => ({ isSymbolicLink: () => false, dev: 1n, ino: checks++ === 0 ? 7n : 8n });
  const handle = { stat: async () => ({ dev: 1n, ino: 8n }), close: async () => {} };
  assert.equal(await openNoFollow("owner.json", 0, { platform: "win32", lstat,
    open: async () => handle }), handle);
});

test("windows: a name that became a link after the open is refused", async () => {
  let checks = 0;
  const lstat = async () => (checks++ === 0 ? { isSymbolicLink: () => false, dev: 1n, ino: 7n }
    : { isSymbolicLink: () => true, dev: 1n, ino: 9n });
  let closed = false;
  const handle = { stat: async () => ({ dev: 1n, ino: 8n }), close: async () => { closed = true; } };
  await assert.rejects(openNoFollow("owner.json", 0, { platform: "win32", lstat,
    open: async () => handle }), { code: "ELOOP" });
  assert.equal(closed, true);
});

// Controlled Folder Access or an ACL refuses a create with EPERM, and the name
// is then absent because it never existed: that is still a refusal.
test("windows: a refused create keeps its EPERM", async () => {
  const lstat = async () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); };
  const open = async () => { throw Object.assign(new Error("EPERM"), { code: "EPERM" }); };
  await assert.rejects(openNoFollow("new.json", constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
    { platform: "win32", lstat, open }), { code: "EPERM" });
});

// Measured on windows-latest, eight writers electing one: a waiting writer's
// read of owner.json found no name, was refused with EPERM while the lock
// changed hands, and found no name again. A read of a name absent on both
// sides is a read of an absent file, as Linux reports it; the writer looks again.
test("windows: a read refused between two absent observations reads as absent", async () => {
  const lstat = async () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); };
  const open = async () => { throw Object.assign(new Error("EPERM"), { code: "EPERM" }); };
  await assert.rejects(openNoFollow("owner.json", constants.O_RDONLY, { platform: "win32", lstat, open }),
    error => error.code === "ENOENT" && error.cause?.code === "EPERM");
});

// Measured on windows-latest, eight writers electing one (2026-10-06): a waiting
// writer's lstat of writer.lock\owner.json answered EPERM while another writer
// removed the emptied lock with rmdir, and the read failed the writer instead of
// letting it look again. A name inside a directory being deleted answers EPERM
// until the deletion is done; what it settles to is the answer.
const settling = (answers) => {
  let calls = 0;
  const lstat = async () => {
    const answer = answers[Math.min(calls, answers.length - 1)];
    calls += 1;
    if (typeof answer === "string") throw Object.assign(new Error(answer), { code: answer });
    return answer;
  };
  lstat.calls = () => calls;
  return lstat;
};
const present = { isSymbolicLink: () => false, dev: 1n, ino: 7n };

test("windows: a name refused to lstat while its directory is deleted reads as absent", async () => {
  const lstat = settling(["EPERM", "EPERM", "ENOENT"]);
  const open = failing("ENOENT", Infinity);
  await assert.rejects(openNoFollow("owner.json", constants.O_RDONLY,
    { platform: "win32", lstat, open, deadlineAt: later(), sleep: noSleep }), { code: "ENOENT" });
  assert.equal(lstat.calls(), 3);
});

test("windows: a name refused to lstat for a moment is opened once it answers", async () => {
  const lstat = settling(["EPERM", present]);
  const handle = { stat: async () => ({ dev: 1n, ino: 7n }), close: async () => {} };
  assert.equal(await openNoFollow("owner.json", constants.O_RDONLY,
    { platform: "win32", lstat, open: async () => handle, deadlineAt: later(), sleep: noSleep }), handle);
});

test("windows: an open refused while the name is deleted, and lstat refused too, reads as absent", async () => {
  const lstat = settling([present, "EPERM", "EPERM", "ENOENT"]);
  const open = failing("EPERM", Infinity);
  await assert.rejects(openNoFollow("owner.json", constants.O_RDONLY,
    { platform: "win32", lstat, open, deadlineAt: later(), sleep: noSleep }),
  error => error.code === "ENOENT" && error.cause?.code === "EPERM");
});

test("windows: an lstat refusal that outlasts the deadline keeps its EPERM", async () => {
  const lstat = settling(["EPERM"]);
  const open = failing("ENOENT", Infinity);
  await assert.rejects(openNoFollow("owner.json", constants.O_RDONLY,
    { platform: "win32", lstat, open, deadlineAt: Date.now() - 1, sleep: noSleep }), { code: "EPERM" });
  assert.equal(open.calls(), 0, "a name that kept refusing was never opened");
});

// Measured on windows-latest, 600 elections of one writer among eight with the
// lstat refusals settled (2026-10-06): one open was refused with EPERM while the
// record it named was deleted, and by the time the name was looked at again the
// lock had a new owner and the name a new file. That name changed hands; it is
// opened afresh, as a swap noticed after the open is.
const owner = ino => ({ isSymbolicLink: () => false, dev: 1n, ino });

test("windows: an open refused while the lock changed hands opens the new record", async () => {
  const lstat = settling([owner(7n), owner(8n), owner(8n), owner(8n)]);
  const handle = { stat: async () => ({ dev: 1n, ino: 8n }), close: async () => {} };
  const open = failing("EPERM", 1, async () => handle);
  assert.equal(await openNoFollow("owner.json", constants.O_RDONLY,
    { platform: "win32", lstat, open, deadlineAt: later(), sleep: noSleep }), handle);
  assert.equal(open.calls(), 2);
});

test("windows: an open refused while the name keeps changing hands keeps its EPERM", async () => {
  let ino = 0n;
  const lstat = async () => owner(ino += 1n);
  const open = failing("EPERM", Infinity);
  await assert.rejects(openNoFollow("owner.json", constants.O_RDONLY,
    { platform: "win32", lstat, open, deadlineAt: later(), sleep: noSleep }), { code: "EPERM" });
  assert.equal(open.calls(), 3, "a name that changes hands is opened afresh a few times, not forever");
});
