import { AccError, EXIT } from "@agents-can-communicate/protocol";

import { positiveNumber, waitMilliseconds } from "./args.mjs";

// `acc inbox --wait <seconds>` (#147): the ordinary first page, once a message
// for the caller is recorded after the wait starts or the time passes.
const usage = message => { throw new AccError(EXIT.USAGE, message); };

export async function runInboxWait({ options, context }) {
  if (options.message !== undefined) usage("--wait cannot read one message; drop --message");
  if (options.cursor !== undefined) usage("--wait returns the first page; drop --cursor");
  const waitMs = waitMilliseconds(options.wait);
  const page = await context.service.waitForInbox({ sessionId: options.session,
    generation: options.generation, waitMs,
    limit: options.limit === undefined ? undefined : positiveNumber(options.limit, "limit") });
  const text = JSON.stringify(page, null, 2);
  return { data: page, text: page.wait.arrived ? text : `${text}\nno new message after ${waitMs / 1000}s` };
}
