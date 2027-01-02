# How the app behaves

The rules that hold in the whole app: where tabs open, what moves, what is kept, and how a page of the settings is made. For the words, see [CONTEXT.md](../../CONTEXT.md).

## Nothing moves by itself

- News comes as a toast or an overlay, never as a row that pushes others away.
- A banner above the message field is there only if somebody has to decide or act, or if something is wrong.
- A button that was pressed shows it's busy in its own place. A dialog stays until the page behind it shows the result.
- When something is dragged, the empty place moves at once, and a copy follows the pointer. A line shows where it will land only within a text.
- **In the sidebar, a drop does one of two things**: in the middle half of a row the project goes inside, and nothing moves, and at the edges it is put in order. `sidebar/dropPlaces.ts` decides by where rows are once they have given way, never by where they are seen on the way: a row that gives way would change what is under the pointer, and come and go.
- **No press counts for something else than was meant.** The buttons that answer a request do nothing for 0.4 seconds after they came, changed or moved, and each press that is taken away begins that time anew (`useMeantPresses.ts`). What gives leave or declines never comes under the finger that just pressed another button.
- What is asked for beside a page has its place from the first frame on, or stands behind all that is there already.
- With calm motion (`data-calm`), everything is just there.
- What moves without an end changes only `transform`, `opacity` or `filter`, and never the same one twice on one element. Anything else, and any motion of an `<svg>` itself, makes the page work for each frame for as long as an agent does. `endlessMotion.test.ts` looks at the style sheets.

## Where tabs open

`placeOf` in `client/src/tabs/placement.ts` decides for every tab:

1. If it's already open, it comes to the front.
2. Otherwise it opens in the area of its kind: main, side or bottom. Loft makes one group for each, and only the person makes more.
3. If the person has moved a tab of this kind, that place counts, in this project. Threads always open among the threads.
4. Then **Settings → Panels**, then what the kind says of itself.

A **preview** is replaced by the next one, until it's kept or written in. `Alt` opens to the side, `Mod` behind.

**Agents never change what the person is looking at.** They use `offer`, and it opens in the background with a dot, unless the person chose something else in **Settings → Panels**. Use `open` only for something that was pressed.

`client/src/tabs/room.ts` shares the space. If there isn't enough, the side gives way first and the thread last. Phone and computer have the same arrangement: what has no room is only hidden.

The eight projects opened last stay in memory, hidden. On a phone it's three. None of their effects run meanwhile. So whatever a tab does belongs into effects, and whatever it must remember into state or a store.

**The three projects left last go on** for five minutes, so that going back to them is instant. On a phone it's one. Their visible tabs still draw what comes, but nobody sees them. So an effect that touches the page, such as the address, must ask `useIsHere`. Commands and popups already do. Tabs that cost more, such as terminals and those of plugins, sleep at once: `goesOn` in `DockTab.ts`.

They are hidden by `content-visibility`, so the browser leaves out most of the work. In the desktop app with Electron 45 or 46 that ends the page, so there it's `visibility`: `canSkipHidden` in `Host.ts`.

**A project is made ready while the mouse is down on a link to it**, behind what is shown. The person may still let go elsewhere, and then never was there. So whatever takes the focus or a key, counts something as read or saves what they did must ask `useIsSeen`, which waits until the project is shown.

**A closed tab can come back.** `useCloseTab.ts` notes what a person closes, the last 25 presses for each project, and `useReopenTab.ts` passes over what is gone: a shell, a draft that was sent, a thread that is elsewhere. What is only taken away, as by `Mod+J`, isn't noted.

**A new kind of tab** needs a line in `KINDS` and `LABELS` of `tabKinds.ts`, and a file in `components/dock/tabs`. The types ask for the rest.

## Pages of the app

`components/frame/appRows.ts` has all of them, those of plugins too, with where each is by default: always shown, behind **Show more**, or hidden. The sidebar, the bar of a phone and the top of its settings are drawn from that and from what the person has changed (`sidebar/rows`, a preference).

