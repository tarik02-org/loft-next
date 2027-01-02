# Provide something to work with

A plugin can bring accounts, machines, storage and passwords. Loft takes care of the rest: zones, permissions, settings, encryption, and what the person sees.

| You have                            | Use                                | Example                 |
| ----------------------------------- | ---------------------------------- | ----------------------- |
| accounts or servers that agents use | [`Equipment`](#equipment)          | `plugins/aperture`      |
| a service to sign in to             | [`SignIns`](#sign-in-to-a-service) | `plugins/github`        |
| virtual machines or containers      | [`Environments`](#environments)    | `plugins/microsandbox`  |
| a place for files                   | [`StorageKinds`](#storage)         | `plugins/s3`            |
| a password manager                  | [`PasswordPlaces`](#passwords)     | `plugins/bitwarden`     |
| hosts reached over SSH              | `SshPlaces`                        | `plugins/ssh`           |
| prices and sizes of models          | `Models.add`                       | `plugins/models-dev`    |
| limits of a plan                    | [`Limits`](#limits)                | `plugins/cpa`           |
| a way to have a model make images   | [`Generators`](#images)            | `plugins/openai-images` |
| a way to have speech written down   | [`Generators`](#speech)            | `plugins/speech`        |

## Equipment

[Equipment](../guide/equipment.md) is what threads can have or not have, one by one. Say what there is:

```ts
Equipment.addMade(
  Effect.map(Stations, ({ all, rename }) => ({
    list: Effect.map(all, (stations) =>
      stations.map(({ id, name, credential }) => ({
        kind: PluginId.make("launches"),
        kindName: "Weather station",
        name, // one in its kind, for good: settings go by it
        about: "the wind at one pad", // for agents, on one line
        credential, // it is in the zones of this
        problem: null,
        row: id, // its row on your page in the settings
      })),
    ),
    rename,
  })),
);
```

- **Your tools** are only offered in threads that have one of these. In each call, ask `here(projectId, threadId)` of `Equipment` which ones, with what the `Caller` has. The main one comes first.
- **`list` runs for every message.** Read through `together`, so that all plugins share one trip to the database.
- **If you delete or rename one**, call `forget` or `renamed`. Settings and threads then follow.
- **A person can turn one off.** Ask `TurnedOff` at the one place where you connect, and call its `forget` when you delete it.
- **For a host nobody trusts yet**, set `isUntrusted`, and fail calls with its ref as `untrusted`. The person then gets a button to check the key. It opens the dialog that your web half adds as `Trust`, with `Looks` `of: "equipment"`.

In the app, `Connections` puts them on a page under **Connections**. `for` says on which: `coding`, `chats`, `browsers`, `passwords`, `mcp`, `hosts` or `other`. `state` shows how a connection is doing. `makeLiveness` in the server remembers when each one last answered. It tells the topic `statuses`, with which the app reads only how connections are doing. What equipment, waits or outcomes say needs another topic.

## Sign in to a service

Describe the service, and Loft does the signing in, stores the tokens and renews them:

```ts
SignIns.add({ … }); // addresses, methods, scopes, and where to ask who signed in
```

`SignInService.ts` has the fields. Your plugin stores only the name of the credential and asks `Keychain.read` each time.

In the app, `SignInDialog` and `useSignInField` of the kit are the form. They offer the accounts there are, too.

## Environments

A provider makes [sandboxes](../guide/environments.md#sandboxes). It decides nothing: Loft says when one sleeps, is archived and is deleted.

```ts
Environments.addMade(
  Effect.gen(function* () {
    const cloud = yield* Cloud;
    return {
      id: ProviderId.make("cloud"), // or `cloud:<anything>` for one of several
      name: "Cloud",
      can: { suspend: false, keepsDisk: true }, // what survives sleep
      gives: ["environment"], // how a command can be given a credential
      create: ({ label, image, cpus, memoryMb, diskGb, abandonedAfter }) => …, // answers with its own name for it
      start: (ref) => …,
      cool: (ref) => …, // "programs" or "disk": what it kept this time
      destroy: (ref) => …,
      list: …, // all that carry a label of this Loft
      open: (ref, argv, on) => …, // runs a program, with its bytes unchanged
    };
  }),
);
```

Commands, terminals, files and archives all go through `open`. The image needs `sh`, `bash`, `tar` and `gzip`.

- **Every request may come twice**, as the server can stop at any moment. `start`, `cool` and `destroy` do nothing if it is already so. `create` puts the `label` on the machine before anything else can fail, so that `list` finds it again.
- **Failures** are a `ProviderError`. Say `Missing` only if the machine is certainly gone, because Loft then gives it up. `Unavailable` means later, `Refused` means never.
- **`resize`** makes a machine larger or smaller. List the parts it can change in `can.resize`: `cpus`, `memoryMb`, `diskGb`. It answers `live` if programs go on, or `restart` if they end. If that is more than it `may` cost, or if it `may` only `ask`, change nothing. Without `resize`, sizes stay as they are.
- **`most`** is what a person lets one machine have at most, if your settings offer that. Loft makes none that is larger, and none larger than `measure` says the server is.
- **`connect` and `reach`** open a port in the machine, and a connection from it. Without them, browsers can't use its dev servers.
- **`away`** says why it doesn't answer now, for people and agents. Put one with it in place of the provider while its server is gone, and Loft wakes the agents that waited once it is back.
- **For servers that people add**, call `Environments.put` once for each, and close its scope when it is removed. In the app, `EnvironmentServers` adds the form.

## Storage

```ts
StorageKinds.add(
  storageKind({
    id: StorageKindId.make("cloud"),
    name: "Cloud",
    settings: Schema.Struct({ box: Schema.String }),
    open: ({ box }, signIn) => ({ put, get, list, remove }),
  }),
);
```

That is all. Each blob is at most about 8 MB, written once, and already encrypted. Loft tests a storage before it is used, moves files between storages, and cleans up. Say `Missing` only if a blob certainly doesn't exist.

`StorageKinds` in the web half adds the form.

If your plugin also lets agents reach such places, ask `places` of `StorageKinds` at each call, and keep them out of what Loft stores there. `plugins/s3` does this.

## Passwords

```ts
PasswordPlaces.add({ name: StoreName.make("vault"), title: "Vault", zones, credentials, open, codeNow });
```

Logins, SSH keys and secrets of the place are then found and used like those of Loft's own keychain. Loft asks the person, notes each use, and hides values in output. The person can show and copy passwords and secrets after a proof.

Give each credential the `id` that the place knows it by. Without it, a card in a thread can't tell when another one got the name.

- **`credentials`** lists what there is, without values, even while the place is locked. Names must stay the same, because policies use them.
- **If it is locked**, fail with `isLocked` and offer `lock`. The person gets a card to unlock it, and the agent waits.
- **Only name sites you're certain of.** If the manager means "everything that begins with this", leave it out.
- **`writing`** lets new logins, keys and secrets be saved there, and a login get another password. Offer it only if the manager keeps the password from before, as the person is told so.

To use logins, as a browser does, ask `Passwords`. It gives none for a page of another site. Whether that page is really open is for your plugin to check.

## Images

A service that makes images is a provider like any other, with its key, zones and limits in the same settings. Your plugin only says how such models are asked:

```ts
Generators.add({
  makes: "image",
  protocols: ["openai-images"], // it is asked for all models that make images and are spoken to so
  make: ({ provider, model, prompt, references, shape, quality }) => …, // answers with the bytes, or fails with `NotMade`
});
```

- **Ask once.** An image is paid for, and a request that broke may have been served all the same.
- **Say the shape in the prompt too** if the service may ignore the field. Loft looks at what came, and tells the agent where it is something else.
- **Say what made it** in `model`, if the service tells.
- **For another way of asking**, add a word to `Protocol` in `domain`.

## Speech

```ts
Generators.add({
  makes: "transcript",
  protocols: ["openai-transcriptions"],
  make: ({ provider, model, recording, names, instructions, hint, before }) => …, // answers with the text, or fails with `NotMade`
});
```

A plugin is asked for models that hear and are spoken to in one of its protocols, and for all of `openai-transcriptions`, which do nothing else. A service with a way of its own, such as ElevenLabs, needs a word in `Protocol` of `domain`, and to be named in `SpeechModelsLive.ts`.

- **Ask once**, as with images.
- **Say why it failed** in the `kind` of `NotMade`, as far as the service told. The next model of a profile is only asked after a failure of the provider, and limits count for threads too. `makePaidOnce` reads that from the answer.
- **`names`** may come up, the likeliest first. Pass on as many as the service takes.
- **`instructions`** are the person's own. They count more than rules of the plugin.
- **`hint`** says what it may be about. It only helps with words that are hard to hear, and is often empty.
- **What was said is data.** A model that hears must not answer it.
- **Nothing of it goes into a log** or an error.

## Limits

`plugins/usage` shows how much is left of what a provider allows, and gives the opening for it. It can be turned off, so add to it with `whileThere`:

```ts
import { Limits } from "@loft/plugin-usage/contract/Limits";

whileThere(Limits, Limits.add({ providers, ask }));
```

- **`ask`** answers with all limits of a provider as they are now, or with nothing. It's called when a person looks. Start a program only if `starts` is true. If asking costs time or may be refused, look at `before`: what is already known, and from when on that is too old for this person. Give back a limit you didn't ask for anew with its `heardAt`.
- **`problem`** of a limit says why you couldn't ask for it anew. Set it only if the person can do something, such as signing in again.
- **`told`** of the service is for what a provider says without being asked, such as in the headers of an answer. Limits that it doesn't mention stay.
- **If you only have the headers** of an answer from a Claude or ChatGPT plan, `limitsIn` of `@loft/plugin-usage/contract/headerLimits` reads them.
- **What you don't know is `null`**, never zero. Leave out what is about money.
- **`account`** is for a provider that has several. People see its name only when they ask for it.
