import { checklistBodyWire, type AdminInput, type AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, PanelResult, usePanel } from './panel.js';
import './standards.css';

type Standards = AdminOutput<'hubStandards'>;
type Draft = Standards['drafts'][number];
type Crafts = AdminOutput<'crafts'>;
type Checklist = Extract<AdminInput<'writeStandard'>, { kind: 'checklist' }>['body'];
type Packing = Extract<AdminInput<'writeStandard'>, { kind: 'packing_spec' }>['body'];
type Ticket = AdminOutput<'ownApprovals'>[number];
const FRAGILITIES = ['robust', 'moderate', 'fragile', 'very_fragile'] as const;
const RULE = 'engine.rule_version.approve';

// The hub can be viewed without permission to list the catalogue. Never turn
// that into a claim that there are no checklists. The API takes 200 crafts.
async function loadStandards(catalogue: boolean, writer: boolean, user: string) {
  const crafts = catalogue ? await call('crafts', null) : [];
  const ids = crafts.map(({ craft }) => craft);
  const standards = await call('hubStandards', { crafts: ids.slice(0, 200) });
  for (let start = 200; start < ids.length; start += 200) {
    const more = await call('hubStandards', { crafts: ids.slice(start, start + 200) });
    standards.checklists.push(...more.checklists);
  }
  const drafts = standards.drafts;
  const [own, waiting] = await Promise.all([
    writer && drafts.some((d) => d.writtenBy === user) ? call('ownApprovals', null) : [],
    writer && drafts.some((d) => d.writtenBy !== user) ? call('pendingApprovals', null) : [],
  ]);
  const tickets: Ticket[] = [
    ...own.filter((t) => t.requestedBy === user),
    ...waiting
      .filter((t) => t.requestedBy !== user)
      .map((t) => ({ ...t, state: 'pending' as const })),
  ].filter((t) => t.permission === RULE);
  return { standards, crafts, tickets };
}
type Book = Awaited<ReturnType<typeof loadStandards>>;

function nameOf(crafts: Crafts, id: string | null) {
  const craft = crafts.find((c) => c.craft === id);
  return craft?.name ?? craft?.slug ?? id ?? 'Unknown craft';
}

