# Models

Loft works with models from many providers. You add a **provider**, choose a **model** in each thread, and can save your favorite combinations as **profiles**. Manage providers in **Settings → Models** and profiles in **Settings → Profiles**.

## Add a provider

Enter an API key for Anthropic, OpenAI or another service. For a gateway or a server of your own, add its address. **Check** lists the models and sends a short test message, so you know that the key works.

Loft keeps the key encrypted. Agents never see it.

You can hide models you don't want to see, and limit a provider to some of your [zones](projects.md#zones).

## Use Claude Code, OpenCode or Antigravity

A thread can also run in your own **Claude Code**, **OpenCode** or **Antigravity**, on a server of yours.

1. Add it in **Settings → Models**, and choose the server it runs on. That can be the server of Loft itself, or one you reach over SSH.
2. Once Loft installs the program, press **Open shell**. The terminal on that server already uses the program and folders for this account.
3. Run the program yourself and follow its instructions to sign in. If it gives you an address or a code, you can copy it above the terminal.
4. Type `exit` or close the shell. Loft checks whether you're signed in.

Loft never reads the password or token that the program keeps. Agents can't see that terminal, and closing it deletes what it showed. The program only provides the model: agents still work in the environments of their threads, with Loft's tools and permissions.

You can add several accounts of the same kind.

**Your own build of the program** can come from the releases of a repository. Under **Program**, choose **From a repository** and enter `owner/name` for GitHub, or the address of a repository on GitLab. Loft lists the files of the newest release, with the one for your server chosen. For a private repository, choose a credential. Later releases show up in **Settings → Updates**.

- The file can be a `.tar.gz`, `.tar.xz` or `.zip` with the program in it, a `.gz`, or the program itself.
- Its name may have the version in it. Everything else has to stay the same from release to release.

## Choose a model

The model picker is under the message. Beside the model you can choose

