import { CallId } from "./CallId.ts";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import { Action, ActionKind } from "./Access.ts";
import { Attachment } from "./Attachment.ts";
import { Longer } from "./ByHand.ts";
import { Along, Citation } from "./Citation.ts";
import { CredentialRef, StoreName } from "./Credential.ts";
import { CredentialAsk } from "./CredentialAsk.ts";
import { KeyAsk } from "./KeyUse.ts";
import { MayAskId } from "./MayAsk.ts";
import { MessageCredential } from "./MessageCredential.ts";
import { EnvironmentId } from "./EnvironmentId.ts";
import { FileAddress } from "./FilePlace.ts";
import { ProjectId } from "./Project.ts";
import { ThreadId } from "./Thread.ts";
import { Speaker, Thing } from "./Permission.ts";
import { PluginSigner } from "./PluginSigner.ts";
import { Holding } from "./Policy.ts";
import { Source } from "./Settings.ts";
import { SettingsChange } from "./SettingsChange.ts";
import { SettingsPageId } from "./SettingsPlace.ts";
import { BuildSource } from "./Update.ts";
import { inLine } from "./setOff.ts";
import { QuestionLayout } from "./Theme.ts";

export const RequestId = Schema.String.pipe(Schema.brand("RequestId"));
export type RequestId = typeof RequestId.Type;

/** Of a text its characters, of a number itself, and how many are chosen where several may be. */
const limits = { least: Schema.optionalKey(Schema.Finite), most: Schema.optionalKey(Schema.Finite) };

/** A field of a form. `readForm` makes them of a JSON Schema. */
export const FormField = Schema.Struct({
  name: Schema.NonEmptyString,
  label: Schema.String,
  description: Schema.optionalKey(Schema.String),
  required: Schema.Boolean,
  type: Schema.Union([
    Schema.TaggedStruct("Text", {
      format: Schema.optionalKey(Schema.Literals(["email", "uri", "date", "date-time"])),
      ...limits,
    }),
    Schema.TaggedStruct("Number", { integer: Schema.Boolean, ...limits }),
    Schema.TaggedStruct("Boolean", {}),
    Schema.TaggedStruct("Choice", {
      options: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
      several: Schema.Boolean,
      ...limits,
    }),
  ]),
  default: Schema.optionalKey(Schema.Json),
});
export type FormField = typeof FormField.Type;

/** One of the questions that an agent asks together. That something else can be said is not among the choices. */
export const Question = Schema.Struct({
  /** In a word or two, such as `Database`. */
  name: Schema.String,
  /** In Markdown: what is asked in the first paragraph, and after it what explains that. */
  question: Schema.String,
  /** Without any, it is answered in words. No two have the same label. */
  choices: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      /** What it means to choose it. */
      means: Schema.optionalKey(Schema.String),
      /** Set for the one that the agent would take. */
      isPreferred: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
  several: Schema.Boolean,
  /** What stands above it, as it was said. */
  along: Schema.optionalKey(Along),
});
export type Question = typeof Question.Type;

/** A place for passwords that is locked, and what opens it. */
export const UnlockAsk = Schema.Struct({
  place: StoreName,
  /** What people call it, and whose it is there: `Bitwarden`, `mira@harbour.example`. */
  title: Schema.String,
  account: Schema.String,
  /** What an agent needs of it. */
  wanted: CredentialRef,
  /** For how long it can be opened. */
  choices: Schema.Array(
    Schema.Struct({ id: Schema.String, title: Schema.String, hint: Schema.optionalKey(Schema.String) }),
  ),
  /** What was chosen the last time. */
  usual: Schema.String,
});
export type UnlockAsk = typeof UnlockAsk.Type;

/** An account that Loft makes at a site, with a password that nobody has seen. */
export const SignUpAsk = Schema.Struct({
  username: Schema.String,
  /** Of the password. */
  length: Schema.Int,
  /** Set where the site asks for a passkey, and for no password. */
  isPasskey: Schema.optionalKey(Schema.Literal(true)),
  /** The login that it becomes, unless the person says another. */
  keptAs: CredentialRef,
  /** The names that it can have, by where it is kept, if there are several places. */
  choices: Schema.optionalKey(Schema.Array(CredentialRef)),
});
export type SignUpAsk = typeof SignUpAsk.Type;

