// @module-tag database
import { PluginTopic } from "@loft/domain/Change";
import { mentionHref } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import { stays, waitFor, waitUntil } from "@loft/domain/testing/waiting";
import type { ItemRef } from "@loft/plugin-coding/contract/Forge";
import type { Spoken } from "@loft/plugin-coding/server/Spoken";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { afterEach, expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Changes } from "../src/changes/Changes.ts";
import { Threads } from "../src/threads/Threads.ts";
import {
  FORGE_ADDRESS,
  aPull,
  fakeForgePlugin,
  pulls,
  tokens,
  resetForge,
} from "@loft/plugin-coding/testing/fakeForge";
import { account, codingApp, untilSome, working } from "./support/kits/forgeKit.ts";
import { outcomeIn, quiet, say } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, texts } from "./support/plain.ts";
import { itemsOf } from "./support/threads.ts";

const SPOKEN = PluginTopic.make("coding/spoken");
afterEach(resetForge);

const page = (number: number) => `${FORGE_ADDRESS}/acme/app/pull/${number}`;

const spokenIn = (projectId: Parameters<Spoken["Service"]["inProject"]>[0]) =>
  Effect.flatMap(codingApp.services, ({ spoken }) => spoken.inProject(projectId));
const speakers = (ref: ItemRef) =>
  Effect.map(
    Effect.flatMap(codingApp.services, ({ spoken }) => spoken.speakers(ref)),
    (all) => all.map(({ threadId }) => threadId),
  );

