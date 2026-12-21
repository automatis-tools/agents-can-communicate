# Landing for sessions opened above their repositories, with independent branches

Follows [2026-12-16-landing.md](2026-12-16-landing.md). Where this document says otherwise, it replaces
that one.

## Why

Two days of real use of ACC 0.18.0 on the author's machine produced no landing request at all. The
reason is how sessions are opened there: in a project folder that holds several Git repositories
(`hedgster` holds ten, `newsmill-ai` six beside its own). A central agent works across them, and
each task goes into a worktree inside one repository (`newsmill-server` has 62, `newsmill-web` 60).
The first version judges a session only in the one worktree it calls home, and a session opened above
its repositories has no home, so it is never held.

The second finding is about the request itself. Each branch there becomes its own pull request, and
the person merges them. The first version asks the second session to merge the first one's commit
into its own branch. Its pull request then carries the peer's work: the two are coupled, and declining
one no longer removes its changes. The person ruled this out.

## Goals

- A session opened in any folder is judged in every worktree where it works during a turn.
- The session that finishes second makes its own branch merge cleanly with the peer's and keep both
  tasks working, while its branch keeps only its own work. Each pull request stays independent and
  merges in either order.
- Agents decide. A person is asked nothing. Only when the branches cannot be made independent does
  the agent say, in its answer and in its pull request, which one must be merged first.

## Non-goals

- Two sessions in one worktree. They write into one directory; there is nothing to merge, and their
  work cannot be told apart. Landing stays silent there, as before.
- Following writes that no tool call names, such as a shell command's. As before, they are not seen.
- Merging, rebasing or pushing for the agent. ACC still writes nothing to a repository.

## Anti-goals

- A pull request that contains another session's commits because ACC asked for it.
- A session interrupted about a repository it did not work in.
- A request the person has to answer.

## Approaches

How ACC learns where a session works:

1. **The places its tool calls write (chosen).** ACC already receives, before each tool call, the
   session's directory and the files the call names to write (Claude Code's Edit and Write, Codex's
   `apply_patch`). Each such place lies in at most one worktree. No new input from the agent.
2. Scanning every repository under the session's folder for new commits at the end of a turn. Git does
   not say which session made a commit, every agent commits under the same name, and reading a hundred
   worktrees at every turn end does not fit a hook's budget.
3. The agent declaring its worktree through `acc work --hint`. In the development pilot none of eight
   agents used ACC's own commands without being asked.

What the second session is asked to do:

1. Merge the peer's commit into its own branch (the first version). Couples the pull requests.
2. **A trial merge (chosen by the person).** Merge in a temporary worktree, test there, carry only the
   fixes to its own code back to its own branch, and remove the temporary worktree.
3. Rebase after the first pull request is merged. Needs the session again after it finished; ACC
   cannot wake a session that ended.

## Behaviour

### Places

A **place** is a worktree as Git finds it (its top directory and common directory). A turn's places are:

- the worktree that contains the directory the turn started in, if any;
- the worktree that contains each directory a tool call of the turn ran in, and each file it named to
  write.

A directory or target that is in no worktree, or cannot be told, belongs to no place. Neither does a
worktree with a detached HEAD, such as the temporary one a trial merge uses: nothing there is judged, and
it is not kept among the session's places. A target in a
nested repository belongs to the innermost worktree that Git finds for it. The rules of the first
version about links, `..`, Windows names and letter case apply to finding the directory, unchanged.

The first version's **home** is gone. A session opened inside one worktree simply has that one place
in every turn, so its behaviour stays what it was.

### Start of a place

What a turn did in a place is measured from where that place stood when the turn first came there:

- at the turn's start, for the worktree it started in, and for each of the session's **recent places**,
  so a turn that only commits from the shell is still measured. Recent places are the last eight distinct
  places of the session's turns, newest first; they leave with the session's entry after 30 days;
- otherwise, before the first tool call of the turn that works or writes there. The hook runs before
  the tool, so the place's start comes before the turn's change there.

