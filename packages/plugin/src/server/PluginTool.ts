import type { Action, PluginAction } from "@loft/domain/Access";
import { PluginActionKind } from "@loft/domain/Access";
import type { Category } from "@loft/domain/Category";
import type { OfTool } from "@loft/domain/Permission";
import type { Letter, PictureSent } from "@loft/domain/Request";
import * as Tool from "@loft/engine/Tool";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import type { Caller } from "./Caller.ts";

/** One thing that a call is about to do, as it is decided about and as the person reads it. */
export interface Intent extends Pick<Action, "target" | "detail"> {
  /** What this one is, after "Allow the agent to", in place of what the action `does`: `push 2 commits to main of acme/app`. */
  readonly does?: string;
  /** Where this one is something else than its tool mostly does. */
  readonly category?: Category;
  /**
   * What people have put the target into, together with others: `Production`. Policies can speak of all in it. Of several,
   * the nearest first, such as a namespace before its cluster.
   */
  readonly group?: OfTool["group"];
  /** What it is about, in a line. The detail is the agent's word, and this is the plugin's. */
  readonly about?: string;
  /** What the person should know before they decide, by the plugin's word too. It is a warning. */
  readonly doubt?: string;
  /** What goes out with it, for the person to look at. */
  readonly pictures?: ReadonlyArray<PictureSent>;
  /**
   * Whether only the person says yes to it, for what they alone answer for: no level allows it, no line about all that is
   * like it, and no approver. What they have said of this very tool or target counts. With a `letter` it is so anyway.
   */
  readonly isForPerson?: boolean;
  /**
   * Set for what goes to whom the agent answers anyway, as the words of an answer do, and holds nothing that it could not
   * say there, and for what ends something that the same conversation was let begin. Nobody is asked then, on any level,
   * unless somebody has a word for this very tool, its target or its set.
   */
  readonly isAnswer?: boolean;
  /**
   * Where it sends something as the person, whose own word it is to whoever gets it: `detail` is the text then, as it will
   * stand there. They can change it: `run` gets that.
   */
  readonly letter?: Letter;
}

/** A call as it runs. */
export interface PluginCall extends Tool.ToolCall {
  /** What the person made of a `letter`; nothing if they left it as it was. */
  readonly letter?: string | undefined;
}

/** What is known of a call before it runs. */
export interface Asking extends Pick<Tool.ToolCall, "callId"> {
  /** Whether a program outside has a hand in it. The person is then asked about all that a call says of itself. */
  readonly isForOutside: boolean;
}

export interface RepositoryMeant {
  /** As its host has it: `acme/app`. */
  readonly name: string;
  /** Of the pull request or the issue there. */
  readonly number: number;
  /** Whether the project has it checked out. */
  readonly isOfProject: boolean;
  /**
   * Whether the thread is about this very pull request or issue, and about none of that number elsewhere. Never so if the
   * project has only others checked out: an agent that mixes them up may have linked it.
   */
  readonly isOfThread: boolean;
  /** What else the project has checked out. */
  readonly others: ReadonlyArray<string>;
}

/** What the person is shown of a call beside what it is given. */
export interface Shown {
  /** What it is about, in a line, where the call does not name it: the title of a pull request. */
  readonly about?: string | undefined;
  /** What to know before they decide, such as what else it does. It is a warning. */
  readonly doubt?: string | undefined;
  /** What goes out with it, for the person to look at. */
  readonly pictures?: ReadonlyArray<PictureSent> | undefined;
  /**
   * The repository that it is done in, where the words of a call may mean another one. It is looked up for an approver
   * alone, as it may take long.
   */
  readonly repository?: Effect.Effect<RepositoryMeant | undefined, Tool.ToolFailure> | undefined;
}
type Showing = Effect.Effect<Shown, Tool.ToolFailure, Caller>;

/** What is decided about where the category of a tool says too little. */
interface Asks<Input> {
  readonly action: PluginAction;
  /** Set where the targets are names of the plugin's equipment. Who writes a policy finds the tool for each, and for groups. */
  readonly areInstances?: true;
  /**
   * Set where the person may let others in a service ask for it, by words of theirs that an approver goes by. What is said
   * of each has to show all that matters of it. Leave it out of what speaks for the person, or what stays theirs to decide.
   */
  readonly mayBeForOthers?: true;
  /**
   * What this call would do. The person is asked once about all of it that is left to them, and none of it is done if
   * one is refused. Without any, nobody is asked: so say all that a person may want to decide about, and look at
   * what cannot be anyway, so that they are not asked about that. It is asked again once they have agreed, as days may
   * have passed: the call fails if it says something else by then.
   */
  readonly of: (input: Input, asking: Asking) => Effect.Effect<ReadonlyArray<Intent>, Tool.ToolFailure, Caller>;
}

