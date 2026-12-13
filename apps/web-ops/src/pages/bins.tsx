import { useState, type SubmitEvent } from 'react';
import { call, problemOf } from '../api.js';
import { feedback, short, uuidV7 } from '../kh.js';
import { Head, Main, useLoad } from '../page.js';
import { DataTable, Notice, type Row } from '../parts.js';
import { A, useLocation } from '../router.js';
import { useDesk } from '../shell.js';

// Hub Bins.dc.html: where things are (task 2.19; DM-09 §03). Quarantine never feeds packing.
const ZONES = ['intake', 'qc', 'ready', 'packing', 'dispatch', 'quarantine', 'supply'] as const;
const KINDS = ['shelf', 'pallet', 'cage', 'cabinet'] as const;
type Zone = (typeof ZONES)[number];
type Kind = (typeof KINDS)[number];
const CODE = /^[A-Z]{1,3}-[0-9]{2}-[0-9]{2}$/;

export function Bins() {
  const { hub } = useDesk();
  const at = useLocation();
  const [zone, setZone] = useState<Zone | ''>('');
  const [chosen, setChosen] = useState(at.searchParams.get('bin') ?? '');
  const [moving, setMoving] = useState(at.searchParams.get('move') ?? '');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({
    code: '',
    zone: 'intake' as Zone,
    kind: 'shelf' as Kind,
    capacity: '24',
  });
  const [said, setSaid] = useState<{
    tone: 'success' | 'error';
    title: string;
    code: string;
    refNo: string;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const bins = useLoad(() => call('bins', { hub: hub.hub }), [hub.hub, revision]);
  const floor = useLoad(
    () => call('floor', { hub: hub.hub }),
    [hub.hub, revision],
    () => false,
  );
  const all = bins.data ?? [];
  const shown = all.filter((b) => zone === '' || b.zone === zone);
  const selected =
    all.find(({ bin, code }) => bin === chosen || code === chosen) ?? shown[0] ?? all[0];
  const inBin = (floor.data ?? []).filter(({ held }) => held?.bin.bin === selected?.bin);
  const mover = inBin.find(({ piece }) => piece === moving);
  const refused = (failure: unknown) => {
    const p = problemOf(failure);
    setSaid({ tone: 'error', title: p.title, code: p.code, refNo: short(p.ref) });
  };
  const rows: Row[] = shown.map((b) => ({
    key: b.bin,
    hi: b.bin === selected?.bin,
    open: () => {
      setChosen(b.bin);
      setMoving('');
    },
    cells: {
      c: { t: 'mono', v: b.code },
      z: { t: 'chip', v: b.zone, tone: b.zone === 'quarantine' ? 'bad' : 'info' },
      k: b.kind,
      f: {
        t: 'mono',
        v: `${String(b.holds)} / ${String(b.capacity)}`,
        sub: `${String(Math.round((b.holds / b.capacity) * 100))}%`,
      },
      a: { t: 'chip', v: b.active ? 'active' : 'inactive' },
    },
  }));
  const add = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = draft.code.trim().toUpperCase();
    if (!CODE.test(code)) {
      setSaid({
        tone: 'error',
        title: 'Bin codes look like A-01-02: zone letter, row, shelf.',
        code: 'HUB.BAD_ENTRY',
        refNo: '',
      });
      return;
    }
    call('addBin', {
      bin: uuidV7(),
      hub: hub.hub,
      code,
      zone: draft.zone,
      kind: draft.kind,
      capacity: Number(draft.capacity),
    })
      .then((made) => {
        setAdding(false);
        setChosen(made.bin);
        setRevision((n) => n + 1);
        setSaid({
          tone: 'success',
          title: `Bin ${made.code} added. Print its label next.`,
          code: '',
          refNo: '',
        });
      })
      .catch(refused);
  };
  const targets = all.filter(
    (b) =>
      b.bin !== selected?.bin &&
      b.active &&
      b.holds < b.capacity &&
      b.zone !== 'supply' &&
      (selected?.zone === 'quarantine' ? b.zone === 'quarantine' : b.zone !== 'quarantine'),
  );
  const field = {
    height: 'var(--ctl-h)',
    padding: '0 10px',
    border: '1px solid var(--line-strong)',
    background: 'var(--bg)',
    font: '400 14px/1 var(--font-body)',
    color: 'var(--text)',
  };
  const label = { font: '500 13px/1.3 var(--font-body)', color: 'var(--text-2)' };
  return (
    <Main label="Hub · Bins" gap="16px">
      <Head
        kicker="Stock · where things are"
        title="Bins"
        aside={
          <button
            type="button"
            onClick={() => {
              setAdding(true);
            }}
            style={{
              height: 'var(--ctl-h)',
              padding: '0 16px',
              border: '0',
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              font: '500 14.5px/1 var(--font-body)',
            }}
          >
            Add a bin
          </button>
        }
      />
      {said !== null && (
        <Notice tone={said.tone} title={said.title} code={said.code} refNo={said.refNo} />
      )}
      {adding && (
        <form
          onSubmit={add}
          aria-label="Add a bin"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            gap: '10px',
            padding: 'var(--card-pad)',
            background: 'var(--surface)',
            border: '1px solid var(--text)',
          }}
        >
          <label
            style={{ flex: '1 1 140px', display: 'flex', flexDirection: 'column', gap: '5px' }}
          >
            <span style={label}>Bin code</span>
            <input
              value={draft.code}
              onChange={(event) => {
                const code = event.currentTarget.value.toUpperCase();
                setDraft((d) => ({ ...d, code }));
              }}
              placeholder="A-03-01"
              style={{
                ...field,
                boxSizing: 'border-box',
                padding: '0 12px',
                font: '500 16px/1 var(--font-code)',
                textTransform: 'uppercase',
              }}
            />
          </label>
          <label
            style={{ flex: '1 1 140px', display: 'flex', flexDirection: 'column', gap: '5px' }}
          >
            <span style={label}>Zone</span>
            <select
              value={draft.zone}
              onChange={(event) => {
                const z = event.currentTarget.value as Zone;
                setDraft((d) => ({ ...d, zone: z }));
              }}
              style={field}
            >
              {ZONES.map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
          </label>
          <label
            style={{ flex: '1 1 120px', display: 'flex', flexDirection: 'column', gap: '5px' }}
          >
            <span style={label}>Kind</span>
            <select
              value={draft.kind}
              onChange={(event) => {
                const kind = event.currentTarget.value as Kind;
                setDraft((d) => ({ ...d, kind }));
              }}
              style={field}
            >
              {KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label
            style={{ flex: '0 1 100px', display: 'flex', flexDirection: 'column', gap: '5px' }}
          >
            <span style={label}>Capacity</span>
            <input
              inputMode="numeric"
              value={draft.capacity}
              onChange={(event) => {
                const capacity = event.currentTarget.value.replace(/\D/g, '');
                setDraft((d) => ({ ...d, capacity }));
              }}
              style={{
                ...field,
                boxSizing: 'border-box',
                padding: '0 12px',
                font: '500 15px/1 var(--font-code)',
              }}
            />
          </label>
          <button
            type="submit"
            disabled={draft.capacity === '' || Number(draft.capacity) < 1}
            style={{
              height: 'var(--ctl-h)',
              padding: '0 16px',
              border: '0',
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              font: '500 14.5px/1 var(--font-body)',
            }}
          >
            Add bin
          </button>
        </form>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
        <section
          style={{
            flex: '1.3 1 400px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div
            role="group"
            aria-label="Zone"
            style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}
          >
            {(['', ...ZONES] as const).map((z) => {
              const on = zone === z;
              return (
                <button
                  key={z === '' ? 'all' : z}
                  type="button"
                  onClick={() => {
                    setZone(z);
                  }}
                  style={{
                    height: '40px',
                    padding: '0 12px',
                    border: `1.5px solid ${on ? 'var(--primary)' : 'var(--line-strong)'}`,
                    background: on ? 'var(--primary)' : 'var(--surface)',
                    color: on ? 'var(--on-primary)' : 'var(--text)',
                    font: '500 13.5px/1 var(--font-body)',
                  }}
                >
                  {z === '' ? 'All zones' : z}
                </button>
              );
            })}
          </div>
          <DataTable
            label="Bins"
            cols={[
              { k: 'c', l: 'Bin' },
              { k: 'z', l: 'Zone' },
              { k: 'k', l: 'Kind' },
              { k: 'f', l: 'How full', al: 'right' },
              { k: 'a', l: 'Active' },
            ]}
            rows={rows}
            state={bins.state === 'ready' || bins.state === 'empty' ? 'ready' : bins.state}
            errCode={bins.code}
            errRef={bins.refNo}
            onRetry={bins.reload}
            emptyTitle={zone === '' ? 'No bins yet. Add the first one.' : 'No bins in this zone.'}
            minW="620px"
          />
        </section>
        {selected !== undefined && (
          <section
            style={{
              flex: '1 1 320px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              padding: 'var(--card-pad)',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span style={{ font: '600 22px/1 var(--font-code)' }}>{selected.code}</span>
                <span style={{ font: '400 13px/1.3 var(--font-body)', color: 'var(--text-3)' }}>
                  {`${selected.zone} · ${selected.kind} · ${String(selected.holds)} of ${String(selected.capacity)}`}
                </span>
              </div>
              <button
                type="button"
                disabled={!selected.active}
                onClick={() => {
                  if (selected.holds > 0) {
                    setSaid({
                      tone: 'error',
                      title: `Empty the bin before deactivating it (${String(selected.holds)} inside).`,
                      code: 'HUB.BIN_NOT_EMPTY',
                      refNo: '',
                    });
                    return;
                  }
                  call('retireBin', { bin: selected.bin })
                    .then((retired) => {
                      setRevision((n) => n + 1);
                      setSaid({
                        tone: 'success',
                        title: `${retired.code} deactivated.`,
                        code: '',
                        refNo: '',
                      });
                    })
                    .catch(refused);
                }}
                style={{
                  height: '36px',
                  padding: '0 10px',
                  border: '1px solid var(--line-strong)',
                  background: 'transparent',
                  font: '500 13px/1 var(--font-body)',
                  color: 'var(--text)',
                  opacity: selected.active ? 1 : 0.45,
                }}
              >
                {selected.active ? 'Deactivate' : 'Deactivated'}
              </button>
            </div>
            <div style={{ height: '8px', background: 'var(--sunken)' }}>
              <div
                style={{
                  height: '100%',
                  width: `${String(Math.round((selected.holds / selected.capacity) * 100))}%`,
                  background:
                    selected.holds / selected.capacity > 0.85
                      ? 'var(--st-wait-fg)'
                      : 'var(--trust)',
                }}
              />
            </div>
            {selected.zone === 'quarantine' && (
              <Notice
                tone="error"
                title="Quarantine: nothing in this bin can be packed."
                code="HUB.IN_QUARANTINE"
              />
            )}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                borderTop: '1px solid var(--line)',
              }}
            >
              {inBin.length === 0 && (
                <span
                  style={{
                    padding: '10px 0',
                    font: '400 14px/1.4 var(--font-body)',
                    color: 'var(--text-3)',
                  }}
                >
                  Nothing is in this bin.
                </span>
              )}
              {inBin.map((p) => (
                <div
                  key={p.piece}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '10px 0',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <A
                    href={`/pieces/${p.piece}`}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '3px',
                      minWidth: '0',
                      color: 'var(--text)',
                    }}
                  >
                    <span style={{ font: '500 14.5px/1.3 var(--font-body)' }}>
                      {p.title ?? p.craftName ?? short(p.piece)}
                    </span>
                    <span style={{ font: '400 12px/1.3 var(--font-code)', color: 'var(--text-3)' }}>
                      {short(p.piece)}
                    </span>
                  </A>
                  <button
                    type="button"
                    onClick={() => {
                      setMoving(p.piece);
                    }}
                    style={{
                      height: '40px',
                      padding: '0 12px',
                      border: '1px solid var(--line-strong)',
                      background: 'transparent',
                      font: '500 13px/1 var(--font-body)',
                      color: 'var(--text)',
                    }}
                  >
                    Move
                  </button>
                </div>
              ))}
            </div>
            {mover !== undefined && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  padding: '12px',
                  background: 'var(--bg)',
                  border: '1.5px solid var(--text)',
                }}
              >
                <span style={{ font: '600 14.5px/1.3 var(--font-body)' }}>
                  Move {mover.title ?? mover.craftName ?? short(mover.piece)} to
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {targets.length === 0 && (
                    <span style={{ font: '400 13px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
                      No other bin it may go to has room.
                    </span>
                  )}
                  {targets.map((b) => (
                    <button
                      key={b.bin}
                      type="button"
                      onClick={() => {
                        call('moveToBin', { piece: mover.piece, bin: b.bin })
                          .then(() => {
                            feedback('ok');
                            setMoving('');
                            setRevision((n) => n + 1);
                            setSaid({
                              tone: 'success',
                              title: `${mover.title ?? short(mover.piece)} moved ${selected.code} → ${b.code}.`,
                              code: '',
                              refNo: '',
                            });
                          })
                          .catch((failure: unknown) => {
                            feedback('bad');
                            refused(failure);
                          });
                      }}
                      style={{
                        flex: '1 1 110px',
                        minHeight: 'var(--ctl-h)',
                        border: '1.5px solid var(--line-strong)',
                        background: 'var(--surface)',
                        color: 'var(--text)',
                        font: '600 15px/1 var(--font-code)',
                      }}
                    >
                      {b.code}
                    </button>
                  ))}
                </div>
                <span style={{ font: '400 12px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
                  Every move is recorded in the audit trail.
                </span>
              </div>
            )}
          </section>
        )}
      </div>
    </Main>
  );
}
