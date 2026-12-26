import { useCallback, useState } from 'react';
import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Notice } from '@kalakar/ui';
import { call } from './api.js';
import { useForm } from './forms.js';
import { labelOf, PanelResult, usePanel } from './panel.js';
import './template-writing.css';

type Option = AdminOutput<'templateOptions'>[number];
type Scope = AdminInput<'templateOptions'>;
type Ticket = AdminInput<'previewTemplate'>;
type Preview = AdminOutput<'previewTemplate'>;
type StepUp = () => void;
type Compose = Scope & { readonly stepUp: StepUp };
const language = { en_IN: 'English', hi_IN: 'Hindi' };
const medium = { in_app: 'In app', whatsapp: 'WhatsApp', email: 'Email', sms: 'SMS' };
const title = (key: string) => key.split('.').map(labelOf).join(' · ');

export function TemplateWriter({ channel, locale, stepUp }: Compose) {
  const [open, show] = useState(false);
  const [asked, sent] = useState<string>();
  const load = useCallback(() => call('templateOptions', { channel, locale }), [channel, locale]);
  if (asked !== undefined)
    return (
      <Notice>
        Request {asked} is waiting for another reviewer. After approval, open Approvals → Your
        requests to put the sample version in force.
      </Notice>
    );
  if (!open)
    return (
      <div>
        <Button
          variant="secondary"
          onClick={() => {
            show(true);
          }}
        >
          Write sample wording
        </Button>
      </div>
    );
  return (
    <article className="template-writing">
      <div className="writing-heading">
        <h2>Sample wording</h2>
        <Button
          variant="secondary"
          onClick={() => {
            show(false);
          }}
        >
          Close editor
        </Button>
      </div>
      <div className="kicker">
        {medium[channel]} · {language[locale]}
      </div>
      <Options
        key={channel + locale}
        load={load}
        channel={channel}
        locale={locale}
        stepUp={stepUp}
        sent={sent}
      />
    </article>
  );
}

type Writer = Compose & { readonly sent: (id: string) => void };
function Options({ load, ...props }: Writer & { readonly load: () => Promise<Option[]> }) {
  const panel = usePanel(load);
  const [event, pick] = useState('');
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={(rows) => {
        const selected = rows.find((row) => row.key === event);
        return rows.length === 0 ? (
          <p className="delivery-empty">
            {props.channel === 'in_app'
              ? 'No messages are available. Check that the sample delivery rule is in force.'
              : 'No messages are available. Check the delivery rule and publish the in-app version in this language first.'}
          </p>
        ) : (
          <>
            <label>
              Message event
              <select
                value={event}
                onChange={(e) => {
                  pick(e.target.value);
                }}
              >
                <option value="">Choose an event</option>
                {rows.map((row) => (
                  <option key={row.key} value={row.key}>
                    {title(row.key)} · v{row.version}
                  </option>
                ))}
              </select>
            </label>
            {selected && <Composer key={selected.key} option={selected} {...props} />}
          </>
        );
      }}
    />
  );
}

function Composer({ option, locale, channel, stepUp, sent }: Writer & { readonly option: Option }) {
  const [body, write] = useState(option.previous ?? '');
  const [withdraw, retire] = useState(false);
  const form = useForm(async () => {
    const ticket = await call('requestTemplate', {
      key: option.key,
      channel,
      locale,
      version: option.version,
      ruleVersion: option.ruleVersion,
      body: withdraw ? null : body,
    });
    sent(ticket.requestId);
  }, stepUp);
  const changed = withdraw || (body.trim() !== '' && body !== option.previous);
  return (
    <form className="writing-compose" onSubmit={form.submit}>
      <div>
        <strong>{labelOf(option.category)}</strong> · Delivery rule v{option.ruleVersion} · Proposed
        v{option.version}
      </div>
      {option.previous !== null && (
        <label>
          <input
            type="checkbox"
            checked={withdraw}
            disabled={form.busy}
            onChange={(e) => {
              retire(e.target.checked);
            }}
          />{' '}
          Withdraw the current wording
        </label>
      )}
      {withdraw ? (
        <Notice>
          New notifications will stop using this version. Its history stays available.
        </Notice>
      ) : (
        <>
          <div className="writing-layout">
            <div>
              <label>
                Message in {language[locale]}
                <textarea
                  lang={locale === 'hi_IN' ? 'hi' : 'en'}
                  required
                  maxLength={4000}
                  value={body}
                  onChange={(e) => {
                    write(e.target.value);
                  }}
                  disabled={form.busy}
                  rows={6}
                  autoComplete="off"
                  aria-describedby="wording-guidance"
                />
              </label>
              <small id="wording-guidance">
                Use sample words only. Leave out names, contact details, links and real figures.
                {channel === 'email'
                  ? ' Use a fixed first line of up to 200 characters as the subject.'
                  : ''}
              </small>
            </div>
            <aside>
              <h3>Available fields</h3>
              <p>Insert a field where its value should appear.</p>
              {option.parameters.length > 0 ? (
                <div className="writing-fields">
                  {option.parameters.map((name) => (
                    <button
                      type="button"
                      disabled={form.busy}
                      key={name}
                      onClick={() => {
                        write((old) => old + '{{' + name + '}}');
                      }}
                    >
                      {'{{' + name + '}}'}
                    </button>
                  ))}
                </div>
              ) : (
                <p>This version has no fields.</p>
              )}
              {option.parameters.includes('amount_minor') && <small>Amounts are in paise.</small>}
            </aside>
          </div>
        </>
      )}
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      <p>Another reviewer must read the sample before approval. No test message is sent.</p>
      <div>
        <Button type="submit" disabled={form.busy || !changed}>
          {withdraw ? 'Request withdrawal' : 'Request template review'}
        </Button>
      </div>
    </form>
  );
}