/**
 * A tool whose name others may have too: agents and policies know it with that of its set before it. Loft asks the person
 * before it, and knows by itself how far a call got: one that only looks may run again after a restart, or one that says
 * `mayRepeat`, and no other.
 */
export interface PluginTool extends Omit<Tool.Tool<Caller>, "resumable" | "readOnly" | "run"> {
  readonly run: (input: unknown, call: PluginCall) => ReturnType<Tool.Tool<Caller>["run"]>;
  /** One that changes something is `dangerous` if it takes something away, or cannot be taken back, as a merge. */
  readonly category: Category;
  /**
   * Set for a `dangerous` one that people may allow for good, as they do so again and again: Loft offers that to them.
   * Leave it out where something is lost, or cannot be taken back.
   */
  readonly mayBeUsual?: true;
  readonly asks?: Asks<unknown>;
  readonly shows?: (input: unknown, asking: Pick<Asking, "callId">) => Showing;
  readonly mayRepeat?: boolean;
  readonly isRepeating?: boolean;
  readonly knownAs?: string;
}

/** What a tool does, for people who are asked about it. Its kind is `<plugin>.<name>`. */
export const makeAction = ({
  plugin,
  name,
  ...said
}: { readonly plugin: string; readonly name: string } & Omit<PluginAction, "kind">): PluginAction => ({
  ...said,
  kind: PluginActionKind.make(`${plugin}.${name}`),
});

export const make = <Input, Encoded, Output = never>(options: {
  readonly name: string;
  /**
   * What agents call it by, without the name of its set: for one that agents, skills and people know so already. No two
   * tools are called the same. Policies know it with its set all the same.
   */
  readonly knownAs?: string;
  readonly description: string;
  readonly input: Schema.Codec<Input, Encoded>;
  /**
   * What it answers, where that is more than words: `run` then answers with a `value` of it, which a script gets as it is.
   * The agent reads the same as JSON, or the `text` beside it.
   */
  readonly output?: Schema.Codec<Output, Schema.Json>;
  readonly category: Category;
  /** For a `dangerous` one: see `PluginTool`. */
  readonly mayBeUsual?: true;
  /**
   * Set where few threads need it: what for, in a few words such as `work for later`. No request has its schema then:
   * agents are told its name and this, and look up how to call it. Leave it out of what the tools are mostly for.
   */
  readonly rareFor?: string;
  /** For a tool that is about to do more or less, by what it is given: it says so itself, in the place of `category`. */
  readonly asks?: Asks<Input>;
  /**
   * What the person should know of a call before they decide, that is not in what it is given. It is looked up again once
   * they have agreed, as `asks` is, and fails for what cannot be anyway. With `asks` it is not: an intent says all of it.
   */
  readonly shows?: (input: Input, asking: Pick<Asking, "callId">) => Showing;
  /** Whether a call does nothing twice, as it knows by its `callId` what it has done. It runs again after a restart. */
  readonly mayRepeat?: boolean;
  /** Whether its answers only repeat what was said elsewhere, as notes do: nobody is quoted from there. */
  readonly isRepeating?: boolean;
  /** Whether a call may take long while it works, so that an agent that gets a message goes on without it. */
  readonly leavable?: boolean;
  readonly run: (
    input: Input,
    call: PluginCall,
  ) => Effect.Effect<Tool.Answer<NoInfer<Output>>, Tool.ToolFailure, Caller>;
}): PluginTool => {
  const { category, mayBeUsual, asks, shows, mayRepeat = false, isRepeating = false, knownAs, ...tool } = options;
  const { resumable: _resumable, readOnly: _readOnly, ...made } = Tool.make(tool);
  return {
    ...made,
    category,
    mayRepeat,
    isRepeating,
    ...(mayBeUsual === undefined ? {} : { mayBeUsual }),
    ...(knownAs === undefined ? {} : { knownAs }),
    ...(shows === undefined ? {} : { shows: Tool.taking(options.input, shows) }),
    ...(asks === undefined ? {} : { asks: { ...asks, of: Tool.taking(options.input, asks.of) } }),
  };
};
