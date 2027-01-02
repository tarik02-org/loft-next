import { authQuery, client, run, setSignedIn } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";
import type * as Domain from "@loft/domain/Auth";
import { useSteadyMutation } from "@loft/plugin/client/change";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { askPasskey } from "#/auth/entering.ts";
import { here } from "#/connection/place.ts";

import { forgetUnstarted } from "#/drafts/unstarted.ts";
import { forgetUnsent } from "#/message/unsent.ts";
import { forgetRecordings } from "#/speech/dictationsHere.ts";
import { forgetKeptViews } from "#/views/ownedViews.ts";

/** That it is the person who asks, for what a browser that is signed in may not have by that alone. */
export const provenByPasskey = (): Promise<Domain.Proof> =>
  run(Effect.map(askPasskey, (answer) => ({ _tag: "Passkey", answer })));
export const useSignOut = () =>
  useSteadyMutation<void, void, unknown>({
    mutationFn: () => run(client.auth.signOut()),
    onSuccess: () => {
      setSignedIn(false);
      forgetKeptViews();
      return run(
        Effect.all([
          forgetUnsent,
          forgetUnstarted,
          forgetRecordings,
          Effect.flatMap(here, ({ onSignedOut }) => onSignedOut),
        ]),
      );
    },
  });

export const useChangePassword = () =>
  useChange((payload: Domain.ChangePassword) => run(client.auth.changePassword({ payload })), {
    reads: [KEYS.sessions],
  });

/** The first one. */
export const useSetPassword = () =>
  useChange((payload: Domain.SetPassword) => run(client.auth.setPassword({ payload })), {
    reads: [authQuery.queryKey],
  });

export const useSessions = () => useQuery({ queryKey: KEYS.sessions, queryFn: () => run(client.auth.sessions()) });
export const useEndSession = () =>
  useChange((sessionId: Domain.SessionId) => run(client.auth.endSession({ params: { sessionId } })), {
    reads: [KEYS.sessions],
  });
export const useEndOtherSessions = () =>
  useChange<void, void>(() => run(client.auth.endOtherSessions()), { reads: [KEYS.sessions] });

export const usePasskeys = () => useQuery({ queryKey: KEYS.passkeys, queryFn: () => run(client.auth.passkeys()) });
const addPasskey = Effect.fnUntraced(function* (name: string) {
  const { passkeys } = yield* here;
  const [{ challenge, host: rpId }, known] = yield* Effect.all([client.auth.challenge(), client.auth.passkeys()], {
    concurrency: "unbounded",
  });
  const credential = yield* passkeys.make({ challenge, rpId, known: known.map(({ credential: id }) => id) });
  return yield* client.auth.addPasskey({ payload: { name, credential } });
});
export const useAddPasskey = () => useChange((name: string) => run(addPasskey(name)), { reads: [KEYS.passkeys] });
export const useRemovePasskey = () =>
  useChange((passkeyId: Domain.PasskeyId) => run(client.auth.removePasskey({ params: { passkeyId } })), {
    reads: [KEYS.passkeys],
  });

export const useTokens = () => useQuery({ queryKey: KEYS.tokens, queryFn: () => run(client.auth.tokens()) });
export const useCreateToken = () =>
  useChange((payload: Domain.CreateToken) => run(client.auth.createToken({ payload })), { reads: [KEYS.tokens] });
export const useChangeLimits = () =>
  useChange(
    ({ id: tokenId, ...payload }: Domain.ChangeLimits & Pick<Domain.ApiToken, "id">) =>
      run(client.auth.changeLimits({ params: { tokenId }, payload })),
    { reads: [KEYS.tokens] },
  );

/** Programs on computers without a browser that ask to sign in. */
export const useWaitingPrograms = () =>
  useQuery({ ...toldBy(KEYS.waitingPrograms), queryFn: () => run(client.programs.waiting()) });
export const useLetProgramIn = () =>
  useChange((payload: Domain.LetIn) => run(client.programs.letIn({ payload })), {
    reads: [KEYS.waitingPrograms, KEYS.tokens],
  });
export const useRefuseProgram = () =>
  useChange((code: string) => run(client.programs.refuse({ payload: { code } })), { reads: [KEYS.waitingPrograms] });

export const useRemoveToken = () =>
  useChange((tokenId: Domain.TokenId) => run(client.auth.removeToken({ params: { tokenId } })), {
    reads: [KEYS.tokens],
  });