/** Where an agent wants to begin in an environment that it brings in. It can reach the rest of it all the same. */
export const FolderAsk = Schema.Struct({
  environmentId: EnvironmentId,
  /** That of the environment's user, where that is known. */
  home: Schema.optionalKey(Schema.String),
  /** The first one is where commands begin. */
  folders: Schema.Array(
    Schema.Struct({
      /** A full path, or as the agent said it where nobody could look. */
      path: Schema.NonEmptyString,
      /** Set where it is made if it is not there. */
      isMade: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
});
export type FolderAsk = typeof FolderAsk.Type;

/**
 * What an agent wants to send as the person, whose own word it is to whoever gets it. They see it as it will stand there,
 * and can write it anew. The text is the `detail` of the action.
 */
export const Letter = Schema.Struct({
  /** What people call the service: `Slack`. */
  service: Schema.String,
  /** Where it goes: `#tide-worker`. */
  to: Schema.String,
  /** What the place is in: a workspace. */
  within: Schema.String,
  /** What the person is called there. */
  as: Schema.String,
  /** The message that it answers, with who wrote that. It is somebody else's word. */
  answers: Schema.optionalKey(Schema.Struct({ by: Schema.String, text: Schema.String })),
});
export type Letter = typeof Letter.Type;
/** The longest that a person can make of one, in characters. */
export const LONGEST_LETTER = 12_000;

/** A picture that goes out with what is done. */
export const PictureSent = Schema.Struct({
  name: Schema.String,
  /** Stands for what is in it: another picture under the same name is not the one that the person has seen. */
  mark: Schema.String,
  /** Where the person can look at it; nothing where that is outside of the project's folders. */
  file: Schema.NullOr(Schema.Struct({ projectId: ProjectId, ...FileAddress.fields })),
});
export type PictureSent = typeof PictureSent.Type;

/** Answers. `from` is the MCP server that asks, so a person knows whom they tell. */
export const FormAsk = Schema.TaggedStruct("Form", {
  from: Schema.String,
  message: Schema.String,
  fields: Schema.Array(FormField),
});
/** To do something on a page, such as signing in. The server never sees what is entered there. */
export const VisitAsk = Schema.TaggedStruct("Visit", {
  from: Schema.String,
  message: Schema.String,
  url: Schema.String,
  /** Set where a person can do it right here. The version before leads them to the page. */
  unlock: Schema.optionalKey(UnlockAsk),
});

/** Who has something asked, and what a yes for longer can be about. */
/** Something that may be allowed for good once the person has allowed it again and again. */
export const Repeated = Schema.Struct({
  kind: ActionKind,
  target: Action.fields.target,
  called: Action.fields.called,
  /** From what is done itself, which is what is allowed then, to all that is like it. */
  chain: Schema.NonEmptyArray(Thing),
});
export type Repeated = typeof Repeated.Type;

/** How much would be lost if it was wrong, as an approver sees it: `small` can be undone, and matters little. */
export const Risk = Schema.Literals(["small", "great"]);
export type Risk = typeof Risk.Type;

const AskedBy = Schema.Struct({
  by: Schema.Array(Speaker),
  /** What the lines speak of that have it asked. */
  lines: Schema.Array(Thing),
  /**
   * What an answer for longer can be about, from what is done itself to all that is like it. None if it is asked
   * each time, whatever a person says.
   */
  steps: Schema.Array(Schema.Array(Thing)),
  /** Includes broader rules that count but are not offered. Absent on older requests. */
  chains: Schema.optionalKey(Schema.Array(Schema.NonEmptyArray(Thing))),
  /** Set where the thread itself may do it, and only the levels of these others have it asked, by their names. */
  because: Schema.optionalKey(Schema.Array(Schema.Struct({ threadId: Schema.NullOr(ThreadId), level: Schema.String }))),
  /** Why an approver left it to the person, in its words. */
  unsure: Schema.optionalKey(Schema.String),
  /** What that one said of it. `great` where nobody has. */
  risk: Schema.optionalKey(Risk),
  /** Set where the agents of this work had gone on without an answer to another one for the same kind of thing. */
  isAnother: Schema.optionalKey(Schema.Literal(true)),
  /** What was said that the agent's request goes by, as it named that: the words and whose they are, Loft says. */
  goesBy: Schema.optionalKey(Schema.Array(Citation)),
  /** Left out if there is nothing of the kind, or somebody else had a hand in the turn. */
  repeated: Schema.optionalKey(Schema.Array(Repeated)),
});

/** What an agent has made and puts into Loft. It gets all that Loft has. */
export const Installed = Schema.Union([
  /** In the place of the one that runs. */
  Schema.TaggedStruct("Build", {
    ...BuildSource.fields,
    /** Whether it is only the app: the server goes on. */
    isApp: Schema.Boolean,
    /** The version that it says it is, without what makes it another one; none for the app alone. */
    version: Schema.NullOr(Schema.String),
    /** Those that this database has not had, by their names. */
    migrations: Schema.Array(Schema.String),
  }),
  Schema.TaggedStruct("Plugin", {
    name: Schema.String,
    version: Schema.String,
    /** What it takes the place of: a version, or the name of the one that came with Loft. */
    before: Schema.NullOr(Schema.String),
    signer: Schema.NullOr(PluginSigner),
  }),
]);
export type Installed = typeof Installed.Type;

/**
 * Leave to put such a thing into Loft. Only the person gives it, signed in at the app, or a line that names the very
 * tool.
 */
export const InstallAsk = Schema.TaggedStruct("Install", {
  of: Installed,
  /** What is in it, in the agent's words. */
  what: Schema.String,
  asked: AskedBy,
});

/** A setting of Loft, and what an agent would have it say. */
export const SettingWanted = Schema.TaggedStruct("Setting", {
  page: SettingsPageId,
  row: Schema.String,
  title: Schema.String,
  /** What it does, as the settings say it. */
  description: Schema.optionalKey(Schema.String),
  /** What is written, and the same in words. */
  change: SettingsChange,
  value: Schema.String,
});
export type SettingWanted = typeof SettingWanted.Type;

/** A place that a change can be for, with how it was there as it was proposed. */
export const ChangePlace = Schema.Struct({
  at: Holding,
  name: Schema.String,
  /** What holds there, in words, and who says it: nobody where it is what is usual. */
  value: Schema.String,
  source: Schema.NullOr(Source),
  /** What the place says of it itself, as the change that leads back to that. */
  before: SettingsChange,
});
export type ChangePlace = typeof ChangePlace.Type;

/**
 * Something that an agent would have changed for longer than its thread. Only the person makes the change, signed in at the
 * app, whatever levels and policies say. They see what there is and what would be in its place, and choose where.
 */
export const ChangeAsk = Schema.TaggedStruct("Change", {
  of: Schema.Union([SettingWanted]),
  /** Why, in the agent's words. */
  why: Schema.String,
  /** The first one is where the agent would have it. */
  places: Schema.NonEmptyArray(ChangePlace),
});
export type ChangeAsk = typeof ChangeAsk.Type;

/** What an agent, or a server it uses, wants of the person. */
export const Ask = Schema.Union([
  /** Leave to do something. */
  Schema.TaggedStruct("Approval", {
    approvalScope: Schema.optionalKey(Schema.String),
    action: Action,
    /** What it is about, in a line, where the action does not name it: the title of a pull request. */
    about: Schema.optionalKey(Schema.String),
    /** What the person should know before they decide, in the words of Loft or of a plugin. */
    doubt: Schema.optionalKey(Schema.String),
    /** Set where it is about what an SSH key signs. */
    key: Schema.optionalKey(KeyAsk),
    /** Set where an account is made at a site. */
    signUp: Schema.optionalKey(SignUpAsk),
    /** Set where an environment is brought in for folders of it. `about` has them in words. */
    folders: Schema.optionalKey(FolderAsk),
    /** Set where something is sent as the person. */
    letter: Schema.optionalKey(Letter),
    pictures: Schema.optionalKey(Schema.Array(PictureSent)),
    asked: Schema.optionalKey(AskedBy),
  }),
  FormAsk,
  VisitAsk,
  /** A secret, of which the agent gets the name. Only Loft's own tool asks for one. */
  CredentialAsk,
  InstallAsk,
  ChangeAsk,
  /** Answers of an agent's own, which are given together. */
  Schema.TaggedStruct("Questions", {
    questions: Schema.Array(Question),
    /** As the agent wants it. Without it, the person's own choice counts. */
    layout: Schema.optionalKey(QuestionLayout),
    /** Whether the agent does nothing until it has the answer. */
    isAwaited: Schema.Boolean,
    /** What it does without one. */
    otherwise: Schema.optionalKey(Schema.String),
    /** When they are over without one, in milliseconds since the epoch. */
    until: Schema.optionalKey(Schema.Finite),
  }),
]);
export type Ask = typeof Ask.Type;
/** An agent's own, which alone may be over without an answer. */
export type QuestionsAsk = Extract<Ask, { readonly _tag: "Questions" }>;

/** What a person says to one question: what they chose, by its label, or something else in words of their own, or both. */
export const Said = Schema.Struct({
  chosen: Schema.Array(Schema.String),
  words: Schema.optionalKey(Schema.String),
});
export type Said = typeof Said.Type;

/** Where the person said what an approver went by: in a message, or in an answer to a call. */
export const WordsPlace = Schema.Struct({
  threadId: ThreadId,
  position: Schema.Int,
  callId: Schema.optionalKey(CallId),
});
export type WordsPlace = typeof WordsPlace.Type;

const through = {
  /** The name of the access that a program answered by in the person's place. Without one of both, the person did. */
  access: Schema.optionalKey(Schema.String),
  /**
   * Set where an approver answered before the person was asked. `reason` is for the person, as `you asked to merge #12`.
   * `by` leads to what they had said, and `standing` to the place whose instructions it went by.
   */
  approver: Schema.optionalKey(
    Schema.Struct({
      name: Schema.String,
      reason: Schema.String,
      by: Schema.optionalKey(WordsPlace),
      standing: Schema.optionalKey(Source),
      /** Set where somebody else had asked for it, as the person has said that they may: who, where, and by which word. */
      asked: Schema.optionalKey(
        Schema.Struct({ mayAskId: MayAskId, words: Schema.String, name: Schema.String, message: WordsPlace }),
      ),
    }),
  ),
};

export const Answer = Schema.Union([
  /** For this once, or for longer. */
  Schema.TaggedStruct("Approved", {
    ...through,
    longer: Schema.optionalKey(Longer),
    /** For a new login: one of the names that were offered. */
    keptAs: Schema.optionalKey(CredentialRef),
    /** Where the agent is to begin, one for each folder that it asked for: the same, or another one. */
    folders: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
    /** What is sent in the place of what the agent wrote. */
    letter: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_LETTER))),
  }),
  Schema.TaggedStruct("Filled", { ...through, values: Schema.Record(Schema.String, Schema.Json) }),
  Schema.TaggedStruct("Visited", through),
  /** The one that the thread was given. Its value goes another way, and never with an answer. */
  Schema.TaggedStruct("Given", { ...through, ref: CredentialRef }),
  /** To the questions, in their order. What goes with it is known only once the server has it for the project. */
  Schema.TaggedStruct("Said", {
    ...through,
    said: Schema.Array(Said),
    attachments: Schema.optionalKey(Schema.Array(Attachment)),
    credentials: Schema.optionalKey(Schema.Array(MessageCredential)),
  }),
  /** The agent is to decide it itself. */
  Schema.TaggedStruct("YouDecide", through),
  /** Written there just as it was shown. `isUndone` once the person has taken it back. */
  Schema.TaggedStruct("Changed", { ...through, at: Holding, isUndone: Schema.optionalKey(Schema.Literal(true)) }),
  /** Nothing was written, as it was not as it was shown any more. Only the server says so. */
  Schema.TaggedStruct("Outdated", { ...through, at: Holding }),
  /** With what the agent should do instead, if the person said it. For longer, it is never asked again. */
  Schema.TaggedStruct("Declined", {
    ...through,
    note: Schema.optionalKey(Schema.String),
    longer: Schema.optionalKey(Longer),
  }),
]);
export type Answer = typeof Answer.Type;

