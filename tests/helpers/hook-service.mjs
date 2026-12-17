// The service a later command opens after a hook has ended.
//
// `runHook()` returns its own service, and that service's store keeps the hook's
// absolute deadline: a write it makes after the budget is refused, as it must be.
// A test that uses it as a peer's ordinary command between hooks therefore
// depends on machine speed - on a loaded machine the setup outlasts the five
// seconds, and the test fails with "transaction deadline expired" although it
// checks nothing about time. A real peer's command has its own lifetime, and so
// does this service.
import { createCoordinationService } from "@agents-can-communicate/core";
import { openFilesystemStore } from "@agents-can-communicate/storage-filesystem";

/**
 * The budget of a hook whose test is not about the budget. A hook past its budget
 * fails open, and on a loaded machine the default five seconds run out: such a
 * test would fail on machine speed. A test about a deadline passes its own.
 */
export const UNHURRIED = Object.freeze({ budgetMs: 30_000 });

/** A coordination service on the store of a completed hook, with no deadline. */
export async function serviceAfterHook(hook) {
  if (hook.service === undefined) {
    throw new Error(`the hook opened no store: ${hook.reason ?? `timed out ${hook.phase ?? ""}`}`);
  }
  const { clock, ids, store: { root, workspaceId } } = hook.service;
  const store = await openFilesystemStore({ root, workspaceId, clock, ids });
  return createCoordinationService({ store, clock, ids });
}
