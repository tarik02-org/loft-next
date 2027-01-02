# First steps

From a new Loft to a thread in which an agent works for you. You need a running server ([install](../server/install.md)) and a key or account for at least one model provider.

## 1. Sign in

If Loft is on your own computer, the desktop app signs you in, and you can go on with the next step. On a server, the first start writes a link to its log. Open it and choose a password. The link works once.

Add a passkey in **Settings → Sign-in**, and you won't type that password often. A passkey belongs to the address you made it on: one made on `localhost` isn't offered on your public address.

On a new Loft, choose the plugins you want. Switches and presets take effect immediately. **Start guided tour** points out where to add a model, connect an environment and start a thread. Take your time at each stop: the tour waits in a corner until you choose **Next**. Once you have sent your first message, it goes on to show you around. Skip the setup at any time and choose **Resume setup tour** above Settings (on a phone, on Threads or New). The × there dismisses it for good.

For the short look around at any later time, choose **Help → Show me around** in the menu under **Loft** at the top of the sidebar. On a phone, search for it.

## 2. Add a model provider

In **Settings → Models**, add where your models come from: an API key of Anthropic, OpenAI or a gateway. A thread can also run in your own Claude Code, OpenCode or Antigravity on a server ([how](models.md#use-claude-code-opencode-or-antigravity)).

## 3. Start a thread

Choose **New** in the sidebar, write what you want done, and send it. That's all a thread needs. The agent already has a small workspace on the server, where it can write files and run scripts.

A new thread has files and settings of its own, and is only called a thread until you begin a second one beside it. Under the message you can choose

- **the project** it starts in (**In …**),
- **the environment** it works in, and the folder there,
- **the model**, and how far the agent may go.

## 4. Give it somewhere to work

To work on your code or your servers, an agent needs an [environment](environments.md). If Loft is on your own computer, `local` is there already. In **Environments**, add

- a server, over SSH,
- your own computer, with [Loft Link](your-computer.md), or
- a server that Loft may create sandboxes on.

## 5. Answer when it asks

Agents ask before anything risky. The question is a card at the end of the thread, and an amber mark in the sidebar shows where one waits. [Permissions](permissions.md) say what is asked.

Turn on [notifications](notifications.md), and you can close the app. The agent carries on, and tells you when it needs you.

## Where to go next

- [Threads](threads.md): what you can do in a message, and how to go back and try again
- [The workspace](workspace.md): tabs, files, terminals and search
- [Projects](projects.md): keeping related work together

Your Loft has these pages itself, at `/docs`, also for people who aren't signed in. Or ask an agent how to do something in Loft: it reads them for you.