/** Who has answered, as an agent is told it, at the beginning of a sentence. */
export const answererOf = ({ access, approver }: Pick<Answer, "access" | "approver">): string =>
  approver !== undefined
    ? `${inLine(approver.name)}, which answers in the person's place,`
    : access === undefined
      ? "The person"
      : `The program ${inLine(access)}, and not the person,`;

/**
 * That questions are over without an answer: their agent took them back, their time was over, or what asked them was
 * stopped, as when a person is done with the thread.
 */
export const Withdrawn = Schema.TaggedStruct("Withdrawn", { by: Schema.Literals(["agent", "time", "stop"]) });
export type Withdrawn = typeof Withdrawn.Type;

/** How a request ended. The first that comes counts, for the person and for the agent. */
export const Ending = Schema.Union([...Answer.members, Withdrawn]);
export type Ending = typeof Ending.Type;

/** A question that an agent's call waits with. It stays through restarts, for as long as nobody answers. */
export const Request = Schema.Struct({
  id: RequestId,
  threadId: ThreadId,
  /** The call that waits. */
  callId: CallId,
  ask: Ask,
  /** None while it is open. */
  answer: Schema.NullOr(Ending),
  createdAt: Schema.Finite,
  /**
   * When its agent went on without an answer, in milliseconds since the epoch. It stays open, and what is said then counts:
   * a yes for one more try.
   */
  leftAt: Schema.optionalKey(Schema.Finite),
  /** When it will do so, for as long as it waits: left out where it waits for as long as it takes. Nothing is allowed then. */
  goesOnAt: Schema.optionalKey(Schema.Finite),
  /**
   * That time stands still while the person is there: `until` when at least, and for how many milliseconds by then in all.
   * `goesOnAt` has them in it.
   */
  held: Schema.optionalKey(Schema.Struct({ until: Schema.Finite, lasted: Schema.Finite })),
  /**
   * The accesses from outside whose word stands behind it, by name; left out if only the person's does. What they said
   * before does not count for it then, and what they say now counts only for this once.
   */
  programs: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type Request = typeof Request.Type;

/** Leave for something that a call does. */
export type LeaveAsk = Extract<Ask, { readonly _tag: "Approval" | "Install" }>;
export const isLeave = (ask: Ask): ask is LeaveAsk => ask._tag === "Approval" || ask._tag === "Install";
/** What somebody said of that: yes or no. */
export type LeaveAnswer = Extract<Ending, { readonly _tag: "Approved" | "Declined" }>;
export const isYesOrNo = (answer: Ending | null): answer is LeaveAnswer =>
  answer?._tag === "Approved" || answer?._tag === "Declined";

export const isByApprover = (answer: Ending | null): boolean => isYesOrNo(answer) && answer.approver !== undefined;

/** What an opened call says of leave that it had or not, in the order in which it says that: what it was for, and why. */
export function leaveTexts(ask: LeaveAsk, answer: LeaveAnswer): ReadonlyArray<string> {
  const about = ask._tag === "Approval" ? ask.about : undefined;
  const why = answer.approver?.reason ?? (answer._tag === "Declined" ? answer.note : undefined);
  return [about, why].flatMap((text) => (text === undefined || text === "" ? [] : [text]));
}

/** Whether an agent does nothing until a person has answered, so that they are to know at once. */
export const isAwaited = ({ ask }: Pick<Request, "ask">): boolean => ask._tag !== "Questions" || ask.isAwaited;

/** Whether its agent does nothing until then, now: it goes on without an answer to some. */
export const isWaitedFor = (request: Pick<Request, "ask" | "leftAt">): boolean =>
  isAwaited(request) && request.leftAt === undefined;

const URGENCY = Order.mapInput(Order.Number, (request: Pick<Request, "ask" | "leftAt">) =>
  isWaitedFor(request) ? 0 : isAwaited(request) ? 1 : 2,
);
/** What an agent waits for first, then what it went on without, and last what it had never waited for. */
export const byUrgency = <One extends Pick<Request, "ask" | "leftAt">>(
  requests: ReadonlyArray<One>,
): ReadonlyArray<One> => Arr.sort(requests, URGENCY);

export const LEFT = "The agent has continued without an answer. If you allow this, it can still do it, once.";
export const ANOTHER = "The agent asked for something similar before, and that has no answer yet.";

/** What the person is told of an open request that its agent did not wait for, or that comes after one. */
export const leftWords = ({ ask, answer, leftAt }: Pick<Request, "ask" | "answer" | "leftAt">): ReadonlyArray<string> =>
  answer !== null
    ? []
    : [...(isLeave(ask) && ask.asked?.isAnother === true ? [ANOTHER] : []), ...(leftAt === undefined ? [] : [LEFT])];

const decodeArguments = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));
/** An agent that makes a call again may give its arguments in another order. */
const isSameDetail = (one: string, other: string): boolean => {
  const [mine, theirs] = [decodeArguments(one), decodeArguments(other)];
  return one === other || (Option.isSome(mine) && Option.isSome(theirs) && Equal.equals(mine.value, theirs.value));
};
/** All that the person was shown of it but its detail. */
const shownOf = ({
  action: { detail: _detail, toApprover: _toApprover, ...action },
  asked: _asked,
  ...shown
}: Extract<Ask, { readonly _tag: "Approval" }>) => ({ ...shown, action });
/** Whether an agent wants to do the same again. */
export const isSameAction = (one: Action, other: Action): boolean =>
  one.kind === other.kind && one.target === other.target && isSameDetail(one.detail, other.detail);