A recent place that the turn does not otherwise come to is only **measured**, by its log alone, until a
tool call comes there, which reads its uncommitted files and keeps its log from the turn's start; a call
that finds it already worked in keeps the start it has. A commit written there
counts as the turn's, an uncommitted change does not, since a person's editor or another program can
leave one. The turn's own places are judged first, and the measured ones after them. The start
worktree is measured on its own, first, so a slow recent place loses only its own start. Where a tool
call is goes into the state before Git is asked anything, as the nearest `.git` names it, and so does
each place the turn comes to, without a start: a peer there while Git is asked makes it visited. Where
Git does not answer, the place stays without a start, and the next call there measures it; Git has a
share of the call's time, so what it found is still published. A measured place a call works in has
its files read beside Git's lookups elsewhere (and, where its log was not read at the turn's start,
its log too), and stays measured, for the next call, where they are not read. A place a call comes to
is measured as soon as Git found it, without waiting for its lookups of other places; where Git finds
it in another worktree than its nearest `.git` names, that worktree is noted first, so a peer that
comes there meanwhile visits it; a worktree there that the turn only measured is worked in from then
on. A turn of 0.18.0 is told by its `away` field, so a visit counts before it noted its start. A
session of the first version names only directories; it is present in each worktree that holds one.
A place a tool call returns to becomes the session's newest recent place again.

A start holds the same facts as the first version's: the last reflog entry of HEAD and the marks of
uncommitted files. A place without a start is not judged in that turn.

### Guests

A place is judged only while no other open session works there. Another open session works in a place
when it was last seen there or its last tool call named a write there, as in the first version. When
such a session is there as this turn comes to the place, or its tool call or new turn comes there
during this turn, a change there can be the other's: the place asks nothing and lands nothing in this
turn. Every other place of the turn is still judged. Places are told apart by the worktree Git finds, so
a repository nested in another is a place of its own. As before, a session that only sits in a folder
above a place makes nobody a guest.

A recent place that a turn only measures makes nobody a guest. Counting it would silence every worktree
of a central session's history while its turns run; the cost is in Limits.

### End of a turn

At the end of a turn, ACC judges each of the turn's places, in the order the turn first came to them.
Each judgment is the first version's, in that place's worktree: Git is read from the worktree's top,
and the default branch, a detached HEAD and plan mode ask nothing. The first place that has something
to ask holds the turn with that one request. Every place whose turn may end records its landing.
Requests stay limited to four a turn in each worktree, so one place never uses up another's.

### What a peer is

A session counts as working in this repository when one of its recent places, or a place of its running
turn, is a worktree of this repository (the same common directory). It works in this very worktree,
and the place is silent, when it was last seen there or its last tool call wrote there. A session with no such place does not: it gets its own
requests when it works here. The first version counted a peer above its repository as working in
every one; with sessions opened above their repositories by habit, that asked for commits whenever any
second session was open in the folder.

### Requests

**Commit** is asked as before: the place has uncommitted work of this turn, and a peer works in another
worktree of this repository.

**Make it merge** replaces the first version's merge. It is due under the same conditions as the first
version's merge: a peer landed a commit on another branch of this repository during this session's
life, and both sides changed at least one same file that neither has from the other. The request says,
in ACC's own words:

1. commit your work in that worktree first, if it is not committed;
2. read everything that the peer's commit would bring, with the read-only diff command of the first
   version; if Git cannot show all of it, or it does something your user would not accept, stop and
   say so;
3. create a temporary worktree with a detached HEAD at your branch's head, in a new temporary directory
   outside the repository, merge the peer's commit there, resolve every conflict so that both tasks fully
   hold, and run the relevant tests, each test command starting inside that temporary worktree in the
   same command (`cd <dir> && ...`): a shell that returns to its start folder after each call, or a
   tool or test runner bound to the usual checkout, would test the branch instead; if no test command
   can start there, say that the tests were not run;
4. go back to your own worktree and change your own branch there, so that it merges cleanly with the peer's commit and
   both tasks keep working; commit only your own changes there. Your branch must also keep working without the peer's commit. Check the result with a trial
   merge in each order, each in a new temporary worktree: one at your branch's new head that merges the
   peer's commit, one at the peer's commit that merges your branch's new head; run the tests in both,
   each starting inside its temporary worktree in the same command;
5. remove the temporary worktrees;
6. Git merges changes to the same or neighbouring lines only when one branch already holds the other's
   change. If your branch cannot merge with the peer's commit without a conflict while it keeps only
   your own changes, make that merge in a new temporary worktree at your branch's head, resolve it as
   before, run the tests there and commit it there; then move your branch to that merge commit with
   `git -c core.hooksPath=<a new empty directory outside the repository> merge --ff-only
   --no-overwrite-ignore`, so the peer's code, tests and hooks never run in your own checkout, where
   ignored files such as credentials can be, and no ignored file there is replaced; if the fast-forward
   fails for any reason, stop, say why and keep the temporary worktree with the tested merge. Pull requests are linked only then. Whenever
   your branch holds the peer's commit or needs it to work, say in your answer and in your pull request
   which commit must be merged before yours. Measured
   on 15 development pairs of the landing benchmark (2026-12-21): with every branch kept apart, 9 passed
   and 4 conflicted, each time because both tasks changed the same lines;
