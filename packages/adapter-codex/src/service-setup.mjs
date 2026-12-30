import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { isWindowsPlatform, otherWindowsWriters, readWindowsAcls, shellQuote, windowsPrincipal }
  from "@agents-can-communicate/adapter-sdk";
import { compareVersions } from "./app-server-client.mjs";
import { readySocketPath, socketIsReady } from "./native-endpoint.mjs";
import { probeNativeDelivery } from "./native-delivery.mjs";
import { installCodexStandalone } from "./standalone-install.mjs";
import { refusesConnections } from "./ws-json-rpc.mjs";
import { approvedProcessIsDead, failMaintenance, maintenanceContext, probeMaintenanceCli,
  probeMaintenanceInstall, readMaintenancePid, runMaintenanceCommand, sameServicePath, verifyMaintenanceProcess }
  from "./maintenance-host.mjs";

const keys = ["home", "codexHome", "cliPath", "cliVersion", "managedPath", "managedVersion",
  "managedRealPath", "cliIdentity", "managedIdentity", "socketPath", "pidPath", "platform"];
const prerequisiteKeys = ["home", "codexHome", "cliPath", "cliVersion", "cliIdentity", "socketPath", "pidPath", "platform"];
const same = (a, b, fields = keys) => fields.every(key => a?.[key] === b?.[key]);
const own = info => typeof process.getuid !== "function" || info.uid === process.getuid();
// A service file another account can change, named so a person can fix it.
// ACC never changes a vendor's file: the person runs the repair it names.
const unsafe = (reasonCode, unsafePath, unsafeWriters, unsafeRepair = null) => {
  throw Object.assign(new Error(reasonCode), { reasonCode, unsafePath, unsafeWriters, unsafeRepair });
};
// A service path of the wrong kind: a link, or a file where a directory belongs.
const misshapen = (reasonCode, unsafePath, unsafeShape) => {
  throw Object.assign(new Error(reasonCode), { reasonCode, unsafePath, unsafeWriters: [], unsafeShape });
};
const shapeOf = (stat, directory) => (stat.isSymbolicLink() ? "a symbolic link"
  : directory ? "not a directory" : "not a regular file");
const unsafeFacts = error => (typeof error?.unsafePath === "string"
  ? { unsafePath: error.unsafePath, unsafeWriters: error.unsafeWriters, unsafeRepair: error.unsafeRepair ?? null,
    ...(typeof error.unsafeShape === "string" ? { unsafeShape: error.unsafeShape } : {}) } : {});
// A system call that failed without a reason of ACC's own, such as EPERM on a
// path: which call, on what and why.
const failedCall = error => (typeof error?.code === "string" && typeof error.syscall === "string"
  ? { failedCall: { code: error.code, syscall: error.syscall,
    path: typeof error.path === "string" ? error.path : null } } : {});
// The first CLI measured installing the daemon's own package in a home that
// has none (2026-09-26; again on 0.159.0, 2026-09-29).
const SELF_INSTALL_MINIMUM = "0.157.1";
const sessionNeeded = "Codex service ready; open a new Codex session to establish its delivery binding and review client hooks and permissions";
const diagnostics = {
  native_endpoint_unavailable: "Prepare the missing Codex service with codex app-server daemon start, then open a new Codex session",
  service_stopped: "The Codex service stopped and left its files behind; acc install starts it in place with codex app-server daemon start, which replaces them, then open a new Codex session",
  managed_install_missing: "Codex service needs its standalone package; run acc install to download the matching official Codex release and prepare the service",
  managed_install_incomplete: "Codex standalone installation is incomplete; repair it with the official Codex installer, then retry acc install",
  prerequisite_consent_required: "Codex standalone download was not approved. Run acc install --adapter codex --delivery actionable to allow the download and automatic peer requests",
  prerequisite_download_failed: "Could not download the official Codex installer; check your connection and retry acc install",
  prerequisite_integrity_failed: "The Codex installer checksum did not match the reviewed version; no installer was run",
  prerequisite_install_failed: "The official Codex installation did not complete; check connectivity and the selected Codex home, then retry acc install",
  managed_binary_mismatch: "Codex CLI and managed standalone versions differ; repair the vendor installation, then retry acc install",
  maintenance_cli_unsupported: "Codex cold service preparation requires codex-cli 0.154.0 or newer with daemon commands; update the vendor installation, then retry acc install",
};
const startsOnLaunch = "The Codex service is not running; Codex starts it with the next Codex session "
  + "(daemon_auto_start), so open Codex, or run acc install to start it now";