/** Whether a yes to one is a yes to the other: all that is done is the same, and all that the person was shown of it. */
export const isSameLeave = (one: Ask, other: Ask): boolean =>
  one._tag === "Approval" &&
  other._tag === "Approval" &&
  Equal.equals(shownOf(one), shownOf(other)) &&
  isSameDetail(one.action.detail, other.action.detail);

const isDay = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  // A day that a month does not have may be taken for one of the next.
  Option.exists(DateTime.make(value), (at) => DateTime.formatIso(at).startsWith(value));

const FORMATS = {
  email: { fits: (value: string) => /^[^\s@]+@[^\s@]+$/.test(value), problem: "This isn't an email address" },
  uri: { fits: (value: string) => URL.canParse(value), problem: "Enter a full address, such as https://…" },
  date: { fits: isDay, problem: "Enter a date, such as 2026-01-31" },
  "date-time": {
    fits: (value: string) =>
      /^[^T]+T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
      isDay(value.slice(0, 10)) &&
      !Number.isNaN(Date.parse(value)),
    problem: "Enter a time, such as 2026-01-31T12:00:00Z",
  },
} as const;

const UNITS = { Text: " characters", Number: "", Choice: " choices" } as const;

/** The limits of a field in words. Who is not told of them can only guess why an answer is refused. */
export function limitOf(type: FormField["type"]): string | undefined {
  if (type._tag === "Boolean") {
    return undefined;
  }
  const { least, most } = type;
  const unit = UNITS[type._tag];
  if (least !== undefined && most !== undefined) {
    return `From ${least} to ${most}${unit}.`;
  }
  if (least !== undefined) {
    return `At least ${least}${unit}.`;
  }
  return most === undefined ? undefined : `At most ${most}${unit}.`;
}
const isWithin = (
  size: number,
  { least = -Infinity, most = Infinity }: { readonly least?: number; readonly most?: number },
): boolean => size >= least && size <= most;

