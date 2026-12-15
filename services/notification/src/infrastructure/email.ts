import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { environment } from '@kalakar/contracts';
import type { ChannelProvider, ProviderAnswer } from '../application/ports.js';
import { NotificationError } from '../domain/errors.js';

// Task 2.34 (decision 0088): e-mail through Amazon SES at deploy, and a local stand-in until then
// (decision 0052). DM-16's templates have no subject (request R-0042): the first line of the words is
// the subject and the rest the body.

const SUBJECT_MAX = 200;

export function splitMessage(text: string): { readonly subject: string; readonly body: string } {
  const lines = text.split('\n').map((line) => line.trimEnd());
  const first = lines.findIndex((line) => line.trim() !== '');
  const subject = (lines[first] ?? '').trim().slice(0, SUBJECT_MAX);
  const body = lines
    .slice(first + 1)
    .join('\n')
    .trim();
  return { subject, body: body === '' ? subject : body };
}

/** SES tag values hold letters, digits, `_` and `-` only. */
const tag = (value: string): string => value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 256);

/** What SES's refusals mean: the message itself was refused, or nothing is known yet. */
const REFUSED = new Set([
  'MessageRejected',
  'BadRequestException',
  'MailFromDomainNotVerifiedException',
  'NotFoundException',
]);

/**
 * Amazon SES (v2). SES keeps no idempotency key, so a send that may have gone and is tried again could
 * reach the person twice; the send key travels as a tag, so a person can find both.
 */
export function sesEmail(client: Pick<SESv2Client, 'send'>, from: string): ChannelProvider {
  return {
    async send(message): Promise<ProviderAnswer> {
      const { subject, body } = splitMessage(message.text);
      try {
        const answer = await client.send(
          new SendEmailCommand({
            FromEmailAddress: from,
            Destination: { ToAddresses: [message.to.reveal()] },
            Content: {
              Simple: {
                Subject: { Data: subject, Charset: 'UTF-8' },
                Body: { Text: { Data: body, Charset: 'UTF-8' } },
              },
            },
            EmailTags: [
              { Name: 'send_key', Value: tag(message.sendKey) },
              { Name: 'template', Value: tag(message.templateKey) },
            ],
          }),
        );
        const id = answer.MessageId;
        return id === undefined
          ? { kind: 'transient' }
          : { kind: 'accepted', providerMessageId: id };
      } catch (error) {
        const name = error instanceof Error ? error.name : '';
        return REFUSED.has(name)
          ? { kind: 'refused', code: 'NOTIFY.PROVIDER_REJECTED' }
          : { kind: 'transient' };
      }
    },
  };
}

/**
 * The development stand-in: the message as a plain-text e-mail in a development bucket, under its send
 * key, written only if absent, so a retry sends nothing twice. Production refuses it (module).
 */
export function localEmail(
  client: Pick<S3Client, 'send'>,
  bucket: string,
  from: string,
): ChannelProvider {
  return {
    async send(message): Promise<ProviderAnswer> {
      const { subject, body } = splitMessage(message.text);
      const key = `mail/${message.sendKey}.eml`;
      const mail = [
        `From: ${from}`,
        `To: ${message.to.reveal()}`,
        `Subject: ${subject}`,
        `X-Kalakar-Send-Key: ${message.sendKey}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        body,
        '',
      ].join('\r\n');
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: mail,
            ContentType: 'message/rfc822',
            IfNoneMatch: '*',
          }),
        );
      } catch (error) {
        const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode;
        // Already written under this key: the first send stands.
        if (status !== 412) return { kind: 'transient' };
      }
      return { kind: 'accepted', providerMessageId: key };
    },
  };
}

/**
 * The e-mail channel the settings name (`.env.example`): none, Amazon SES (`ses`, the deploy's), or the
 * development stand-in (`local`), which production refuses.
 */
export function emailFrom(
  env: Readonly<Record<string, string | undefined>>,
): ChannelProvider | undefined {
  const kind = env['NOTIFICATION_EMAIL']?.trim();
  if (!kind) return undefined;
  const setting = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new NotificationError('NOTIFY.EMAIL_NOT_CONFIGURED', [name]);
    return value;
  };
  if (kind === 'ses') {
    const named = env['NOTIFICATION_SES_REGION']?.trim();
    const region = named === undefined || named === '' ? 'ap-south-1' : named;
    return sesEmail(new SESv2Client({ region }), setting('NOTIFICATION_EMAIL_FROM'));
  }
  if (kind !== 'local')
    throw new NotificationError('NOTIFY.EMAIL_NOT_CONFIGURED', ['NOTIFICATION_EMAIL']);
  if (environment(env) === 'production') throw new NotificationError('NOTIFY.LOCAL_EMAIL_REFUSED');
  const client = new S3Client({
    region: 'ap-south-1',
    endpoint: setting('NOTIFICATION_MAIL_S3_ENDPOINT'),
    forcePathStyle: true,
    credentials: {
      accessKeyId: setting('NOTIFICATION_MAIL_S3_ACCESS_KEY_ID'),
      secretAccessKey: setting('NOTIFICATION_MAIL_S3_SECRET_ACCESS_KEY'),
    },
  });
  return localEmail(
    client,
    setting('NOTIFICATION_MAIL_BUCKET'),
    setting('NOTIFICATION_EMAIL_FROM'),
  );
}
