import { askedAnew } from "@loft/database/Moment";
import type { ActionKind } from "@loft/domain/Access";
import { Category } from "@loft/domain/Category";
import type { Change } from "@loft/domain/Change";
import type { Citation } from "@loft/domain/Citation";
import { CredentialRef } from "@loft/domain/Credential";
import { ENV, refOf } from "@loft/domain/Equipment";
import { canBeRemembered, isVague, keyTarget, placeOf } from "@loft/domain/KeyUse";
import type { KeyUse } from "@loft/domain/KeyUse";
import { basicsOn, levelNamed, sayingOf } from "@loft/domain/Level";
import {
  addedUp,
  addedUpFor,
  askingForSandboxes,
  chainOf,
  credentialChain,
  isHard,
  isMeantFor,
  keyChain,
  stepsOf,
  strictest,
} from "@loft/domain/Permission";
import type { Chain, Said, Saying, Thing } from "@loft/domain/Permission";
import { heardIn } from "@loft/domain/Policy";
import { answererOf } from "@loft/domain/Request";
import type { Answer, Ask, Repeated, Risk } from "@loft/domain/Request";
import { levelIn, unansweredIn } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import { asSaid, saidWhereSetUp } from "@loft/domain/ToolWords";
import { inLine } from "@loft/domain/setOff";
import { refused } from "@loft/engine/Tool";
import type { ToolFailure } from "@loft/engine/Tool";
import type { Approval } from "@loft/plugin/server/Approvers";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { GivenCredentials } from "../credentials/GivenCredentials.ts";
import { KeyLeaves } from "../credentials/KeyLeaves.ts";
import type { KeyLeave } from "../credentials/KeyLeaves.ts";
import type { MarkedPlace } from "../history/MarkStore.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import { Access } from "./Access.ts";
import type { AccessCall, Evaluated, Intended, KeyWanted, Leave, StartingIn, Subject } from "./Access.ts";
import { Approving } from "./Approving.ts";
import { Requests } from "./Requests.ts";
import type { Before } from "./Requests.ts";
import { SaidByHand } from "./SaidByHand.ts";
import { escalationOf, fingerprintOf } from "./escalation.ts";
import { CallMark } from "./callMark.ts";
import { makeLateLeaves } from "./lateLeaves.ts";
import { withoutForwardedOutput } from "./outputs.ts";
import { Patience } from "./patience.ts";
import { makeRecent } from "./recent.ts";
import { stillOpen, wentOn } from "./unanswered.ts";

const UNASKED: Leave = {};
const IN_SANDBOX: Leave = { inSandbox: true };
const ALLOWED: KeyLeave = { isAllowed: true };

/** After so long a host may have hung up, which `ssh` learns only once it has its answer. Then the agent tries again. */
const HANGS_UP = Duration.seconds(30);
/** How long that next try needs no other leave. */
const LATE_LASTS = Duration.minutes(10);
const LONGEST_REASON = 200;
const LOOK = " Look around with `look` and `read`.";

/** Who sees a secret has it for good, so that stays a question each time, unless the person makes such a rule themselves. */
const NEVER_OFFERED: ReadonlySet<ActionKind> = new Set(["credential.reveal", "credential.add"]);
const DECIDES: ReadonlySet<Change> = new Set([
  "agents",
  "threads",
  "requests",
  "settings",
  "presets",
  "zones",
  "policies",
  "projects",
]);

type ApprovalAsk = Extract<Ask, { readonly _tag: "Approval" }>;
type InstallAsk = Extract<Ask, { readonly _tag: "Install" }>;
type ApprovedAnswer = Extract<Answer, { readonly _tag: "Approved" }>;
type Because = NonNullable<NonNullable<ApprovalAsk["asked"]>["because"]>[number];
type ApproverMeta = Omit<NonNullable<Answer["approver"]>, "reason">;

interface Known extends Said {
  readonly chain: Chain;
  readonly because?: ReadonlyArray<Because>;
  /** Whether a level has it asked that is none of somebody outside: the person has chosen to be asked then. */
  readonly isOfPersonsLevel: boolean;
}

const evaluatedOf = (said: Pick<Said, "word" | "by"> | undefined, what: string): Evaluated => ({
  word: said?.word ?? "ask",
  refusal: said?.word === "never" ? refusal(said, what) : undefined,
});