- **Only what differs from the default is kept.** So a new page comes to its default place, and one whose plugin is off is where it was once that runs again.
- **The page one is on is in the sidebar**, whether its row is folded away or hidden.
- **They are dragged among themselves only.** Pages and projects have a `DndContext` each, so neither gets into the other. **Show more** is one of the rows in order (`SHOW_MORE`): what is put after it is behind it. Over **New** and **Search** a page goes to the top, and more than a row away from all of these nothing moves.
- **Whatever dragging does, `rowMenu.ts` does too**, for the keyboard and for a phone, where no page is dragged. It tells a screen reader where the row is then.
- **A row whose plugin hasn't started yet** has an outline in its place, so nothing shifts as it comes.
- **A count is only of the zone that is shown.** `WaitingIn` in `RowLink.tsx` says which, and the plugin's `Count` leaves out the rest. The folded row sums the counts and shows the marks of the pages out of sight. It doesn't inspect connections, start MCP servers or ask providers for quotas. Contacts watches proposals separately from appearances in messages. Environments remembers SSH failures and recoveries from status and folder operations, without probing. Problems resolves reporting subagents to their top-level threads in batches. It starts with the existing backlog marked seen. It compares the first report with the latest one seen in each zone (`problems/seen`) and checks blocked reports against the threads already in the app.
- **On a phone** the first two pages of tabs that are always shown are in the bar. All other pages are above the settings.
- The settings search includes pages of the app. Results link directly to those pages.

## Rows of projects and threads

`components/rows/RowContent.tsx` draws the contents of a row in the sidebar, on a phone and in the preview in Appearance. The link, folding, menus and gestures stay with each list. `rows/desktop` and `rows/mobile` are separate preferences. `model.ts` keeps the first occurrence of a field, puts missing fields in Hidden and allows up to six spacers. Plugin marks from `thread.row` get their width before the text around them.

## What is kept

The server keeps what a person left open, chose, scrolled to and half wrote, per project. So it's the same after a reload and in another browser.

```tsx
const [state, setState] = useView("state", Schema.Literals(["open", "closed"]), "open"); // this tab
const [wrap, setWrap] = usePreference("changes/wrap", Schema.Boolean, true); // everywhere
const [draft, setDraft] = useDraft(`comment ${id}`, Schema.String); // until it is `undefined`
```

- Scroll positions are kept by the row or line, not in pixels, so they fit any window.
- The last change wins. Only a draft written in two places without a connection is kept twice.
- What is typed and not kept is asked about before the page goes. Forms of `@loft/ui/dialogs` do it themselves, other fields with `useUnsaved`.

## Settings

A setting says how Loft behaves. What one works with or looks at, such as projects, environments, memory and usage, has a page of the app instead. What is set once stays here, so the keychain, zones and permissions do.

**Project settings** use the same `SettingsWindow`, with the pages of `ProjectModal.tsx`. `projectSettings` names the project over the current page; `projectPage` and `row` choose what to show. An empty project opens at **Work** over its own tabs.

Every page is made of `SettingsSection`, `SettingsRow` and `Things`, those of plugins too. **The search draws all pages and hides what doesn't match**, so what can be found is what can be read:

- `words` adds what people might call something. `says` adds text the page doesn't show.
- Never put a secret into either.
- A component with a filter of its own asks `useIsSearched()`.

```tsx
const PARTS = settingsParts({
  tokens: { title: "API tokens", description: "For scripts.", words: "bearer key" },
});

<SettingsSection {...PARTS.tokens}>…</SettingsSection>;
```

`settingsPages.test.ts` draws every page and fails for a row that isn't found.

A part that differs by zone has `isByPlace`. Each value says where it's from. Changes are saved at once, and only what differs is sent.

## Lists to choose from

What grows with what a person has, such as repositories, projects, people, labels, models or zones, is chosen in a list with a search in it. Where several make sense, as in a filter, one can choose several.

- **`Select`** is for one, **`SelectSeveral`** for any number. Both get the search by themselves once they have more than ten choices, which is what is in sight without scrolling. On a phone that list comes from below, and its keyboard only once the search is touched.
- **`PickerField`** is for a list that is more than its choices: folders to go into, or names that are asked for as one types.
- **`OneOf`**, **`Chips`** and `Segments` show all there is, so they are only for what never grows.
- **`ListSearch`** of `@loft/plugin/kit` is above a page that is a long list, as Pull requests, Issues, Sandboxes, Projects and Contacts are: words, one filter for all else, and `/` to get there. What one can filter by is a list of `Facet`s.
- **`ListRow`**, **`GroupHead`** and **`LoadMore`** of `@loft/ui` are what such a page draws, so that they all look alike. `Things compact` and `SettingsRow` in a compact section draw a `ListRow` by themselves. A page leaves the places of a row empty that it has nothing for, and gives none a look of its own.
- **`AppPage`** comes back to the row it was scrolled to, by its `name`, until the app is closed; a `row=` in the address wins over that. `useMostShown` keeps as long what **Load more** has brought.
- **`useSeveral`** of `@loft/plugin/client/several` (and **`ListSelection`** of `@loft/plugin/kit`) is for choosing several rows of such a list, by their IDs. It lets go of what the list no longer shows. `useChoosing` of `@loft/plugin/kit/choosing` has the keys for it, and pulling over the checkboxes.

