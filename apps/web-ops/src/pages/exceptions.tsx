import { useState } from 'react';
import { call, problemOf } from '../api.js';
import { bgOf, dayTime, feedback, fgOf, said, short, toneOf } from '../kh.js';
import { Head, Main, useLoad } from '../page.js';
import { DataTable, Notice, type Row } from '../parts.js';
import { useLocation } from '../router.js';
import { useDesk } from '../shell.js';

// Hub Exceptions.dc.html: the morning routine (tasks 2.15, 2.21; DM-09 §11). Every exception has an
// owner and a due time; somebody other than its owner settles it, for a coded reason.
const KINDS = [
  'intake_mismatch',
  'qc_major_failure',
  'stock_shortfall',
  'lot_expiring',
  'clock_skew',
  'damage_on_arrival',
  'unscannable_tag',
] as const;
const kindSaid = (kind: string) => said(kind).replace(/^qc /, 'QC ');

export function Exceptions() {
  const { hub, session, refresh, withStepUp } = useDesk();
  const at = useLocation();
  const [chosen, setChosen] = useState(at.searchParams.get('id') ?? '');
  const [kind, setKind] = useState('');
  const [state, setState] = useState('');
  const [mine, setMine] = useState(false);
  const [lateOnly, setLateOnly] = useState(false);
  const [reason, setReason] = useState('');
  const [said_, setSaid] = useState<{
    tone: 'success' | 'info' | 'error';
    title: string;
    code: string;
    refNo: string;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const loaded = useLoad(() => call('exceptions', { hub: hub.hub }), [hub.hub, revision]);
  const codes = useLoad(
    () => call('codes', null),
    [],
    () => false,
  );
  const now = Date.now();
  const all = loaded.data ?? [];
  const overdue = (e: (typeof all)[number]) => e.status !== 'resolved' && Date.parse(e.dueAt) < now;
  const shown = all.filter(
    (e) =>
      (kind === '' || e.kind === kind) &&
      (state === '' ? e.status !== 'resolved' : e.status === state) &&
      (!mine || e.owner === session.userRef) &&
      (!lateOnly || overdue(e)),
  );
  const selected = all.find(({ exception }) => exception === chosen) ?? shown[0];
  const refused = (failure: unknown) => {
    const p = problemOf(failure);
    setSaid({ tone: 'error', title: p.title, code: p.code, refNo: short(p.ref) });
  };
  const after = (tone: 'success' | 'info', title: string, code = '') => {
    setRevision((n) => n + 1);
    refresh();
    setSaid({ tone, title, code, refNo: '' });
  };
  const rows: Row[] = shown.map((e) => {
    const late = overdue(e);
    return {
      key: e.exception,
      hi: late,
      open: () => {
        setChosen(e.exception);
        setReason('');
      },
      cells: {
        k: { t: 'text', v: kindSaid(e.kind), strong: true, sub: e.detail },
        a: { t: 'mono', v: short(e.subject) || e.subject },
        r: { t: 'mono', v: e.reasonCode },
        o: { t: 'id', v: e.owner, sub: e.owner === session.userRef ? 'you' : '' },
        d: late
          ? { t: 'chip', v: 'overdue', sub: dayTime(e.dueAt) }
          : { t: 'mono', v: dayTime(e.dueAt) },
        s: { t: 'chip', v: said(e.status) },
        at: { t: 'mono', v: dayTime(e.raisedAt) },
      },
    };
  });
  const toggle = (on: boolean) =>
    on
      ? {
          background: 'var(--primary)',
          color: 'var(--on-primary)',
          border: '1.5px solid var(--primary)',
        }
      : {
          background: 'var(--surface)',
          color: 'var(--text)',
          border: '1.5px solid var(--line-strong)',
        };
  const select = {
    height: 'var(--ctl-h)',
    padding: '0 10px',
    border: '1px solid var(--line-strong)',
    background: 'var(--surface)',
    font: '400 14px/1 var(--font-body)',
    color: 'var(--text)',
  };
  const open = all.filter(({ status }) => status !== 'resolved');
  const late = selected !== undefined && overdue(selected);
  const tone = late ? 'bad' : toneOf(said(selected?.status));
  const resolutions = codes.data?.hub ?? [];
  return (
    <Main label="Hub · Exceptions" gap="16px">
      <Head
        kicker="Follow-up · the morning routine"
        title="Exceptions"
        aside={
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 10px',
              background: 'var(--st-bad-bg)',
              color: 'var(--st-bad-fg)',
              font: '600 14px/1 var(--font-body)',
            }}
          >
            {`${String(open.filter(overdue).length)} overdue · ${String(open.length)} open`}
          </span>
        }
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        <select
          value={kind}
          onChange={(event) => {
            setKind(event.currentTarget.value);
          }}
          aria-label="Kind"
          style={{ ...select, flex: '1 1 170px', maxWidth: '240px' }}
        >
          <option value="">All kinds</option>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {kindSaid(k)}
            </option>
          ))}
        </select>
        <select
          value={state}
          onChange={(event) => {
            setState(event.currentTarget.value);
          }}
          aria-label="State"
          style={{ ...select, flex: '1 1 140px', maxWidth: '200px' }}
        >
          <option value="">Open and in progress</option>
          <option value="open">Open</option>
          <option value="in_progress">In progress</option>
          <option value="escalated">Escalated</option>
        </select>
        <button
          type="button"
          onClick={() => {
            setMine((on) => !on);
          }}
          aria-pressed={mine}
          style={{
            height: 'var(--ctl-h)',
            padding: '0 14px',
            ...toggle(mine),
            font: '500 14px/1 var(--font-body)',
          }}
        >
          Mine
        </button>
        <button
          type="button"
          onClick={() => {
            setLateOnly((on) => !on);
          }}
          aria-pressed={lateOnly}
          style={{
            height: 'var(--ctl-h)',
            padding: '0 14px',
            ...toggle(lateOnly),
            font: '500 14px/1 var(--font-body)',
          }}
        >
          Overdue only
        </button>
      </div>
      {said_ !== null && (
        <Notice tone={said_.tone} title={said_.title} code={said_.code} refNo={said_.refNo} />
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
        <section style={{ flex: '1.5 1 460px', minWidth: '0' }}>
          <DataTable
            label="Exceptions"
            cols={[
              { k: 'k', l: 'Kind' },
              { k: 'a', l: 'About' },
              { k: 'r', l: 'Reason', ph: false },
              { k: 'o', l: 'Owner' },
              { k: 'd', l: 'Due by (IST)' },
              { k: 's', l: 'State' },
              { k: 'at', l: 'Raised', ph: false },
            ]}
            rows={rows}
            state={loaded.state === 'error' || loaded.state === 'loading' ? loaded.state : 'ready'}
            errCode={loaded.code}
            errRef={loaded.refNo}
            onRetry={loaded.reload}
            emptyTitle="Nothing to follow up. A quiet morning."
            minW="880px"
          />
        </section>
        {selected !== undefined && (
          <section
            style={{
              flex: '1 1 320px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              padding: 'var(--card-pad)',
              background: 'var(--surface)',
              border: `2px solid ${late ? 'var(--danger)' : 'var(--line)'}`,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span
                style={{
                  font: '500 10.5px/1.2 var(--font-code)',
                  letterSpacing: '.1em',
                  textTransform: 'uppercase',
                  color: 'var(--text-3)',
                }}
              >
                {kindSaid(selected.kind)}
              </span>
              <span style={{ font: '600 18px/1.3 var(--font-body)' }}>{selected.detail}</span>
              <span
                style={{
                  font: '400 12.5px/1.4 var(--font-code)',
                  color: 'var(--text-2)',
                  wordBreak: 'break-all',
                }}
              >
                {selected.exception}
              </span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'auto minmax(0,1fr)',
                gap: '7px 14px',
                font: '400 14px/1.4 var(--font-body)',
              }}
            >
              <span style={{ color: 'var(--text-3)' }}>About</span>
              <span style={{ font: '500 13px/1.4 var(--font-code)', wordBreak: 'break-all' }}>
                {selected.subject}
              </span>
              <span style={{ color: 'var(--text-3)' }}>Reason</span>
              <span style={{ font: '500 13px/1.4 var(--font-code)' }}>{selected.reasonCode}</span>
              <span style={{ color: 'var(--text-3)' }}>Owner</span>
              <span style={{ font: '500 13px/1.4 var(--font-code)' }}>
                {short(selected.owner)}
                {selected.owner === session.userRef ? ' (you)' : ''}
              </span>
              <span style={{ color: 'var(--text-3)' }}>Due by</span>
              <span
                style={{
                  font: '600 14px/1.4 var(--font-code)',
                  color: late ? 'var(--danger)' : 'var(--text)',
                }}
              >
                {dayTime(selected.dueAt)}
                {late ? ' · overdue' : ''}
              </span>
              <span style={{ color: 'var(--text-3)' }}>Raised</span>
              <span style={{ font: '400 13px/1.4 var(--font-code)' }}>
                {dayTime(selected.raisedAt)}
              </span>
              <span style={{ color: 'var(--text-3)' }}>State</span>
              <span>
                <span
                  style={{
                    padding: '3px 8px',
                    background: bgOf(tone),
                    color: fgOf(tone),
                    font: '500 12.5px/1.2 var(--font-body)',
                  }}
                >
                  {late ? `overdue · ${said(selected.status)}` : said(selected.status)}
                </span>
              </span>
            </div>
            {selected.status !== 'resolved' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <button
                    type="button"
                    disabled={selected.status !== 'open'}
                    onClick={() => {
                      call('progressException', {
                        exception: selected.exception,
                        to: 'in_progress',
                      })
                        .then(() => {
                          after('success', 'You took it: it is in progress.');
                        })
                        .catch(refused);
                    }}
                    style={{
                      height: 'var(--ctl-h)',
                      border: '1.5px solid var(--text)',
                      background: 'transparent',
                      color: 'var(--text)',
                      font: '500 14.5px/1 var(--font-body)',
                      opacity: selected.status === 'open' ? 1 : 0.45,
                    }}
                  >
                    Take it
                  </button>
                  <button
                    type="button"
                    disabled={selected.status === 'escalated'}
                    onClick={() => {
                      call('progressException', { exception: selected.exception, to: 'escalated' })
                        .then(() => {
                          after('info', 'Escalated to the hub lead.', 'HUB.ESCALATED');
                        })
                        .catch(refused);
                    }}
                    style={{
                      height: 'var(--ctl-h)',
                      border: '1.5px solid var(--danger)',
                      background: 'transparent',
                      color: 'var(--danger)',
                      font: '500 14.5px/1 var(--font-body)',
                      opacity: selected.status === 'escalated' ? 0.45 : 1,
                    }}
                  >
                    Escalate
                  </button>
                </div>
                <select
                  value={reason}
                  onChange={(event) => {
                    setReason(event.currentTarget.value);
                  }}
                  aria-label="Resolution reason"
                  style={{
                    height: 'var(--ctl-h)',
                    padding: '0 10px',
                    border: '1px solid var(--line-strong)',
                    background: 'var(--bg)',
                    font: '500 13.5px/1 var(--font-code)',
                    color: 'var(--text)',
                  }}
                >
                  <option value="">
                    {resolutions.length === 0
                      ? 'No resolution reason is written yet'
                      : 'Resolution reason…'}
                  </option>
                  {resolutions.map((code) => (
                    <option key={code} value={code}>
                      {codes.data?.synthetic === true ? `${code} (synthetic, for testing)` : code}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (reason === '') {
                      feedback('bad');
                      setSaid({
                        tone: 'error',
                        title: 'Choose a resolution reason.',
                        code: 'HUB.CODE_UNKNOWN',
                        refNo: '',
                      });
                      return;
                    }
                    if (selected.owner === session.userRef) {
                      feedback('bad');
                      setSaid({
                        tone: 'error',
                        title: 'Somebody else settles an exception that is yours.',
                        code: 'HUB.OWN_EXCEPTION',
                        refNo: '',
                      });
                      return;
                    }
                    withStepUp(
                      () =>
                        call('resolveException', {
                          exception: selected.exception,
                          reasonCode: reason,
                        }),
                      'Resolving an exception needs step-up',
                    )
                      .then((done) => {
                        feedback('ok');
                        after(
                          'success',
                          `Resolved with ${reason} at ${dayTime(done.resolvedAt)} IST.`,
                        );
                      })
                      .catch(refused);
                  }}
                  style={{
                    height: 'var(--ctl-xl)',
                    border: '0',
                    background: 'var(--primary)',
                    color: 'var(--on-primary)',
                    font: '600 15.5px/1 var(--font-body)',
                  }}
                >
                  Resolve
                </button>
              </>
            )}
            <span style={{ font: '400 12px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
              Who did what, and when, is recorded on the exception. Nothing is edited.
            </span>
          </section>
        )}
      </div>
    </Main>
  );
}