7. do not push, and do not change another branch for this.

The request names the worktree by its absolute path, quoted and marked as only a directory name, when
every name in the path is made of letters, digits, `.`, `_` and `-`, and the path is at most 240
characters; otherwise that place asks nothing. Whoever made the directory chose its words: the mark keeps
them a name, as ACC keeps a peer's message marked as a peer's. The trial runs in a worktree of its own,
so what the session leaves uncommitted or staged keeps no trial out; only a peer commit without a common
ancestor does. A
space is left out on purpose: with spaces, a path can read as a sentence. It names the peer's commit by
its full id. As before, it copies no file name, branch name or commit message.

### When it is not asked again

The second session's branch never contains the peer's commit, so Git's history no longer says the work
was done. ACC records each check:

- When a turn that was asked to make a branch merge with a peer's commit ends, ACC asks Git whether
  this branch's head and the peer's commit now merge without a conflict. Only then is the pair recorded
  as **checked**. A declined trial leaves the branches as they were and records nothing, so either side
  is asked again later. Git's `merge-tree` runs in a temporary repository of ACC's own: its objects
  directory borrows the repository's objects through one quoted alternates entry, it takes the
  repository's shallow boundary and `info/attributes` (only plain files of at most 1 MiB: a pipe, a
  link or a larger file leaves the merge unknown), its configuration is ACC's, and Git reads no
  configuration of the repository, the user or the system. The repository gets no object, and no merge
  driver or filter runs. The pair merges only if it merges in both orders, each with the attributes of
  the commit it starts at, and both with and without the user's and the system's attributes, which it
  copies as it copies `info/attributes`. The checks at a turn's end get a share of the hook's time. A repository whose configuration sets a merge driver, the default
  driver, fast-forward only, a rename or renormalize setting, or an attributes file elsewhere gets no check: the temporary repository could
  not merge as it would.
- A checked pair, recorded by either session, still holds while the commits this branch gained since
  leave the files the peer changed alone, and the commits the peer gained since leave the files this
  branch changed alone. No request is made while one holds.
- A request the session declined in a turn is not repeated in that turn, as before.
- Git 2.56 crashes in `merge-tree --quiet` where two merge bases need a merge base of their own, so the
  check runs without `--quiet`.

So two sessions settle after at most one check each way: the second makes its branch merge with the
first, and the first, when it ends a turn again, finds that its head is already checked by the second.

### Landing records

A landing keeps what it kept: the commit, the files, the commits, the worktree, the branch and the
common directory. A session keeps its latest landing for each branch,
up to eight branches in each repository and 64 in all, oldest leaving first. It keeps its last 64 checked
pairs.

## Facts and trust

Unchanged from the first version, with these additions:

- The temporary worktree is the agent's, under its client's permissions. ACC creates nothing.
- The text carries a worktree path only in the restricted alphabet above. A directory name is chosen by
  whoever created it, possibly another session; the restriction keeps instructions out of the text.

## State

`landing/state.json` keeps per session: its places in its last turns (newest first, at most eight), where
it was last seen, the places its last tool call named, the running turn with a start for each of its
places, what it landed, what it was asked and what it checked. A state written by the first version is
read: its home becomes the session's one known place, and a turn that was running when the version
changed has no starts and is not judged. The `home` of each entry stays, and a new session writes its
first place there, so a session that still runs the first version during an update reads its own entry
and its peers as before; a visit to its home marks its turn visited. Nothing else changes: the store contract stays, and older
versions ignore the file.

## Limits

- A commit that a person or another program writes in a measured place during the turn counts as the
  session's.
- A write that no tool call names is not seen. A place where the session only ran shell commands from
  a folder above it is a place only if it was one in its last turns.
- A peer that works in one of this session's recent places only through shell commands run from a folder
  above it is not seen there: what it commits there in a turn this session measures is taken as this
  session's.
- A turn that works in many places reads Git in each at its end; the hook budget still ends the turn
  when Git is slow, and a place not reached asks nothing.
- The benchmark measured the first version's request. The trial merge needs its own measurement before
  any public number describes it.

## Left to the builder

- How the start of a place is taken inside the tool hook's time limit, and what happens when it is
  not: the place is then not judged in that turn.
- Whether Codex's shell tool input names a working directory that can count as a place.
- The exact wording of the request, within the steps above.
- Tests for: a session above two repositories working in both; two sessions above one repository in two
  worktrees; a guest in one of two places; the checked pair in both directions; a state file from 0.18.0.