/** Why a field cannot have the value; `undefined` is one that was left out. */
export function problemWithValue({ type, required }: FormField, value: Schema.Json | undefined): string | undefined {
  if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) {
    return required ? "This is required" : undefined;
  }
  switch (type._tag) {
    case "Text": {
      if (typeof value !== "string") {
        return "This isn't text";
      }
      const format = type.format === undefined ? undefined : FORMATS[type.format];
      if (format !== undefined && !format.fits(value)) {
        return format.problem;
      }
      // As JSON Schema counts them: a sign that takes two units is one.
      return isWithin(Array.from(value).length, type) ? undefined : limitOf(type);
    }
    case "Number":
      return typeof value !== "number"
        ? "Enter a number"
        : type.integer && !Number.isInteger(value)
          ? "Enter a whole number"
          : isWithin(value, type)
            ? undefined
            : limitOf(type);
    case "Boolean":
      return typeof value === "boolean" ? undefined : "Choose yes or no";
    case "Choice": {
      if (Array.isArray(value) !== type.several) {
        return type.several ? "This isn't a list" : "Choose only one";
      }
      const chosen = Array.isArray(value) ? value : [value];
      if (!chosen.every((one) => type.options.some((option) => option.value === one))) {
        return "This isn't one of the choices";
      }
      return isWithin(chosen.length, type) ? undefined : limitOf(type);
    }
  }
}

