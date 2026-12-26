import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Notice } from '@kalakar/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { TemplateWriter } from './template-writing.js';
import { FirstDelivery, PolicyBody } from './first-delivery.js';
import { call, errorMessage, type Session } from './api.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';
import './delivery.css';

type Filter = AdminInput<'notificationTemplates'>;
type Template = AdminOutput<'notificationTemplates'>['items'][number];
type Rule = AdminOutput<'deliveryRules'>['items'][number];
const channels = { in_app: 'In app', whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' };
const locales = { en_IN: 'English', hi_IN: 'Hindi' };

interface Ceremony {
  readonly stepUp: () => void;
  readonly now: number;
}
export function DeliveryScreen({ session, stepUp, now }: Ceremony & { readonly session: Session }) {
  const templates = session.permissions.includes('notification.template.approve');
  const rules = session.permissions.includes('notification.rules.approve');
  const [showRules, selectRules] = useState(!templates);
  const [revision, refresh] = useState(0);
  const displayingRules = rules && (!templates || showRules);
  return (
    <section className="delivery-desk" aria-labelledby="delivery-heading">
      <header>
        <div>
          <span className="kicker">System &nbsp; / &nbsp; Notifications</span>
          <h1 id="delivery-heading">Templates and delivery</h1>
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            refresh((n) => n + 1);
          }}
        >
          Refresh versions
        </Button>
      </header>
      <div className="delivery-tabs">
        {templates && (
          <button
            type="button"
            aria-pressed={!displayingRules}
            onClick={() => {
              selectRules(false);
            }}
          >
            Templates
          </button>
        )}
        {rules && (
          <button
            type="button"
            aria-pressed={displayingRules}
            onClick={() => {
              selectRules(true);
            }}
          >
            Delivery rules
          </button>
        )}
      </div>
      {displayingRules ? (
        <Rules key={revision} stepUp={stepUp} now={now} sample={session.isSynthetic} />
      ) : templates ? (
        <Templates revision={revision} sample={session.isSynthetic} stepUp={stepUp} />
      ) : null}
    </section>
  );
}

function Templates({
  revision,
  sample,
  stepUp,
}: {
  readonly revision: number;
  readonly sample: boolean;
  readonly stepUp: () => void;
}) {
  const [channel, pick] = useState<Filter['channel']>('in_app');
  const [locale, choose] = useState<Filter['locale']>('en_IN');
  return (
    <>
      <div className="delivery-filters">
        <div role="group" aria-label="Channel">
          {(['in_app', 'whatsapp', 'sms', 'email'] as const).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={channel === c}
              onClick={() => {
                pick(c);
              }}
            >
              {channels[c]}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Language">
          {(['en_IN', 'hi_IN'] as const).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={locale === l}
              onClick={() => {
                choose(l);
              }}
            >
              {locales[l]}
            </button>
          ))}
        </div>
      </div>
      {sample && (
        <TemplateWriter
          key={'writer-' + channel + locale + String(revision)}
          channel={channel}
          locale={locale}
          stepUp={stepUp}
        />
      )}
      <TemplateList key={channel + locale + String(revision)} channel={channel} locale={locale} />
    </>
  );
}

function TemplateList({ channel, locale }: Filter) {
  const load = useCallback(
    () => call('notificationTemplates', { channel, locale }),
    [channel, locale],
  );
  const panel = usePanel(load);
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={(first) => (
        <Versions
          initial={first}
          more={(after) => call('notificationTemplates', { channel, locale, after })}
          empty={'No approved versions for ' + channels[channel] + ' in ' + locales[locale] + '.'}
          name={(row) => row.key}
          state={(row) => (row.text === null ? 'Withdrawn' : row.latest ? 'Latest' : 'Earlier')}
          detail={(row) => <Preview row={row} locale={locale} channel={channel} />}
        />
      )}
    />
  );
}

