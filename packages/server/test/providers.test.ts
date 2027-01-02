import { CredentialRef, credentialRefOf } from "@loft/domain/Credential";
import { ModelId } from "@loft/domain/Model";
import { Provider as ProviderSchema, ProviderName } from "@loft/domain/Provider";
import type { Provider } from "@loft/domain/Provider";
import { secretId } from "@loft/domain/Secret";
import { ThreadId } from "@loft/domain/Thread";
import { ALL_ZONES, NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { Providers } from "../src/providers/Providers.ts";
import { KEY, serveModelApis } from "./support/fakes/modelApis.ts";
import { catalogOf, input, makeProvidersHere } from "./support/kits/providersHere.ts";

// Real time: a service that is asked is a stand-in on this machine.

const encodeProviders = Schema.encodeEffect(Schema.Array(ProviderSchema));
const NAME = ProviderName.make("cpa");
const OTHER = ProviderName.make("other");
const MINE = CredentialRef.make("loft/mine");
const { key: _key, ...LEFT } = input("");

const modelOf = (provider: Provider | undefined, id: string) => provider?.models.find((model) => model.id === id);
const at = (output: number) => ({ price: { input: 0, output, cacheRead: 0, cacheWrite: 0 } });
/** What an engine gets of a provider. */
const openedAs = (providers: Providers["Service"], name: string) =>
  Effect.map(providers.opened, (all) => all.find((one) => one.name === name));
const keyOf = (opened: Effect.Success<ReturnType<typeof openedAs>>) =>
  opened?.key === undefined || opened.key === null ? null : Redacted.value(opened.key);

/** Loft with nothing in it, and a service. */
const begun = Effect.fnUntraced(function* (variables: Readonly<Record<string, string>> = {}) {
  const here = makeProvidersHere();
  here.keychain.set(MINE, {
    about: { ref: MINE, description: "For agents", zones: NO_ZONE },
    value: { _tag: "Secret", value: Redacted.make("sk-mine") },
  });
  return { here, apis: yield* serveModelApis, ...(yield* here.start(variables)) };
});

it.live("writes a new key into the keychain for no zone, asks with it, and shows it to nobody", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun();
    const wrong = { _tag: "New" as const, value: "sk-wrong" };
    const error = yield* Effect.flip(providers.save(NAME, input(apis.url, { key: wrong })));
    expect(error.message).toBe("cpa cannot be used: it refused the key: “Incorrect API key provided: ********”");
    expect(yield* providers.list).toEqual([]);

    const saved = yield* providers.save(NAME, input(`${apis.url}/v1/`, { key: { _tag: "New", value: ` ${KEY} ` } }));
    const ref = credentialRefOf("cpa-api-key");
    expect(saved).toMatchObject({ baseUrl: `${apis.url}/v1`, credential: ref, ownsKey: true, variable: null });
    expect(saved.models.map(({ id }) => id)).toEqual(apis.models);
    expect(here.keychain.get(ref)?.about).toMatchObject({ description: "The key of the provider cpa", zones: NO_ZONE });
    expect(keyOf(yield* openedAs(providers, NAME))).toBe(KEY);
    expect(JSON.stringify([saved, [...here.rows.providers.values()], error])).not.toContain(KEY);
  }),
);

