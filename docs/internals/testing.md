# Writing tests

Which tests are worth writing, on which level, and how to write one that doesn't fail on a busy machine.

## Which ones

A test fixes what must be so, not how it is made. Its expected values come from the task, never from what the code has just answered. Before you write one, say what it catches that no other does. If you find nothing, don't write it.

**Worth a test:** what a stranger can do, what is lost or done twice when something fails halfway, what an older version has written, rules with edges, and whatever has gone wrong once.

**Not worth one:** how often or in which order something is called, a list copied from the code, a snapshot of the inside, and what the types already say.

See each new test fail first, for the reason you mean.

## On which level

Take the lowest one that can show it:

| Level   | For                                                     | With                                 | Takes           |
| ------- | ------------------------------------------------------- | ------------------------------------ | --------------- |
| Rule    | what follows from what                                  | a plain function, `it` or `it.prop`  | under 1 ms      |
| Service | what it does with its neighbors, over time and restarts | its live layer over stores in memory | 5–50 ms         |
| Store   | what is kept, for whom, until when                      | one contract, for memory and for SQL | 5–50 ms         |
| Server  | that the parts are put together                         | `layer(LoftTest())`                  | 300 ms and more |

If a rule can only be reached through a server, take it out of the service. `telling.ts` of the notifications is an example. A test that starts a whole Loft says in a line why nothing smaller can.

**A store has two implementations and one contract.** `RequestStoreLive.ts` has the SQL, `RequestStoreTest.ts` keeps rows in memory, and both pass `support/contracts/requestStore.ts`. So tests of a service need no database and can still be trusted. The one in memory must refuse whatever PostgreSQL refuses.

**Neighbors** of a service are `Layer.mock(…)` with only what's needed. Anything else fails by its name. `@loft/database/testing/WithoutDatabase` is for a service that uses transactions.

**For a plugin**, `makePluginHost` stands in for Loft.

## Tests with a database

A file that needs one has this at its top:

```ts
// @module-tag database
```

```sh
docker run -d --name loft-test -e POSTGRES_PASSWORD=loft -p 127.0.0.1:5432:5432 docker.io/library/postgres:18
export LOFT_TEST_DATABASE_URL=postgres://postgres:loft@127.0.0.1:5432/postgres
pnpm test:database
```

