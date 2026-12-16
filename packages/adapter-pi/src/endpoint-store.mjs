import { execFile } from "node:child_process";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readdir, rm } from "node:fs/promises";
import { Agent, request } from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { openRegularNoFollow, readWindowsAcls } from "@agents-can-communicate/adapter-sdk";
import { createGitProbe } from "@agents-can-communicate/cli/git-probe";
import { discoverWorkspace } from "@agents-can-communicate/cli/workspace-discovery";
import { exists, hasLocalInbox } from "./legacy-inbox.mjs";

const run = promisify(execFile);
const SECURE_NEW_DIR = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
foreach ($sid in @($user, [System.Security.Principal.SecurityIdentifier]'S-1-5-18', [System.Security.Principal.SecurityIdentifier]'S-1-5-32-544')) {
  $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
}
[void][IO.Directory]::CreateDirectory($env:ACC_PI_NEW_DIR, $acl)`;

async function createPrivateDirectory(dir) {
  const parent = await infoFor(path.dirname(dir));
  if (!parent?.isDirectory()) throw new Error("invalid private directory parent");
  if (process.platform !== "win32") {
    try { await mkdir(dir, { mode: 0o700 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    return;
  }
  if (await infoFor(dir)) return;
  // Windows PowerShell's .NET Framework overload applies the descriptor at
  // creation. Existing directories retain their original ACL, even if two
  // launches race. The caller separately verifies the directory and file.
  const root = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows";
  const shell = path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "psmodulepath"));
  await run(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(SECURE_NEW_DIR, "utf16le").toString("base64")],
  { env: { ...env, ACC_PI_NEW_DIR: dir }, timeout: 8_000, windowsHide: true });
}

export const SESSION_ID = /^[A-Za-z0-9-]{16,80}$/;
const FILE = /^([1-9]\d{0,9})-([a-f0-9]{32})_([A-Za-z0-9-]{16,80})\.json$/;
const WAKE_URL = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/wake$/;
const TOKEN = /^[a-f0-9]{64}$/;
const MAX_BYTES = 8_192;
const direct = new Agent({ keepAlive: false });

export function endpointName(name) {
  const match = FILE.exec(name);
  return match && { pid: Number(match[1]), proof: match[2], sessionId: match[3] };
}

export const wakeIdentity = token => createHash("sha256").update(token).digest("hex");

// Refuse any grant to another account, conservatively ignoring deny rules.
// SYSTEM and built-in administrators already have privileged filesystem access.
function ownerOnly(acl, user) {
  return typeof user === "string" && acl?.nullDacl === false
    && [user, "S-1-5-18", "S-1-5-32-544"].includes(acl.owner)
    && acl.rules.every(rule => rule.inheritOnly === true || rule.type === "Deny"
      || rule.type === "Allow" && [user, "S-1-5-18", "S-1-5-32-544"].includes(rule.sid));
}

async function privateEntries(dir, files, timeoutMs) {
  if (process.platform !== "win32") {
    const uid = process.getuid();
    const closed = info => info?.uid === uid && (info.mode & 0o077) === 0;
    if (!closed(await lstat(dir).catch(() => null))) return [];
    return (await Promise.all(files.map(async file => closed(await lstat(file).catch(() => null))
      ? file : null))).filter(Boolean);
  }
  const { user, acls } = await readWindowsAcls([dir, ...files], { timeoutMs });
  return ownerOnly(acls.get(dir), user) ? files.filter(file => ownerOnly(acls.get(file), user)) : [];
}

const sameFile = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino;
const infoFor = file => lstat(file, { bigint: true }).catch(() => null);

export async function writePrivateEndpoint(file, record) {
  return writePrivateRecord(file, record);
}

async function writePrivateRecord(file, record, publishAt) {
  const dir = path.dirname(file);
  await createPrivateDirectory(dir);
  const directory = await infoFor(dir);
  if (!directory?.isDirectory()) throw new Error("invalid wake directory");
  const handle = await open(file, "wx", 0o600);
  const created = await handle.stat({ bigint: true });
  const dispose = async () => {
    if (sameFile(directory, await infoFor(dir)) && sameFile(created, await infoFor(file))) {
      await rm(file, { force: true }).catch(() => {});
    }
  };
  try {
    try {
      // Verify the empty file's inherited DACL before putting a secret in it.
      if ((await privateEntries(dir, [file], 5_000)).length === 0
        || !sameFile(directory, await infoFor(dir)) || !sameFile(created, await infoFor(file))) {
        throw new Error("record is not private");
      }
      await handle.writeFile(`${JSON.stringify(record)}\n`);
      if (publishAt !== undefined) await handle.sync();
    } finally { await handle.close(); }
    if (publishAt === undefined) return dispose;
    if (!sameFile(directory, await infoFor(dir)) || !sameFile(created, await infoFor(file))) {
      throw new Error("record changed before publication");
    }
    // A hard link publishes the fully written inode under the official name
    // only if that name is free. Windows and POSIX both reject an existing target.
    await link(file, publishAt);
  } catch (error) {
    if (publishAt === undefined) await dispose();
    throw error;
  } finally {
    if (publishAt !== undefined) await dispose();
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code === "EPERM"; }
}

export async function findEndpointFiles(dir, { sessionId, pid, limit = 128 } = {}) {
  const names = await readdir(dir).catch(() => []);
  const pids = new Map();
  const candidates = names.filter(name => {
    const key = endpointName(name);
    if (!key || sessionId !== undefined && key.sessionId !== sessionId
      || pid !== undefined && key.pid !== pid) return false;
    if (!pids.has(key.pid)) pids.set(key.pid, alive(key.pid));
    return pids.get(key.pid);
  });
  // PID reuse is possible; a bounded scan must not repeatedly take the same
  // directory prefix when many entries name live or recycled PIDs.
  const start = candidates.length > limit ? randomInt(candidates.length) : 0;
  return Array.from({ length: Math.min(limit, candidates.length) }, (_, index) =>
    path.join(dir, candidates[(start + index) % candidates.length]));
}

export async function readSmallJson(file, expected) {
  let handle;
  try {
    handle = await openRegularNoFollow(file);
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || info.size > MAX_BYTES || expected && !sameFile(expected, info)) return null;
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return offset > MAX_BYTES ? null : JSON.parse(buffer.toString("utf8", 0, offset));
  } catch { return null; }
  finally { await handle?.close().catch(() => {}); }
}

// What these owner-only files hold, read from the files that were checked.
async function readPrivateFiles(dir, files, { timeoutMs = 1_500 } = {}) {
  if (files.length === 0) return [];
  const directory = await infoFor(dir);
  if (!directory?.isDirectory()) return [];
  const names = new Map(await Promise.all(files.map(async file => [file, await infoFor(file)])));
  const present = files.filter(file => path.dirname(file) === dir && names.get(file)?.isFile());
  // On Windows the check below starts PowerShell.
  if (present.length === 0) return [];
  const verified = await privateEntries(dir, present, timeoutMs);
  if (!sameFile(directory, await infoFor(dir))) return [];
  return Promise.all(verified.map(async file => ({ file, record: await readSmallJson(file, names.get(file)) })));
}

export async function readPrivateRecords(dir, files, options) {
  return (await readPrivateFiles(dir, files.filter(file => endpointName(path.basename(file))), options))
    .filter(({ file, record }) => {
      const key = endpointName(path.basename(file));
      return record?.version === 1 && record.sessionId === key.sessionId && record.pid === key.pid
        && typeof record.cwd === "string" && path.isAbsolute(record.cwd);
    });
}

export async function readPrivateEndpoints(dir, files, options) {
  return (await readPrivateRecords(dir, files, options)).filter(({ record }) =>
    TOKEN.test(record.token ?? "") && WAKE_URL.test(record.url ?? ""));
}

export async function readPrivateJson(dir, file, options) {
  return (await readPrivateFiles(dir, [file], options))[0]?.record ?? null;
}

const sessionOwnersRoot = dataHome => path.join(dataHome, "acc", "pi-session-owners");

export async function sessionOwnerStillRegistered(dataHome, instance, sessionId, clientPid) {
  const key = typeof instance === "string" && endpointName(instance);
  if (!key || key.sessionId !== sessionId || key.pid !== clientPid) return true;
  try {
    // A missing record is an explicit release. An unreadable record must
    // still block takeover while its process is alive.
    await lstat(path.join(sessionOwnersRoot(dataHome), instance));
    return true;
  } catch (error) { return error.code !== "ENOENT"; }
}
const identityFile = (dataHome, key) => path.join(dataHome, "acc", "pi-session-identities",
  `${createHash("sha256").update(JSON.stringify(key)).digest("hex")}.json`);

// The first launch to publish a record holds it; every later one has to match.
async function holdIdentity(file, identity, reason) {
  const record = { version: 1, ...identity };
  if (!await exists(file)) {
    const temporary = path.join(path.dirname(file), `.identity-${randomUUID()}.tmp`);
    try { await writePrivateRecord(temporary, record, file); return true; }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  if (reason === "new" || reason === "fork") return false;
  // An invalid official record may be the only remaining ownership evidence.
  // Leave it reserved for explicit recovery, just like a mismatched valid one.
  const existing = await readPrivateJson(path.dirname(file), file);
  return Object.entries(record).every(([key, value]) => existing?.[key] === value);
}

// Two records own an inbox. One names the session file behind a Pi session ID
// everywhere, so a copy cannot take the address in a workspace the original has
// not joined. The other says that file enrolled in this workspace: an inbox that
// was here before it has no proven owner, whoever holds the ID.
async function claimSessionIdentity({ dataHome, sessionId, workspaceId, sessionFile, reason }) {
  const enrolled = identityFile(dataHome, [sessionId, workspaceId]);
  await mkdir(path.join(dataHome, "acc"), { recursive: true, mode: 0o700 });
  // A launch publishes its identity before it opens the inbox, so looking in the
  // opposite order never takes an inbox of this same file for an unowned one.
  if (await hasLocalInbox({ dataHome, sessionId, workspaceId }) && !await exists(enrolled)) return false;
  return await holdIdentity(identityFile(dataHome, [sessionId]), { sessionId, sessionFile }, reason)
    && await holdIdentity(enrolled, { sessionId, workspaceId, sessionFile }, reason);
}

export async function publishSessionOwner({ dataHome, file, sessionId, pid, cwd, wakeDir,
  sessionFile, reason, credential, clientVersion }) {
  if (!path.isAbsolute(dataHome) || !TOKEN.test(credential) || !path.isAbsolute(wakeDir)
    || !path.isAbsolute(sessionFile) || !["startup", "reload", "new", "resume", "fork"].includes(reason)) {
    throw new Error("invalid Pi owner registration");
  }
  const key = endpointName(file);
  const { id: workspaceId } = await discoverWorkspace({ cwd, env: process.env, gitProbe: createGitProbe() });
  if (key?.sessionId !== sessionId || key.pid !== pid
    || !await claimSessionIdentity({ dataHome, sessionId, workspaceId, sessionFile, reason })) {
    throw new Error("Pi session identity is not owned by this session file");
  }
  const dir = sessionOwnersRoot(dataHome);
  await mkdir(path.dirname(dir), { recursive: true, mode: 0o700 });
  return writePrivateEndpoint(path.join(dir, file), { version: 1, sessionId, pid, cwd, workspaceId, wakeDir,
    credentialHash: wakeIdentity(credential),
    ...(typeof clientVersion === "string" ? { clientVersion } : {}) });
}

export async function readSessionOwner(dataHome, file, timeoutMs) {
  if (!dataHome || !path.isAbsolute(dataHome) || !endpointName(file)) return null;
  const dir = sessionOwnersRoot(dataHome);
  const [entry] = await readPrivateRecords(dir, [path.join(dir, file)], { timeoutMs });
  const record = entry?.record;
  return record && TOKEN.test(record.credentialHash ?? "") && typeof record.wakeDir === "string"
    && path.isAbsolute(record.wakeDir) && typeof record.workspaceId === "string" ? record : null;
}

// A dedicated node:http agent without proxyEnv is independent of fetch's
// environment proxy configuration. Enforce a single deadline and response cap.
// Resolves to the response, to null when nothing usable answered, or to
// `{ denied: true }` when the caller's own sandbox refused the connection.
export function loopback(record, route, { token = record.token, body, timeoutMs = 750,
  send = request } = {}) {
  const port = Number(WAKE_URL.exec(record.url)?.[1]);
  if (!Number.isInteger(port) || port > 65535) return Promise.resolve(null);
  return new Promise(resolve => {
    const req = send({ hostname: "127.0.0.1", port, path: route, agent: direct,
      method: body === undefined ? "GET" : "POST", signal: AbortSignal.timeout(timeoutMs),
      headers: { authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }) } }, res => {
      let text = "", size = 0;
      res.on("error", () => resolve(null));
      res.on("data", chunk => {
        size += chunk.length;
        if (size > MAX_BYTES) { req.destroy(); resolve(null); return; }
        text += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode, text }));
    });
    req.on("error", error => resolve(["EPERM", "EACCES"].includes(error?.code)
      ? { denied: true } : null));
    req.end(body);
  });
}

/** "serving", "denied" when this process may not connect, or "unavailable". */
export async function wakeHealth(record, { timeoutMs, send } = {}) {
  const response = await loopback(record, "/health", { timeoutMs, send });
  if (response?.denied === true) return "denied";
  if (response?.status !== 200) return "unavailable";
  try {
    const health = JSON.parse(response.text);
    return health?.version === 1 && health.sessionId === record.sessionId && health.pid === record.pid
      ? "serving" : "unavailable";
  } catch { return "unavailable"; }
}

export const probeWake = async (record, timeoutMs) =>
  await wakeHealth(record, { timeoutMs }) === "serving";