- **Reasoning**: how much it thinks before it answers.
- **Speed**: Normal, Fast (one lightning bolt) or Ultrafast (two). Faster answers can cost more. The picker shows prices per million tokens where known.
- **Context**: how much of the thread it reads before Loft [compacts](threads.md#long-threads) it. Some models cost more per token above a certain size, and the picker says so.
- **Cache**: how long the provider remembers the thread. An hour is usual. It makes the next message much cheaper.
- **Provider** and **Harness**, if there is more than one that can run it.

With **Pi** you can ask for faster answers through an OpenAI-compatible gateway such as codex-lb or CLIProxyAPI without signing in to OpenAI in Loft. For Ultrafast, choose the Responses protocol. The gateway must pass on the request, and the account behind it must have access. **Claude Agent** offers Fast where the signed-in account and model allow it. The marks show what you asked for: a provider can still answer at normal speed.

What you choose is for this thread. Defaults for new threads and for subagents are in **Settings → General**, and each zone and project can have its own.

## Harnesses

The harness is the program that runs the agent. **Pi** comes with Loft and works with every provider that has an API key. Claude Agent, OpenCode and Antigravity run the models of their accounts.

When several harnesses offer a model, the mark beside the vendor shows which harness runs it. Hover over the model in the picker to see the harness name.

The agent has the same tools, permissions and files on each of them. If you move a thread from one harness to another, the new agent gets a record of what happened so far.

## Defaults and restrictions

For one model, a family such as all Claude models, or all models, you can set

- **defaults**: which harness and provider to use, and how much reasoning, context and cache,
- **limits**: the most reasoning or context that may be used,
- **restrictions**: a model runs only on, or never on, a certain harness or provider.

For defaults, the nearest place counts. Limits and restrictions add up: a project can narrow what its zone says, but can't loosen it.

## Profiles

A profile is a model with its settings, under a name: "Careful", "Cheap and quick". Choose **All zones**, just the zones where you want it, or **One project** for that project and those inside it. You can reuse a name in places that don’t overlap.

Changes apply to a thread with its next message. If you narrow where a profile is available, threads left outside keep the settings they had. Loft skips profiles that aren’t available in the thread’s project, even as targets or backups.

Say what the profile is for. Agents read that when they choose one for a subagent.

Use **Add target** to add another model or the model and settings of another profile. Use the arrows to change the order. With two or more targets, choose how new threads start:

- **Failover** starts with the first available target.
- **Load balance** gives each available target a turn. A thread keeps its model between messages so the provider can reuse its cache.
- **By limits** starts where your account has the most left of its limits. Of each account, the limit that is used the most counts. If two targets are about equal, the one that resets sooner goes first.

**By limits** uses what providers last told Loft, and asks them nothing. If a provider hasn’t told its limits in the last hour, or never does, that target takes turns with the best of the others.

If a provider fails, Loft tries another target of that profile first. For example, give “Careful” two powerful models and “Cheap and quick” two small ones. Neither uses the backups for the whole project unless both its models are unavailable.

A profile can also be for [writing down speech](#what-writes-down-speech): choose **Transcribe** when you make it. It then has a name, where it can be used, and its models in order.

## Limit how many threads work at once

Several threads can share one account, and use it up together. Open the menu of a provider in **Settings → Models** and choose **Limits…** to say how many may work with it at a time, or with one of its models. There is no limit at first.

Beyond it, a thread waits for its turn. Above the message field you see which threads are at work and how many are ahead. Your own messages go before those of agents and automations.

- **Start now** begins it anyway.
- **Stop thread** takes it out of the line. Your message stays, and is sent when you continue.

A thread makes room for others while it only waits for its subagents, other threads, your answer or a long command. When it has what it waited for, it is the next to continue, before any other. Titles and the checks of [automatic approval](permissions.md) never wait, and don't count.

A new limit counts for turns that begin after you set it.

## If a provider can’t answer

In **Settings → Models → Automatic failover**, choose backup profiles in order. Set the order everywhere, in a zone, or in a project's settings under **Agents**. Open **Backup profiles** to search by profile, model, provider or harness. Select a profile to add it, then use the arrows to change the order. Reset a setting to use what the place above says.

Loft tries a broken connection once more unless the provider asks it to wait longer than a second. With Pi it tries up to twice more, after 1 and 2 seconds, only before an answer starts. **Retry now** skips the current wait, not the limit on attempts. **Stop** cancels the wait. If a model with Pi only goes round in its thoughts, Loft ends that answer and tries once more. A limit, an overload or an empty account often passes, so Loft first looks at how long that takes:

- **It lifts within 10 minutes:** the thread waits, and continues with the same model. You can change the time in **Wait for a limit, up to minutes**.
- **It takes longer:** the next available target takes over.
- **There is no backup:** the thread waits for the reset, however far away it is. You see when that is above the message field and in the sidebar.

If the provider doesn't say when, Loft tries again after 5, 15, and then every 30 minutes. If the model still can't answer after a wait, a backup takes over. Turn off **Switch after waiting** to have the thread wait again instead. After 10 waits in a row without an answer, the turn ends.

A waiting thread asks the provider for nothing, and continues after a restart of Loft. If several wait for the same model, one tries it first. An agent that waits for such a thread can see what it waits for, and is told if that takes more than two hours.

For a refused key, or a connection that stays broken, the next available target takes over right away. A thread that has switched stays on that target. A backup can see the conversation, so choose only providers you trust with it. Switching an existing thread to a different harness needs **Allow a different harness** and uses the usual [handoff](#harnesses). A new thread can start on any available target in the profile.

**Delay before switching** gives you time to choose something else once a backup is to take over, from 0 (switch immediately) to 3600 seconds. When the countdown ends, Loft switches even if the page is closed. Before then you can:

- **Switch now** to use the backup right away.
- **Wait for reset** to retry the original model when its cooldown ends. For a refused key, fix the sign-in and reset the provider in Settings → Models.
- **Stop thread** to end the turn without switching.

While a thread waits for a reset, you can still switch to its backup or stop it. If you choose another model for it, it continues with that one.

A turn can switch twice by default. Set the maximum to **0** for no switches. For a model without a profile or a backup list, Loft tries other providers you named for that model. A provider standing in for the same model is temporary.

**Provider health** shows why Loft skips a provider or model. After a pause, one turn tries it first. If sign-in failed, fix the key or sign in again, then press **Reset**. Reset also ends a pause early; it doesn't move threads back or send messages.

## Small jobs

Models also do small jobs beside your threads, such as naming them, answering approvals for you, or summing up a thread for a handoff. **Models by task**, in **Settings → Models**, lists them all. You can choose a model for each, or one **Default** for all of them. If you choose none, Loft takes the cheapest one that fits. Only tidying [memories](memory.md#dream) is work for an agent, with the model of new threads.

## What makes images

Some models make images instead of answers, such as GPT Image. Agents can't run on them, so the model picker leaves them out. Instead, any agent can [ask one for an image](agents.md#images).

You don't have to set this up. If one of your providers has such a model, Loft uses the newest of its maker, from the provider of the thread if that has one. **What makes images**, in **Settings → General**, shows which one that is. Choose another there, or **Nothing** to turn it off: everywhere, for a zone or for a project.

If the model you chose can't be used in a place, no image is made there. Loft doesn't take another one instead.

For now this works with OpenAI, and with gateways and services that make images in the same way. If Loft doesn't recognize a model, say under **Makes** in its settings that it makes images.

## What writes down speech

When you [speak instead of typing](threads.md#speak-instead-of-typing), a model writes it down. Press the microphone with the right button, or open the list of models and go to **Transcribe**. The thread keeps what you choose, and a new one begins with what you used last. To have new threads begin with the same one everywhere, in a zone or a project, choose it in **Settings → General** under **What writes down speech**.

- **Models that hear**, such as GPT-6.3 Astra, know names from what is around them and leave out hesitations. They take a few seconds.
- **Services for transcripts**, such as `gpt-transcribe`, are faster and write down every word.

**For a backup, make a profile.** If its first model fails because of its provider, the next one gets the same recording, and you don't have to say it again. A recording only goes to models that you have chosen. If none of them can, Loft says why for each, and you can try again.

Until you have chosen one, Loft only takes a model from the thread's own provider, so no other company hears you. If that one has none, the microphone leads you to the choice. Without any model that can, there is no microphone.

It does the same with [voice messages in Telegram](chats.md).

Under **Dictation instructions**, say in your own words what comes up and how you want it written, such as `Loft, kubectl, Grafana. Write numbers as digits.` Models that hear follow all of it. For services, it is only a hint how words are spelled.

Loft also passes on the names of the project, the thread, its branches and repositories, and the end of your draft.

If your provider doesn't list a model that it has, add it by its name in **Settings → Models**.

## What is left

If you're signed in to Claude Code, the page **Usage** shows how much of your plan's limits is used, and when each one resets. Loft hears that as agents work, and asks when you open the page. For that it starts Claude Code on its server for a moment. No model is asked anything.

It does the same with Antigravity, but only when you open the page: there it doesn't hear anything as agents work.

A gateway in front of a Claude or ChatGPT plan can show its limits too, if it passes on the headers of their answers. In CLIProxyAPI that is `passthrough-headers`. The limits then appear once a model has answered.

To see each account behind a CLIProxyAPI, turn on its plugin in **Settings → Plugins**. Then choose **Management key…** in the menu of the provider, in **Settings → Models**. It needs CLIProxyAPI 7.2.142 or later, with a management key in its settings. If it runs on another machine, allow remote management there too. Loft only reads the accounts and their limits with that key, and sends it to no other address.

When you open the page or press **Check**, CLIProxyAPI asks Claude and ChatGPT what is used of each account, with the sign-in that it has for it. Loft never sees that sign-in, and no model is asked anything. If an account can't be asked, you see what was last known, and how old that is. An older CLIProxyAPI that can't ask shows the limits as of the last request through each account.

The model picker marks a model once more than 80% of a limit is used. Point at the model to see all of its limits.

The names of accounts are hidden, in case others see your screen. Press one to see it, or copy it from its menu.

## What it costs

Each turn shows its tokens and price, and [Glance](workspace.md#glance) shows them for the whole thread. The page **Usage** adds them up by day, project and model. If the price of a model isn't known, you see only tokens.

Prices and sizes of models come from [models.dev](https://models.dev), which Loft asks once a day. You can turn that off.