function report(state, reasonCode, facts = {}) {
  return { ...facts, state, reasonCode, diagnostic: state === "ready"
    ? reasonCode === "native_session_unavailable" ? sessionNeeded
      : "Codex service infrastructure is ready; current session binding is reported separately"
    : facts.startsOnLaunch === true ? startsOnLaunch
    : typeof facts.unsafeShape === "string"
      ? `The Codex service path ${facts.unsafePath} is ${facts.unsafeShape}; inspect it, then retry acc install`
    : typeof facts.unsafePath === "string"
      ? `Another account can change the Codex service file ${facts.unsafePath} (${facts.unsafeWriters.join(", ")}); `
        + (typeof facts.unsafeRepair === "string" ? `run ${facts.unsafeRepair}` : "remove that write access")
        + ", then retry acc install"
    : facts.failedCall
      ? `Codex service preparation failed: ${facts.failedCall.syscall} answered ${facts.failedCall.code}`
        + `${facts.failedCall.path === null ? "" : ` for ${facts.failedCall.path}`}; check it, then retry acc install`
    : diagnostics[reasonCode] ?? `Codex service preparation could not verify ${reasonCode}; inspect the vendor service and retry acc install` };
}

// Since 0.157.1 a TUI that finds no service starts one (`daemon_auto_start`,
// stable and on by default). `codex features list` reports the effective value
// after config and profiles; any other answer leaves the start to acc install.
const AUTO_START = /^daemon_auto_start\s+\S+\s+true\s*$/m;
async function launchStart(run, paths, facts) {
  const listed = await run(facts.cliPath, ["features", "list"], paths.options).catch(() => null);
  return listed?.status === 0 && AUTO_START.test(listed.stdout) ? { startsOnLaunch: true } : {};
}