const ANSWERS: Readonly<Record<Ask["_tag"], ReadonlyArray<Answer["_tag"]>>> = {
  Approval: ["Approved"],
  Form: ["Filled"],
  Visit: ["Visited"],
  Credential: ["Given"],
  Install: ["Approved"],
  Change: ["Changed"],
  Questions: ["Said", "YouDecide"],
};

const problemWithForm = (
  { fields }: Extract<Ask, { readonly _tag: "Form" }>,
  { values }: Extract<Answer, { readonly _tag: "Filled" }>,
): string | undefined => {
  const stranger = Object.keys(values).find((name) => !fields.some((field) => field.name === name));
  if (stranger !== undefined) {
    return `Nobody asked for ${stranger}`;
  }
  for (const field of fields) {
    const problem = problemWithValue(field, Object.hasOwn(values, field.name) ? values[field.name] : undefined);
    if (problem !== undefined) {
      return `${field.label}: ${problem}`;
    }
  }
  return undefined;
};

/** Whether there is an answer to a question in it. */
export const saysSomething = ({ chosen, words = "" }: Said): boolean => chosen.length > 0 || words.trim() !== "";

/** What is asked may be answered by files alone, and then not every question has words. */
function problemWithSaid(
  { questions }: Extract<Ask, { readonly _tag: "Questions" }>,
  { said, attachments = [] }: Extract<Answer, { readonly _tag: "Said" }>,
): string | undefined {
  if (said.length !== questions.length) {
    return "These are not answers to all of the questions";
  }
  for (const [index, { name, choices, several }] of questions.entries()) {
    const one = said[index];
    if (one === undefined || (!saysSomething(one) && attachments.length === 0)) {
      return `${name}: This is required`;
    }
    if (one.chosen.some((label) => !choices.some((choice) => choice.label === label))) {
      return `${name}: This isn't one of the choices`;
    }
    if (!several && one.chosen.length > 1) {
      return `${name}: Choose only one`;
    }
  }
  return undefined;
}

