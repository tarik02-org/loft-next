# Browsers

A thread can have browsers in its tabs. They run on a server, and you and the agent see and use the same pages.

## Set them up

Browsers come from [Aperture](https://github.com/tarik02/aperture), a server that you run beside Loft. Add its address and a token in **Connections → Aperture**. The token needs the scope `sessions:write`.

Then **+ → Browser** opens one, or an agent does when it needs it.

## Work together

- **Watch or take over.** The agent's pages open in the background. Click into one and use it like any browser, and the agent sees the result. In the thread, use **Open browser tab** on the right of a browser call to go straight to its page. While the browser is awake, a preview follows the pointer along the row.
- **Show the agent something.** The camera in the toolbar puts a screenshot into your message.
- **Get a screenshot from the agent.** It can put one into a file, a pull request or a chat.
- **Ask for a video.** If your Aperture supports recording, the agent can record a tab with the pointer, add captions or zoom in, and save the edit as an MP4. It can also save the original as an MKV.
- **It stays open.** A browser sleeps when nobody uses it, and wakes with its tabs. It is deleted with its thread, unless it's an existing Aperture session that you attached. If Aperture has lost it, the agent opens a new one, without its tabs and sign-ins.

A link to a session of your Aperture opens in a tab too, and the session is attached to the thread. Hold `Ctrl` or `⌘` to open it in your own browser.

## Sign in

The agent opens the page, and Loft fills in a login from your [keychain](keychain.md#sign-in-on-websites). You're asked first, once for each login and site in a thread. To fill one in yourself, use the key beside the address.

If a site wants something only you can do, such as a confirmation on your phone, the agent asks you to take over.

## Open a dev server

In a browser of the thread, `http://localhost:5173` is that port in the thread's environment. For another environment of the project, put its name first: `http://studio.localhost:5173`. A click on such a link in a thread opens it here.

You can also give a port a real address, such as `https://app.example.com`. It is only valid in the browsers of this project.

## Connect from somewhere else

Pages normally see the address of the Aperture server. Under **Connects through** you can choose another way: one of your environments, an SSH host or a proxy. This is how you reach an internal site of a company network, or use your address at home.

Set it beside the address of a browser, or for all new ones in **Connections → Aperture**. If that way is down, the page doesn't load, and nothing goes out another way.

## Show a page to others

A **portal** gives a port of an environment an address on the internet. Use it to show a dev server to a colleague, or to look at it on your phone.

1. Set a domain once in **Settings → Portal**. All its subdomains must [lead to your Loft](../server/https.md#a-domain-for-portals). **Check** tells you whether they do.
2. Choose **Open a portal…** at a port in [Glance](workspace.md#glance), or **Add** in **Settings → Portal**.
3. Choose who can see it, only you, anyone with the link, or everybody, and for how long.

**If the sandbox behind it sleeps**, opening the page wakes it, and the page follows automatically. If too many are awake, it waits until one goes to sleep. Only whoever you let in can wake it: a portal for everybody says that it's asleep, as any robot on the internet could keep it awake. Nor does a tab that is already open. Once a sandbox is archived, its server has to be started again.

Agents can open one too, and ask you first. A [page that an agent made](agents.md#pages) is shared in the same way, and is available even when its environment sleeps.