function Preview({
  row,
  locale,
  channel,
}: {
  readonly row: Template;
  readonly locale: Filter['locale'];
  readonly channel: Filter['channel'];
}) {
  const language = locale === 'hi_IN' ? 'hi' : 'en';
  return (
    <>
      <span className="kicker">
        {channels[channel]} · {locales[locale]} · {labelOf(row.category)}
      </span>
      <h2>{row.key}</h2>
      <Stamp row={row} />
      {row.text === null ? (
        <p className="delivery-empty">This version withdrew the template. It has no wording.</p>
      ) : (
        <>
          <p lang={language} className="delivery-words">
            {row.text.body}
          </p>
          <p>
            Variables &nbsp; <code>{row.text.parameters.join(', ') || 'None'}</code>
          </p>
          <h3>Sample preview</h3>
          {row.text.sample === null ? (
            <Notice error>Check the placeholders. This version could not be rendered.</Notice>
          ) : (
            <p className="delivery-words" lang={language}>
              {row.text.sample}
            </p>
          )}
          <small>
            Sample values only. Nothing is sent. This preview does not record an approval.
          </small>
        </>
      )}
    </>
  );
}

function Stamp({ row }: { readonly row: Rule | Template }) {
  return (
    <p className="delivery-stamp">
      Version {row.version} · {formatDateTime(row.effectiveFrom)}
      {row.isSynthetic ? ' · Sample' : ''}
    </p>
  );
}

const readRules = () => call('deliveryRules', {});
function Rules({ stepUp, now, sample }: Ceremony & { readonly sample: boolean }) {
  const panel = usePanel(readRules);
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={(first) =>
        first.items.length === 0 ? (
          sample ? (
            <FirstDelivery stepUp={stepUp} now={now} />
          ) : (
            <p className="delivery-empty">
              No delivery rule is in force. Buyer SMS fallback awaits confirmation.
            </p>
          )
        ) : (
          <Versions
            initial={first}
            more={(before) => call('deliveryRules', { before })}
            empty="No delivery rule is in force. Messages cannot be queued."
            name={() => 'notification.delivery'}
            state={(_, i) => (i === 0 ? 'Latest' : 'Earlier')}
            detail={(row) => <Policy row={row} />}
          />
        )
      }
    />
  );
}

function Policy({ row }: { readonly row: Rule }) {
  return (
    <>
      <span className="kicker">notification.delivery</span>
      <h2>Delivery rules</h2>
      <Stamp row={row} />
      <PolicyBody row={row} />
    </>
  );
}

interface Page<T, C> {
  readonly items: T[];
  readonly next: C | null;
}
function Versions<T extends Rule | Template, C>({
  initial,
  more,
  empty,
  name,
  state,
  detail,
}: {
  readonly initial: Page<T, C>;
  readonly more: (cursor: C) => Promise<Page<T, C>>;
  readonly empty: string;
  readonly name: (row: T) => string;
  readonly state: (row: T, index: number) => string;
  readonly detail: (row: T) => ReactNode;
}) {
  const [page, set] = useState(initial);
  const [index, select] = useState(0);
  const [busy, working] = useState(false);
  const [error, fail] = useState<string>();
  const current = page.items[index];
  async function append() {
    if (page.next === null || busy) return;
    working(true);
    fail(undefined);
    try {
      const next = await more(page.next);
      set({ ...next, items: [...page.items, ...next.items] });
    } catch (reason) {
      fail(errorMessage(reason));
    } finally {
      working(false);
    }
  }
  if (current === undefined) return <p className="delivery-empty">{empty}</p>;
  return (
    <div className="delivery-split">
      <div>
        <ul aria-label="Approved versions">
          {page.items.map((row, i) => (
            <li key={name(row) + '@' + String(row.version)}>
              <button
                type="button"
                aria-pressed={index === i}
                onClick={() => {
                  select(i);
                }}
              >
                <code>{name(row)}</code>
                <span>
                  v{row.version}
                  {row.isSynthetic ? ' · Sample' : ''}
                </span>
                <strong>{state(row, i)}</strong>
              </button>
            </li>
          ))}
        </ul>
        {error && <Notice error>{error}</Notice>}
        {page.next !== null && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              void append();
            }}
          >
            More versions
          </Button>
        )}
      </div>
      <article aria-label="Version details" aria-live="polite">
        {detail(current)}
      </article>
    </div>
  );
}