it.live("never writes over a key that a person chose, and knows its own from that", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun();
    const save = (key: Parameters<typeof input>[1]) =>
      Effect.map(providers.save(NAME, input(apis.url, { ...key, anyway: true })), ({ credential, ownsKey }) => [
        credential,
        ownsKey,
      ]);
    const chosen = yield* save({ key: { _tag: "Stored", ref: MINE } });
    const written = yield* save({ key: { _tag: "New", value: "sk-1" } });
    const own = credentialRefOf("cpa-api-key");
    // The dialog sends the key of now with every other change.
    const same = yield* save({ key: { _tag: "Stored", ref: own } });
    const again = yield* save({ key: { _tag: "New", value: "sk-2" } });
    expect([chosen, written, same, again]).toEqual([
      [MINE, false],
      [own, true],
      [own, true],
      [own, true],
    ]);
    const kept = [...here.keychain.values()].map(({ about, value }) => [
      about.ref,
      value._tag === "Secret" ? Redacted.value(value.value) : null,
    ]);
    expect(kept).toEqual([
      [MINE, "sk-mine"],
      [own, "sk-2"],
    ]);
    // Only its own is for whoever removes it to take away.
    expect(yield* providers.remove(NAME)).toBe(own);
    yield* save({ key: { _tag: "Stored", ref: MINE } });
    expect(yield* providers.remove(NAME)).toBeNull();
    expect(yield* providers.remove(NAME)).toBeNull();
  }),
);

it.live("leaves its own key what a person has said of it, where another one takes its place", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun();
    const { credential } = yield* providers.save(NAME, input(apis.url));
    const ref = yield* Effect.fromNullishOr(credential);
    const lent = { ref, description: "For agents too", zones: NO_ZONE };
    here.keychain.set(ref, { about: lent, value: { _tag: "Secret", value: Redacted.make(KEY) } });
    yield* providers.save(NAME, input(apis.url));
    expect(here.keychain.get(ref)?.about).toMatchObject({ description: "For agents too" });
  }),
);

it.live("finds the protocol of each model, unless a person says it for one or for all", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    const { url } = apis;
    const protocols = Effect.map(openedAs(providers, NAME), (opened) =>
      Object.fromEntries((opened?.models ?? []).map(({ id, protocol, baseUrl }) => [id, [protocol, baseUrl]])),
    );
    yield* providers.save(NAME, input(url));
    expect(yield* protocols).toEqual({
      "claude-opus-5-6": ["anthropic-messages", url],
      "gpt-6-sol": ["openai-responses", `${url}/v1`],
      "gemini-2.5-pro": ["openai-completions", `${url}/v1`],
      "something-new": ["openai-completions", `${url}/v1`],
    });
    yield* providers.saveModels(NAME, [{ id: "gemini-2.5-pro", own: { protocol: "google" } }]);
    expect((yield* protocols)["gemini-2.5-pro"]).toEqual(["google", `${url}/v1beta`]);
    yield* providers.save(NAME, { ...LEFT, baseUrl: url, protocol: "openai-completions" });
    expect(yield* protocols).toMatchObject({
      "claude-opus-5-6": ["openai-completions", `${url}/v1`],
      "gemini-2.5-pro": ["google", `${url}/v1beta`],
    });
  }),
);

it.live("offers all models, chosen ones, and ones that the service does not list", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    apis.models = ["a", "b"];
    const offered = Effect.map(providers.offered, (all) =>
      all.flatMap(({ provider, models }) => models.map(({ id, name }) => `${provider}/${id} ${name}`)),
    );
    yield* providers.save(NAME, input(apis.url));
    expect(yield* offered).toEqual(["cpa/a a", "cpa/b b"]);
    yield* providers.saveModels(NAME, [
      { id: "a", own: { isOffered: false } },
      { id: "b", own: { name: "Mine" } },
    ]);
    expect(yield* offered).toEqual(["cpa/b Mine"]);
    // Nobody has said that they want any.
    yield* providers.save(NAME, input(apis.url, { offersAll: false }));
    expect(yield* offered).toEqual([]);
    apis.models = undefined;
    const unlisted = yield* providers.save(NAME, input(apis.url, { offersAll: false }));
    yield* providers.addModel(NAME, " my-own ");
    expect([unlisted.models.map(({ id }) => id), yield* offered]).toEqual([[], ["cpa/my-own my-own"]]);
    yield* providers.removeModel(NAME, "my-own");
    expect(yield* offered).toEqual([]);
    expect(yield* Effect.flip(providers.addModel(OTHER, "m"))).toMatchObject({ _tag: "NotFound" });
  }),
);

