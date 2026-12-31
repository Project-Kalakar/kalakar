import { createHash } from 'node:crypto';
import type { TemplateOption, TemplateProposal, TemplatePreview } from '@kalakar/contracts';
import { redactText } from '@kalakar/privacy';
import { NotificationError } from '../domain/errors.js';
import { splitMessage } from '../infrastructure/email.js';
import { render, renderedSha256 } from './rules.js';

// Only events already consumed in events/consumers.ts. Omit optional data,
// since a missing field would prevent the notification from being created.
export const buyerKeys = ['invoice.issued', 'payment.failed', 'refund.completed'] as const;
export const events = [
  { key: 'identity.mfa_enrolled', category: 'account_security', parameters: ['user'] },
  { key: 'artisan.status_changed', category: 'order_updates', parameters: ['artisan'] },
  { key: 'batch.sealed', category: 'order_updates', parameters: ['batch', 'departure_date'] },
  { key: 'batch.discrepancy', category: 'order_updates', parameters: ['batch', 'reason'] },
  { key: 'hub.qc_failed', category: 'order_updates', parameters: ['piece', 'reason'] },
  { key: 'hub.damage', category: 'order_updates', parameters: ['piece', 'noticed_date'] },
  {
    key: 'payout.scheduled',
    category: 'payouts',
    parameters: ['payout', 'piece', 'amount_minor', 'due_date'],
  },
  {
    key: 'payout.released',
    category: 'payouts',
    parameters: ['payout', 'piece', 'amount_minor', 'released_date'],
  },
  ...buyerKeys.map((key) => ({
    key,
    category: 'order_updates',
    parameters: ['order', 'event_date'],
  })),
];

export const invalid = () => new NotificationError('NOTIFY.TEMPLATE_WORDS');
export const stale = () => new NotificationError('NOTIFY.TEMPLATE_STALE');

function parametersIn(body: string, available: readonly string[]) {
  const normalized = body.normalize('NFKC');
  if (
    !body.trim() ||
    !body.isWellFormed() ||
    redactText(normalized) !== normalized ||
    /[@<>]|\b(?:https?:|www\.|mailto:|tel:)|\b[\w-]+\.[a-z]{2,}\b|\b[a-z]+_[0-9a-z]{26}\b/iu.test(
      normalized,
    ) ||
    (normalized.match(/\p{Nd}/gu)?.length ?? 0) >= 7 ||
    /[\p{Cc}\p{Bidi_Control}\u200b\ufeff]/u.test(body.replaceAll('\n', ''))
  )
    throw invalid();
  const params = new Set<string>();
  const literal = body.replace(/\{\{([a-z][a-z0-9_]{0,39})\}\}/g, (_match, name: string) => {
    if (!available.includes(name)) throw invalid();
    params.add(name);
    return '';
  });
  if (/[{}]/u.test(literal)) throw invalid();
  return [...params];
}

export function previewWords(input: TemplateProposal, option: TemplateOption, author: string) {
  const { body, key, channel, locale, version, ruleVersion } = input;
  if (
    key !== option.key ||
    version !== option.version ||
    ruleVersion !== option.ruleVersion ||
    body === option.previous
  )
    throw stale();
  const parameters = body === null ? [] : parametersIn(body, option.parameters);
  const text =
    body === null
      ? ['Withdraw', key, channel, locale, 'v' + (version - 1).toString()].join(' ')
      : render(
          body,
          parameters.map((name) => ({ name, value: '⟦' + name + '⟧' })),
        );
  if (text === null) throw invalid();
  const mail = channel === 'email' && body !== null ? splitMessage(text) : null;
  // Keep the subject literal. A variable length field could be truncated by the adapter.
  if (mail && (mail.subject !== text.trim().split('\n')[0]?.trim() || mail.subject.includes('⟦')))
    throw invalid();
  const content = {
    key,
    channel,
    locale,
    version,
    ruleVersion,
    category: option.category,
    author,
    isSynthetic: true,
    body,
    parameters,
    rendered: mail?.body ?? text,
    emailSubject: mail?.subject ?? null,
    renderedSha256: renderedSha256(text),
  } satisfies Omit<TemplatePreview, 'expiresAt' | 'subjectRef' | 'requestId'>;
  const hash = createHash('sha256').update(JSON.stringify(content), 'utf8').digest('hex');
  return { ...content, subjectRef: 'notification.template/' + hash, hash };
}
