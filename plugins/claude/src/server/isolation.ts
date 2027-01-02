import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { familyOf, ModelId, roomOf } from "@loft/domain/Model";
import type { SessionSettings } from "@loft/engine/Engine";
import { LONGEST_FOR_PROGRAM } from "@loft/plugin/server/toolsInTime";

import type { Reached } from "./Place.ts";
import type { ClaudeOptions } from "./options.ts";

// What the program is given, which is all that it can know. It is a whole agent of its own, with tools, files that it
// reads and things that it sends, and Loft wants none of that: only the loop between the model and Loft's tools.

/** Nothing goes anywhere but to the model's provider. */
export const QUIET = {
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  CLAUDE_CODE_DISABLE_FEATURE_FLAGS: "1",
  DISABLE_AUTOUPDATER: "1",
  DISABLE_ERROR_REPORTING: "1",
  DISABLE_TELEMETRY: "1",
  DISABLE_UPDATES: "1",
};

/** Nothing is told to the model but the prompt, and what the program says of itself, which is not to be hidden. */
const PLAIN = {
  CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: "1",
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
  CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: "1",
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_CRON: "1",
  CLAUDE_CODE_DISABLE_WORKFLOWS: "1",
  ENABLE_TOOL_SEARCH: "false",
};

/** A call may take as long as a person needs to allow it. */
const TOOLS = {
  // In tokens, and only for answers with an image: their text is cut at 25,000 otherwise, whatever a tool says of
  // itself. Loft has cut every answer already, to fewer characters than this.
  MAX_MCP_OUTPUT_TOKENS: "1000000",
  CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: "0",
  MCP_TIMEOUT: String(LONGEST_FOR_PROGRAM),
};

/**
 * Where the program works. It tells the model its folder, and whether that is in a git repository, and has no switch for
 * that. This one names no place, and no repository is around it.
 */
export const NOWHERE = "/";
/** It also tells the platform and the shell of its machine, and Loft's tools work somewhere else. */
const ELSEWHERE =
  'What "# Environment" says of a folder, a platform and a shell is not about the places where your tools work.';
/** What is not so in Loft, of what Claude Code's prompt says. */
const IN_LOFT = `The above is the prompt of Claude Code, and you work in Loft. ${ELSEWHERE} There is no terminal, and there are no slash commands, hooks or settings of Claude Code here. You may be told later that you have no tools for commands or files: that is about Claude Code's own, and you have all those that you are given here. Where the above and the following differ, the following counts.`;

/** The longest that a timer can wait, which is 24 days. After that the call has failed. */
const LONGEST_CALL = 2_147_483_647;

/** Summing up begins so many tokens before the window is full. */
const ROOM_FOR_SUMMARY = 33_000;
/** The program takes no smaller one. */
const SMALLEST_WINDOW = 100_000;

/** How much further a conversation may grow while a copy of it is summed up, in tokens: as with Pi. */
const BESIDE = 32_768;
const besideOf = (compactAt: number) => Math.min(BESIDE, Math.floor(compactAt / 8));

/**
 * What the program takes for the window. By itself it sums up only once a summary that was begun beside the conversation
 * did not come in time, and then the agent waits for it.
 */
const windowOf = ({ model, compactAt }: SessionSettings, isBeside: boolean): number | undefined => {
  const wanted = [
    roomOf(model),
    compactAt === null
      ? null
      : Math.max(compactAt + (isBeside ? besideOf(compactAt) : 0) + ROOM_FOR_SUMMARY, SMALLEST_WINDOW),
  ].filter((one) => one !== null);
  return wanted.length === 0 ? undefined : Math.min(...wanted);
};

/** With what a program begins. */
export type Begins =
  | { readonly _tag: "New" }
  /** With all that the session has, or as it was at a line. */
  | { readonly _tag: "Resume"; readonly at?: string }
  /** With what another session had at a line. That one stays as it is. */
  | { readonly _tag: "Fork"; readonly native: string; readonly at: string };

export interface Launch {
  readonly native: string;
  readonly begins: Begins;
  /** It goes on with what it has, without a message. */
  readonly goesOn: boolean;
  readonly settings: SessionSettings;
  readonly own: ClaudeOptions;
}

/** The variables that it has wherever it runs. `app` is who runs it, by name and version, as the provider is told. */
export const environmentOf = ({ settings, goesOn }: Launch, app: string): Readonly<Record<string, string>> => ({
  ...QUIET,
  ...PLAIN,
  ...TOOLS,
  CLAUDE_AGENT_SDK_CLIENT_APP: app,
  // Without it the API holds back an argument until it is whole, and what the agent says with a call is one.
  // Others that speak its protocol may not know the word for it.
  ...(familyOf(ModelId.make(settings.model.id)) === "Claude"
    ? { CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: "1" }
    : {}),
  ...(settings.model.longestAnswer === null
    ? {}
    : { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(settings.model.longestAnswer) }),
  ...(goesOn ? { CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "1" } : {}),
});