it.live("says of each value whether a catalog or a person has it, and of no unknown price that it is nothing", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    apis.models = ["known", "new"];
    const price = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 };
    const usual = { ...price, input: 5, tiers: [{ above: 100, ...price }] };
    yield* providers.know(
      catalogOf({ known: { name: "Known", window: 1_000_000, longestAnswer: 128_000, price: usual } }),
    );
    yield* providers.save(NAME, input(apis.url));
    const saved = yield* providers.saveModels(NAME, [
      { id: "known", own: { window: 200_000 } },
      { id: "new", own: { price } },
    ]);
    const opened = yield* openedAs(providers, NAME);
    const back = yield* providers.saveModels(NAME, [
      { id: "known", own: { price } },
      { id: "new", own: {} },
    ]);
    const after = yield* openedAs(providers, NAME);
    expect(modelOf(saved, "known")).toMatchObject({
      usual: { name: "Known", window: 1_000_000, longestAnswer: 128_000 },
      from: { window: "the pilot book", price: "the pilot book" },
      own: { window: 200_000 },
    });
    expect(modelOf(saved, "new")).toMatchObject({
      usual: { window: null, longestAnswer: null, efforts: null, takes: null, makes: null, price: null },
      from: { window: null, price: null },
      own: { price: { input: 1 } },
    });
    expect(opened?.models).toMatchObject([
      { id: "known", window: 200_000, longestAnswer: 128_000, price: usual },
      { id: "new", window: null, price: { ...price, tiers: [] } },
    ]);
    expect(modelOf(back, "new")?.own).toEqual({});
    // What a person says of a price holds at any size.
    expect(after?.models).toMatchObject([{ window: 1_000_000, price: { ...price, tiers: [] } }, { price: null }]);
  }),
);

it.live("asks for images in OpenAI's way, unless a catalog knows the service for another", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    // No catalog knows it yet.
    apis.models = ["gpt-image-9", "claude-opus-5-6"];
    const waysOf = Effect.map(openedAs(providers, NAME), (opened) =>
      opened?.models.map(({ protocol, baseUrl, makes }) => [protocol, baseUrl, makes]),
    );
    const IMAGES = ["openai-images", `${apis.url}/v1`, ["image"]];
    yield* providers.save(NAME, input(apis.url));
    expect(yield* waysOf).toEqual([IMAGES, ["anthropic-messages", apis.url, null]]);
    // That is about its models for agents.
    yield* providers.save(NAME, input(apis.url, { protocol: "openai-completions" }));
    expect((yield* waysOf)?.[0]).toEqual(IMAGES);
    yield* providers.know(catalogOf({ "gpt-image-9": { isOfService: true, makes: ["image"] } }));
    expect((yield* waysOf)?.[0]?.[0]).toBe("openai-completions");
  }),
);

it.live("has no image made to check a provider, also where its model is spoken to as those for agents", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    apis.models = ["drawer"];
    yield* providers.know(catalogOf({ drawer: { isOfService: true, makes: ["image"] } }));
    yield* providers.save(NAME, input(apis.url, { protocol: "openai-completions" }));
    expect(yield* providers.check(NAME)).toEqual({ listed: 1, problem: null, probes: [] });
  }),
);

it.live("has what only writes down speech asked in the way of these, and says no word to it", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    apis.models = ["gpt-transcribe", "gpt-live-transcribe", "tts-1"];
    yield* providers.save(NAME, input(apis.url, { protocol: "anthropic-messages" }));
    expect((yield* openedAs(providers, NAME))?.models).toMatchObject([
      { id: "gpt-transcribe", protocol: "openai-transcriptions", baseUrl: `${apis.url}/v1`, takes: ["audio"] },
    ]);
    expect(yield* providers.check(NAME)).toEqual({ listed: 1, problem: null, probes: [] });
  }),
);

