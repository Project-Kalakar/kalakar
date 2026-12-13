import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, PanelResult, usePanel } from './panel.js';

// The hub's standards (decision 0081; DM-09 §04, §07): a QC checklist for each craft and one packing
// specification. One founder writes one, the other approves exactly that text in Approvals, and the
// first puts it in force (as hold.rules, decision 0056). Nothing here is a figure of ours.
type Standards = AdminOutput<'hubStandards'>;
type Checklist = Extract<AdminInput<'writeStandard'>, { kind: 'checklist' }>['body'];
const FRAGILITIES = ['robust', 'moderate', 'fragile', 'very_fragile'] as const;
const PENDING = 'kalakar-hub-standard-requests';

/** The approvals asked for, by draft, kept on this device until the draft is in force. */
function pending(): Record<string, string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(PENDING) ?? '{}');
    return typeof kept === 'object' && kept !== null ? (kept as Record<string, string>) : {};
  } catch {
    return {};
  }
}
function remember(draft: string, requestId: string | null): void {
  const kept = Object.entries(pending()).filter(([one]) => one !== draft);
  const all = Object.fromEntries(requestId === null ? kept : [...kept, [draft, requestId]]);
  localStorage.setItem(PENDING, JSON.stringify(all));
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
  return read;
}

function Drafts({
  standards,
  session,
  stepUp,
  onChanged,
}: {
  readonly standards: Standards;
  readonly session: Session;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [asked, setAsked] = useState(pending);
  const activate = useForm(async (data) => {
    const draft = value(data, 'draft');
    const approvalId = asked[draft];
    if (approvalId === undefined) return;
    await call('activateStandard', { draft, approvalId });
    remember(draft, null);
    setAsked(pending());
    onChanged();
  }, stepUp);
  if (standards.drafts.length === 0) return null;
  return (
    <div className="grid gap-2">
      <h3 className="font-semibold">Waiting for approval</h3>
      {activate.feedback !== undefined && <Notice error>{activate.feedback}</Notice>}
      <ul className="grid gap-2">
        {standards.drafts.map((d) => {
          const mine = d.writtenBy === session.userRef;
          return (
            <li key={d.draft} className="grid gap-1 text-sm">
              <span>
                {d.kind === 'checklist'
                  ? `Checklist for ${d.craft ?? ''}`
                  : 'Packing specification'}{' '}
                version {d.versionNo}, written {formatDateTime(d.writtenAt)}
                {mine ? ' by you' : ''}.
              </span>
              {mine && asked[d.draft] !== undefined && (
                <form onSubmit={activate.submit} aria-label={`Put draft ${d.draft} in force`}>
                  <input type="hidden" name="draft" value={d.draft} />
                  <Button type="submit" variant="secondary" disabled={activate.busy}>
                    Put it in force
                  </Button>
                </form>
              )}
              {!mine && (
                <span className="text-xs">
                  Approve it in Approvals: its writer then puts it in force.
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PackingSpec({
  standards,
  stepUp,
  onAsked,
}: {
  readonly standards: Standards;
  readonly stepUp: () => void;
  readonly onAsked: () => void;
}) {
  const [draft, setDraft] = useState(uuidV7);
  const [sent, setSent] = useState<string | null>(null);
  const write = useForm(async (data) => {
    const layer = (fragility: (typeof FRAGILITIES)[number]) => ({
      layers: Number(value(data, `${fragility}-layers`)),
      cornerBlocks: data.get(`${fragility}-corners`) === 'on',
      voidFill: data.get(`${fragility}-fill`) === 'on',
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
    remember(draft, requestId);
    setSent(requestId);
    setDraft(uuidV7());
    onAsked();
  }, stepUp);
  const inForce = standards.packingSpec;
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="packing-spec-heading">
      <h2 id="packing-spec-heading" className="font-semibold">
        Packing specification
      </h2>
      {inForce === null ? (
        <Notice>
          No packing specification is in force, so nothing can be packed at the hub yet.
        </Notice>
      ) : (
        <table className="text-sm" aria-label="Packing specification in force">
          <caption className="text-left">
            Version {inForce.versionNo} in force since {formatDateTime(inForce.since)}
          </caption>
          <thead>
            <tr>
              <th className="text-left">Fragility</th>
              <th className="text-left">Layers</th>
              <th className="text-left">Corner blocks</th>
              <th className="text-left">Void fill</th>
            </tr>
          </thead>
          <tbody>
            {FRAGILITIES.map((f) => (
              <tr key={f}>
                <td>{f.replace('_', ' ')}</td>
                <td>{inForce.body[f].layers}</td>
                <td>{inForce.body[f].cornerBlocks ? 'yes' : 'no'}</td>
                <td>{inForce.body[f].voidFill ? 'yes' : 'no'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {write.feedback !== undefined && <Notice error>{write.feedback}</Notice>}
      {sent !== null && (
        <Notice>
          Asked for approval: request <span className="font-mono text-xs">{sent}</span>. Once the
          other founder approves it in Approvals, put it in force below.
        </Notice>
      )}
      <form
        onSubmit={write.submit}
        className="grid max-w-2xl gap-3"
        aria-label="Write a packing specification"
      >
        {FRAGILITIES.map((f) => (
          <fieldset key={f} className="grid grid-cols-3 items-end gap-2">
            <legend className="text-sm font-semibold">{f.replace('_', ' ')}</legend>
            <Field
              name={`${f}-layers`}
              label={`Layers (${f.replace('_', ' ')})`}
              type="number"
              min={1}
              max={20}
              required
              defaultValue={String(inForce?.body[f].layers ?? '')}
            />
            <label className="text-sm">
              <input
                type="checkbox"
                name={`${f}-corners`}
                defaultChecked={inForce?.body[f].cornerBlocks ?? false}
              />{' '}
              Corner blocks ({f.replace('_', ' ')})
            </label>
            <label className="text-sm">
              <input
                type="checkbox"
                name={`${f}-fill`}
                defaultChecked={inForce?.body[f].voidFill ?? false}
              />{' '}
              Void fill ({f.replace('_', ' ')})
            </label>
          </fieldset>
        ))}
        <Field
          name="justification"
          label="Why this specification"
          required
          minLength={10}
          maxLength={500}
        />
        <div>
          <Button type="submit" disabled={write.busy}>
            Ask the other founder to approve it
          </Button>
        </div>
      </form>
    </section>
  );
}

function Checklists({
  standards,
  crafts,
  stepUp,
  onAsked,
}: {
  readonly standards: Standards;
  readonly crafts: AdminOutput<'crafts'>;
  readonly stepUp: () => void;
  readonly onAsked: () => void;
}) {
  const [draft, setDraft] = useState(uuidV7);
  const [sent, setSent] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const write = useForm(async (data) => {
    const body = readChecklist(value(data, 'items'), value(data, 'findings'));
    if (typeof body === 'string') {
      setProblem(body);
      return;
    }
    setProblem(null);
    const { requestId } = await call('writeStandard', {
      kind: 'checklist',
      draft,
      craft: value(data, 'craft'),
      body,
      justification: value(data, 'justification'),
    });
    remember(draft, requestId);
    setSent(requestId);
    setDraft(uuidV7());
    onAsked();
  }, stepUp);
  const nameOf = (craft: string) => crafts.find((c) => c.craft === craft)?.name ?? craft;
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="checklists-heading">
      <h2 id="checklists-heading" className="font-semibold">
        QC checklists
      </h2>
      {standards.checklists.length === 0 ? (
        <Notice>No craft has a checklist in force, so no piece can be inspected yet.</Notice>
      ) : (
        <ul className="grid gap-2 text-sm">
          {standards.checklists.map((c) => (
            <li key={c.craft}>
              <span className="font-semibold">{nameOf(c.craft)}</span>: version {c.versionNo} in
              force since {formatDateTime(c.since)}, {c.body.items.length} items,{' '}
              {c.body.findings.map((f) => `${f.code} (${f.severity})`).join(', ')}.
            </li>
          ))}
        </ul>
      )}
      {write.feedback !== undefined && <Notice error>{write.feedback}</Notice>}
      {problem !== null && <Notice error>{problem}</Notice>}
      {sent !== null && (
        <Notice>
          Asked for approval: request <span className="font-mono text-xs">{sent}</span>. Once the
          other founder approves it in Approvals, put it in force below.
        </Notice>
      )}
      <form
        onSubmit={write.submit}
        className="grid max-w-2xl gap-3"
        aria-label="Write a QC checklist"
      >
        <Select name="craft" label="Craft" required>
          {crafts.map((c) => (
            <option key={c.craft} value={c.craft}>
              {c.name ?? c.slug}
            </option>
          ))}
        </Select>
        <label className="grid gap-1 text-sm">
          What is checked, one a line: id | what is checked
          <textarea name="items" required rows={6} className="border p-2 font-mono text-xs" />
        </label>
        <label className="grid gap-1 text-sm">
          What can be found wrong, one a line: QC.CODE | minor or major | what it means | every
          craft or this craft
          <textarea name="findings" required rows={6} className="border p-2 font-mono text-xs" />
        </label>
        <Field
          name="justification"
          label="Why this checklist"
          required
          minLength={10}
          maxLength={500}
        />
        <div>
          <Button type="submit" disabled={write.busy || crafts.length === 0}>
            Ask the other founder to approve it
          </Button>
        </div>
      </form>
    </section>
  );
}

/** The Hub standards section of the console. */
export function StandardsScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const changed = () => {
    setRevision((n) => n + 1);
  };
  const load = useCallback(async () => {
    const crafts = await call('crafts', null);
    const standards = await call('hubStandards', { crafts: crafts.map(({ craft }) => craft) });
    return { crafts, standards };
  }, [revision]);
  const both = usePanel(load);
  return (
    <PanelResult
      data={both.result}
      retry={both.reload}
      render={({ crafts, standards }) => (
        <div className="grid gap-4">
          <p className="max-w-3xl text-sm">
            The hub inspects against a checklist for each craft and packs to one specification. One
            founder writes it here, the other approves exactly that text in Approvals, and the
            writer puts it in force. A finding code keeps its meaning for good.
          </p>
          <Drafts standards={standards} session={session} stepUp={stepUp} onChanged={changed} />
          <Checklists standards={standards} crafts={crafts} stepUp={stepUp} onAsked={changed} />
          <PackingSpec standards={standards} stepUp={stepUp} onAsked={changed} />
        </div>
      )}
    />
  );
}