export function createCodexServiceSetup({ run = runMaintenanceCommand, probe = probeNativeDelivery,
  fs = { lstat, realpath }, contextPaths = maintenanceContext,
  installStandalone = installCodexStandalone, readAcls = readWindowsAcls } = {}) {
  async function info(file) {
    try { return await fs.lstat(file); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
  }
  // A service that stopped without cleaning up: its pid file names a process
  // that is gone, and its socket refuses every connection; either may be gone
  // already. Prepared like an absent one: Codex's own start replaces both
  // files (measured on 0.155.1), and every identity check follows it.
  async function serviceStopped(paths) {
    if (await info(paths.pidPath)) {
      const recorded = await readMaintenancePid(paths.pidPath).catch(() => null);
      if (recorded === null || !await approvedProcessIsDead(recorded, paths, run)) return false;
    }
    // Absent, or a symlink whose socket is gone (what 0.157.1 leaves after a
    // reboot cleared /private/tmp), or a socket nothing listens on.
    const target = await fs.realpath(paths.socketPath).catch(() => null);
    return target === null || (await socketIsReady(target) && await refusesConnections(target));
  }
  // Whether only the user can change these paths. POSIX reads owner and mode
  // bits. Windows has neither - Node reports every file as 0o666 and every
  // directory as 0o777 - so it reads each path's ACL instead, all in one run (#445).
  async function privateOrFail(paths, entries) {
    if (!isWindowsPlatform(paths.platform)) {
      for (const { file, stat, reasonCode } of entries) {
        if (!own(stat)) unsafe(reasonCode, file, [`owner uid ${stat.uid}`]);
        // Codex 0.165.0 and 0.172.0 install the Linux daemon executable with
        // mode 0777 (#446): anyone on the machine could replace it.
        if (stat.mode & 0o022) {
          unsafe(reasonCode, file, [`mode ${(stat.mode & 0o777).toString(8)}`], `chmod go-w ${shellQuote(file)}`);
        }
      }
      return;
    }
    if (entries.length === 0) return;
    const { user, acls } = await readAcls(entries.map(entry => entry.file), { env: paths.options.env });
    for (const { file, reasonCode } of entries) {
      const writers = otherWindowsWriters(acls.get(file), user);
      if (writers.length > 0) unsafe(reasonCode, file, writers.map(sid => windowsPrincipal(acls.get(file), sid)));
    }
  }
  async function serviceDirectories(paths) {
    const entries = [];
    for (const dir of [paths.codexHome, path.dirname(paths.socketPath), path.dirname(paths.pidPath)]) {
      const stat = await info(dir);
      if (!stat) continue;
      if (!stat.isDirectory() || stat.isSymbolicLink()) misshapen("unsafe_service_directory", dir, shapeOf(stat, true));
      entries.push({ file: dir, stat, reasonCode: "unsafe_service_directory" });
    }
    return entries;
  }
  async function safeDirectories(paths) {
    await privateOrFail(paths, await serviceDirectories(paths));
  }
  async function executableIdentity(file) {
    const resolved = await fs.realpath(file), stat = await fs.lstat(resolved);
    if (!stat.isFile()) misshapen("unsafe_service_executable", resolved, shapeOf(stat, false));
    return { resolved, identity: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`,
      entry: { file: resolved, stat, reasonCode: "unsafe_service_executable" } };
  }
  async function installed(paths) {
    const directories = await serviceDirectories(paths);
    if (!await info(paths.managedPath)) failMaintenance("managed_install_missing");
    const installation = await probeMaintenanceInstall(paths, run);
    const cli = await executableIdentity(installation.cliPath);
    const managed = await executableIdentity(paths.managedPath);
    await privateOrFail(paths, [...directories, cli.entry, managed.entry]);
    return { home: paths.options.env.HOME, codexHome: paths.codexHome,
      managedPath: paths.managedPath, managedRealPath: managed.resolved,
      cliIdentity: cli.identity, managedIdentity: managed.identity,
      socketPath: paths.socketPath, pidPath: paths.pidPath, platform: paths.platform, ...installation };
  }
  async function missingPrerequisite(paths) {
    const directories = [];
    for (const name of ["packages", "packages/standalone", "packages/standalone/bin", "packages/standalone/releases"]) {
      const dir = path.join(paths.codexHome, name), stat = await info(dir);
      if (!stat) continue;
      if (!stat.isDirectory() || stat.isSymbolicLink()) misshapen("unsafe_service_directory", dir, shapeOf(stat, true));
      directories.push({ file: dir, stat, reasonCode: "unsafe_service_directory" });
    }
    if (await info(path.join(paths.codexHome, "packages/standalone/current"))) failMaintenance("managed_install_incomplete");
    if (await info(paths.pidPath) || await info(paths.socketPath)) failMaintenance("daemon_identity_unavailable");
    const installation = await probeMaintenanceCli({ ...paths,
      options: { ...paths.options, cwd: paths.options.env.HOME } }, run);
    const cli = await executableIdentity(installation.cliPath);
    await privateOrFail(paths, [...directories, cli.entry]);
    const facts = { home: paths.options.env.HOME, codexHome: paths.codexHome, cliIdentity: cli.identity,
      socketPath: paths.socketPath, pidPath: paths.pidPath, platform: paths.platform, ...installation };
    // A CLI that installs the daemon's own package at its first start needs
    // no standalone download: starting the service is the whole setup (#205).
    if (compareVersions(installation.cliVersion, SELF_INSTALL_MINIMUM) >= 0) {
      return report("needed", "native_endpoint_unavailable", { ...facts, selfInstall: true,
        ...await launchStart(run, paths, facts) });
    }
    return report("needed", "managed_install_missing", { requiresInstall: true, ...facts });
  }
  // The service a self-installing CLI prepares: start it, then verify the
  // package and daemon it installed exactly as an existing one is verified.
  async function startSelfInstalling(context, plan) {
    let started = false;
    try {
      if (plan.state !== "needed" || !prerequisiteKeys.every(key => typeof plan[key] === "string")) {
        failMaintenance("invalid_service_setup_plan");
      }
      const current = await inspect(context, { strict: true });
      if (current.state !== "needed" || current.selfInstall !== true || !same(plan, current, prerequisiteKeys)) {
        failMaintenance("service_identity_changed");
      }
      started = true;
      const result = await run(plan.cliPath, ["app-server", "daemon", "start"], {
        cwd: plan.codexHome, env: { ...(context?.env ?? process.env), HOME: plan.home, CODEX_HOME: plan.codexHome },
        timeout: 15_000,
      });
      if (result.status !== 0) failMaintenance("daemon_start_failed");
      const paths = await contextPaths(context);
      const facts = await installed(paths);
      if (!same(plan, facts, ["codexHome", "cliPath", "cliVersion", "cliIdentity", "socketPath"])) {
        failMaintenance("service_identity_changed");
      }
      return { ...await verify(paths, facts), started };
    } catch (error) {
      return { ...report(started ? "failed" : "blocked", error.reasonCode ?? "daemon_start_failed",
        unsafeFacts(error)), started };
    }
  }
  async function verify(paths, facts) {
    if (!await readySocketPath(paths.socketPath)) failMaintenance("daemon_socket_unproven");
    const version = await run(facts.cliPath, ["app-server", "daemon", "version"], paths.options);
    if (version.status !== 0) failMaintenance("daemon_version_unavailable");
    const observed = JSON.parse(version.stdout);
    if (observed.status !== "running" || observed.backend !== "pid") failMaintenance("maintenance_backend_unsupported");
    if (!sameServicePath(observed.managedCodexPath, facts.managedPath, paths.platform)
      || !sameServicePath(observed.socketPath, facts.socketPath, paths.platform)
      || observed.cliVersion !== facts.cliVersion || observed.managedCodexVersion !== facts.managedVersion
      || observed.appServerVersion !== facts.cliVersion) failMaintenance("daemon_identity_unavailable");
    const pid = await readMaintenancePid(paths.pidPath);
    await verifyMaintenanceProcess(pid, paths, run);
    const native = await probe({ env: paths.options.env, timeoutMs: 1_500 });
    // native_session_unavailable is emitted only after initialize and a valid,
    // empty loaded-thread list. It proves infrastructure, never a bound recipient.
    if ((!native.supported && native.reasonCode !== "native_session_unavailable")
      || native.clientVersion !== facts.cliVersion) failMaintenance("daemon_protocol_unverified");
    if (!same(pid, await readMaintenancePid(paths.pidPath), ["pid", "processStartTime"])) {
      failMaintenance("service_identity_changed");
    }
    await verifyMaintenanceProcess(pid, paths, run);
    return report("ready", native.reasonCode ?? null, { ...facts, ...pid });
  }
  async function inspect(context, { strict = false } = {}) {
    try {
      const paths = await contextPaths(context);
      if (!strict) {
        const native = await probe({ env: paths.options.env, timeoutMs: 1_500 });
        // Preserve the existing delivery support matrix: a healthy older
        // service needs no new managed-install or cold-start prerequisite.
        if (native.supported) return report("ready", native.reasonCode ?? null);
      }
      await safeDirectories(paths);
      if (!await info(paths.managedPath)) return await missingPrerequisite(paths);
      const facts = await installed(paths);
      if (!await info(paths.socketPath) && !await info(paths.pidPath)) {
        return report("needed", "native_endpoint_unavailable",
          { ...facts, ...await launchStart(run, paths, facts) });
      }
      if (await serviceStopped(paths)) {
        return report("needed", "service_stopped", { ...facts, ...await launchStart(run, paths, facts) });
      }
      return await verify(paths, facts);
    } catch (error) {
      const reason = error.reasonCode ?? "service_inspection_failed";
      return report(reason.endsWith("_unsupported") ? "unsupported" : "blocked", reason,
        { ...unsafeFacts(error), ...(error.reasonCode ? {} : failedCall(error)) });
    }
  }
  async function preparePrerequisite(context, plan, consent, download) {
    let attempted = false;
    try {
      if (consent !== true) failMaintenance("prerequisite_consent_required");
      if (plan.state !== "needed" || !prerequisiteKeys.every(key => typeof plan[key] === "string")) {
        failMaintenance("invalid_service_setup_plan");
      }
      const beforeInstall = async () => {
        const current = await inspect(context, { strict: true });
        if (current.state !== "needed" || current.requiresInstall !== true
          || !same(plan, current, prerequisiteKeys)) failMaintenance("service_identity_changed");
      };
      await beforeInstall();
      attempted = true;
      await installStandalone(plan, { env: context?.env ?? process.env, beforeInstall, download });
      const next = await inspect(context, { strict: true });
      if (!["needed", "ready"].includes(next.state) || next.requiresInstall
        || !same(plan, next, prerequisiteKeys)) failMaintenance("service_identity_changed");
      const result = await prepareNativeServiceSetup({ context, plan: next });
      return { ...result, installedPrerequisite: true };
    } catch (error) {
      return { ...report(attempted ? "failed" : "blocked", error.reasonCode ?? "prerequisite_install_failed",
        unsafeFacts(error)),
        started: false, installedPrerequisite: false };
    }
  }
  async function prepareNativeServiceSetup({ context, plan, installPrerequisites, download } = {}) {
    if (plan?.requiresInstall === true) return preparePrerequisite(context, plan, installPrerequisites, download);
    if (plan?.selfInstall === true) return startSelfInstalling(context, plan);
    let started = false;
    try {
      if (plan?.state === "ready") {
        const current = await inspect(context);
        return { ...current, state: current.state === "ready" ? "ready" : "blocked", started };
      }
      if (plan?.state !== "needed" || !keys.every(key => typeof plan[key] === "string")) {
        return { ...report("blocked", "invalid_service_setup_plan"), started };
      }
      // Do not substitute approved paths into context: detect changed HOME,
      // CODEX_HOME, PATH or managed-current targets before any start command.
      const current = await inspect(context, { strict: true });
      if (!same(plan, current)) return { ...report("blocked", "service_identity_changed"), started };
      if (current.state === "ready") return { ...current, started };
      if (current.state !== "needed") return { ...current, state: "blocked", started };
      const paths = await contextPaths(context);
      if (!same(plan, await installed(paths))) failMaintenance("service_identity_changed");
      // Last check immediately before the only mutating command. ACC deletes no
      // metadata and never stops or restarts a process on this path; a service
      // whose files are all that is left of it is started over them.
      if ((await info(paths.socketPath) || await info(paths.pidPath)) && !await serviceStopped(paths)) {
        return { ...await verify(paths, current), started };
      }
      started = true;
      const result = await run(plan.cliPath, ["app-server", "daemon", "start"], {
        cwd: plan.codexHome, env: { ...(context?.env ?? process.env), HOME: plan.home, CODEX_HOME: plan.codexHome },
        timeout: 15_000,
      });
      if (result.status !== 0) failMaintenance("daemon_start_failed");
      if (!same(plan, await installed(paths))) failMaintenance("service_identity_changed");
      return { ...await verify(paths, current), started };
    } catch (error) {
      return { ...report(started ? "failed" : "blocked", error.reasonCode ?? "daemon_start_failed",
        unsafeFacts(error)), started };
    }
  }
  return { inspectNativeServiceSetup: context => inspect(context), prepareNativeServiceSetup };
}
