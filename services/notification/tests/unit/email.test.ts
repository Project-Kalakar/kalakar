import { describe, expect, it } from '@jest/globals';
import { Personal } from '@kalakar/privacy';
import { emailFrom, sesEmail, splitMessage } from '../../src/infrastructure/email.js';
import type { OutgoingMessage } from '../../src/application/ports.js';

// Task 2.34 (decision 0088): the e-mail adapter. Every address and word is invented (§B14).
const message = (over: Partial<OutgoingMessage> = {}): OutgoingMessage => ({
  sendKey: 'notif_01KCX0000000000000000000A1/email/payout.released@1',
  to: Personal.of('maker@example.test'),
  templateKey: 'payout.released',
  templateVersion: 1,
  locale: 'en_IN',
  text: 'Sample subject\n\nSample body, line one.\nLine two.',
  params: [],
  isSynthetic: true,
  ...over,
});

describe('splitMessage', () => {
  it('takes the first line as the subject and the rest as the body (R-0042)', () => {
    expect(splitMessage('  Sample subject  \n\nLine one.\nLine two.\n')).toEqual({
      subject: 'Sample subject',
      body: 'Line one.\nLine two.',
    });
  });

  it('skips blank lines before the subject, and repeats a one-line message as its body', () => {
    expect(splitMessage('\n\n  Only line ')).toEqual({ subject: 'Only line', body: 'Only line' });
  });

  it('keeps a subject to 200 characters', () => {
    expect(splitMessage(`${'x'.repeat(250)}\nbody`).subject).toHaveLength(200);
  });
});

describe('sesEmail', () => {
  const sent: unknown[] = [];
  const answering = (answer: () => Promise<unknown>) => ({
    send: (command: { input: unknown }) => {
      sent.push(command.input);
      return answer();
    },
  });
  const failing = (name: string, status = 400) =>
    answering(() =>
      Promise.reject(
        Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } }),
      ),
    );

  it('sends the words from the sender to the address, tagged with the send key', async () => {
    sent.length = 0;
    const provider = sesEmail(
      answering(() => Promise.resolve({ MessageId: 'ses-sample-1' })),
      'Kalakar <hello@example.test>',
    );
    expect(await provider.send(message())).toEqual({
      kind: 'accepted',
      providerMessageId: 'ses-sample-1',
    });
    expect(sent).toEqual([
      {
        FromEmailAddress: 'Kalakar <hello@example.test>',
        Destination: { ToAddresses: ['maker@example.test'] },
        Content: {
          Simple: {
            Subject: { Data: 'Sample subject', Charset: 'UTF-8' },
            Body: { Text: { Data: 'Sample body, line one.\nLine two.', Charset: 'UTF-8' } },
          },
        },
        EmailTags: [
          { Name: 'send_key', Value: 'notif_01KCX0000000000000000000A1_email_payout_released_1' },
          { Name: 'template', Value: 'payout_released' },
        ],
      },
    ]);
  });

  it.each([
    ['MessageRejected', 400],
    ['BadRequestException', 400],
    ['MailFromDomainNotVerifiedException', 400],
    ['NotFoundException', 404],
  ])('reports %s as refused by the provider', async (name, status) => {
    expect(await sesEmail(failing(name, status), 'a@example.test').send(message())).toEqual({
      kind: 'refused',
      code: 'NOTIFY.PROVIDER_REJECTED',
    });
  });

  it.each([
    ['TooManyRequestsException', 429],
    ['SendingPausedException', 400],
    ['AccountSuspendedException', 400],
    ['LimitExceededException', 400],
    ['InternalServiceError', 500],
    ['TimeoutError', 0],
  ])('reports %s as may-have-gone, to be tried again', async (name, status) => {
    expect(await sesEmail(failing(name, status), 'a@example.test').send(message())).toEqual({
      kind: 'transient',
    });
  });

  it('reports an answer with no message ID as may-have-gone', async () => {
    expect(
      await sesEmail(
        answering(() => Promise.resolve({})),
        'a@example.test',
      ).send(message()),
    ).toEqual({ kind: 'transient' });
  });
});

describe('emailFrom (the settings)', () => {
  const base = { KALAKAR_ENV: 'development' };
  const local = {
    ...base,
    NOTIFICATION_EMAIL: 'local',
    NOTIFICATION_EMAIL_FROM: 'Kalakar <hello@example.test>',
    NOTIFICATION_MAIL_S3_ENDPOINT: 'http://127.0.0.1:9000',
    NOTIFICATION_MAIL_S3_ACCESS_KEY_ID: 'sample-key',
    NOTIFICATION_MAIL_S3_SECRET_ACCESS_KEY: 'sample-secret',
    NOTIFICATION_MAIL_BUCKET: 'kalakar-dev-mail',
  };

  it('gives no e-mail channel when none is set', () => {
    expect(emailFrom(base)).toBeUndefined();
    expect(emailFrom({ ...base, NOTIFICATION_EMAIL: ' ' })).toBeUndefined();
  });

  it('gives the local stand-in in development, and SES when asked for', () => {
    expect(emailFrom(local)).toBeDefined();
    expect(
      emailFrom({
        KALAKAR_ENV: 'production',
        NOTIFICATION_EMAIL: 'ses',
        NOTIFICATION_EMAIL_FROM: 'Kalakar <hello@example.test>',
      }),
    ).toBeDefined();
  });

  it.each([
    [
      'the stand-in in production',
      { ...local, KALAKAR_ENV: undefined },
      'NOTIFY.LOCAL_EMAIL_REFUSED',
    ],
    ['SES with no sender', { ...base, NOTIFICATION_EMAIL: 'ses' }, 'NOTIFY.EMAIL_NOT_CONFIGURED'],
    [
      'the stand-in with no bucket',
      { ...local, NOTIFICATION_MAIL_BUCKET: '' },
      'NOTIFY.EMAIL_NOT_CONFIGURED',
    ],
    [
      'the stand-in with no key',
      { ...local, NOTIFICATION_MAIL_S3_SECRET_ACCESS_KEY: undefined },
      'NOTIFY.EMAIL_NOT_CONFIGURED',
    ],
    [
      'a provider of another name, every other setting given',
      { ...local, NOTIFICATION_EMAIL: 'smtp' },
      'NOTIFY.EMAIL_NOT_CONFIGURED',
    ],
  ])('refuses %s', (_what, env, code) => {
    expect(() => emailFrom(env)).toThrow(expect.objectContaining({ code }));
  });
});
