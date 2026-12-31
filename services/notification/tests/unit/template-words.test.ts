import { describe, expect, it } from '@jest/globals';
import { createHash } from 'node:crypto';
import type { TemplateOption, TemplateProposal } from '@kalakar/contracts';
import { events, previewWords } from '../../src/application/template-words.js';

const option: TemplateOption = {
  key: 'sample.event',
  category: 'synthetic',
  parameters: ['piece', 'amount_minor'],
  version: 2,
  ruleVersion: 3,
  previous: 'First sample',
};
const proposal: TemplateProposal = {
  key: option.key,
  version: 2,
  ruleVersion: 3,
  locale: 'hi_IN',
  channel: 'in_app',
  body: 'नमूना {{piece}} · {{amount_minor}} पैसे · {{piece}}',
};
const show = (changes: Partial<TemplateProposal> = {}) =>
  previewWords({ ...proposal, ...changes }, option, 'synthetic writer');
describe('server-rendered preview, no customer values', () => {
  it('only offers fields guaranteed on each consumed event', () => {
    expect(events.map((v) => [v.key, v.category, v.parameters])).toEqual([
      ['identity.mfa_enrolled', 'account_security', ['user']],
      ['artisan.status_changed', 'order_updates', ['artisan']],
      ['batch.sealed', 'order_updates', ['batch', 'departure_date']],
      ['batch.discrepancy', 'order_updates', ['batch', 'reason']],
      ['hub.qc_failed', 'order_updates', ['piece', 'reason']],
      ['hub.damage', 'order_updates', ['piece', 'noticed_date']],
      ['payout.scheduled', 'payouts', ['payout', 'piece', 'amount_minor', 'due_date']],
      ['payout.released', 'payouts', ['payout', 'piece', 'amount_minor', 'released_date']],
      ['invoice.issued', 'order_updates', ['order', 'event_date']],
      ['payment.failed', 'order_updates', ['order', 'event_date']],
      ['refund.completed', 'order_updates', ['order', 'event_date']],
    ]);
  });
  it('keeps repeated fields in the Hindi sample and declares each once', () => {
    const rendered = 'नमूना ⟦piece⟧ · ⟦amount_minor⟧ पैसे · ⟦piece⟧';
    expect(show()).toMatchObject({
      rendered,
      renderedSha256: createHash('sha256').update(rendered).digest('hex'),
      body: proposal.body,
      emailSubject: null,
      parameters: ['piece', 'amount_minor'],
      isSynthetic: true,
    });
  });
  it('commits to the author, locale, channel, category, versions and unmodified words', () => {
    const { subjectRef } = show();
    expect(subjectRef).toMatch(/^notification\.template\/[a-f0-9]{64}$/);
    for (const item of [
      show({ body: String(proposal.body) + ' ' }),
      show({ locale: 'en_IN' }),
      show({ channel: 'sms' }),
      previewWords(proposal, option, 'another writer'),
      previewWords(proposal, { ...option, category: 'other' }, 'synthetic writer'),
      previewWords({ ...proposal, version: 3 }, { ...option, version: 3 }, 'synthetic writer'),
      previewWords(
        { ...proposal, ruleVersion: 4 },
        { ...option, ruleVersion: 4 },
        'synthetic writer',
      ),
    ])
      expect(item.subjectRef).not.toEqual(subjectRef);
  });
  it('uses the exact sender split for email including the single-line fallback', () => {
    const body = '\n Sample subject  \n नमूना {{piece}}\n';
    expect(show({ channel: 'email', body })).toMatchObject({
      emailSubject: 'Sample subject',
      rendered: 'नमूना ⟦piece⟧',
      renderedSha256: createHash('sha256')
        .update('\n Sample subject  \n नमूना ⟦piece⟧\n')
        .digest('hex'),
    });
    expect(show({ channel: 'email', body: 'One sample' })).toMatchObject({
      emailSubject: 'One sample',
      rendered: 'One sample',
    });
    for (const invalid of ['{{piece}}\nBody', 'S'.repeat(201) + '\nBody'])
      expect(() => show({ channel: 'email', body: invalid })).toThrow('NOTIFY.TEMPLATE_WORDS');
  });
  it('never repeats withdrawn words in the bare proposal', () => {
    expect(show({ body: null })).toMatchObject({
      body: null,
      parameters: [],
      emailSubject: null,
      rendered: 'Withdraw sample.event in_app hi_IN v1',
    });
    expect(() =>
      previewWords({ ...proposal, body: null }, { ...option, previous: null }, 'writer'),
    ).toThrow('NOTIFY.TEMPLATE_STALE');
  });
  it.each([
    ' ',
    '{{piece}',
    'piece}}',
    '{{}}',
    '{{unknown}}',
    '{{ piece }}',
    '{{Piece}}',
    '{{{piece}}}',
    'a@example.test',
    'a＠example.test',
    '१२३४५६७',
    '1234567',
    '+91 00000 00000',
    '<a>',
    'https://test',
    'test.example',
    'user_' + 'A'.repeat(26),
    'word\u0000',
    'word\u202e',
    '\ud800',
    'word\u200b',
    'AAAPA0000A',
  ])('refuses unsafe or malformed synthetic input %#', (body) => {
    expect(() => show({ body })).toThrow('NOTIFY.TEMPLATE_WORDS');
  });
  it('rejects a different event, stale version or policy and unchanged wording', () => {
    for (const changes of [
      { key: 'other.key' },
      { version: 3 },
      { ruleVersion: 4 },
      { body: option.previous },
    ])
      expect(() => show(changes)).toThrow('NOTIFY.TEMPLATE_STALE');
  });
});