const refusal = ({ by }: Pick<Said, "by">, what: string) =>
  `${by.kind === "level" ? `The level here (${by.name}) does` : "The person's settings do"} not allow this (${what}). Do not try again or another way around it: go on without it, or say in your answer what you could not do.${by.kind === "level" && what.startsWith("command.run") ? LOOK : ""}`;

const asks = ({ word }: Pick<Said, "word">): boolean => word === "ask" || word === "always";
const isLeft = ({ word, by }: Known): boolean => word === "ask" && by.kind !== "level";
const isForPerson = ({ isForPerson: isTheirs = false, letter, installs }: Intended): boolean =>
  isTheirs || letter !== undefined || installs !== undefined;

const categoryIn = (known: ReadonlyArray<Known>) =>
  Category.literals.findLast((one) =>
    known.some(({ chain }) => chain.some((thing) => thing._tag === "Tools" && thing.category === one)),
  );

const stepsIn = (known: ReadonlyArray<Known>): ReadonlyArray<ReadonlyArray<Thing>> => {
  const [first, ...more] = known;
  return first === undefined || known.some(({ word }) => word === "always")
    ? []
    : more.length === 0
      ? stepsOf(first.chain, first.thing).map((thing) => [thing])
      : Arr.dedupe([known.map(({ chain: [itself] }) => itself), known.map(({ thing }) => thing)].map(Arr.dedupe));
};

const askedBy = (known: ReadonlyArray<Known>) => ({
  by: Arr.dedupe(known.map(({ by }) => by)),
  lines: Arr.dedupe(known.map(({ thing }) => thing)),
  steps: stepsIn(known),
  ...(known.some(({ word }) => word === "always") ? {} : { chains: known.map(({ chain }) => chain) }),
  ...(known.every(({ because }) => because !== undefined)
    ? { because: Arr.dedupe(known.flatMap(({ because = [] }) => because)) }
    : {}),
});

/** For longer it can be allowed only by what names it: anything wider would not count. */
const ofPerson = (asked: ReturnType<typeof askedBy>) => ({
  ...asked,
  steps: asked.steps.filter((step) => step.every(({ _tag }) => _tag === "Tool")),
});

const repeatedIn = (intended: Intended, asking: ReadonlyArray<Known>): ReadonlyArray<Repeated> => {
  const { kind, target, called, mayBeUsual = false, signUp } = intended;
  return isForPerson(intended) || signUp !== undefined || NEVER_OFFERED.has(kind)
    ? []
    : asking
        .filter(
          (known) =>
            isLeft(known) &&
            known.chain.length > 1 &&
            (mayBeUsual || !known.chain.some((thing) => thing._tag === "Tools" && thing.category === "dangerous")),
        )
        .map(({ chain }) => Object.assign({ kind, target, chain }, called === undefined ? {} : { called }));
};

/** Nobody knows who gets the signature of some uses: then only that very use can be allowed, if even that can be told. */
const stepsOfKey = (known: Known, use: KeyUse) =>
  isVague(use) ? (canBeRemembered(use) ? [[known.chain[0]]] : []) : stepsIn([known]);

const withHardLines = ({ by, lines }: Saying): Saying => ({ by, lines: lines.filter(({ word }) => isHard(word)) });

const toBefore = (approval: Approval, meta: ApproverMeta): Effect.Success<Before> => {
  const reason = Excerpt.start(Excerpt.line(approval.reason ?? ""), LONGEST_REASON);
  return approval._tag === "Ask"
    ? { _tag: "Unsure", risk: approval.risk ?? "great", ...(reason === "" ? {} : { unsure: reason }) }
    : {
        _tag: "Answered",
        answer: { _tag: approval._tag === "Allow" ? "Approved" : "Declined", approver: { ...meta, reason } },
      };
};

const declined = (answer: Exclude<Answer, ApprovedAnswer>, what: string): string => {
  const said = `${answererOf(answer)} declined this (${what})`;
  if (answer._tag === "Declined" && answer.note !== undefined) {
    return `${said} and says what to do now:\n\n${answer.note}`;
  }
  // It speaks to the person, so an agent must not take "you" for itself.
  const why = answer.approver === undefined ? "" : ` It told the person why: ${inLine(answer.approver.reason)}.`;
  return `${said}.${why} Do not try again or another way around it: go on without it, or ask in your answer what to do instead.`;
};

