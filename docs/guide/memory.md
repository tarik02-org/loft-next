# Memory

Agents remember facts between threads: a correction you made, a decision and its reason, where something is. You can read, change and delete all of it: on the page **Memory**, and for a project on its page. **Memory** is in the sidebar, behind **Show more**.

## How it is saved

Agents save something when they learn it. To make sure, say "remember that", or choose **Remember this…** in the menu of a message or a selected text.

Memories that agents save say why, and lead to the place in the thread they came from. Tokens and passwords are refused, if Loft recognizes them.

## Where it applies

| Memory of      | Who gets it                                  |
| -------------- | -------------------------------------------- |
| everything     | all threads                                  |
| a zone         | the threads of that zone                     |
| a project      | its threads, and those of projects inside it |
| a repository   | threads that work in a checkout of it        |
| an environment | threads that use it                          |

At the start of a thread, agents see one line for each preference, correction and pinned memory that applies, and for the 12 others that seem nearest to your first message. They search for the rest, and read a memory in full when they need it. They're asked to be brief, and so should you be: one fact each.

An agent asks you before it deletes a memory, or changes one that applies everywhere. **History** undoes a change for 90 days, as long as nothing in it was changed again.

## Dream

Over time, memories repeat or contradict each other. **Dream** lets agents tidy up: they merge duplicates, correct what's out of date, and ask before deleting anything.

Start it on the page **Memory**, or schedule it for every night or every week. It looks at places with three or more memories in which something has changed, or at one place you choose.

## Contacts

Loft also remembers people: who wrote to you, or whom an agent met in a pull request. They are on the page **Contacts**, beside Memory in the sidebar, and you can mention them with `@`.

One person often has several accounts. **Same as…** joins them, so that agents know that `anna` in Slack is `anna-k` on GitHub. Agents can suggest that, and you decide. Add a note, such as "speaks for the design team", and agents see it whenever that person comes up.

To join two contacts from the list, select both and choose **Merge…**. Click the circle over a name’s initials, hold the row on a phone, or press Space on it. If one contact is yours, Loft keeps yours.

Under **May ask for** you write what agents may do for that person or bot without asking you. With **Tags**, several people get the same: see [Let others ask for something](permissions.md#let-others-ask-for-something). A note gives nobody any permission.

Contacts respect [zones](projects.md#zones): in one zone, agents don't learn who you know from another. A note is the same everywhere, so keep what's only for work in a memory of that zone.
