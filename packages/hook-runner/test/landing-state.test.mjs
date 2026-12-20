import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { keepLandings, rememberPlace } from "../src/landing-places.mjs";
import { repository } from "./landing-fixture.mjs";

// What landing keeps of each session, and a state the first version wrote.

test("a state of the first version is read: its home is the one place, its running turn is not judged", async t => {
  const { root, write, stop, turn, state } = await repository(t);
  const file = path.join(root, "landing", "state.json");
  const now = await state();
  // The shape 0.18.0 writes: a home, and a turn with one start.
  for (const item of Object.values(now.sessions)) {
    const [place] = item.places;
    item.home = { checkout: place.worktree, commonDir: place.commonDir };
    item.where = place.worktree;
    item.turn = { id: item.turn.id, period: item.turn.period, at: item.turn.at, away: false, requests: [],
      visited: false, start: item.turn.places[0].start };
    for (const key of ["places", "whereIn", "checked"]) delete item[key];
  }
  await writeFile(file, JSON.stringify(now));
  await write("a", "shared.txt", "ONE\n");
  assert.equal(await stop("a"), "", "a turn noted by the first version has no start of a place");
  await turn("a");
  await write("a", "shared.txt", "uno\n");
  assert.match(await stop("a"), /Commit your work/, "its home is a place of the next turn");
  const after = JSON.parse(await readFile(file, "utf8"));
  // The home stays for a session that still runs the first version.
  assert.ok(Object.values(after.sessions).every(item => item.home?.checkout === item.places[0].worktree
    && item.places.length === 1));
});

test("a session keeps its last eight places, newest first, each once", () => {
  let places = [];
  for (let index = 0; index < 10; index += 1) places = rememberPlace(places, { worktree: `/w/${index}`, commonDir: "/r" });
  places = rememberPlace(places, { worktree: "/w/5", commonDir: "/r", here: {} });
  assert.deepEqual(places.map(place => place.worktree), ["/w/5", "/w/9", "/w/8", "/w/7", "/w/6", "/w/4", "/w/3", "/w/2"]);
  assert.ok(places.every(place => !("here" in place)), "Git is never kept");
});

test("landings keep eight branches a repository and 64 in all, the newest", () => {
  const landed = [];
  for (let repo = 0; repo < 10; repo += 1) {
    for (let branch = 0; branch < 10; branch += 1) landed.push({ commonDir: `/r/${repo}`, branch: `b${branch}`, commit: `${repo}-${branch}` });
  }
  const kept = keepLandings(landed);
  assert.equal(kept.length, 64);
  assert.equal(kept.at(-1).commit, "9-9");
  assert.ok(kept.every(item => item.branch !== "b0" && item.branch !== "b1"), "the oldest branches of each repository left");
  assert.equal(kept.filter(item => item.commonDir === "/r/9").length, 8);
});