it.live("knows what a catalog says for as long as that is there", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    apis.models = ["known"];
    yield* providers.save(NAME, input(apis.url));
    const windowOf = Effect.map(providers.list, ([one]) => modelOf(one, "known")?.usual.window);
    const before = yield* windowOf;
    const during = yield* Effect.scoped(
      Effect.andThen(providers.know(catalogOf({ known: { window: 1000 } })), windowOf),
    );
    expect([before, during, yield* windowOf]).toEqual([null, 1000, null]);
  }),
);

it.live("sends headers whose values nobody is shown, and keeps those that are not written again", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun();
    const headers = [{ name: "X-Team", value: "secret-team" }];
    yield* providers.save(NAME, input(apis.url, { headers }));
    const again = yield* providers.save(NAME, input(apis.url, { headers: [{ name: "X-Team" }] }));
    const missing = yield* Effect.flip(providers.save(NAME, input(apis.url, { headers: [{ name: "X-Other" }] })));
    yield* providers.check(NAME);
    expect(again.headers).toEqual(["X-Team"]);
    expect(missing.message).toContain("X-Other needs a value");
    expect(new Set(apis.asked.map((asked) => asked.headers["x-team"]))).toEqual(new Set(["secret-team"]));
    expect(JSON.stringify([again, [...here.rows.providers.values()]])).not.toContain("secret-team");
  }),
);

it.live("says so where its headers do not open any more, and offers none of its models to an engine", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun();
    yield* providers.save(NAME, input(apis.url, { headers: [{ name: "x-team", value: "one" }] }));
    yield* providers.save(OTHER, input(apis.url));
    const stored = here.rows.providers.get(NAME);
    here.rows.providers.set(NAME, {
      ...(yield* Effect.fromNullishOr(stored)),
      headers: here.rows.providers.get(OTHER)?.headers ?? new Uint8Array([1]),
    });
    expect((yield* providers.opened).map(({ name }) => name)).toEqual([OTHER]);
    expect((yield* providers.check(NAME)).problem).toContain("Enter them again");
  }),
);

it.live("keeps what somebody else changes in a provider while its service is asked", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun();
    const others = yield* serveModelApis;
    others.models = ["of-the-other"];
    here.keychain.set(MINE, {
      about: { ref: MINE, description: "", zones: NO_ZONE },
      value: { _tag: "Secret", value: Redacted.make(KEY) },
    });
    const left = { ...LEFT, baseUrl: apis.url, headers: [{ name: "x-team" }, { name: "x-old" }] };
    const headers = [
      { name: "x-team", value: "one" },
      { name: "x-old", value: "old" },
    ];
    yield* providers.save(NAME, input(apis.url, { headers }));

    const change = providers.save(NAME, {
      ...left,
      key: { _tag: "Stored", ref: MINE },
      protocol: "openai-completions",
      headers: [
        { name: "x-team", value: "two" },
        { name: "x-new", value: "new" },
      ],
    });
    apis.meanwhile.push(Effect.orDie(change));
    const both = yield* providers.save(NAME, { ...left, offersAll: false });
    const opened = yield* openedAs(providers, NAME);

    apis.meanwhile.push(Effect.orDie(providers.save(NAME, { ...left, headers: [], baseUrl: others.url })));
    yield* providers.check(NAME);
    const strays = others.asked.length;
    const [moved] = yield* providers.list;

    others.meanwhile.push(providers.remove(NAME));
    const refused = yield* Effect.flip(providers.save(NAME, { ...left, headers: [], baseUrl: others.url }));
    expect(both).toMatchObject({
      credential: MINE,
      protocol: "openai-completions",
      offersAll: false,
      headers: ["x-team", "x-new"],
    });
    expect(Object.values(opened?.headers ?? {}).map(Redacted.value)).toEqual(["two", "new"]);
    // Nor does its new address get the key that was for the one before.
    expect(strays).toBe(0);
    // The list came from the address that it had before.
    expect(moved?.models.map(({ id }) => id)).toEqual(["of-the-other"]);
    expect(refused.message).toBe("cpa was removed meanwhile");
    expect(yield* providers.list).toEqual([]);
  }),
);

