import { Head, Main, SectionTitle } from '../page.js';
import { DataTable, Notice } from '../parts.js';

// Hub Supplies.dc.html: counted things, never pieces (DM-09 §08 to §10). Supplies by lot (boxes,
// tissue, gift tea) are built with corporate orders, in stage 5, as the plan says (decision 0075):
// until then the page is the design's frame with nothing invented in it (decision 0080).
export function Supplies() {
  return (
    <Main label="Hub · Supplies and stock" gap="16px">
      <Head kicker="Stock · counted things, never pieces" title="Supplies and stock" />
      <Notice
        tone="info"
        title="Supplies are not counted here yet."
        line="Lots, counts and movements are recorded once corporate orders begin. Until then nothing on this page is real, so it shows nothing."
      />
      <DataTable
        label="Supply items"
        cols={[
          { k: 'n', l: 'Item' },
          { k: 'k', l: 'Kind' },
          { k: 'h', l: 'On hand', al: 'right' },
          { k: 'c', l: 'Committed', al: 'right' },
          { k: 'f', l: 'Free', al: 'right' },
          { k: 'r', l: 'Reorder point', al: 'right' },
        ]}
        rows={[]}
        emptyTitle="No supply items yet."
        minW="820px"
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
        <section
          style={{
            flex: '1.3 1 440px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: '8px',
            }}
          >
            <SectionTitle>Lots</SectionTitle>
            <span style={{ font: '400 12.5px/1.3 var(--font-body)', color: 'var(--text-3)' }}>
              First to expire is first out.
            </span>
          </div>
          <DataTable
            label="Lots"
            cols={[
              { k: 'l', l: 'Lot' },
              { k: 's', l: 'Supplier’s code' },
              { k: 'b', l: 'Bin' },
              { k: 'r', l: 'Remaining', al: 'right' },
              { k: 'e', l: 'Expires' },
              { k: 'st', l: 'State' },
            ]}
            rows={[]}
            emptyTitle="No lots yet."
            minW="820px"
          />
        </section>
        <section
          style={{
            flex: '1 1 320px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: '8px',
            }}
          >
            <SectionTitle>Movements</SectionTitle>
            <span
              style={{
                font: '500 11px/1.2 var(--font-code)',
                letterSpacing: '.08em',
                color: 'var(--text-3)',
              }}
            >
              READ ONLY
            </span>
          </div>
          <DataTable
            label="Movements"
            cols={[
              { k: 'k', l: 'Movement' },
              { k: 'q', l: 'Quantity', al: 'right' },
              { k: 'w', l: 'Who' },
              { k: 't', l: 'When (IST)' },
            ]}
            rows={[]}
            emptyTitle="No movements yet."
            minW="420px"
          />
        </section>
      </div>
    </Main>
  );
}
