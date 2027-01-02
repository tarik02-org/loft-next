# Files

How files of threads are stored, sent, moved and deleted. For whoever runs a server: [Files and storage](../server/files.md).

An attachment is one of two things:

- **A copy**, whose bytes are in a storage: the data folder, or one that a plugin opens, such as S3.
- **A link** to a file in an environment: the path, and the size and time it had. It becomes a copy with **Keep a copy**, and keeps its ID.

An attachment belongs to one project. A project that [began as a thread there](projects.md#a-thread-becomes-a-project) has it too, by the same ID and at the same path. If the first one is deleted for good, it belongs to the other.

Files that agents write in `/workspace` are something else. They are in the database.

## In a storage

- **In parts of 8 MB**, each an object of its own. Nothing ever holds a whole file, and S3 needs no multipart uploads that could be left behind.
- **Encrypted**, with a key for each file that `secrets.key` opens. A part opens only under its own name.
- **Names are random.** If they were hashes, somebody who sees the names could tell which known files are there.
- **Equal files are stored once**, found by a keyed hash. An agent doesn't learn that another project has the same file: it's uploaded all the same, and only then found.

**Moving** copies the encrypted parts, reads both sides again and compares them, and only then changes the row. Only one server moves at a time. Before the first copy, each file is marked as also being elsewhere (`also_in`), so nothing is left behind wherever it stops.

## On their way

Uploads use [tus](https://tus.io), in pieces of 16 MB. So no proxy sees a request that is too large, and an upload continues after a lost connection, a restart, or on another server. An upload already has the ID of the attachment it becomes, so nothing is lost if the last answer doesn't arrive.

Pictures and videos (MP4, WebM and MOV) are served inline. For a video stored as `application/octet-stream`, the name tells both the player and the server its type. `fileResponse` answers a single byte range from the file or link, so seeking needs no copy of the whole video.

**A recording for [dictation](models.md#what-writes-down-speech)** comes the same way, as a file of no message. The server forgets it as soon as its text is there, or after a day. That of an [audio message](history.md#audio-messages) stays with its message. It ends with `.weba`, as `.webm` is taken for a video.

## In the text of a message

Where the text speaks of a file, it has a [mention](../../packages/domain/src/Mention.ts) like any other: `[@shot.png](loft:attachment/<id>)`, or `loft:capture/<id>` for a capture, whose ID only its message knows.

- **While a message is written**, a file has no ID until it's uploaded, and the text can't wait for one. So the draft gives it a `key`, which its mentions have. The message is sent with the ID.
- **The text and the tiles follow each other** (`message/following.ts`). When the last mention of a file goes, the file goes too, and undo brings back both. Files that the text never mentioned, such as those of older messages, stay whatever is written.
- **Text that is copied into another message** takes its files along, as copies that belong to that message. A capture comes along only on the page where it was attached, and never into an answer to a question. Elsewhere it is `[capture]`, without its title, which a stranger may have written.
- **A message with nothing but files** is sent without text, as the mentions would only repeat the tiles.

## Links

A link is read through Loft each time somebody opens it, only by its ID and only for that path. **Looking wakes nothing:** the chat says "Asleep" or "Away" instead.

When an environment is removed, its links stop working. Nothing is copied by itself, as that could be many gigabytes. The dialog says how many files are affected.

`isCopied.ts` decides what is copied when an agent shows a file. From a sandbox it's everything, because it won't last.

## When they go

`TidyLive.ts` sweeps every hour. Bytes nobody refers to go at the next sweep, unless somebody stored an equal file within the last hour. The sweep first takes the fingerprint away, then the bytes, then the row. So a file that is being added at the same moment is never lost, and a sweep that stops halfway continues.

A deleted file keeps its row, so the thread can say "Deleted".