it.live("takes no list from an address that somebody else changes while that is asked", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    const others = yield* serveModelApis;
    others.models = ["of-the-other"];
    yield* providers.save(NAME, input(apis.url));
    apis.meanwhile.push(Effect.orDie(providers.save(NAME, input(others.url))));
    const { baseUrl, models, offersAll } = yield* providers.save(NAME, {
      ...LEFT,
      baseUrl: apis.url,
      offersAll: false,
    });
    expect([baseUrl, models.map(({ id }) => id), offersAll]).toEqual([others.url, ["of-the-other"], false]);
  }),
);

it.live("goes on with the others where a provider cannot be read, which a person can save anew or remove", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun();
    yield* providers.save(OTHER, input(apis.url));
    yield* providers.save(NAME, input(apis.url, { headers: [{ name: "x-team", value: "one" }] }));
    here.rows.providers.set(NAME, { ...(yield* Effect.fromNullishOr(here.rows.providers.get(NAME))), isBroken: true });
    const listed = yield* providers.list;
    // As the app gets them.
    yield* encodeProviders(listed);
    const used = Effect.gen(function* () {
      const [offered, opened] = [yield* providers.offered, yield* providers.opened];
      return { offered: offered.map(({ provider }) => provider), opened: opened.map(({ name }) => name) };
    });
    expect(listed.map(({ name, isBroken = false, models }) => [name, isBroken, models.length > 0])).toEqual([
      [NAME, true, false],
      [OTHER, false, true],
    ]);
    expect(yield* used).toEqual({ offered: [OTHER], opened: [OTHER] });
    expect((yield* providers.check(NAME)).problem).toContain("can't be read");

    const saved = yield* providers.save(NAME, { ...LEFT, baseUrl: apis.url, headers: [{ name: "x-team" }] });
    const headers = Object.values((yield* openedAs(providers, NAME))?.headers ?? {}).map(Redacted.value);
    // Its key and its headers are what they were.
    expect(saved).toMatchObject({ credential: credentialRefOf("cpa-api-key"), headers: ["x-team"] });
    expect([saved.isBroken, headers]).toEqual([undefined, ["one"]]);
    expect(yield* used).toEqual({ offered: [NAME, OTHER], opened: [NAME, OTHER] });
  }),
);

it.live("offers a model no more of which it cannot be read what was said, until somebody says it again", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun();
    apis.models = ["a", "b"];
    yield* providers.save(NAME, input(apis.url));
    here.rows.models.set(
      NAME,
      new Map([["a", { provider: NAME, model: "a", own: {}, isTyped: false, isBroken: true }]]),
    );
    const [broken] = yield* providers.list;
    const offered = (yield* openedAs(providers, NAME))?.models.map(({ id }) => id);
    const again = modelOf(yield* providers.saveModels(NAME, [{ id: "a", own: { isOffered: true } }]), "a");
    expect(modelOf(broken, "a")).toMatchObject({ isBroken: true, isOffered: false, own: {} });
    expect(offered).toEqual(["b"]);
    expect(again).toMatchObject({ isOffered: true, own: { isOffered: true } });
    expect(again?.isBroken).toBeUndefined();
  }),
);

it.live("lists previews of chat models, and none that only reviews", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    apis.models = ["gemini-3-flash-preview", "codex-review", "review-mini", "text-embedding-3"];
    const { models } = yield* providers.save(NAME, input(apis.url));
    expect(models.map(({ id }) => id)).toEqual(["gemini-3-flash-preview"]);
  }),
);

