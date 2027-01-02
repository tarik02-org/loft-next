# Models

How Loft knows models, chooses who runs one, and what happens when a provider can't. For people: [Models](../guide/models.md).

Three layers: a **provider** answers for models, a **model** is what is known of one, and a **profile** is a model with its settings. The rules are in `domain`, in `whoRuns.ts` and `howModelsWork.ts`, for server and app alike.

## What is known of a model

Each value, such as window, efforts or price, is from a person, or models.dev, or Pi, or `null`. A wrong value is worse than none:

1. If a catalog knows the service at this address, it counts, by the model's exact name.
2. Otherwise the model's maker counts, if the name says for certain whose it is. `claude-opus-5-6` is the same through any gateway. `…-fast` is another model.

If a catalog knows the service, a price is only ever the service's own. A price of zero counts as unknown, because catalogs write it for plans.

**What a model takes and makes** is a list each: text, image, audio, video, file. One that makes images is only offered for that, even if it makes text too. One that makes text, or of which nothing is known, runs agents. If no catalog knows a name, `named.ts` goes by it, as gateways list their image models beside all others.

**Prices have tiers.** Above a certain size, _all_ tokens of a request cost more. So costs are worked out per request, never from a sum.

**Speed** is a separate choice on a thread or profile. Pi offers Fast on Responses and Chat Completions, and Ultrafast on Responses, where models.dev has a price multiplier for that service tier. It sends `service_tier` (`priority` or `ultrafast`) in the payload. Normal sends neither. The catalog applies the multiplier to every context size and changes dated rates on the UTC day. Pi can apply a second multiplier to a Responses answer, so Loft counts faster requests at the selected rate unless the provider reports a total. A harness with its own sign-in reports support itself.

