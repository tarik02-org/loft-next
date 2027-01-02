# The web app

How the app is served, loaded and kept up to date, and how it asks the server. How it looks and behaves is in [How the app behaves](interface.md).

## Where things are

- **`packages/client`** has what the app knows and does: requests, lists, drafts, commands, the rows of a thread. It has no page, so a native app can use it.
- **`packages/web/src/components`** has everything that is drawn. Nothing outside takes a value from there.
- **`packages/ui`** has components that know nothing of Loft.

`packages/lint/src/layers.ts` says which folder may import which. A file is in the folder that uses it, or, if several do, in that of its subject.

**State:** what the server knows is in React Query. What only the page knows is in a Zustand store that a function makes, so a test has its own.

**What lasts has a scope.** `openApp` in `app.tsx` begins what goes on beside the page once somebody is signed in: it hears what has changed, keeps it on the device and sends telemetry. `OpenThreads` is a service there. A page draws at once with the thread it gets and follows it with `useFork`, and several that follow the same thread share it.

## One connection

All requests go over one WebSocket, `/api/rpc`, with Effect RPC. Each area has a group in `domain/src/*Rpcs.ts`. Plugins share the connection, each with an RPC server of its own behind it, so one that hangs doesn't disturb the others. Each terminal has a socket of its own. Plain HTTP is left for cookies, files, webhooks and OAuth.

**Sent again.** If the connection breaks before an answer, nobody knows whether the server did it. The app sends it again for half a minute. `sentAgain.ts` says for each request why that does no harm. What makes something carries an ID from the app, so it's made once. A new request doesn't compile until it says so. The same goes for `DatabaseAway`, which the server answers if it lost its database before or after the commit. All other errors are told at once, as are those of a request that only reads.