it.live("takes no address that is none, and still lists all where one was kept before", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun();
    const astray = "https://models.example:99999";
    const refused = yield* Effect.flip(providers.save(NAME, input(astray, { anyway: true })));
    yield* providers.save(NAME, input(apis.url));
    here.rows.providers.set(NAME, { ...(yield* Effect.fromNullishOr(here.rows.providers.get(NAME))), baseUrl: astray });
    expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "Invalid" } });
    expect((yield* providers.list).map(({ name }) => name)).toEqual([NAME]);
  }),
);

it.live("says in words what is wrong with a provider, and which model does not answer", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun();
    yield* providers.save(NAME, input(apis.url));
    const fine = yield* providers.check(NAME);
    // It repeats the key that it was given.
    apis.failing.push({ status: 400, body: JSON.stringify({ error: { message: `Bad request with ${KEY}` } }) });
    const { probes } = yield* providers.check(NAME);
    const { url: closed } = yield* Effect.scoped(serveModelApis);
    const nowhere = yield* Effect.flip(providers.save(OTHER, input(closed)));
    const anyway = yield* providers.save(OTHER, input(closed, { anyway: true }));
    const gone = yield* providers.check(OTHER);
    expect(fine).toMatchObject({ listed: 4, problem: null });
    expect(new Set(fine.probes.map(({ protocol, problem }) => `${protocol} ${problem}`))).toEqual(
      new Set(["anthropic-messages null", "openai-responses null", "openai-completions null"]),
    );
    const problems = probes.flatMap((probe) => probe.problem ?? []);
    expect(problems).toEqual([`it answered 400: “Bad request with ${"*".repeat(KEY.length)}”`]);
    expect(nowhere.message).toContain("nothing is listening at that address");
    expect(anyway.models).toEqual([]);
    expect(gone.problem).toBe("nothing is listening at that address");
  }),
);

it.live(
  "asks the cheapest model of each protocol for a word, and one without a price only where there is no other",
  () =>
    Effect.gen(function* () {
      const { apis, providers } = yield* begun();
      apis.models = ["claude-dear", "claude-cheap", "claude-unknown", "gpt-unknown"];
      yield* providers.save(NAME, input(apis.url));
      yield* providers.saveModels(NAME, [
        { id: "claude-dear", own: at(50) },
        { id: "claude-cheap", own: at(1) },
      ]);
      const { probes } = yield* providers.check(NAME);
      expect(new Set(probes.map(({ model }) => model))).toEqual(new Set(["claude-cheap", "gpt-unknown"]));
    }),
);

it.live("has the providers whose keys are in variables, and no others from the environment", () =>
  Effect.gen(function* () {
    const elsewhere = "meant-for-something-else";
    const { here, providers } = yield* begun({
      OPENAI_API_KEY: elsewhere,
      ANTHROPIC_AUTH_TOKEN: elsewhere,
      LOFT_ANTHROPIC_API_KEY: "sk-from-a-variable",
    });
    const name = ProviderName.make("anthropic");
    yield* providers.know(catalogOf({}, { modelsAt: () => ["claude-a", "claude-b"] }));
    yield* providers.saveModels(name, [{ id: "claude-a", own: { isOffered: false } }]);
    const opened = yield* openedAs(providers, name);
    expect((yield* providers.list).map(({ name: one, variable }) => [one, variable])).toEqual([
      [name, "LOFT_ANTHROPIC_API_KEY"],
    ]);
    expect(keyOf(opened)).toBe("sk-from-a-variable");
    expect(opened?.models.map(({ id }) => id)).toEqual(["claude-b"]);
    // What was said of its models stays where it cannot be removed, and it is gone with its variable.
    yield* providers.remove(name);
    expect(here.rows.models.get(name)?.size).toBe(1);
    const next = yield* here.start();
    expect(yield* next.providers.list).toEqual([]);
  }),
);

it.live("lets a person's own provider take the name of a variable's, with its own key", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun({ LOFT_OPENAI_API_KEY: "sk-from-a-variable" });
    const name = ProviderName.make("openai");
    yield* providers.save(name, input(apis.url));
    expect((yield* providers.list).map(({ variable }) => variable)).toEqual([null]);
    expect(keyOf(yield* openedAs(providers, name))).toBe(KEY);
  }),
);