function ChecklistText({ body }: { readonly body: Checklist }) {
  return (
    <div className="std-text">
      <h4>Inspection items</h4>
      <ol>
        {body.items.map((row) => (
          <li key={row.item}>
            <code>{row.item}</code> · {row.label}
          </li>
        ))}
      </ol>
      <h4>Findings</h4>
      <ul>
        {body.findings.map((f) => (
          <li key={f.code}>
            <code>{f.code}</code> · {f.severity} · {f.everyCraft ? 'every craft' : 'this craft'}
            <p>{f.label}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PackingTable({
  body,
  editing = false,
}: {
  readonly body?: Packing;
  readonly editing?: boolean;
}) {
  return (
    <table className="std-pack" aria-label={editing ? 'Packing by fragility' : 'Packing layers'}>
      <thead>
        <tr>
          <th scope="col">Fragility</th>
          <th scope="col">Layers</th>
          <th scope="col">Corner blocks</th>
          <th scope="col">Void fill</th>
        </tr>
      </thead>
      <tbody>
        {FRAGILITIES.map((f) => {
          const label = f.replace('_', ' ');
          const row = body?.[f];
          return (
            <tr key={f}>
              <th scope="row">{label}</th>
              <td>
                {editing ? (
                  <input
                    name={f + '-layers'}
                    aria-label={'Layers (' + label + ')'}
                    type="number"
                    min={1}
                    max={20}
                    required
                    defaultValue={row?.layers ?? ''}
                  />
                ) : (
                  row?.layers
                )}
              </td>
              <td>
                {editing ? (
                  <input
                    name={f + '-corners'}
                    aria-label={'Corner blocks (' + label + ')'}
                    type="checkbox"
                    defaultChecked={row?.cornerBlocks ?? false}
                  />
                ) : row?.cornerBlocks ? (
                  'Yes'
                ) : (
                  'No'
                )}
              </td>
              <td>
                {editing ? (
                  <input
                    name={f + '-fill'}
                    aria-label={'Void fill (' + label + ')'}
                    type="checkbox"
                    defaultChecked={row?.voidFill ?? false}
                  />
                ) : row?.voidFill ? (
                  'Yes'
                ) : (
                  'No'
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * A checklist as founders type it: one item a line (`id | what is checked`), one finding a line
 * (`QC.CODE | minor or major | what it means | every craft or this craft`).
 */
export function readChecklist(items: string, findings: string): Checklist | string {
  const lines = (text: string) =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split('|').map((part) => part.trim()));
  const read: Checklist = { items: [], findings: [] };
  for (const [item, label, ...rest] of lines(items)) {
    if (item === undefined || label === undefined || rest.length > 0) {
      return 'Write each item as: id | what is checked';
    }
    read.items.push({ item, label });
  }
  for (const [code, severity, label, scope, ...rest] of lines(findings)) {
    if (
      code === undefined ||
      label === undefined ||
      (severity !== 'minor' && severity !== 'major') ||
      (scope !== 'every craft' && scope !== 'this craft') ||
      rest.length > 0
    ) {
      return 'Write each finding as: QC.CODE | minor or major | what it means | every craft or this craft';
    }
    read.findings.push({ code, severity, label, everyCraft: scope === 'every craft' });
  }
  if (!checklistBodyWire.safeParse(read).success) {
    return 'Enter 1 to 60 items and findings. Check the IDs, QC codes and labels.';
  }
  if (new Set(read.items.map(({ item }) => item)).size !== read.items.length)
    return 'Give each inspection item a distinct ID.';
  if (new Set(read.findings.map(({ code }) => code)).size !== read.findings.length)
    return 'Give each finding a distinct QC code.';
  return read;
}

interface Action {
  readonly stepUp: () => void;
  readonly changed: (message: string) => void;
}
interface DraftProps extends Action {
  readonly book: Book;
  readonly user: string;
  readonly now: number;
  readonly draft: Draft;
}

function DraftReview({ book, user, now, draft, stepUp, changed }: DraftProps) {
  const { standards, crafts, tickets } = book;
  const mine = draft.writtenBy === user;
  const matched = tickets.filter(
    (t) => t.requestedBy === draft.writtenBy && t.subjectRef === draft.subjectRef,
  );
  // No ticket, or two indistinguishable tickets, is never proof of approval.
  const ticket = matched.length === 1 ? matched[0] : undefined;
  const current =
    draft.kind === 'packing_spec'
      ? standards.packingSpec
      : standards.checklists.find((c) => c.craft === draft.craft);
  const superseded = current && current.versionNo >= draft.versionNo;
  const state = superseded
    ? 'older version'
    : ticket &&
        (ticket.state === 'pending' || ticket.state === 'approved') &&
        Date.parse(ticket.expiresAt) <= now
      ? 'expired'
      : ticket?.state;
  const action = useForm(async () => {
    if (!mine || !ticket || state !== 'approved') return;
    await call('activateStandard', { draft: draft.draft, approvalId: ticket.requestId });
    changed('Version ' + String(draft.versionNo) + ' is now in force.');
  }, stepUp);
  const label =
    draft.kind === 'packing_spec'
      ? 'Packing specification'
      : 'Checklist for ' + nameOf(crafts, draft.craft);
  return (
    <li className="std-review">
      <div className="std-line">
        <h3>
          {label} · version {draft.versionNo}
        </h3>
        <span className="std-status" data-state={state}>
          {state === 'pending' ? 'Awaiting approval' : (state ?? 'Draft')}
        </span>
      </div>
      <p>
        Written {formatDateTime(draft.writtenAt)} by {mine ? 'you' : draft.writtenBy}
      </p>
      {ticket && (
        <p>
          Request <code>{ticket.requestId}</code>
          {(state === 'approved' || state === 'pending') && (
            <> · expires {formatDateTime(ticket.expiresAt)}</>
          )}
        </p>
      )}
      {mine && !ticket && <p>Approval status unavailable. Check your requests in Approvals.</p>}
      {!mine && state === 'pending' && (
        <p>Review this version in Approvals. Only its writer can put it in force.</p>
      )}
      <details>
        <summary>Review the exact draft</summary>
        {'items' in draft.body ? (
          <ChecklistText body={draft.body} />
        ) : (
          <PackingTable body={draft.body} />
        )}
        <p>Approval subject</p>
        <code>{draft.subjectRef}</code>
      </details>
      {mine && state === 'approved' && (
        <form aria-label={'Put draft ' + draft.draft + ' in force'} onSubmit={action.submit}>
          {action.feedback !== undefined && <Notice error>{action.feedback}</Notice>}
          <Button type="submit" disabled={action.busy}>
            Put it in force
          </Button>
        </form>
      )}
    </li>
  );
}
function PackingForm({
  spec,
  stepUp,
  changed,
}: Action & { readonly spec: Standards['packingSpec'] }) {
  const [draft, setDraft] = useState(uuidV7);
  const write = useForm(async (data) => {
    const layer = (f: (typeof FRAGILITIES)[number]) => ({
      layers: Number(value(data, f + '-layers')),
      cornerBlocks: data.get(f + '-corners') === 'on',
      voidFill: data.get(f + '-fill') === 'on',
    });
    const { requestId } = await call('writeStandard', {
      kind: 'packing_spec',
      draft,
      body: {
        robust: layer('robust'),
        moderate: layer('moderate'),
        fragile: layer('fragile'),
        very_fragile: layer('very_fragile'),
      },
      justification: value(data, 'justification'),
    });
    setDraft(uuidV7());
    changed('Packing specification sent for approval · ' + requestId);
  }, stepUp);
  return (
    <details open={spec === null}>
      <summary>Draft a specification</summary>
      <form key={draft} onSubmit={write.submit} aria-label="Write a packing specification">
        <fieldset disabled={write.busy}>
          <PackingTable editing {...(spec ? { body: spec.body } : {})} />
          <Field
            name="justification"
            label="Why this specification"
            required
            minLength={10}
            maxLength={500}
          />
          {write.feedback !== undefined && <Notice error>{write.feedback}</Notice>}
          <Button type="submit" disabled={write.busy}>
            Ask the other founder to approve it
          </Button>
        </fieldset>
      </form>
    </details>
  );
}

function ChecklistForm({ crafts, stepUp, changed }: Action & { readonly crafts: Crafts }) {
  const [draft, setDraft] = useState(uuidV7);
  const [problem, setProblem] = useState<string>();
  const write = useForm(async (data) => {
    const body = readChecklist(value(data, 'items'), value(data, 'findings'));
    if (typeof body === 'string') {
      setProblem(body);
      return;
    }
    setProblem(undefined);
    const { requestId } = await call('writeStandard', {
      kind: 'checklist',
      draft,
      body,
      craft: value(data, 'craft'),
      justification: value(data, 'justification'),
    });
    setDraft(uuidV7());
    changed('QC checklist sent for approval · ' + requestId);
  }, stepUp);
  if (!crafts.length) return <p>There are no crafts to choose from yet.</p>;
  return (
    <details>
      <summary>Draft a checklist</summary>
      <form
        key={draft}
        onSubmit={write.submit}
        aria-label="Write a QC checklist"
        onChange={() => {
          setProblem(undefined);
        }}
      >
        <fieldset disabled={write.busy}>
          <Select name="craft" label="Craft" required defaultValue="">
            <option value="" disabled>
              Choose a craft
            </option>
            {crafts.map((c) => (
              <option key={c.craft} value={c.craft}>
                {c.name ?? c.slug}
              </option>
            ))}
          </Select>
          <label>
            What is checked, one item per line
            <small>id | what is checked</small>
            <small>Use 2–64 lower-case letters, digits, dots or underscores for each ID.</small>
            <textarea name="items" required rows={4} />
          </label>
          <label>
            What can be found wrong, one finding per line
            <small>QC.CODE | minor or major | what it means | every craft or this craft</small>
            <textarea name="findings" required rows={4} />
          </label>
          <p>A finding code keeps its meaning for good.</p>
          <Field
            name="justification"
            label="Why this checklist"
            required
            minLength={10}
            maxLength={500}
          />
          {problem !== undefined && <Notice error>{problem}</Notice>}
          {write.feedback !== undefined && <Notice error>{write.feedback}</Notice>}
          <Button type="submit" disabled={write.busy}>
            Ask the other founder to approve it
          </Button>
        </fieldset>
      </form>
    </details>
  );
}
interface ScreenProps {
  readonly session: Session;
  readonly now: number;
  readonly stepUp: () => void;
}
export function StandardsScreen(props: ScreenProps) {
  const { session } = props;
  return (
    <Standards
      key={[session.userRef, String(session.mayApprove), ...session.permissions].join('/')}
      {...props}
    />
  );
}

function Standards({ session, now, stepUp }: ScreenProps) {
  const catalogue = session.permissions.includes('catalogue.view');
  const writer = session.mayApprove && session.permissions.includes(RULE);
  const user = session.userRef;
  const load = useCallback(() => loadStandards(catalogue, writer, user), [catalogue, writer, user]);
  const all = usePanel(load);
  const [old, setOld] = useState<Book>();
  const [receipt, setReceipt] = useState<string>();
  const refresh = () => {
    if (all.result.kind === 'ready') setOld(all.result.data);
    all.reload();
  };
  const changed = (message: string) => {
    setReceipt(message);
    refresh();
  };
  return (
    <section className="std-page" aria-labelledby="std-title">
      <header>
        <div>
          <span className="kicker">Operations</span>
          <h1 id="std-title">Hub standards</h1>
        </div>
        <p>
          One founder writes a version. Another reviews it in Approvals. Only the writer can put the
          approved version in force.
        </p>
      </header>
      {receipt !== undefined && <Notice>{receipt}</Notice>}
      {!writer && (
        <Notice>View only. Writing a standard requires permission to approve rule versions.</Notice>
      )}
      <PanelResult
        data={all.result}
        retry={all.reload}
        render={(book) => {
          const { crafts, standards } = book;
          const { packingSpec: spec, checklists, drafts } = standards;
          const refreshing = book === old;
          return (
            <fieldset className="std-grid" disabled={refreshing} aria-busy={refreshing}>
              <section className="std-panel" aria-labelledby="packing-spec-heading">
                <h2 id="packing-spec-heading">Packing specification</h2>
                {spec === null ? (
                  <p className="std-pending">
                    No packing specification is in force, so nothing can be packed at the hub yet.
                  </p>
                ) : (
                  <>
                    <p className="std-active">
                      Version {spec.versionNo} in force since {formatDateTime(spec.since)}
                    </p>
                    <PackingTable body={spec.body} />
                  </>
                )}
                {writer && <PackingForm spec={spec} stepUp={stepUp} changed={changed} />}
              </section>
              <section className="std-panel" aria-labelledby="checklists-heading">
                <h2 id="checklists-heading">QC checklists</h2>
                {!catalogue ? (
                  <p>Catalogue access is needed to list checklists by craft.</p>
                ) : (
                  <>
                    {!checklists.length ? (
                      <p className="std-pending">
                        No craft has a checklist in force, so no piece can be inspected yet.
                      </p>
                    ) : (
                      <ul className="std-list" aria-label="Checklists in force">
                        {checklists.map((c) => (
                          <li key={c.craft}>
                            <details>
                              <summary>
                                {nameOf(crafts, c.craft)} · version {c.versionNo}
                              </summary>
                              <p className="std-active">In force since {formatDateTime(c.since)}</p>
                              <ChecklistText body={c.body} />
                            </details>
                          </li>
                        ))}
                      </ul>
                    )}
                    {writer && <ChecklistForm crafts={crafts} stepUp={stepUp} changed={changed} />}
                  </>
                )}
              </section>
              <section className="std-panel std-drafts" aria-labelledby="drafts-heading">
                <div className="std-line">
                  <h2 id="drafts-heading">Drafts and approvals</h2>
                  <Button type="button" variant="secondary" onClick={refresh}>
                    {refreshing ? 'Refreshing…' : 'Refresh standards'}
                  </Button>
                </div>
                {drafts.length === 100 && <p>Showing the 100 most recent drafts.</p>}
                {drafts.length === 0 ? (
                  <p>No drafts to review.</p>
                ) : (
                  <ul className="std-list" aria-label="Standard drafts">
                    {drafts.map((draft) => (
                      <DraftReview
                        key={draft.draft}
                        draft={draft}
                        book={book}
                        user={user}
                        now={now}
                        stepUp={stepUp}
                        changed={changed}
                      />
                    ))}
                  </ul>
                )}
              </section>
            </fieldset>
          );
        }}
      />
    </section>
  );
}