Each file makes its own databases there and removes them. CI runs them [for each pull request](development.md#ci).

A test tagged `slow` runs a real program or process, where a quicker test shows most of the same. That a test takes long is no reason for the tag. Write it differently then.

## Two servers that fail

`pnpm stand` runs two servers [in a cluster](../server/configuration.md#several-servers) as they are shipped, has them work, and breaks one thing after the other. It is no test and no part of CI. Run it after a change to leases, the cluster, the launcher or how work is taken up again.

```sh
pnpm bundle
export LOFT_TEST_DATABASE_URL=postgres://postgres:loft@127.0.0.1:5432/postgres
pnpm stand                          # all rounds, in about 20 minutes
pnpm stand "kill a" "pause b"       # only these
```

It needs Linux, `sshd`, `ssh` and 2 GB of free memory. Everything else is its own and goes with it: a database, a bucket, certificates, a machine behind SSH and a balancer that sends each connection to the next server. `LOFT_DEMO` plays the model, except for the answers that are broken off: a stand-in for Anthropic gives those, to Pi and to Claude Agent if `pnpm install-claude` was run.

In each round there are chats, commands, subagents, questions, automations, terminals, uploads and a sign-in, and both servers are at work before the fault. Then one line for each job says how many seconds after the fault it was done. Ten seconds after the servers are back, all is looked at. A line with `!!` is a finding: a message that is lost or answered twice, a command that ran twice, what did not end, or a fault that nobody felt.

- `at another server`: the thread has moved. `asked ×2` is how often a model was asked for one answer. `went on by itself` and `Continue` say who had a broken answer go on. `refused` counts the messages that a person had to send again.
- If others take much of the processor, the times say little. Each round begins with how much that was.
- The logs of both servers are in `/tmp/loft-stand-last`, or where `LOFT_STAND_DIR` says.

A new fault belongs in `packages/server/test/stand/faults.ts`, and a new job in `work.ts` beside it.

## Tests with a Kubernetes API server

`plugins/kubernetes/test/fakeCluster.ts` stands in for a cluster, also for what no API server does without nodes: logs, commands, and connections that break. What a real one makes of an apply, a conflict or a role is in `apiServer.test.ts`, which is skipped unless you have one. CI has none.

Take `kube-apiserver` and `etcd` of [envtest](https://book.kubebuilder.io/reference/envtest), start them with RBAC and a token of `system:masters`, and apply the CRDs of Flux. Never use a cluster that somebody has: the tests write to it.

```sh
export LOFT_TEST_KUBERNETES=https://127.0.0.1:7443
export LOFT_TEST_KUBERNETES_TOKEN=… LOFT_TEST_KUBERNETES_CA=/path/to/ca.crt
```

## How they look

Tests use `@effect/vitest`:

```ts
layer(Layer.provideMerge(NotificationStoreLive, MigratedDatabase))("what is to be told", (it) => {
  it.effect("is taken by one server alone", () =>
    Effect.gen(function* () {
      const store = yield* NotificationStore;
      const id = yield* rested;
      const taken = yield* Effect.all([store.takeNotice(id, 0), store.takeNotice(id, 0)], { concurrency: 2 });
      expect(taken.filter((notice) => notice !== undefined)).toEqual([{ isSeen: false }]);
    }),
  );
});
```

- `layer` builds its services once for the block. So each test makes the rows it needs, and looks only at those.
- What a test starts is stopped by its scope, not in an `afterEach`.
- A failure you expect is a value: `Effect.flip`, or `Effect.exit`.
- Let what a test looks at come about as it really does. A state made by hand, or an error the request can't have, leaves the test green while the fault is still there.
- An effect does nothing until somebody waits for it. Start what runs beside with `Effect.forkChild(…, { startImmediately: true })`.
- Tests in `packages/web` and `packages/client` may still use `async`. Lint refuses it everywhere else.

## Time

**No test waits for time to pass.** Move the clock instead. Whose clock is it?

| Whose            | How                                                                               |
| ---------------- | --------------------------------------------------------------------------------- |
| Effect's         | `TestClock.adjust("1 hour")` in `it.effect`. Fork first what sleeps               |
| the database's   | nothing moves it. Move the rows, as `ago` in `notificationStoreLive.test.ts` does |
| a whole server's | `LoftTest({ … })` with short times, and `excludeTestServices: true`               |
| the app's        | `vi.useFakeTimers` in `it.live`                                                   |

**Wait for what you mean**, never for milliseconds. Files run side by side on a busy host, where anything can take ten times as long.

- `waitUntil("a link", (found) => found.length > 0)` looks until it is so. `waitForSome` and `waitFor` are for simpler cases. All are in `@loft/domain/testing/waiting`.
- The name you give is what CI shows when it never comes, so say what is missing.
- `askedBy` waits until an agent asks the person, and fails at once if it doesn't.
- What is only there for a while, such as a mark or a card that closes itself, may be gone before a slow machine looks. Have it stay for the test.
- An answer may say only that something has begun. Wait for what comes of it.
- `makeLeapingClock` lets minutes pass in a test with real programs. Where a pause begins anew with each thing that is heard, use its `passNext` before each look: one leap may come too early.
- `freePort` keeps a port for the test until its scope closes. Never look for a free one yourself.
- To see such a test fail first, put a pause into Loft where the machine may be slow, and take it out again.
- To show that something does _not_ happen, wait for something later that does. If there's nothing of the kind, `stays(…)` looks for half a second.

A server looks around once a minute for what nobody told it. In tests that minute never ends. A test that only passes because of that look has found a bug.

## Tests of the app

`openApp` in `packages/web/test/app.ts` starts the whole app in a page without a browser. A test presses, types and reads what's there. Only the server is made up, and its answers go through the real schemas.

- A file that needs a page is called `*.page.test.ts`.
- `openAgain` leaves the page from before running, as another tab: it saves what it still has, and connects again. A test that this could disturb goes into a file of its own.
- There is no layout. `layout.ts` gives a thread rows of equal height, so `rowsInSight` works.
- `draw` draws a single component.

Such tests never see what the page looks like. Look at it in a browser yourself.

## Where files go

- **`src/…/name.test.ts`** beside the module, for a test of one module that needs neither server, database nor kit.
- **`test/`** for everything else, such as what draws a page or starts a server.
- **One file for each subject.** Put a new test where its subject is.
- **Helpers** of the server are in `packages/server/test/support`: `loft/` is Loft itself, `fakes/` stand in for services, `kits/` belong to one subject. Helpers for several packages are in `src/testing` of the package they are about.

Look there before you write your own. A helper starts nothing when it is loaded, because most files share a process.