it.live("keeps how a person wants a provider to look until it is removed, also of one from a variable", () =>
  Effect.gen(function* () {
    const { apis, providers } = yield* begun({ LOFT_ANTHROPIC_API_KEY: "sk-from-a-variable" });
    const looks = Effect.map(providers.marks, (all) =>
      Object.fromEntries(all.map(({ name, usual, own }) => [name, [usual, own]])),
    );
    const save = providers.save(NAME, input(apis.url));
    const usual = { anthropic: ["Anthropic", null], cpa: [null, null] };
    yield* save;
    expect(yield* looks).toEqual(usual);
    yield* providers.setMark(NAME, { _tag: "Letters", letters: "L", hue: 200 });
    yield* providers.setMark("anthropic", { _tag: "Drawing", name: "Claude" });
    // Saving it anew says nothing of that.
    yield* save;
    expect(yield* looks).toEqual({
      anthropic: ["Anthropic", { _tag: "Drawing", name: "Claude" }],
      cpa: [null, { _tag: "Letters", letters: "L", hue: 200 }],
    });
    yield* providers.setMark("anthropic", null);
    yield* providers.remove(NAME);
    yield* save;
    expect(yield* looks).toEqual(usual);
    expect(yield* Effect.flip(providers.setMark("nobody", null))).toMatchObject({ _tag: "NotFound" });
  }),
);

it.live(
  "is for all zones until somebody says another thing, also one from a variable, and again once it is made anew",
  () =>
    Effect.gen(function* () {
      const { apis, providers } = yield* begun({ LOFT_ANTHROPIC_API_KEY: "sk-from-a-variable" });
      const zonesOf = Effect.map(providers.marks, (all) =>
        Object.fromEntries(all.map(({ name, zones }) => [name, zones])),
      );
      const save = providers.save(NAME, input(apis.url));
      yield* save;
      expect(yield* zonesOf).toEqual({ anthropic: ALL_ZONES, cpa: ALL_ZONES });
      yield* providers.setZones(NAME, NO_ZONE);
      yield* providers.setZones("anthropic", NO_ZONE);
      // Saving it anew says nothing of that.
      yield* save;
      expect(yield* zonesOf).toEqual({ anthropic: NO_ZONE, cpa: NO_ZONE });
      yield* providers.remove(NAME);
      yield* save;
      expect(yield* zonesOf).toEqual({ anthropic: NO_ZONE, cpa: ALL_ZONES });
      expect(yield* Effect.flip(providers.setZones("nobody", NO_ZONE))).toMatchObject({ _tag: "NotFound" });
    }),
);

it.live("writes down for whom each of its secrets was used, and forgets that of its headers with it", () =>
  Effect.gen(function* () {
    const { here, apis, providers } = yield* begun({ LOFT_OPENAI_API_KEY: "sk-from-a-variable" });
    const threadId = ThreadId.make("00000000-0000-4000-8000-000000000001");
    yield* providers.save(NAME, input(apis.url, { headers: [{ name: "x-team", value: "one" }] }));
    yield* providers.used(ModelId.make("cpa/claude-opus-5-6"), threadId);
    yield* providers.used(ModelId.make("openai/gpt-6-sol"), threadId);
    yield* providers.used(ModelId.make("nobody/m"), threadId);
    const [key, headers] = [credentialRefOf("cpa-api-key"), secretId("headers", NAME)];
    const use = { by: "provider", at: NAME, threadId };
    expect(Object.fromEntries(here.uses)).toEqual({
      [key]: use,
      [headers]: use,
      [secretId("variable", "LOFT_OPENAI_API_KEY")]: { ...use, at: "openai" },
    });
    yield* providers.remove(NAME);
    expect(here.uses.has(headers)).toBe(false);
  }),
);