export const placeWanted = ({ places }: Pick<ChangeAsk, "places">, at: Holding): ChangePlace | undefined =>
  places.find((one) => Equal.equals(one.at, at));

/** Why an answer does not fit what was asked. Anything can be declined. */
/** What somebody else has the agent do is allowed or not for the turn that they have a hand in, and for nothing after it. */
const canLast = (ask: Ask, programs: Request["programs"], { things, lasting }: Longer): boolean =>
  (ask._tag === "Approval" || ask._tag === "Install") &&
  (programs === undefined || lasting._tag === "Turn") &&
  ask.asked?.steps.some((step) => Equal.equals(step, things)) === true;

export function problemWithAnswer(ask: Ask, answer: Answer, programs?: Request["programs"]): string | undefined {
  const longer = answer._tag === "Approved" || answer._tag === "Declined" ? answer.longer : undefined;
  if (longer !== undefined && !canLast(ask, programs, longer)) {
    return "This can be answered only for this once";
  }
  if (answer._tag === "Declined") {
    return undefined;
  }
  if (!ANSWERS[ask._tag].includes(answer._tag)) {
    return "This is an answer to another kind of question";
  }
  if (answer._tag === "Approved" && answer.folders !== undefined) {
    const wanted = ask._tag === "Approval" ? ask.folders?.folders.length : undefined;
    return answer.folders.length === wanted ? undefined : "These are not the folders that were asked for";
  }
  if (answer._tag === "Approved" && answer.letter !== undefined) {
    return ask._tag !== "Approval" || ask.letter === undefined
      ? "Nothing is sent here"
      : answer.letter.trim() === ""
        ? "There is nothing in it"
        : undefined;
  }
  if (ask._tag === "Change" && answer._tag === "Changed") {
    return placeWanted(ask, answer.at) === undefined || answer.isUndone ? "It can't be changed there" : undefined;
  }
  return ask._tag === "Form" && answer._tag === "Filled"
    ? problemWithForm(ask, answer)
    : ask._tag === "Questions" && answer._tag === "Said"
      ? problemWithSaid(ask, answer)
      : undefined;
}
