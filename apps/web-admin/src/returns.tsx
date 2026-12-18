import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Notice } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { formatDateTime, PanelResult, usePanel } from './panel.js';

// Returns (decision 0103; F-14, DM-12 §09): each one a buyer asked, oldest first, decided here by a
// person with reasons. The buyer reads the reasons as the answer, and they are kept as F-14's training
// data. Damage in transit and a piece not as described may be approved; natural variation and a
// changed mind are declined (decision 0102). The hub then receives an approved piece.
type Asked = AdminOutput<'returns'>[number];

/** F-14's four claims, in the words the buyer chose them by. */
export const CLAIM_WORDS: Readonly<Record<Asked['claim'], string>> = {
  'RET.DAMAGED_IN_TRANSIT': 'Damaged in transit',
  'RET.MISDESCRIBED': 'Not as described',
  'RET.NATURAL_VARIATION': 'Natural variation of handwork',
  'RET.CHANGED_MIND': 'Changed their mind',
};

function ReturnRow({
  asked,
  mayApprove,
  mayDecline,
  stepUp,
  onDecided,
}: {
  readonly asked: Asked;
  readonly mayApprove: boolean;
  readonly mayDecline: boolean;
  readonly stepUp: () => void;
  readonly onDecided: () => void;
}) {
  // Nothing chosen until the person chooses: a decision is never a default.
  const [choice, setChoice] = useState<'approve' | 'decline' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const reveal = useForm(async () => {
    const found = await call('returnNote', { request: asked.request });
    setNote(found.note ?? 'The note is no longer available.');
  }, stepUp);
  const decide = useForm(async (data) => {
    await call('decideReturn', {
      request: asked.request,
      approve: value(data, 'decision') === 'approve',
      reasoning: value(data, 'reasoning'),
    });
    setNote(null);
    onDecided();
  }, stepUp);
  const canApprove = asked.approvable && mayApprove;
  const label = `Return of ${asked.piece}`;
  return (
    <li className="grid gap-2 border-b pb-4 text-sm" aria-label={label}>
      <p className="break-all">
        <strong>{CLAIM_WORDS[asked.claim]}</strong> · {asked.piece} · order {asked.order}
        {asked.isSynthetic && ' · test account'}
      </p>
      <p>
        Asked {formatDateTime(asked.requestedAt)} · delivered {formatDateTime(asked.deliveredAt)} ·
        its seven days end {formatDateTime(asked.windowEndsAt)}
      </p>
      {asked.hasNote &&
        (note === null ? (
          <form onSubmit={reveal.submit}>
            <Button type="submit" disabled={reveal.busy} variant="secondary">
              Read buyer’s note
            </Button>
            {reveal.feedback !== undefined && <Notice error>{reveal.feedback}</Notice>}
          </form>
        ) : (
          <div>
            <p className="whitespace-pre-wrap break-all">{note}</p>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setNote(null);
              }}
            >
              Hide note
            </Button>
          </div>
        ))}
      {!asked.approvable && (
        <p className="text-[#57665d]">
          Kalakar does not take this back (F-14): decline it, and say why in words the buyer will
          read.
        </p>
      )}
      {(canApprove || mayDecline) && (
        <form
          onSubmit={decide.submit}
          aria-label={`Decide the ${label.toLowerCase()}`}
          className="grid gap-2"
        >
          <fieldset className="flex flex-wrap gap-4">
            <legend className="sr-only">Decision</legend>
            {canApprove && (
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="decision"
                  value="approve"
                  required
                  checked={choice === 'approve'}
                  onChange={() => {
                    setChoice('approve');
                  }}
                />
                Approve: the piece comes back to the hub
              </label>
            )}
            {mayDecline && (
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="decision"
                  value="decline"
                  required
                  checked={choice === 'decline'}
                  onChange={() => {
                    setChoice('decline');
                  }}
                />
                Decline
              </label>
            )}
          </fieldset>
          <label className="grid gap-1.5 font-semibold">
            Reasons the buyer will read
            <textarea
              name="reasoning"
              required
              minLength={1}
              maxLength={2000}
              rows={3}
              className="border p-2 font-normal"
            />
          </label>
          {decide.feedback !== undefined && <Notice error>{decide.feedback}</Notice>}
          <div>
            <Button type="submit" disabled={decide.busy}>
              Record the decision
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

export function ReturnsScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const load = useCallback(() => call('returns', null), [revision]);
  const all = usePanel(load);
  const mayApprove = session.permissions.includes('order.return.approve');
  const mayDecline = session.permissions.includes('order.return.reject');
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="returns-heading">
      <h2 id="returns-heading" className="font-semibold">
        Returns to decide
      </h2>
      <p className="text-sm text-[#57665d]">
        A buyer may ask within seven days of delivery. The refund of a returned piece follows its
        credit note, which waits for the accountant’s GST rates.
      </p>
      <PanelResult
        data={all.result}
        retry={all.reload}
        render={(asked) =>
          asked.length === 0 ? (
            <p className="text-sm">No return is waiting for a decision.</p>
          ) : (
            <ul className="grid gap-4">
              {asked.map((one) => (
                <ReturnRow
                  key={one.request}
                  asked={one}
                  mayApprove={mayApprove}
                  mayDecline={mayDecline}
                  stepUp={stepUp}
                  onDecided={() => {
                    setRevision((n) => n + 1);
                  }}
                />
              ))}
            </ul>
          )
        }
      />
    </section>
  );
}