export const makeAccess = Effect.fn("makeAccess")(function* () {
  const catalog = yield* Catalog;
  const ceilings = yield* Ceilings;
  const given = yield* GivenCredentials;
  const byHand = yield* SaidByHand;
  const approving = yield* Approving;
  const requests = yield* Requests;
  const threads = yield* Threads;
  const projects = yield* Projects;
  const leaves = yield* KeyLeaves;
  const uses = yield* CredentialUses;
  const late = yield* makeLateLeaves(LATE_LASTS);
  const usualPatience = yield* Patience;
  /** What may be done for as long as a call goes on. In the memory of the process: after a restart it is asked again. */
  const lasting = makeRecent();
  const { topics } = yield* Changes;

  const askWhile = <A>(asking: Effect.Effect<A>, isSame: Effect.Effect<boolean, ToolFailure>) =>
    Effect.raceFirst(
      asking,
      topics.pipe(
        Stream.filter((news) => news.some((one) => DECIDES.has(typeof one === "string" ? one : one.topic))),
        Stream.mapEffect(() => Effect.orElseSucceed(isSame, () => false)),
        Stream.filter((is) => !is),
        Stream.runHead,
        Effect.andThen(Effect.undefined),
      ),
    );

  const patienceIn = (threadId: ThreadId) => (risk: Risk) =>
    Effect.gen(function* () {
      const settings = yield* projects.settingsOf(yield* threads.meta(threadId));
      return unansweredIn(settings) === "wait" ? undefined : usualPatience[risk];
    }).pipe(Effect.orDie);

  const approverBefore = (
    call: AccessCall,
    known: ReadonlyArray<Known>,
    { action, about, doubt }: Pick<ApprovalAsk, "action" | "about" | "doubt">,
    forwards: ReadonlyArray<Citation> = [],
    others?: ReadonlyArray<Pick<Intended, "kind" | "target" | "mayBeForOthers">>,
  ): Before | undefined => {
    const blocked =
      others === undefined
        ? known.some(({ word, by }) => word !== "ask" || by.kind === "level")
        : known.some(({ word, isOfPersonsLevel }) => word !== "ask" || isOfPersonsLevel) ||
          others.some(({ kind }) => kind === "thread.escalate");
    if (blocked) {
      return undefined;
    }

    return Effect.gen(function* () {
      const { projectId } = yield* Effect.orDie(threads.meta(call.threadId));
      const base = { threadId: call.threadId, projectId, action, category: categoryIn(known), about, doubt };
      if (others !== undefined) {
        const d = yield* approving.decideForOthers({ ...base, callId: call.callId, parts: others });
        if (d === undefined) {
          yield* Effect.logInfo("The approver is not asked: somebody else has a hand in this turn", {
            threadId: call.threadId,
            kind: action.kind,
            target: action.target,
          });
          return undefined;
        }
        const approval: Approval =
          d.approval._tag === "Allow" && d.asked === undefined
            ? { _tag: "Ask", reason: d.approval.reason }
            : d.approval;
        return toBefore(approval, { name: d.name, ...(d.asked ? { asked: d.asked } : {}) });
      }
      const d = yield* approving.decide({ ...base, forwards });
      return d === undefined
        ? undefined
        : toBefore(d.approval, {
            name: d.name,
            ...(d.by ? { by: d.by } : {}),
            ...(d.standing ? { standing: d.standing } : {}),
          });
    });
  };

  const placesOf = Effect.fnUntraced(function* (id: ThreadId, start?: StartingIn) {
    const projectIds = new Set((yield* threads.workFrom(id)).map(({ projectId }) => projectId));
    if (start !== undefined) {
      projectIds.add(start.projectId);
    }
    return yield* Effect.forEach(projectIds, (projectId) =>
      Effect.gen(function* () {
        const { own, parents } = yield* projects.equipped(projectId);
        return {
          projectIds: [...parents, own].map((one) => one.id),
          zoneId: own.zoneId,
          sayings: yield* projects.saidIn(projectId),
        };
      }),
    );
  }, Effect.orDie);

  const listen = Effect.fnUntraced(function* (
    call: MarkedPlace,
    {
      recipient = false,
      start,
      isForOthers: isSaid,
    }: { readonly recipient?: boolean; readonly start?: StartingIn; readonly isForOthers?: boolean } = {},
  ) {
    const places = yield* placesOf(call.threadId, start);
    const toolWords = yield* catalog.toolWords;
    const held = yield* ceilings.levels(call, start?.projectId);
    // Incoming work can outlive every temporary restriction of the recipient, but not its agents.
    const [itsOwn, ...others] = held;
    let levels: typeof held = recipient ? [itsOwn, ...others.filter(({ ofAgent }) => ofAgent !== undefined)] : held;
    if (start !== undefined) {
      const { settings } = yield* Effect.orDie(projects.equipped(start.projectId));
      const level = settings.level?.source.enforced ? levelIn(settings) : (start.level ?? levelIn(settings));
      levels = [levelNamed(yield* catalog.levels, level), ...held];
    }
    const isPersonsAlone = recipient || (yield* ceilings.of(call)) === undefined;
    const isForOthers = isSaid ?? (yield* ceilings.isForOthers(call));
    const hand = yield* byHand.here(call, places);
    const turn = start === undefined ? hand.forTurn : [];

    const hear = (chain: Chain, usual: ReadonlyArray<Saying> = [], like?: Chain): Known => {
      const atLevel = (level: (typeof levels)[number], of: Chain, withUsual: ReadonlyArray<Saying>) => {
        // Colleague has no line that asks, as that would be nearer than a policy that allows them.
        const hasFreeSandboxes = isPersonsAlone && level.id !== "colleague";
        return addedUpFor(
          of,
          places.flatMap((place) => {
            const [basics = [], ...policies] = place.sayings;
            const usualHere = basics.map((one) => {
              const ofLevel = isForOthers ? one : basicsOn(level, one);
              return hasFreeSandboxes ? ofLevel : askingForSandboxes(ofLevel);
            });
            const kept = hand.keptAt(place);
            // What the person allowed was for the agent as they alone have it work. What never happens does so for nobody.
            const counts = isPersonsAlone ? kept : kept.map((one) => one.map(withHardLines));
            return (
              heardIn(of, [usualHere, ...policies], {
                usual: withUsual,
                nearer: [[sayingOf(level)], ...counts, turn],
              }) ?? []
            );
          }),
        );
      };

      const [itself] = chain;
      const each = levels.flatMap((level) => {
        const asLike = like === undefined ? undefined : atLevel(level, like, []);
        const likeUsual: ReadonlyArray<Saying> =
          asLike?.word === "allow"
            ? [{ by: { kind: "usual", name: "" }, lines: [{ thing: itself, word: "allow" }] }]
            : [];
        const found = atLevel(level, chain, [...usual, ...likeUsual]);
        const said =
          found !== undefined && asLike?.word === "always" && found.word === "ask" && found.by.kind === "basics"
            ? { ...found, word: "always" as const, by: asLike.by }
            : found;
        return said === undefined ? [] : [{ ...said, level }];
      });

      const said = strictest(each);
      const own = strictest(each.filter(({ level }) => level.ofThread === undefined));
      const because =
        said !== undefined && own !== undefined && asks(said) && !asks(own)
          ? each.flatMap((one) =>
              one.level.ofThread === undefined || !asks(one)
                ? []
                : [{ threadId: one.level.ofThread, level: one.level.name }],
            )
          : undefined;
      const isOfPersonsLevel = each.some(
        (one) =>
          asks(one) &&
          one.by.kind === "level" &&
          (one.level === levels[0] || one.level.ofThread !== undefined || one.level.ofAgent !== undefined),
      );
      return said === undefined
        ? { chain, word: "ask", by: { kind: "basics", name: "" }, thing: itself, isOfPersonsLevel }
        : { chain, word: said.word, by: said.by, thing: said.thing, isOfPersonsLevel, ...(because ? { because } : {}) };
    };

    const givenWord = Effect.fnUntraced(function* (known: Known, ref: string, use?: KeyUse) {
      const canGive =
        isPersonsAlone &&
        known.by.kind !== "level" &&
        (known.word === "ask" || (use !== undefined && known.word === "allow" && !isMeantFor(use, known)));
      const isGiven = canGive && (yield* given.here(call.threadId)).has(CredentialRef.make(ref));
      return known.word === "ask" && isGiven
        ? "allow"
        : use !== undefined && known.word === "allow" && !isGiven && !isMeantFor(use, known)
          ? "ask"
          : known.word;
    });

    const authority = Effect.gen(function* () {
      const policies = places.flatMap((place) => [...place.sayings.flat(), ...hand.keptAt(place).flat()]);
      const rules = [...policies, ...levels.map(sayingOf), ...turn];
      return {
        rules,
        levels,
        hear,
        given: isPersonsAlone ? yield* given.here(call.threadId) : new Set<string>(),
        places: places.map(({ projectIds, zoneId }) => ({ projectIds, zoneId })),
        isPersonsAlone,
      };
    });
    return { isPersonsAlone, toolWords, hear, givenWord, authority };
  });
  type Heard = Effect.Success<ReturnType<typeof listen>>;

  const decided = Effect.fnUntraced(function* (
    intended: Intended,
    { hear, isPersonsAlone, toolWords, givenWord }: Heard,
  ) {
    const { kind, target, of, place, isAnswer = false, isNeverInSandbox, installs, like } = intended;
    const usual = isAnswer ? "allow" : intended.usual;
    const isAlwaysAsked = intended.isAlwaysAsked === true || (installs !== undefined && !isPersonsAlone);
    const [itself, ...wider] = chainOf({ kind, target }, of === undefined ? undefined : asSaid(toolWords, of));
    const chain: Chain = [itself, ...(isAnswer ? wider.filter(({ _tag }) => _tag !== "Tools") : wider)];

    const heard = hear(
      chain,
      [
        ...(usual === undefined
          ? []
          : [{ by: { kind: "usual", name: "" }, lines: [{ thing: itself, word: usual }] } as const]),
        ...(of === undefined ? [] : saidWhereSetUp(toolWords, of)),
      ],
      like === undefined ? undefined : chainOf(like),
    );
    const own: Known =
      isNeverInSandbox === true && heard.word === "sandbox"
        ? { ...heard, word: "never" }
        : isAlwaysAsked && heard.word !== "never"
          ? { chain, word: "always", by: heard.by, thing: heard.thing, isOfPersonsLevel: heard.isOfPersonsLevel }
          : heard;
    const beside: ReadonlyArray<Known> = [
      ...(place?.isWholeComputer === true ? [hear([{ _tag: "Own", what: "computers" }])] : []),
      // What is said of an environment is for bringing it in. Where it says never, nothing is done there.
      ...(place === undefined ? [] : [hear([{ _tag: "Equipment", ref: refOf(ENV, target) }])]).filter(
        ({ word }) => word === "never",
      ),
      // Seeing one is more than using it: a soft word about that says nothing of this.
      ...(kind === "credential.reveal" ? [hear(credentialChain(CredentialRef.make(target)))] : []).filter(
        ({ word }) => word !== "allow" && word !== "ask",
      ),
    ];

    const said = strictest([own, ...beside]) ?? own;
    // Whoever has to do with it takes it for the person's word, so a leave has to be meant for this.
    const raw: Known =
      said.word === "allow" && isForPerson(intended) && said.thing._tag !== "Tool"
        ? { chain, word: "ask", by: { kind: "usual", name: "" }, thing: itself, isOfPersonsLevel: false }
        : said;
    const word = kind === "credential.use" ? yield* givenWord(raw, target) : raw.word;
    const known = word === raw.word ? raw : { ...raw, word };
    return { known, asking: !asks(known) ? [] : known === said ? [own, ...beside].filter(asks) : [known] };
  });

  const lookAt = Effect.fnUntraced(function* (call: AccessCall, actions: ReadonlyArray<Intended>) {
    const heard = yield* listen(call);
    return { isPersonsAlone: heard.isPersonsAlone, all: yield* Effect.forEach(actions, (one) => decided(one, heard)) };
  });

  const decideKey = Effect.fnUntraced(function* (
    call: AccessCall,
    { ref, use }: { readonly ref: CredentialRef; readonly use: KeyUse },
  ) {
    const { isPersonsAlone, hear, givenWord } = yield* listen(call);
    const known = hear(keyChain(ref, use));
    const { chain, by, thing, isOfPersonsLevel } = known;
    // A key asks by itself too, whatever the level.
    return { chain, by, thing, isOfPersonsLevel, word: yield* givenWord(known, ref, use), isPersonsAlone };
  }, askedAnew);

  /** Single evaluation-and-request loop shared by actions (`checkAll`) and key signatures (`checkKeyUse`). */
  const askLoop = Effect.fnUntraced(function* <State, A>(
    call: AccessCall,
    assess: Effect.Effect<State>,
    plan: (state: State) => Effect.Effect<
      | { readonly _tag: "Done"; readonly value: A }
      | { readonly _tag: "Refused"; readonly why: string }
      | {
          readonly _tag: "Ask";
          readonly key: string;
          readonly what: string;
          readonly ask: ApprovalAsk | InstallAsk;
          readonly before: Before | undefined;
          readonly mark?: string | undefined;
          readonly hasGoesBy?: boolean;
          readonly onApproved: (answer: ApprovedAnswer) => A;
        }
    >,
  ): Effect.fn.Return<
    { readonly _tag: "Done"; readonly value: A } | { readonly _tag: "Refused"; readonly why: string }
  > {
    for (;;) {
      const state = yield* assess;
      const step = yield* plan(state);
      if (step._tag !== "Ask") {
        return step;
      }

      const isSame = Effect.map(assess, (now) => Equal.equals(now, state));
      const { key, what, ask, before, mark, hasGoesBy = false } = step;
      let answer: Answer | undefined;

      if (mark === undefined || ask._tag !== "Approval") {
        answer = yield* askWhile(requests.ask({ ...call, key, ask }, before), isSame);
      } else {
        const again = yield* requests.again({ ...call, ask, mark });
        if (again?._tag === "Allowed") {
          answer = again.answer;
        } else if (again?._tag === "Open") {
          const looked =
            before === undefined
              ? ({ came: undefined } as const)
              : yield* askWhile(
                  Effect.map(before, (came) => ({ came })),
                  isSame,
                );
          if (looked === undefined) {
            continue;
          }
          if (looked.came?._tag !== "Answered") {
            return { _tag: "Refused", why: stillOpen(what, again.request, hasGoesBy) };
          }
          answer = (yield* requests.answerAgain(again.request.id, looked.came.answer, call.callId))
            ? looked.came.answer
            : undefined;
        } else {
          const isAnother = (yield* requests.openInWork(call.threadId)).some(
            (one) => one.isLeft && one.action.kind === ask.action.kind && one.action.target === ask.action.target,
          );
          const leaveAsk: ApprovalAsk =
            isAnother && ask.asked !== undefined ? { ...ask, asked: { ...ask.asked, isAnother } } : ask;
          const said = yield* askWhile(
            requests.askForLeave(
              { ...call, key, ask: leaveAsk, mark },
              { before, patience: patienceIn(call.threadId) },
            ),
            isSame,
          );
          if (said?._tag === "Left") {
            return { _tag: "Refused", why: wentOn(what, said.request) };
          }
          answer = said;
        }
      }

      if (answer === undefined) {
        continue;
      }
      return answer._tag === "Approved"
        ? { _tag: "Done", value: step.onApproved(answer) }
        : { _tag: "Refused", why: declined(answer, what) };
    }
  });

  const checkAll = Effect.fn("Access.checkAll")(function* (call: AccessCall, actions: ReadonlyArray<Intended>) {
    const outcome = yield* askLoop(
      call,
      lookAt(call, actions),
      Effect.fnUntraced(function* (seen) {
        const all = seen.all.flatMap((found, index) => {
          const intended = actions[index];
          if (intended === undefined) {
            return [];
          }
          const { during } = intended;
          const lasts = during !== undefined && seen.isPersonsAlone && found.known.word !== "always";
          const kept = lasts ? `${call.threadId} ${during.callId} ${intended.kind}` : undefined;
          return [
            {
              ...found,
              ...intended,
              about: lasts ? during.about : intended.about,
              kept,
              asking: kept !== undefined && lasting.has(kept) ? [] : found.asking,
            },
          ];
        });

        const denied = all.find(({ known }) => known.word === "never");
        if (denied !== undefined) {
          return { _tag: "Refused", why: refusal(denied.known, `${denied.kind} on ${denied.target}`) } as const;
        }
        const asked = all.filter(({ asking }) => asking.length > 0);
        const [first] = asked;
        if (first === undefined) {
          return {
            _tag: "Done",
            value: all.some(({ known }) => known.word === "sandbox") ? IN_SANDBOX : UNASKED,
          } as const;
        }

        const whole = asked.filter(({ isPartOf }) => isPartOf !== true);
        const named = whole.length === 0 ? asked : whole;
        const detail = Arr.dedupe(named.map((one) => one.detail)).join("\n\n");
        const toApprover = withoutForwardedOutput(detail, first.forwards);
        const action = {
          kind: first.kind,
          target: named.map(({ target }) => target).join(", "),
          ...(named.some(({ called }) => called !== undefined)
            ? { called: named.map(({ target, called = target }) => called).join(", ") }
            : {}),
          ...(named.every(({ does }) => does !== undefined)
            ? { does: named.flatMap(({ does }) => does ?? []).join(" and ") }
            : {}),
          ...(first.thread === undefined ? {} : { thread: first.thread }),
          detail,
          ...(toApprover === detail ? {} : { toApprover }),
        };
        const what = `${action.kind} on ${action.target}`;
        const abouts = named.flatMap(({ about }) => (about === undefined ? [] : [about]));
        const doubts = asked.flatMap(({ doubt }) => (doubt === undefined ? [] : [doubt]));
        const signUp = actions.find((one) => one.signUp !== undefined)?.signUp;
        const folders = asked.find((one) => one.folders !== undefined)?.folders;
        const letter = asked.find((one) => one.letter !== undefined)?.letter;
        const installs = asked.find((one) => one.installs !== undefined)?.installs;
        const pictures = asked.flatMap((one) => one.pictures ?? []);
        const isTheirs = asked.some(isForPerson);
        const asking = asked.flatMap((one) => one.asking);
        const repeated = seen.isPersonsAlone ? asked.flatMap((one) => repeatedIn(one, one.asking)) : [];
        const goesBy = yield* approving.goesBy(call.threadId);
        const by = {
          ...(isTheirs ? ofPerson(askedBy(asking)) : askedBy(asking)),
          ...(repeated.length === 0 ? {} : { repeated }),
          ...(goesBy.length === 0 ? {} : { goesBy }),
        };
        const scoped = actions.some(({ approvalScope }) => approvalScope !== undefined);
        const approval: ApprovalAsk = {
          ...(!scoped
            ? {}
            : {
                approvalScope: yield* fingerprintOf(
                  actions.map(({ kind, target, approvalScope, authority }) => [kind, target, approvalScope, authority]),
                ),
              }),
          _tag: "Approval",
          action,
          ...(abouts.length === 0 ? {} : { about: abouts.join("\n") }),
          ...(doubts.length === 0 ? {} : { doubt: doubts.join("\n") }),
          ...(signUp ? { signUp } : {}),
          ...(folders ? { folders } : {}),
          ...(letter ? { letter } : {}),
          ...(pictures.length === 0 ? {} : { pictures }),
          asked: by,
        };
        // What the person says or writes themselves is not hurried, nor how a new login is called.
        const isTheirWord = installs !== undefined || signUp !== undefined || isTheirs;
        const ofCall = isTheirWord ? undefined : yield* yield* CallMark;
        const runs = asked.flatMap(({ during }) => (during === undefined ? [] : [during.callId]));

        return {
          _tag: "Ask",
          key: `access:${action.kind}:${action.target}`,
          what,
          ask: installs === undefined ? approval : { _tag: "Install", of: installs, what: action.detail, asked: by },
          before: isTheirWord
            ? undefined
            : approverBefore(call, asking, approval, first.forwards, seen.isPersonsAlone ? undefined : asked),
          mark: ofCall === undefined ? undefined : [ofCall, ...runs].join(" "),
          hasGoesBy: goesBy.length > 0,
          onApproved: (answer) => {
            for (const { kept } of asked) {
              if (kept !== undefined) {
                lasting.add(kept);
              }
            }
            return {
              keptAs: answer.keptAs,
              folders: answer.folders ?? folders?.folders.map(({ path }) => path),
              letter: answer.letter,
            };
          },
        } as const;
      }),
    );

    return outcome._tag === "Refused" ? yield* refused(outcome.why) : outcome.value;
  }, askedAnew);

  const checkKeyUse = Effect.fn("Access.checkKeyUse")(function* (
    call: AccessCall,
    { command, isAgreed = false, ref, use, at }: KeyWanted,
  ) {
    const what = keyTarget(ref, use);
    const action = { kind: "credential.use", target: what, detail: command } as const;
    const place = `${call.threadId} ${what}`;

    const [waited, outcome] = yield* Effect.timed(
      askLoop(
        call,
        decideKey(call, { ref, use }),
        Effect.fnUntraced(function* (seen) {
          if (seen.word === "never") {
            return { _tag: "Refused", why: refusal(seen, what) } as const;
          }
          // Only a host hangs up meanwhile. What else asks waits here, so an answer is never too late for it.
          const mayBeLate = seen.isPersonsAlone && seen.word !== "always" && use._tag === "SignIn";
          if (
            seen.word === "allow" ||
            (isAgreed && seen.isPersonsAlone && seen.word === "ask") ||
            (mayBeLate && (yield* late.take(place)))
          ) {
            return { _tag: "Done", value: false } as const;
          }
          const ask: ApprovalAsk = {
            _tag: "Approval",
            action,
            key: { ref, use, at },
            asked: {
              ...askedBy([seen]),
              steps: stepsOfKey(seen, use),
              ...(seen.isPersonsAlone && isLeft(seen) && !isVague(use)
                ? { repeated: [{ kind: action.kind, target: what, chain: seen.chain }] }
                : {}),
            },
          };
          return {
            _tag: "Ask",
            key: `key:${what}`,
            what,
            ask,
            before: isVague(use) || !seen.isPersonsAlone ? undefined : approverBefore(call, [seen], ask),
            onApproved: () => mayBeLate,
          } as const;
        }),
      ),
    );

    if (outcome._tag === "Refused") {
      return { isAllowed: false, why: outcome.why } satisfies KeyLeave;
    }
    if (outcome.value && Duration.isGreaterThan(waited, HANGS_UP)) {
      yield* late.keep(place);
    }
    return yield* Effect.as(
      uses.record(ref, {
        ...(use._tag === "Filling" ? { by: "page", at: use.site } : { by: "command", at: `${at}, ${placeOf(use)}` }),
        threadId: call.threadId,
      }),
      ALLOWED,
    );
  });

  const evaluate = Effect.fn("Access.evaluate")(function* (
    call: AccessCall,
    subject: Subject,
  ): Effect.fn.Return<Evaluated> {
    switch (subject._tag) {
      case "Action": {
        const { all } = yield* lookAt(call, [subject.action]);
        return evaluatedOf(all[0]?.known, `${subject.action.kind} on ${subject.action.target}`);
      }
      case "Key":
        return evaluatedOf(yield* decideKey(call, subject), keyTarget(subject.ref, subject.use));
      case "KeyPolicy":
        return evaluatedOf(
          addedUp(
            (yield* placesOf(call.threadId)).flatMap(
              ({ sayings }) => heardIn(credentialChain(subject.ref), sayings) ?? [],
            ),
          ),
          `credential.use on ${subject.ref}`,
        );
    }
  }, askedAnew);

  yield* leaves.decideBy(({ threadId, callId, ...wanted }) => checkKeyUse({ threadId, callId }, wanted));

  const escalation: Access["Service"]["escalation"] = Effect.fn("Access.escalation")(function* (call, target) {
    const isForOthers = yield* ceilings.isForOthers(call);
    const sender = yield* (yield* listen(call, { isForOthers })).authority;
    // Whoever has a hand in the call has one in what it writes too.
    const recipient = yield* (
      "id" in target
        ? yield* listen({ threadId: target.id }, { recipient: target.queued !== true, isForOthers })
        : yield* listen(call, { start: target, isForOthers })
    ).authority;
    const scope = [sender, recipient].map(({ rules, levels, places, given: keys, isPersonsAlone }) => ({
      rules,
      levels,
      places,
      keys: [...keys].toSorted(),
      isPersonsAlone,
    }));
    return {
      lowering: escalationOf(sender, recipient),
      fingerprint: yield* fingerprintOf([call.threadId, "id" in target ? target.id : target.projectId, scope]),
    };
  }, askedAnew);

  const check = Effect.fnUntraced(function* (call: AccessCall, action: Intended) {
    return yield* checkAll(call, [action]);
  });

  return Access.of({ escalation, check, checkAll, evaluate, checkKeyUse });
});

export const AccessLive = Layer.effect(Access, makeAccess());