`plugins/models-dev` has a snapshot of [models.dev](https://models.dev), and asks once a day for what changed. The site learns which of its services are in use, and nothing else. Renew the snapshot before a release:

```sh
pnpm --filter @loft/plugin-models-dev renew
```

## Who runs a model

A harness says which protocols it speaks, and is offered with every provider that is spoken to in one of them. Two providers have _the same_ model only where a catalog says so.

- **Defaults** choose the harness, provider, effort, context and cache. The nearest place that speaks of this model or its family wins, value by value. What is said of "any other model" only fills the gaps.
- **Limits and restrictions** of all places count together. A project can't loosen its zone's.
- **A thread keeps only what a person chose for it.** Everything else is read anew with each message, so a new default counts from the next one on.

The server enforces this for people, automations, subagents and plugins alike: `modelChoice.ts` for what may run, and `workingWith.ts` for how.

## Where profiles can be used

`profiles.all_zones` and `profile_zones` work as for providers. A `project_id` instead means that project and its descendants. Without a zone, only profiles for all zones apply. `profileIn` checks the same rule for a choice by ID, a target and a backup. `profilesWith` also checks the model and harness for pickers and agents.

Profile writes serialize the case-insensitive name check with the change to the named zones. The same name is allowed only in disjoint places. If a move brings two names together, agents can ask by name for the nearest project’s profile. Saved choices still go by ID. On a profile edit, `ThreadStore.followProfile` detaches threads outside its new scope before copying the new setup, so they keep their previous setup as on deletion.

## When a provider can't

The harness reports a `failureKind` on an assistant item or `Ended`. `threadRuns.ts` reserves the model before opening the session. `fallingBack.ts` continues once on a transient failure, then skips that model. It skips the retry for rate limits, overload, quota and authentication. Stops, tool errors, rejected requests and context limits never switch. For Pi threads, the provider binding instead retries a transient refusal before the first stream event reaches Pi, after 1 and 2 seconds. It skips retries if the provider asks for more than a second or forbids a retry. Each attempt has its own measurement. The wait and its deadline are live only; `threads.retryNow` releases that wait by ID. The SDK and Pi retry loops are off. `retriesHandled` leaves only failover to the server, including for interrupted streams.

Some models go round: they answer with one thought after another, until the provider cuts them off after a quarter of an hour. `goingRound.ts` in `plugins/pi` ends such an answer after 300 thoughts in a row without a word or a call. `wentRound` says so on the item, without a `failureKind`, as the provider did nothing wrong. So `fallingBack.ts` tries once more, and tells the agent why. If that goes round too, the turn ends: no pause for the model, and no backup.

A failure pauses the model for the time the provider said, otherwise for 5, 15, then 30 minutes. Only the first thread after that probes. Its first answer lets others in, even if a tool then takes a while. A refused key blocks the provider until reset. By default a restart clears `ProviderHealth`, except for issues restored from pending failovers.

With `LOFT_CLUSTER_PORT`, PostgreSQL keeps issues and reservations in `provider_health`. A row lock serializes changes. Reset and the new deadlines of the waiting threads commit together. Only the same thread on the same server can steer a probe. Each reservation has an ID, expires after a minute by the database clock and is renewed every 15 seconds. If the thread changes hands before that minute is up, its successor waits for the outstanding probe instead of treating it as another failure. A late result for an expired reservation cannot change the circuit, though the provider may still receive the request.

`afterFailure.ts` decides between waiting, a backup and the end. `waitMinutes` says whether a backup takes over, and `delaySeconds` only how long the person can still object, so the two don't contradict each other. Where somebody had set a delay before `waitMinutes` existed, migration 44 set that to 0: their threads still switch. Only a rate limit, a quota and an overload are waited for. Without a time from the provider, the pause of `ProviderHealth` counts. After ten waits in a row without an answer the turn ends, so no thread retries forever. `waits` counts them, and an answer in between starts the count again.

`threads.pending_failover` holds a wait or a countdown: its phase, target, deadline, reset time and attempts. The thread stays running without reserving a model. Without a backup, the target is the model itself (`hasBackup`), because an older server reads the same column and needs one. The runner wakes on thread changes or the deadline, including after a restart.

**Threads that waited for the same model don't all ask at once.** At the reset, the first one probes. The others stay in the waiting phase and look every five seconds whether its probe has an answer. All that were due while no server ran restore the issue as over but unproven, so the same holds after a restart. A reset that the provider told gets another minute, as clocks differ.

**To others the thread waits, though its state is `running`.** `isAtWork` and `modelWaitOf` in `domain` tell the two apart, for the sidebar and for agents. `Waiting` has a `Limit` with the model and the time. If that is more than two hours away, `Subagents.sayLimit` tells whoever asked for an answer, once. Both the person's choice and the final handoff check the pending ID under the thread lock. Waiting for reset replaces the switch deadline with the original provider's cooldown; resetting in Settings brings it forward. Another model for the thread ends the wait, and the turn goes on with that. At the end of a wait, `checkThread` looks again whether the model may still be used there, as settings can change in days. Stopping a thread that waits before it has its first message answers whoever asked: nothing else would. A failed session needs a restart message, whereas a blocked model never took the original message.

A profile's primary model and ordered `targets` come before the place's backup profiles. A model target names its provider exactly. A profile target contributes its primary model and setup, not another pool. Without a place list, a bare model can try other named providers.

`Profiles.choose` selects a healthy target at thread creation. `failover` takes the first; `balance` advances a round-robin cursor per profile in the server process; `mostLeft` asks the `Balancers` of the plugins, and goes round like `balance` where none can say. Previews never advance either. The model, harness and setup written to the thread keep the choice across turns and restarts. A switch within a pool keeps the pool's profile ID, so the next failure still checks its targets first. Editing the profile updates its threads as before.

`plugins/usage` has the rule of `mostLeft`, a pure function in `mostLeft.ts`, over the limits that it keeps anyway. Each start of the last ten minutes counts as five points more, since a limit shows its use only later. `plugin_usage.starts` tells other servers of them. In the database, such a profile has the strategy `balance` and `by_what_is_left`, as an older server knows no third word.

Each field comes from the nearest place that sets it. Only offered, permitted profiles count. Only a switch in an existing thread needs explicit permission to change harnesses and uses the ordinary handoff. Switching to a profile writes the choice itself; a temporary provider route still keeps `threads.instead_of`. A turn that runs out of choices fails with its attempts. Messages that reached no provider stay in the inbox.

**What needs no agent** has its own way through several models, as no session, handoff or thread is part of it. `modelOrders.ts` in `domain` says which models a choice means in a place: one, or those of a `ModelOrder`, a profile without a harness. `askInOrder.ts` asks them one after the other, and knows neither places nor what it asks for. A model that isn't well is asked last, and is well again once it answers. What threads and these share is `ProviderHealth`. Only what the provider says plainly of itself counts there: a limit, an overload, or a refused key. A model that was slow, out of reach or answered nonsense only loses this one request, as threads may get on with it. A key that gets 403 may be good for other models, so that counts for nobody either.

## Turns at once

`provider_limits` says how many turns may be at work at a provider, and with single models of it. It belongs to the provider and not to a place, as it guards an account that all places share. `turn_slots` has a row for each turn where a limit may count. `TurnSlot.ts` in `domain` has the rule, and `agent/TurnSlotsLive.ts` keeps the rows.

```text
threadRuns.tryModel   take: waits    -> works      then the model is reserved and asked
callBench             a call > 10 s  -> rests      the slot is free for others
                      its result is there -> waits, as `back` -> works
the turn ends         the row is gone
```

- **Nobody waits for a slot that waits for them.** A parent that waits for its subagent, a thread, the person or a long command rests, so that the one it waits for can work, also with a limit of 1. Before its agent hears the result, it takes a slot again. If all are taken, it is the next one in line.
- **The order:** those that come back, then the person's messages, then agents and automations, each by how long they wait. One that waits for a model that is full holds up none that need another.
- **All servers count together.** They give slots one after another under an advisory lock. A row counts only while its server has the lease of the thread, so a slot of a server that died is free within 30 seconds. A server that is told to stop keeps the slot of a turn until its step is done, and hands a waiting agent what its call came to at once. One in line keeps the time since when it waits over a restart. But the first one that is taken up again can get a free slot before the others are back.
- **Subagents** use the same line for their five at once, also where no limit is set.
- **Questions beside threads don't count.** Titles and approvals are one short request each. An approval also lets a turn go on that has a slot: if it waited, the two could hold each other up.
- **A model that is paused takes no slot.** The thread waits for the reset first, and then for its turn. It has no slot either while another thread tries the model again, as that one may need it.
- **Another model for a thread in line** moves it to the line of that one, with the time that it has waited.
- **Where no provider has a limit, nothing more is asked or written** for a thread that is no subagent: `workOf` says so with what a run reads anyway. A turn that was at work before a limit was set isn't counted until its next run.

`startNow` gives a slot past the limit. Stop takes the row away, and holds the messages that no model had.

## Questions beside threads

Titles, approvals and summaries need a short answer and no agent. `SideModels` asks for them. Each question names its **task**, so people can choose a model for it in one place.

Without a choice it's the cheapest model that is offered there, whose price is known, and for a thread only from its own provider. So no other company sees what was said.

`plugins/suggestions` can also ask the thread's own model, within what the provider still has in its cache. It does so only where that costs less by the known prices, which it doesn't for a long thread. If there is no small model, as with a sign-in of your own, the thread's model is asked.

An answer that is empty or doesn't fit is asked for again, three times in all.

## What makes images

`generate_image` asks a model that makes images, whatever runs the agent. `imageModels.ts` in `domain` says which:

1. What the person chose for the place, or nothing. If that model may not be used there, nothing takes its place: the prompt would go to a company they didn't mean.
2. Otherwise the newest of its maker, among all that may be used there. The provider of the thread's own model comes first, then the order of the providers. Of several variants, it's the one with nothing behind its version.

An agent can name another one with `model`, as with `delegate`: any that may be used there, by its ID or a name that fits just one. `start_options` lists them. If the person chose nothing at all, none can be named either.

Zones, limits and restrictions hold as for any model. Rules about harnesses say nothing here. If there is none, the tool isn't offered.

How a model is asked is its protocol, and a plugin that adds to `Generators` knows it. Video would be another `makes` there.

**Loft pays once.** Reading the references can start over. Just before asking the provider, Loft says `CallNeedsEnd` and marks the call as sent. No other server asks again. If the agent goes on meanwhile, the image arrives with the `Outcome`. A server that is told to stop waits for it. If it's killed, the agent is told that nobody knows how far it got.

**CLIProxyAPI ignores size and quality**, but goes by a shape in the prompt. So `plugins/openai-images` says it in both places, and the tool measures what came.

## What writes down speech

`speechModels.ts` in `domain` says which model does, for [dictation](../guide/threads.md#speak-instead-of-typing) and [voice messages in chats](services.md). Two kinds are in one list:

- **Services for transcripts**, which do nothing else. No catalog knows them, so `named.ts` goes by the name, and their protocol is `openai-transcriptions`.
- **Models that hear**: those that take audio and also run agents. They are asked in their own protocol, and leave out hesitations by themselves.

1. What the person chose for the thread, kept in `threads.speech_model`. For a place where it is turned off, that doesn't count.
2. What the settings say there, then what they used last in another thread. As with images, nothing takes the place of a model that may not be used.
3. Otherwise only a model of the thread's own provider, as with [small jobs](#questions-beside-threads). So nobody else hears what is said. One that hears comes first.

**Compared on 2026-12-30** with Ukrainian speech: GPT-6.3 Astra had 3 to 4% of the words wrong in 3.5 seconds, and `gpt-4o-transcribe` behind codex-lb 19% in 0.8 seconds. Of names in English among Ukrainian words, which a synthetic voice said, Astra had 14 of 17 right, all 17 once they went along as hints, and the other 3 of 17. That gateway passes on no hints.

**Names are what goes wrong**, so they go along: branches, the project, the thread and its repositories, 1500 characters at most (`namesFor.ts`). What is missing there, a person adds to the instructions for dictation, which also say what to do with the words. One field is enough, as a model that hears reads both in one request. In a service's `prompt` they come first, where they count least. Branches are those that somebody asked for last, as looking would wake a sandbox. Of the draft, 300 characters before the caret go along, without what is evidently a secret.

**Loft pays once.** The request goes on when its connection breaks, and whoever asks with the same `newId` within ten minutes gets the same answer. Once all models of a profile have failed, only the person asks again. Each has 15 seconds and half as long as the recording, 4 minutes at most. One that heard no words has done its work, so nobody else is asked. What it took is counted for the thread, by the price of the model's tokens. That is right for GPT-6.3 Astra, where audio costs as much as text, and a little low where a provider takes more for audio.

`plugins/speech` sends the recording as the browser made it, which needs no `ffmpeg`. WebM, Ogg, MP4, MP3 and WAV all worked through `/audio/transcriptions` and `/responses`. In `/chat/completions`, OpenAI's own documentation only knows WAV and MP3, and Google's own protocol is left out because it takes no WebM. Of OpenAI's services, only `gpt-transcribe` stays after 2027-02-26, and takes names as `keywords`. The others are only used where somebody chooses them. `gpt-live-transcribe` takes no files, so it isn't offered.

**An agent asks the same way** with `transcribe`, for a file it can read: same choice, backups and cost. Only the ending and the size of a file are looked at, so how long a model may take is worked out from its size. What comes is a result of a tool, so the approver doesn't take it for the person's words.

`effect/ai/TranscriptionModel` isn't used: it has no place for names. For text that comes while somebody speaks, its `transcribeLive` may fit.

## Programs with a person's own sign-in

Claude Code, OpenCode and Antigravity run on a server where the person signed in, by the program's own way. Loft opens an interactive shell with the program's folder first on `PATH` and the same `HOME` and other variables as for the check. It skips the setup wizard of Zsh and the personal startup files of Zsh and Fish. Only the person chooses and runs a command to sign in. It checks the account when the shell ends. It never reads or copies a token.

**That terminal is only for the person** (`actions/signInToHarness.ts`). It belongs to no project, so no tool and no mention finds it. Each provider has one at a time, whose ID follows from its name and server: a phone may reload the page while the person is in the browser, and then **Open shell** leads back to it. Closing it ends the shell and deletes what was printed.

Loft installs the program there in a fixed version, with a checksum, into a folder of its own. It deletes only files it put there.

A person may take a newer one of the maker (`providers/harnessUpdates.ts`). It is installed beside the one in use, and `look` asks it with `isTried`. Only if it says its models and knows the account is it written down as `chosen`, which holds until the plugin's own version is newer. The plugin says where the maker has others in `HarnessRelease.maker`.

The program can also come from the releases of a repository on GitHub or any GitLab (`providers/RepositoryProgramsLive.ts`). The plugin knows nothing of that: its `HarnessPlace` has a `given`, by which `HarnessHome` gets the program from Loft instead. Loft fetches the file, so the host never sees a token. It compares the checksum if the service has one, and unpacks the file itself, as the host may have no `unzip` or `xz`. The host then gets only the program, with a checksum that Loft has worked out.
