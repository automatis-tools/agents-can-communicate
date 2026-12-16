import { AccError, EXIT } from "@agents-can-communicate/protocol";

// An adapter-verified launch may carry an additional, non-secret ownership
// token. Other callers still use the session generation they resolved.
export function assertOwnerToken(session, ownerToken) {
  if (ownerToken !== undefined && session?.extensions?.ownerToken !== ownerToken) {
    throw new AccError(EXIT.CONFLICT, "session launch no longer owns this session",
      { sessionId: session?.sessionId });
  }
}