layer(LoftTest({ plugins: [codingPlugin, fakeForgePlugin, codingApp.plugin] }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("knows which pull requests threads spoke of or touched, and which threads did, a fork too", () =>
    Effect.gen(function* () {
      const { id, projectId, zoneId } = yield* working({ kinds: [] });
      // Before there is an account on its host.
      yield* say(id, `Look at ${page(7)}/files, not at ${FORGE_ADDRESS}/acme/app`);
      const without = yield* spokenIn(projectId);
      const { id: accountId } = yield* account(zoneId);
      pulls.set(9, aPull(9));
      yield* say(id, call("pulls__read", { pull: "acme/app#9" }));
      const mention = mentionHref({
        plugin: PluginId.make("coding"),
        kind: "pull",
        id: `${accountId}/acme/app/8`,
      });
      yield* say(id, `And [@this](${mention})`);
      const spoken = yield* untilSome("what was spoken of", spokenIn(projectId), 3);
      const forked = yield* (yield* Threads).fork(id, 4);
      const ref = (number: number): ItemRef => ({ accountId, repository: "acme/app", kind: "pull", number });
      const seen = {
        without,
        spoken: spoken.map(({ ref: one, threadId }) => [one, threadId === id]),
        ref,
        seven: (yield* speakers(ref(7))).toSorted(),
        both: [id, forked.id].toSorted(),
        nine: yield* speakers(ref(9)),
        id,
        none: yield* speakers(ref(70)),
      };
      expect(seen.without).toEqual([]);
      // The last one first.
      expect(seen.spoken).toEqual([8, 9, 7].map((number) => [seen.ref(number), true]));
      expect(seen.seven).toEqual(seen.both);
      expect(seen.nine).toEqual([seen.id]);
      expect(seen.none).toEqual([]);
    }),
  );

  it.effect("knows what a script read, also if the agent went on without it", () =>
    Effect.gen(function* () {
      const { id, projectId, zoneId } = yield* working({ kinds: [] });
      yield* account(zoneId);
      pulls.set(9, aPull(9));
      const code = `return await tools.pulls__read({ pull: "acme/app#9" });`;
      yield* say(id, call("codemode", { code, background: true }));
      const { state } = yield* outcomeIn(id);
      const spoken = yield* untilSome("what was spoken of", spokenIn(projectId), 1);
      const seen = { state, numbers: spoken.map(({ ref }) => ref.number) };
      expect(seen).toEqual({ state: "done", numbers: [9] });
    }),
  );

  it.effect("follows the version of a message that a thread shows, and tells the app of it", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id, projectId, zoneId } = yield* working({ kinds: [] });
      yield* account(zoneId);
      yield* say(id, page(7));
      yield* untilSome("what was spoken of", spokenIn(projectId), 1);
      const come = (...wanted: ReadonlyArray<number>) =>
        Effect.map(spokenIn(projectId), (all) => all.map(({ ref }) => ref.number)).pipe(
          waitUntil(`just these numbers: ${wanted.join()}`, (found) => Equal.equals(found, wanted)),
        );
      const first = (yield* threads.versions(id)).branchId;
      yield* threads.edit(id, { position: 4, message: { text: page(8), attachmentIds: [] } });
      yield* (yield* AgentRunner).wake(id);
      yield* quiet(id, 0);
      const edited = yield* come(8);
      const told = yield* Queue.unbounded<void>();
      const listening = yield* (yield* Changes).topics.pipe(
        Stream.filter((topics) => topics.includes(SPOKEN)),
        Stream.runForEach(() => Queue.offer(told, undefined)),
        Effect.forkChild,
      );
      const hear = Queue.take(told).pipe(waitFor("news of what was spoken of"));
      // All is told at first.
      yield* hear;
      yield* threads.choose(id, first);
      yield* hear;
      const chosen = yield* come(7);
      yield* Queue.clear(told);
      yield* threads.fork(id, 4);
      yield* hear;
      const forked = yield* come(7, 7);
      yield* Fiber.interrupt(listening);
      const seen = { edited, chosen, forked };
      expect(seen).toEqual({ edited: [8], chosen: [7], forked: [7, 7] });
    }),
  );

  it.effect("takes the account that can see the repository, and none of another zone", () =>
    Effect.gen(function* () {
      tokens.set("blind", "none");
      const { id, projectId, zoneId } = yield* working({ kinds: [] });
      yield* account(zoneId, { token: "blind" });
      const { id: seeing } = yield* account(zoneId);
      yield* say(id, page(7));
      const elsewhere = yield* working({ kinds: [] });
      yield* say(elsewhere.id, page(7));
      const spoken = yield* untilSome("what was spoken of", spokenIn(projectId), 1);
      const seen = {
        accounts: spoken.map(({ ref }) => ref.accountId),
        seeing,
        other: yield* spokenIn(elsewhere.projectId),
      };
      expect(seen.accounts).toEqual([seen.seeing]);
      expect(seen.other).toEqual([]);
    }),
  );

  it.effect("says in the thread that what it is about was merged, and wakes only one that waits for that", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* working({ kinds: [] });
      const { id: accountId } = yield* account(zoneId);
      pulls.set(5, aPull(5, { title: "Five" }));
      const ref: ItemRef = { accountId, repository: "acme/app", kind: "pull", number: 5 };
      yield* Effect.flatMap(codingApp.services, ({ links }) => links.add(id, ref, "person"));
      const told = Effect.fnUntraced(function* (thread_: ThreadId) {
        const items = yield* itemsOf(thread_);
        return items.flatMap(({ content }) => (content._tag === "Plugin" ? [content.text] : []));
      });
      // Of anything else nobody asked to hear.
      pulls.set(5, aPull(5, { title: "Five", merging: "conflicts" }));
      yield* Effect.flatMap(codingApp.services, ({ links }) => links.look(ref));
      const conflicts = yield* told(id);
      pulls.set(5, aPull(5, { title: "Five", state: "merged" }));
      yield* Effect.flatMap(codingApp.services, ({ links }) => links.look(ref));
      const items = yield* itemsOf(id).pipe(stays((all) => all.at(-1)?.content._tag === "Plugin"));
      const seen = {
        conflicts,
        merged: yield* told(id),
        last: items.at(-1)?.content._tag,
        answer: texts(yield* say(id, "?")).at(-1),
      };
      expect(seen.conflicts).toEqual([]);
      expect(seen.merged).toEqual(["acme/app#5 Five\nmerged"]);
      expect(seen.last).toBe("Plugin");
      expect(seen.answer).toContain('"happened":["merged"]');
    }),
  );
});