## Themes

A theme is data (`domain/src/Theme.ts`): fonts, sizes, and two palettes. `propertiesOf` in `themeProperties.ts` turns it into CSS properties on `<html>`, and React draws nothing for it.

- Use `dark:` and `motion-reduce:`, which follow Loft's settings, not the system's.
- A new value goes into `Look`, all built-in themes, `propertiesOf`, `theme.css`, and a control on the page. `theme.test.ts` fails if `theme.css` and `propertiesOf` differ.
- Where things are closed, left or right, is for `closes-left:` to say.

## What lies over what

Parts of a page go up to `z-40`, dialogs have `z-50`, and menus, tooltips, what is dragged and toasts lie over those.

A popup, a dialog or anything else that covers a part of the page has `isolate`, which makes it a layer. `scrollBars.ts` puts the scrollbar of what scrolls into the nearest layer around it. Without `isolate`, a popup covers its own scrollbar.

## Tours

A tour leads through a few stops, each with words beside a part of the page. There are two: what a new Loft needs (`useSetupStops.ts`), and what is where (`lookStops.ts`). The second goes on from the first message of the setup as the same tour, and else begins only if somebody wants it.

- **A stop is data**: its words, how to get there, and what it points at. `runTour` in `onboarding/tour.ts` goes through them as one effect, which ends with whatever began it. The words answer a press at once. The ring goes along if its target is there, and else once that has loaded and stands still. A stop whose target never comes is passed over.
- **Doing what a stop asks for never ends the tour.** A stop says in `isAt` which pages that may lead to. As long as the person is on one of them and the target is away or covered, the tour steps aside: no ring and no shade, and its words in a corner with Next and Back. It does the same when the agent needs an answer or its run has failed. It ends once the person is elsewhere for a second.
- **Targets are in `SPOTS`** (`onboarding/spots.ts`), and the part that is meant takes its `ref`: the button or the row itself, as the ring has the same room on opposite sides of it. Tests go to each of them.
- **`Spotlight` of `@loft/ui`** draws it, and knows nothing of tours. The page can be used meanwhile, and what opens later lies over it. In the settings there is another one, which goes on from the `SpotlightPlace` of the first.
- **Only `transform` and `opacity` move**, so that a page which is busy opening something holds nothing up. That is why the shade and the ring are made of pieces (`ringPieces.ts`).
- **Looking around leaves no trace.** What the person was asked to open is closed again, and they are back where they began.

## Selecting, and menus

`selecting.css` says what can be selected: what is read can, and what is pressed can't. `ContextMenu` goes by it. A finger that stays on a text selects it, and the system's menu comes. On a row, ours does. So whatever a menu on a text offers has to be reachable by a button, too.

## Pictures and videos

Whatever shows one uses `@loft/ui/media`, so there is one viewer and one player. Only the thumbnails are in the first files.

- **What stands together is a `MediaGroup`.** It knows what is drawn in it, in the order of the page. A thread asks the server for the rest (`threads.media`), as much of it may not be read here. What is only in a text, such as a picture from the web, is put after what is drawn before it (`inOrder.ts`).
- **One plays at a time** (`playing.ts`). One that opens in the viewer goes on where the other was, and gives its position back.
- **In fullscreen, nothing beside the player is seen**, so its menus are drawn in it.
- **A file opened from the files panel** stays in its tab.

## Diagrams

