# Equipment

Equipment is everything an agent can use besides its model: MCP servers, skills, environments, and accounts on services such as GitHub. You connect a thing once, and say where agents have it.

## On, On demand, Off

|               | Agents                                            | You              |
| ------------- | ------------------------------------------------- | ---------------- |
| **On**        | have it from the start                            | can remove it    |
| **On demand** | know that it exists, and add it when they need it | can add it       |
| **Off**       | don't know about it                               | can still add it |

Unless you say otherwise, everything is **On demand**. That is mostly what you want: a long list of tools costs tokens in every thread, and one line about each costs little.

You can set this for everything, for a kind or for one thing, in **Settings → General**, in a zone or in a project. The nearest place counts: a project before its zone, and the zone before the general settings.

## Add something to a thread

The button under the message field shows where the thread works, and how many other things it has. Choose something in its menu to add it to this thread: an [environment](environments.md#use-one-in-a-thread), a server, a skill or an account. **Add to project** gives it to all threads of the project.

You can also name it in your message: `@grafana` adds the server, `$release-notes` calls the skill.

An agent adds what is On demand by itself, and asks you before it adds an environment. [Policies](permissions.md) can change both.

## MCP servers

Add one in **Connections → MCP**, with a name and an address. Loft finds out whether it needs a sign-in, and offers what fits: its own page, an account you already have, or a token.

- **In your own network**, say so when you add it. Otherwise Loft only connects to public addresses over HTTPS.
- **In an environment**, a server can be a command that Loft starts there, or an address on its `localhost`.
- **In a repository**, servers listed in `.mcp.json` or `.cursor/mcp.json` are offered in the project's settings. Nothing starts until you agree to it.

An agent can also connect a server itself, such as one it is just writing. In an environment, that counts as running a command. For an address elsewhere, or for the whole project, you're asked.

## Skills

A skill is a folder of instructions for one kind of task, sometimes with scripts. Agents see its name and description, and read the rest when they need it. To make sure one is used, call it in your message with `$`.

In **Settings → Skills** you can write one, upload one, or import them from a Git repository or an MCP server. You see all files before you import them, because agents do what a skill says.

Choose where agents can use a skill and its files: all zones, selected zones, or one project and those inside it. To change this later, open the skill's menu and choose **Change availability**. Outside those places even **On** won't give an agent the skill.

Once a day, Loft checks for newer versions. By default, nothing changes until you've looked at the difference and accepted it. You can opt into [automatic updates](../server/updates.md#wait-before-automatic-updates) for imported skills.

## S3 buckets

Agents can work in buckets on Amazon S3, Cloudflare R2, Garage, MinIO or any service like them. Add the service in **Connections → Other** with its address, its region and an access key. Then choose buckets. Nothing is open to agents until you do.

- **Buckets to choose from** appear if the key may list them. Otherwise, enter the name of a bucket.
- **All buckets** includes those that are made later, so they're open to agents without another question. You can name exceptions. This needs a key that may list buckets.
- **Folder in the bucket**, in the dialog of a bucket, keeps agents to what is in that folder. A bucket can also have an access key of its own.
- **A bucket with its own row** follows its own folder, key and permissions, also if its connection is set to all buckets.

By default, agents can list and read. They ask before they

- copy an object to an environment, or a file to a bucket,
- delete something,
- make a link. Anyone who has the link can download the object until it expires, after an hour at most.

The request says what would be replaced or deleted, and whether the bucket keeps older versions. If it doesn't, nothing brings the old object back. **Permissions…**, in the menu of a connection or a bucket, changes what agents may do there.

**The strongest limit is the key itself.** Loft checks the folder and your rules on the server, and agents never see the key. But only the service can make sure that a key can't do more. If agents should only read, use a key that may only read.

**Loft's own files stay closed.** If Loft [stores files](../server/files.md) in a bucket, agents can't use it, or only what is outside of its folder. Loft goes by the name of the bucket, so a bucket of the same name at another service is closed, too.

A file from an environment can have up to 2 GB.

## Kubernetes clusters

A cluster in **Connections → Kubernetes** is equipment too. [Kubernetes clusters](kubernetes.md) says what agents do with one.

## Turn a connection off

**Turn off**, in the menu of its row in Connections, stops all use of an account, server or bot, and keeps everything about it. Turn it on again, and it is as it was.
