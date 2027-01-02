import type { Noted } from "@loft/domain/Licenses";
import type { PluginData, PluginId, PluginInfo } from "@loft/domain/Plugin";
import type { FoundPlugin, PluginSource } from "@loft/domain/PluginBuild";
import type { ProjectId } from "@loft/domain/Project";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import type { SessionNeeded } from "@loft/domain/Secret";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { CredentialUser, PluginPrompt, PluginSealed } from "@loft/plugin/server/Keychain";
import type { HostsBelow } from "@loft/plugin/server/Hosts";
import type { AnsweredRequests } from "@loft/plugin/server/Requests";
import type { PluginMentions } from "@loft/plugin/server/Mentions";
import type { PluginTool } from "@loft/plugin/server/PluginTool";
import type { CallingProgram } from "@loft/plugin/server/Programs";
import type { SetupFailed } from "@loft/plugin/server/Setup";
import type { PluginContext } from "@loft/plugin/server/Told";
import type { SomeTools } from "@loft/plugin/server/Tools";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { ServedPlugin } from "../rpc/serveRpcs.ts";
import type { Hooks } from "./hooks.ts";

/** The tools of one plugin, or a part of them. */
export interface PluginOffer extends SomeTools {
  readonly set: string;
  readonly areNamedPlainly: boolean;
  readonly plugin: PluginId;
  /** The plugin's, for people. */
  readonly name: string;
}

/** As agents call one of its tools. */
export const calledAs = (
  { set, areNamedPlainly }: Pick<PluginOffer, "set" | "areNamedPlainly">,
  { name, knownAs }: Pick<PluginTool, "name" | "knownAs">,
): string => knownAs ?? `${set}${areNamedPlainly ? "_" : "__"}${name}`;

export interface SealedByPlugin extends PluginSealed {
  readonly plugin: PluginId;
}

export type ContextOfPlugin = PluginContext & {
  readonly plugin: PluginId;
  readonly name: string;
};

export interface PluginCredentialUser extends CredentialUser {
  readonly plugin: PluginId;
}

/** The server's halves of plugins, and what they add to it. */
/** The half of a plugin in the app. */
export interface PluginHalf {
  readonly id: PluginId;
  /** The files without which it cannot begin, the one to load first. */
  readonly first: ReadonlyArray<string>;
}

export class Plugins extends Context.Service<
  Plugins,
  {
    /** All that are installed: now, and whenever something changes about them. */
    readonly infos: Stream.Stream<ReadonlyArray<PluginInfo>>;
    /** One that came along with Loft is added as it is turned on. */
    readonly turn: (id: PluginId, isOn: boolean) => Effect.Effect<void, NotFound>;
    /** Looks at the file of a plugin. Nothing of it is run, and nothing is added. */
    readonly open: (file: Uint8Array) => Effect.Effect<FoundPlugin, Rejected>;
    /** Gets the file from where it is, and looks at it. */
    readonly find: (source: PluginSource) => Effect.Effect<FoundPlugin, NotFound | Rejected>;
    /**
     * Runs a build that was looked at, in the place of the version that is there. That one comes back if the new one does
     * not start. It can do all that Loft can. One that is not signed, or with a key that is new here, takes a person,
     * who trusts the key by saying whose it is.
     */
    readonly take: (
      build: string,
      by: {
        readonly publisher?: string | undefined;
        readonly isPerson: boolean;
        /** Set where they said yes to it without trusting whoever has signed it: nothing newer comes by itself then. */
        readonly isUntrusted?: boolean;
      },
    ) => Effect.Effect<void, NotFound | Rejected | SessionNeeded>;
    /** Trusts a key no more. */
    readonly distrust: (fingerprint: string) => Effect.Effect<void>;
    readonly updateItself: (id: PluginId, isOn: boolean) => Effect.Effect<void, NotFound>;
    /** Whether one stays in the place of Loft's own also when that is newer. */
    readonly keep: (id: PluginId, isOn: boolean) => Effect.Effect<void, NotFound>;
    /** Takes away one that was added. Its data stays. */
    readonly remove: (id: PluginId) => Effect.Effect<void, NotFound>;
    /** The halves in the app of those that run and did not come with it. */
    readonly halves: Effect.Effect<ReadonlyArray<PluginHalf>>;
    /** A file of such a half, by its name; nothing if there is no such. */
    readonly partOf: (name: string) => Effect.Effect<Uint8Array | undefined>;
    /** One sheet with the classes of the app and of the halves that begin with these files. */
    readonly stylesOf: (first: ReadonlyArray<string>) => Effect.Effect<string>;
    /** What others wrote in those that did not come with it. */
    readonly notices: Effect.Effect<ReadonlyArray<Noted>>;
    /** What it has kept, whether it runs or not. */
    readonly data: (id: PluginId) => Effect.Effect<PluginData, NotFound>;
    /** Deletes that for good. It has to be turned off. */
    readonly erase: (id: PluginId) => Effect.Effect<void, NotFound | Rejected>;
    /** Plugins that agents of the project have, or that of one thread, by the settings of each and of all that it needs. */
    readonly usedIn: (projectId: ProjectId, threadId?: ThreadId) => Effect.Effect<ReadonlySet<PluginId>>;
    readonly isUsedIn: (id: PluginId, projectId: ProjectId, threadId?: ThreadId) => Effect.Effect<boolean>;
    /** Those that the agent of a thread can have, by the settings and the equipment that is there. */
    readonly offers: (thread: Pick<Thread, "id" | "projectId">) => Effect.Effect<ReadonlyArray<PluginOffer>>;
    /** What plugins tell agents of the project, in an order that stays the same. */
    readonly contexts: (id: ProjectId, threadId?: ThreadId) => Effect.Effect<ReadonlyArray<ContextOfPlugin>>;
    /** What reads such things of the plugin; nothing if it does not run, or knows none. */
    readonly mentioned: (id: PluginId, kind: string) => Effect.Effect<PluginMentions | undefined>;
    /** What of the plugins that run uses credentials. */
    readonly credentialUsers: Effect.Effect<ReadonlyArray<PluginCredentialUser>>;
    /** Where requests from outside come to plugins that run, and which addresses those have. */
    readonly hooks: Pick<Hooks, "answer" | "list">;
    /** What the plugins that run have sealed. */
    readonly sealed: Effect.Effect<ReadonlyArray<SealedByPlugin>>;
    /** What the plugins that run will ask agents. */
    readonly prompts: Effect.Effect<ReadonlyArray<PluginPrompt & { readonly plugin: PluginId }>>;
    /** What speaks with a program that calls by this name; nothing if none of the plugins that run has it. */
    readonly program: (name: string) => Effect.Effect<CallingProgram | undefined>;
    /** What answers requests for a host that is not Loft's own; nothing if no plugin that runs has it. */
    readonly ofHost: (host: string) => HostsBelow["answer"] | undefined;
    /** Where a file is that a program of a plugin needs, by the name that it is given out by. */
    readonly programFile: (name: string) => Effect.Effect<string | undefined, SetupFailed>;
    /** What answers the plugin's half in the app; nothing if it does not run, or has nothing to say. */
    readonly answering: (id: PluginId) => Effect.Effect<ServedPlugin | undefined>;
    /** What answers other requests of who is signed in; nothing if it does not run, or takes none. */
    readonly requested: (id: PluginId) => Effect.Effect<AnsweredRequests | undefined>;
  }
>()("@loft/server/plugins/Plugins") {}