**Changes are told.** `changes.watch` names what changed, and the app reads those lists again. See [Database](database.md#how-changes-are-heard).

**A page that nobody sees rests.** After a minute out of sight, streams that only tell what somebody sees end in the server too, such as the live text of a thread. They are marked `sight` in `sentAgain.ts`, or in the second argument of a plugin's `clientOf`. `connection/sight.ts` asks for them anew once the page can be seen, and each follower says from where on, as after a lost connection. Until the server has answered, a thread counts as kept, as one that is opened from this device: nothing in it looks as if it worked, and nobody can answer a request in it. All else goes on, as counts, titles and notifications live by it, and `changes.watch` keeps what waits for the person current.

**The list of threads has only those at hand:** from the last 30 days, whatever works, waits or is unread, and the open ones of projects that are pinned or snoozed. So never look for a thread by its ID in the list. Use `useThread` or `useBringThreads`, which fetch it.

**Reading a list.** `projects/indexes.ts` indexes an immutable query result by ID once. Groups, such as the threads of a project, are made on demand. A group can keep its identity across two lists if its members are the same objects in the same order. The keys are the lists themselves, held weakly, not the IDs of a person's threads. A new list may still cost a pass over all its entries. A component that needs only one title or project selects it, rather than following the whole list.

**Drawing changes.** The sidebar follows the order of projects separately from the contents of the open rows. A change to a thread can reuse the activity of other projects while their settings, hierarchy and clock are unchanged. In a conversation, `makeTimeline` keeps the rows before the latest turn while the agent writes. When more history comes in, the index of each unchanged turn still knows its calls and events. Neither index replaces the query or the open thread.

**Every change says what becomes of a failure:** a toast (`failed`), the component itself (`SHOWN_HERE`), or nothing (`UNSAID`).

## Ask it from a script

Every request can also be sent with a `POST`, with an [API token](../guide/apps-and-scripts.md) that has access to **Everything**:

```sh
loft() { curl -sN https://loft.example.com/api/rpc -H "Authorization: Bearer $LOFT_TOKEN" -d "$1"; }

loft '{"tag":"threads.list"}' | jq '.exit.value'
loft '{"tag":"threads.send","payload":{"threadId":"…","message":{"text":"hello","attachmentIds":[]}}}'
```

The answer is one line of JSON for each piece, and ends with an `Exit`: a `Success` with the `value`, or a `Failure` with its `cause`. Plugins answer at `/api/plugins/<id>/rpc`. What makes something takes a `newId`, a UUID, so it's made once.

## Loading

Whoever isn't signed in gets a small page. The app itself comes after that.

- **`later` and `dialogLater`** load a part when it's needed. One careless import brings it all back into the first file: from the first files, import no value from the settings, `@pierre/diffs`, `@pierre/trees` or `dockview-react`. `vp build` lists the files.
- **An outline stands there at once**, before any script runs. A small script in the page then replaces it with what this person last saw. Mark whatever stands in for something still loading with `data-coming`.
- **Outlines have the final heights**, so nothing jumps. Those of parts that are loaded later appear after 300 ms.
- **On a slow or metered line**, nothing is fetched ahead.
- **The next thread or project is drawn behind** the current one, for up to 100 ms. Then both change in one step.

## An update while the page is open

- **Files of older versions are kept** in the data folder, by the hash in their names, for two weeks, and the last three versions in any case. So an open page finds its parts, whichever server answers.
- **Whether a page still fits** is decided by a hash of all requests and answers (`fingerprint.ts`), not by the version. Only if it differs does the person see "Loft was updated", until the page is loaded again.
- **A page reloads by itself** after each update, once nothing is lost by that (`mayReload.ts`): it is hidden, or nobody touched it for a minute, and there's no open dialog, unsaved form, upload or entered secret. Where the update was started, a moment is enough. Drafts, tabs and the place in a thread are kept anyway.

A proxy may serve the app's files itself, if `LOFT_WEB_DIR` is left out, which neither the image nor the launcher does. It passes on `/api`, `/mcp`, `/oauth`, `/.well-known` and `/link`, and has to answer every address of the app with the page, send `no-cache` for everything outside `/assets/`, and keep older files. The documentation is among the files, and the server has none then.

## The documentation

`pnpm build:docs` renders `docs/` and `CONTEXT.md` into `packages/docs/dist/docs`. `DOCUMENTS` in `packages/docs/src/pages.ts` says which. `pnpm build` does so first and puts that folder beside the app as it is, so every Loft has the pages of its own version. The server shows them at `/docs` to everybody, without a sign-in and without scripts, and an agent reads the same files with `read_docs`.

- **Each page is there twice:** `/docs/guide/threads` is HTML, or Markdown if `Accept` asks for `text/markdown`. `/docs/guide/threads.md` is always Markdown.
- **The folder knows nothing of what is around it**, not even the version, so any host of files can serve it, from any address. All links in it are relative. The way back to the app is hidden, and shown by `docs.css` of the app, which only a Loft has one folder above.
- **It is made anew only if something changed.** Vite+ keeps the result in `node_modules/.vite/task-cache`, by all files that the build has read, those of packages too, and by the version of Node.js. `kept.test.ts` there holds that. CI has no such cache: to fetch it from GitHub takes longer than the 3 seconds of the build.
- **A link to another file of the repository** becomes plain text, as most people can't open it. A link that leads nowhere fails the build, and so does HTML in a page.
- **Diagrams are drawn by the build** (`packages/docs/src/diagrams.ts`), each as a file with the colors of day and night, with its source below. One that can't be drawn fails the build.
- **In development** Vite shows them at the same address, made anew for each request. `read_docs` has none then.

## Without a connection

**Whether there is a network** is known only by asking the server. `navigator.onLine` is wrong in networks without the internet, and in some browsers on servers. So requests go out whatever it says, and any answer counts for more.

**The service worker** (`packages/web/worker/sw.ts`) keeps the page and its files, and nothing from `/api` or `/docs`. It always asks the server first and falls back after five seconds. A new worker waits until no page is open: taking over at once has made pages hang in Chrome.

**What was last read** is kept in IndexedDB: lists, layouts, and threads in blocks of 32 positions.

- Each kind is stored under the form of its schema. If that changes, the kind starts empty. Nothing is migrated.
- It is shown at once, but nothing in it counts as current. Buttons of a request wait until the server has answered.
- It never contains a secret. It's deleted on signing out, or when the server says the session is over.

**Messages wait** on the device until the server has them, also if the page was closed. One with a secret doesn't: it returns to the field.

**Recordings wait** on the device too, until their text is in the draft, or the server has them for an audio message (`client/src/speech`). What is known of one is in `localStorage`, and a part for each second in IndexedDB. After a reload, one that was ended is written down, by the same ID as before, and of one that was not the person is asked. What was typed leaves the field as the audio message is sent, and waits with the recording: both come back if the upload fails or the server refuses. A lock has two tabs not do the same. They go after a week, and when somebody signs out.

**A recorder is stopped a moment after somebody has ended it** (`voice.ts`). What the microphone heard waits until the page has time for it, and `MediaRecorder.stop()` drops what still waits: in Chrome, a click after a second of work lost that second. So the page listens for 300 ms more, and until it has nothing else to do, but for 3 seconds at most.

## Wide and narrow

`useIsPhone.ts` decides, and `sm:` and `md:` in CSS follow it. A phone held sideways stays a phone.

- Fields have at least 16 px there, or an iPhone enlarges the page.
- On an iPhone, the keyboard lies over the page and moves it. `components/phone/room.ts` keeps the frame as high as what's visible.
- With the keyboard on the screen, Enter begins a line in every field in which it would send. No browser says which keyboard is in use, so `@loft/ui/screenKeyboard` weighs what there is: whether something as high as a keyboard lies over the page, a key's `code` on Android, and on an iPad keys such as Shift or the bar that comes with a real keyboard. If it can't tell, it's a new line.
- Only what scrolls may bounce at its end. `phoneStill.page.test.ts` checks one page of each kind.

## Security of the page

A content policy lets the page run only its own scripts, and no other site may frame it. HTML from agents runs in `PageApart`: a frame without an origin, which loads nothing and reaches nothing.

## Errors

`@loft/ui/Boundary` is around the app, each tab, dialog, part of the settings and plugin. The router does the same for pages. So one that breaks leaves the others alone. What it caught is logged with the plugin's name, and the server puts the real names into the trace from source maps.
