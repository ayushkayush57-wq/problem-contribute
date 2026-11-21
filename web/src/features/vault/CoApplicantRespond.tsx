import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { ApiError } from '@/lib/api/client';
import * as api from './api';
import type { InviteLookup } from './api';

/** The invite token lives in the URL fragment (#t=...), so it is never sent to a server by the navigation or written to access logs. */
export const tokenFromHash = (hash: string): string =>
  new URLSearchParams(hash.replace(/^#/, '')).get('t') ?? '';

type State =
  | { kind: 'loading' }
  | { kind: 'invalid' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; invite: InviteLookup }
  | { kind: 'done'; granted: boolean };

export default function CoApplicantRespond() {
  const [token] = useState(() => tokenFromHash(window.location.hash));
  const [state, setState] = useState<State>(token ? { kind: 'loading' } : { kind: 'invalid' });
  const [agree, setAgree] = useState(false);

  useEffect(() => {
    if (!token) return;
    let live = true;
    api.lookupInvite(token).then(
      (invite) => {
        if (live) setState({ kind: 'ready', invite });
      },
      (e: unknown) => {
        if (live)
          setState(
            e instanceof ApiError && e.status === 404
              ? { kind: 'invalid' }
              : { kind: 'error', message: e instanceof Error ? e.message : 'Something went wrong' },
          );
      },
    );
    return () => {
      live = false;
    };
  }, [token]);

  const respond = useMutation({
    meta: { silent: true },
    mutationFn: (granted: boolean) => {
      if (state.kind !== 'ready') throw new Error('not ready');
      return api
        .respondInvite({ token, granted, version: state.invite.consent.version })
        .then(() => granted);
    },
    onSuccess: (granted) => {
      history.replaceState(null, '', window.location.pathname);
      setState({ kind: 'done', granted });
    },
    onError: (e) =>
      setState(
        e instanceof ApiError && e.status === 404
          ? { kind: 'invalid' }
          : { kind: 'error', message: e instanceof Error ? e.message : 'Something went wrong' },
      ),
  });

  return (
    <section className="mx-auto max-w-xl px-4 py-10">
      <Helmet>
        <title>Co-applicant invitation · Fincaploan</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>
      <h1 className="text-2xl font-extrabold">Co-applicant invitation</h1>
      <Card className="mt-5 space-y-4 p-5">
        {state.kind === 'loading' && (
          <div role="status" aria-label="Loading">
            <Skeleton className="h-24 rounded-xl" />
          </div>
        )}
        {state.kind === 'invalid' && (
          <p role="alert">
            This invitation link is not valid. It may have expired or already been used. Ask the
            person who invited you to send a new one.
          </p>
        )}
        {state.kind === 'error' && (
          <p role="alert" className="text-danger">
            {state.message}
          </p>
        )}
        {state.kind === 'ready' && (
          <>
            <p>
              Someone has asked you to be a co-applicant ({state.invite.relation.toLowerCase()}) on
              a loan application. Please read this and answer for yourself.
            </p>
            <div className="rounded-lg border border-line bg-surface-blue/60 p-3">
              <p className="text-sm font-bold">Consent (version {state.invite.consent.version})</p>
              <p className="mt-1 text-sm">{state.invite.consent.text}</p>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1 size-4"
                checked={agree}
                onChange={(e) => setAgree(e.target.checked)}
              />
              I have read this and I agree to be added as a co-applicant.
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => respond.mutate(true)}
                disabled={!agree}
                loading={respond.isPending && respond.variables === true}
              >
                I agree
              </Button>
              <Button
                variant="outline"
                onClick={() => respond.mutate(false)}
                loading={respond.isPending && respond.variables === false}
              >
                No, thanks
              </Button>
            </div>
          </>
        )}
        {state.kind === 'done' && (
          <p role="status">
            {state.granted
              ? 'Thank you. Your consent is recorded. You can withdraw it by contacting Fincaploan support.'
              : 'No problem. You have declined, and nothing about you will be used.'}
          </p>
        )}
      </Card>
    </section>
  );
}
