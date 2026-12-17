import { createHash } from "node:crypto";
import path from "node:path";

import { landingDir } from "@agents-can-communicate/cli/hook-support";
import { withWriterMutex } from "@agents-can-communicate/storage-filesystem";

/**
 * `operation` as one session's landing hooks run it: one at a time. Tool calls can
 * start together, and a hook that read the session's place while another one moved it
 * would note the wrong worktree. This lock is taken before the state's, never after it.
 */
export const oneAtATime = operation => note => withWriterMutex({ locks: path.join(landingDir(note.root),
  "sessions", createHash("sha256").update(String(note.sessionId)).digest("hex")) },
{ root: note.root, clock: note.clock, deadlineAt: note.deadlineAt }, () => operation(note));