type Action = 'approve' | 'activate' | 'inspect';
interface ReviewProps {
  readonly ticket: Ticket;
  readonly action: Action;
  readonly stepUp: StepUp;
  readonly done: () => void;
}
export function TemplateReview(props: ReviewProps) {
  const [open, read] = useState(false);
  if (!open)
    return (
      <Button
        variant="secondary"
        onClick={() => {
          read(true);
        }}
      >
        Read message preview
      </Button>
    );
  return <Read {...props} />;
}
function Read(props: ReviewProps) {
  const { requestId, subjectRef } = props.ticket;
  const load = useCallback(
    () => call('previewTemplate', { requestId, subjectRef }),
    [requestId, subjectRef],
  );
  const panel = usePanel(load);
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={(preview) =>
        preview.subjectRef === subjectRef &&
        preview.requestId === requestId &&
        preview.isSynthetic ? (
          <Decision key={preview.renderedSha256} preview={preview} {...props} />
        ) : (
          <div>
            <Notice error>The preview does not match this request.</Notice>
            <Button variant="secondary" onClick={panel.reload}>
              Reload preview
            </Button>
          </div>
        )
      }
    />
  );
}
function Decision({ preview, action, stepUp, done }: ReviewProps & { readonly preview: Preview }) {
  const { requestId, subjectRef, renderedSha256 } = preview;
  const form = useForm(async () => {
    if (action === 'approve')
      await call('approveTemplate', { requestId, subjectRef, renderedSha256 });
    else if (action === 'activate') await call('activateTemplate', { requestId, subjectRef });
    else return;
    done();
  }, stepUp);
  const withdrawing = preview.body === null;
  return (
    <div className="writing-review">
      <span className="kicker">
        Sample · {medium[preview.channel]} · {language[preview.locale]} · v{preview.version}
      </span>
      <h3>{title(preview.key)}</h3>
      <p>
        {labelOf(preview.category)} · Delivery rule v{preview.ruleVersion}
      </p>
      {withdrawing ? (
        <Notice>
          Withdraw version {preview.version - 1} for new notifications. Its history will remain
          available.
        </Notice>
      ) : (
        <>
          <p>Brackets mark sample fields. No message is sent for this review.</p>
          <div className="delivery-words" lang={preview.locale === 'hi_IN' ? 'hi' : 'en'}>
            {preview.emailSubject !== null && <strong>{preview.emailSubject}</strong>}
            <p>{preview.rendered}</p>
          </div>
          <details>
            <summary>Original wording</summary>
            <p className="delivery-words">{preview.body}</p>
          </details>
        </>
      )}
      {action !== 'inspect' && (
        <form onSubmit={form.submit}>
          <label>
            <input type="checkbox" required />{' '}
            {withdrawing
              ? 'I have checked the version to withdraw.'
              : 'I have read the rendered wording.'}
          </label>
          {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
          <Button type="submit" disabled={form.busy}>
            {action === 'approve'
              ? withdrawing
                ? 'Approve withdrawal'
                : 'Approve wording'
              : withdrawing
                ? 'Withdraw wording'
                : 'Activate wording'}
          </Button>
        </form>
      )}
    </div>
  );
}