A fence of `mermaid` is drawn by [pele](https://github.com/obsidianmd/pele) in a worker (`ui/src/text/diagram.worker.ts`), which is loaded with the first one and ended after each.

- **Whoever wrote it, nothing of it gets onto the page.** It is shown as the picture of an `<img>`, in which a browser runs no script, loads nothing and keeps all styles. So it brings its fonts and colors along. Never put the SVG into the page itself.
- **While it is written there is an outline**, and then all of it at once.
- **The source is shown instead** of one that is cut off, where somebody decides by the text (`showsHidden`), and for one that cannot be drawn: it is no diagram, too large, or takes over 4 seconds.
- **The source stays under the diagram** and the outline, unseen, for the search, for copying what is around it, and for screen readers.
- **Another theme** only puts other colors into the drawing. Another width draws it again, so a phone gets lines that are broken elsewhere and not smaller letters.

## Threads

- **Rows keep their name** when live text becomes a stored item, so nothing blinks. Names are made in `timeline/rowId.ts` alone and never change, because the server stores them.
- **What goes with the next message is in the timeline**, muted, where it'll stand once that is sent, and not above the message field. That is a handoff (`pendingHandover.ts`) and updated instructions (`pendingInstructions.ts`), above the message that they go with. The server names it as `carrier`, and until then it's the one that was just sent (`pendingPlace.ts`). The note that comes of it takes its name.
- **What is in sight is the view** (`domain/src/ThreadView.ts`), a setting for each place. The nearest view wins as a whole. Its values are flat, such as `shows.commands`, so that each is said by itself, and only what differs from the look, such as Calm, is said. A tool says what its calls are for: Loft's own in `toolLooks.ts`, those of plugins with `kind`. A new kind needs a line in `KINDS` and one in `view/words.ts`.
- **The view decides about rows in `timeline/rows.ts` alone**, by the rules in `inSight.ts`. Some are never hidden: messages, answers, errors, and what waits. What is hidden is in what the line of the turn holds, or in its `rest` where the turn is open, so the search finds and opens it.
- **A change of the view glides** (`view/glide.ts`). Rows are measured, the change is drawn at once, and then each goes from where it was to where it is. Meanwhile, nothing else moves (`holdStill`), or a row would be in two motions. Who measures a row on its way takes off `leftToGlide`, as the scroll does.
- **Each change of the view is seen** (`client/src/timeline/wayToSee.ts`). A person sees how a turn is without what they have chosen, and then with it. `timeline/scenes.ts` says how the turn is meanwhile, value by value: a step is there before what is in it unfolds, what is always in sight is shown in a folded turn, and lines of steps are shut. The turn in sight is taken first. The page opens it like that, brings what is about to change to the middle, or the place where something is to come, and then changes it (`view/useFollowedView.ts`, `view/aim.ts`). All above the first change stays where it is. Steps go into their line and come out of it, and what unfolds does so as fast as what is below makes room (`view/glide.ts`). A test goes through each value of each look, and names those that can make no difference.
- **Text that streams** arrives in lumps. `ui/src/text/pace.ts` shows it evenly, at most 300 ms late. It stands on the page in short pieces (`pieces.ts`), so a selection in it stays while more is written.
- **The end is followed** by `holdAnchor.ts`, which lets go as soon as somebody scrolls up or selects something. Whatever scrolls a thread goes through it.
- **What is in sight goes one way** while the end is followed: up, as more comes. What is last stays where it is, whatever folds or comes above it (`lastMark.ts`). A row that gets another height has to do so softly, with `easeHeight`: the scroll goes along with it, and glides after anything that comes at once. What nobody has pressed takes longer than a press does (`isByItself`, `ui/src/motion/softly.ts`): a paragraph that comes, work that folds as its turn ends, the list of files. All of these go by one curve, so what comes and goes at once is one motion, and a paragraph that comes while the one before is on its way goes on at its speed.
- **The picture in the settings is drawn by `DrawnRows`**, as a thread is, so it moves as one does
- **Nothing stays empty under the last row.** What gets shorter at the end takes the rest down with it, such as a card that was answered, or a thought that becomes one line. Where that happens at once there's room for a moment (`room.ts`), until all has gone down softly.
- **A thread is opened as it is now.** If the lists say that more has happened in it than this device has, the page waits for the server, up to 0.4 seconds, and shows all of it in one go, with the cards of what waits in it. What still comes right after that was there before, so it's put in its place at once.

- **A question of an agent is Markdown.** Its first paragraph is the title, and the rest is cut or folded with a button that says so (`QuestionText.tsx`). It's drawn with `showsHidden`, so characters that nobody sees stand there as signs, also those written as `&#8203;`. Labels of choices are plain text.

## Glance

The settings of the view stand in the same place, and one takes the other's.

The card is made of blocks, from the app and from plugins. A block with nothing to say isn't there. One that breaks says so in its place, and the others stay.

A row that stands for something a message can mention has `onCarry`, and is dragged there as the browser drags files. Its handle orders the block, which may have several rows, so these are two gestures. A popup that something is dragged out of lets the pointer through until that ends.

## Where a component belongs

If it knows nothing of the app, it goes into `packages/ui`: it's given what it shows, and tells what was done. Everything tied to data, routes or tabs is in the app.
