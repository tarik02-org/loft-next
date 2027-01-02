// @module-tag database
import { NOTHING } from "@loft/domain/Settings";
import { LARGEST_RECORDING } from "@loft/domain/speech";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Profiles } from "../src/profiles/Profiles.ts";
import { Providers } from "../src/providers/Providers.ts";
import { Threads } from "../src/threads/Threads.ts";
import { SAID } from "./support/fakes/modelApis.ts";
import { provide } from "./support/kits/modelKit.ts";
import { attach, say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { ask, use } from "./support/tools.ts";

const SOUND = new Uint8Array([1, 2, 3]);

/** A service with both of these, of which the first is chosen everywhere until the test is over. */
const listener = Effect.gen(function* () {
  const { apis, name, model } = yield* provide({ "whisper-large-v3-turbo": {}, "whisper-large-v3": {} });
  yield* saveSettings({ speechModel: model("whisper-large-v3-turbo") });
  yield* Effect.addFinalizer(() =>
    Effect.andThen(
      saveSettings({}),
      Effect.flatMap(Providers, ({ remove }) => remove(name)),
    ),
  );
  return { apis, model };
});
/** A thread with a file in its workspace. */
const withFile = Effect.fnUntraced(function* (path: string, bytes: Uint8Array) {
  const { id, projectId } = yield* thread();
  yield* (yield* WorkspaceFiles).write(projectId, path, bytes);
  return id;
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("has a file written down that lies in the workspace, and goes by the hint", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* listener;
      const id = yield* withFile("/workspace/talk.mp3", SOUND);
      const said = yield* ask(id, "transcribe", {
        at: "workspace",
        path: "/workspace/talk.mp3",
        hint: "The tides at the pier",
      });
      expect(said).toBe(`${model("whisper-large-v3-turbo")} heard in /workspace/talk.mp3:\n\n${SAID}`);
      expect(apis.asked).toMatchObject([{ model: "whisper-large-v3-turbo" }]);
      expect(apis.asked[0]?.body["prompt"]).toContain("The tides at the pier");
    }),
  );

  it.effect("listens again to what somebody attached, with the model or the profile that is named", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* listener;
      const profiles = yield* Profiles;
      const { id: profileId } = yield* profiles.create({
        _tag: "Order",
        name: "Careful listening",
        asks: "speech",
        models: [model("whisper-large-v3"), model("whisper-large-v3-turbo")],
      });
      yield* Effect.addFinalizer(() => Effect.orDie(profiles.remove(profileId)));
      const file = yield* attach("call.weba", SOUND, "audio/webm");
      const { id } = yield* thread();
      yield* (yield* Threads).enqueue(id, { source: "user", text: "listen", attachmentIds: [file.id] });
      const listen = (name: string) =>
        ask(id, "transcribe", { at: "workspace", path: "/attachments/call.weba", model: name });
      expect(yield* listen(model("whisper-large-v3"))).toContain(SAID);
      expect(yield* listen("Careful listening")).toContain(SAID);
      expect(apis.asked.map((one) => one.model)).toEqual(["whisper-large-v3", "whisper-large-v3"]);
      const unknown = yield* listen("shout");
      expect(unknown).toContain("no model that writes down speech “shout”");
      expect(unknown).toContain("Careful listening");
      // The same name at a provider that is not there.
      expect(yield* listen("stand/whisper-large-v3-turbo")).toContain("There is no model that writes down speech");
      expect(apis.asked).toHaveLength(2);
    }),
  );

  it.effect("gives a script the text and the model as a value", () =>
    Effect.gen(function* () {
      const { model } = yield* listener;
      const id = yield* withFile("/workspace/talk.wav", SOUND);
      const code = `return await tools.transcribe({ at: "workspace", path: "/workspace/talk.wav" })`;
      const result = resultOf(yield* say(id, call("codemode", { code })));
      expect(JSON.parse(result?.text ?? "")).toEqual({ text: SAID, model: model("whisper-large-v3-turbo") });
    }),
  );

  it.effect("says what would work where a file can't be taken, and asks nobody", () =>
    Effect.gen(function* () {
      const { apis } = yield* listener;
      const id = yield* withFile("/workspace/talk.flac", SOUND);
      const files = yield* WorkspaceFiles;
      const { projectId } = yield* (yield* Threads).get(id);
      yield* files.write(projectId, "/workspace/long.wav", new Uint8Array(LARGEST_RECORDING + 1));
      const refused = (path: string) => use(id, "transcribe", { at: "workspace", path });
      expect(yield* refused("/workspace/talk.flac")).toMatchObject({
        isError: true,
        text: expect.stringMatching(/webm, .*mp3, wav.*ffmpeg/),
      });
      expect(yield* refused("/workspace/long.wav")).toMatchObject({
        isError: true,
        text: expect.stringMatching(/larger than 25 MB.*Cut it/),
      });
      yield* saveSettings({ speechModel: NOTHING });
      yield* files.write(projectId, "/workspace/talk.ogg", SOUND);
      expect(yield* refused("/workspace/talk.ogg")).toMatchObject({
        isError: true,
        text: "Writing down speech is turned off here. The person chooses that in Settings → General, under “What writes down speech”.",
      });
      expect(apis.asked).toEqual([]);
    }),
  );
});