type Efforts = NonNullable<Options["effort"]>;
const EFFORTS: Readonly<Record<NonNullable<SessionSettings["effort"]>, Efforts>> = {
  off: "low",
  minimal: "low",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "max",
};

/** In minutes. */
const HOUR = 60;
/** For how long Anthropic keeps what its models read, as it is asked. Others that speak its protocol have no word for it. */
export const lifetimesOf = ({ id }: { readonly id: string }): ReadonlyArray<number> =>
  familyOf(ModelId.make(id)) === "Claude" ? [5, HOUR] : [];

export const SERVER = "loft";
const PREFIX = `mcp__${SERVER}__`;
export const isOwn = (name: string): boolean => name.startsWith(PREFIX);
/**
 * Loft's name for a tool that the model calls. The program puts a prefix before the names of all tools that are not its
 * own. It could leave that out, but a subscription does not cover requests with such names.
 */
export const ownName = (name: string): string => (isOwn(name) ? name.slice(PREFIX.length) : name);

const beginningOf = ({
  native,
  begins,
}: Launch): Pick<Options, "forkSession" | "resume" | "resumeSessionAt" | "sessionId"> => {
  switch (begins._tag) {
    case "New":
      return { sessionId: native };
    case "Resume":
      return { resume: native, ...(begins.at === undefined ? {} : { resumeSessionAt: begins.at }) };
    case "Fork":
      return { resume: begins.native, resumeSessionAt: begins.at, forkSession: true, sessionId: native };
  }
};

/** Claude Code deletes conversations that nobody has touched for a month. These go when Loft forgets them. */
const KEPT_DAYS = 36_500;

/** All that is set of a session, but for where its program runs, and what ties it to Loft: its store and its tools. */
export const optionsOf = (launch: Launch, { modelId, account }: Pick<Reached, "account" | "modelId">): Options => {
  const { settings, own } = launch;
  const window = windowOf(settings, account === undefined);
  const isThinking = settings.effort !== "off";
  return {
    ...beginningOf(launch),
    model: modelId,
    ...(own.fallbackModel === undefined ? {} : { fallbackModel: own.fallbackModel }),
    ...(settings.effort === null ? {} : { effort: EFFORTS[settings.effort] }),
    thinking: isThinking ? { type: "adaptive", display: "summarized" } : { type: "disabled" },
    ...(settings.maxSteps === null ? {} : { maxTurns: settings.maxSteps }),
    ...(own.mostDollars === undefined ? {} : { maxBudgetUsd: own.mostDollars }),
    // Each program gets the prompt as it is now, and not as it was when the session began.
    systemPrompt:
      own.prompt === "claudeCode"
        ? {
            type: "preset",
            preset: "claude_code",
            append: `${IN_LOFT}\n\n${settings.instructions}`,
            snapshot: false,
          }
        : {
            type: "custom",
            prompt: account === undefined ? settings.instructions : `${settings.instructions}\n\n${ELSEWHERE}`,
            snapshot: false,
          },
    tools: [],
    skills: [],
    settingSources: [],
    strictMcpConfig: true,
    // Loft's rules decide about calls, and nobody is asked here.
    permissionMode: "dontAsk",
    allowedTools: [`mcp__${SERVER}`],
    includePartialMessages: true,
    settings: {
      crossSessionInbound: "refuse",
      fastMode: settings.speed === "fast",
      // It would make its summary beside the conversation, but does so only in a terminal, for a subscription, and with
      // flags that it fetches, which is forbidden here. What it does of that in another version nobody has tried.
      precomputeCompactionEnabled: false,
      // Nor does it sum up by itself while the agent rests.
      idleCompaction: false,
      // Of what it asks beside the conversation it keeps nothing longer than it does by itself.
      ...(settings.cache === undefined ? {} : { promptCacheTtl: settings.cache < HOUR ? "5m" : "1h" }),
      ...(window === undefined ? {} : { autoCompactWindow: window }),
      ...(account === undefined ? {} : { cleanupPeriodDays: KEPT_DAYS }),
    },
    settingsDelivery: "initialize",
    // It says then when it takes a message, and by which name.
    extraArgs: { "replay-user-messages": null },
  };
};

export const TIME_FOR_CALLS = LONGEST_CALL;
