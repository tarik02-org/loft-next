# Data

A plugin stores its data in the database of Loft, in a schema of its own: `plugin_launches` for the plugin `launches`. A person can delete all of it in **Settings → Plugins**.

## Tables

```ts
export const migrations = {
  "0001_Readings": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE plugin_launches.readings (
        id uuid PRIMARY KEY,
        project_id uuid REFERENCES projects (id) ON DELETE CASCADE,
        wind real NOT NULL
      )
    `;
  }),
};

ServerPlugin.make({ id: "launches", …, tables: { migrations, topics } });
```

Each migration runs once, in the order of the numbers, before the plugin's layer is built.

- **Only add.** During an update, the old version still works on the same tables. So don't drop, rename or retype anything the previous version uses, and give new columns a default or let them be null.
- **Never change a migration** that somebody has run. Add another one.
- **Refer to** `threads`, `projects`, `environments` and `zones` by their `id`, and to no other table of Loft. With `ON DELETE CASCADE`, your rows go with their project, even while the plugin is off.

`rows` of `@loft/database/Store` reads rows by a schema, and `query` of `@loft/database/statements` turns failures of the database into defects. `@loft/database/together` joins what several plugins ask at the same moment into one trip.

Say the time yourself: `${yield* now}`, with `now` of `@loft/database/time`. Lint refuses `now()` in a statement and as a default, because Loft has one clock, which tests can turn.

## Tell the app of changes

`topics` names tables by what they show. The list has the columns that nobody sees:

```ts
export const topics = { readings: { readings: ["checked_at"] } };
```

When a row changes, whoever changed it, the app reads again every query whose key begins with the plugin's ID and the topic: `["launches", "readings"]`. You need no polling and no events. If something is only in memory, call `tell("readings")` of `Self`.

## What threads say

A **projection** is a table that Loft fills for you from what is said in threads. `plugins/coding` uses one to know which pull requests a thread has mentioned.

```ts
Projections.addMade(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return {
      name: "spoken",
      version: 1,
      kinds: ["User", "Assistant"],
      clear: Effect.asVoid(query(sql`DELETE FROM plugin_launches.spoken`)),
      apply: ({ items, deleted }) => …,
    };
  }),
);
```

- It follows a moment behind, and no agent waits for it.
- `apply` runs in a transaction, sees each item once, and may only talk to the database.
- Store `branchId` and `position` with each row. Forks share items, so join with `line` of `Threads` to find which threads show a row now.
- Raise `version` when `apply` changes. The table is then emptied and filled again.

## Secrets

**What a person signs in with** is a credential in the [keychain](../guide/keychain.md). Store only its name, and read it with `read` of `Keychain` each time you need it. This way a new value counts at once.

**What belongs to a row of yours**, such as the secret a service signs its requests with, is encrypted with `seal` and opened with `open`. It can only be opened under the name it was sealed with.

Tell the keychain about both, so that people see who uses a credential before they delete it:

```ts
Keychain.add({
  credentials, // where your plugin uses one that a person chose
  sealed: { what: "Secrets of stations", columns: ["stations.secret"], list },
});
```

An SSH key never leaves Loft. `lend` gives a program a socket that signs with it.

## Files

- **Of a project:** `ProjectFiles` reads and writes them in folders, environments and Loft's own store. In a tool, use `named`. It finds the file the way the agent means it, and checks what the agent may read.
- **For your own programs:** `Folder` is a folder on the server that belongs to the plugin. Don't keep data there that can't be fetched again, as the database backup doesn't include it.
- **A program to download:** `makeDownload` gets one by its checksum, once for all servers that share the data folder. `Setup` shows its progress in the plugin's row, if the plugin can't work without it.
- **Something with versions of its own**, such as a program on somebody's server: add its kind with `Updatables`. It is then in **Settings → Updates**. You say which version there is, which is newer, how many agents would lose something, and how to update it, or the command for a person. Loft does the rest: the button, waiting, **Update all**, automatic updates and the failure.

**What somebody has said** in your service is written down by `write` of `Speech`, with the model that the person has chosen for that place. Each call is paid for, so keep the text.

Looking at a file wakes no environment. A tool call does.

## Zones

A zone keeps things apart, for example work and home. Loft checks this for threads, projects, credentials and equipment. For data of your own, check it yourself:

- Something that must not be seen elsewhere is stored with its zone. It stays in that zone, even if its project moves.
- `Belongings` tells people what a project leaves behind, before they move or delete it.
- `ProjectSplits` tells of a thread that [becomes a project of its own](../internals/projects.md#a-thread-becomes-a-project), in the same transaction. Hand over what belongs to the thread, and copy what both projects continue with.
- `whereabouts` of `Projects` says where a thread is, and `reachOf` of `Work` what a program outside may learn.

For something that can be in several zones, use `@loft/database/zones` and `useZonesField` of the kit.

## Something for others

See [Work with another plugin](how-it-works.md#work-with-another-plugin).
