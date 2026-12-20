import { expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import type { BffRequest, GiftingSubmission } from '@kalakar/contracts';
import { GIFTING_NOTICE } from '@kalakar/contracts/buyer';
import { newId, toDisplayId } from '@kalakar/ids';
import { buyerBff } from '../../src/routes.js';
import { gifting } from '../../src/gifting.js';

const origin = 'http://localhost:3100';
const browser = {
  cookie: undefined,
  host: undefined,
  origin,
  fetchSite: 'same-origin',
  adminRequest: false,
  ip: null,
  userAgent: null,
};
const body = {
  name: 'Sample contact',
  company: 'Sample company',
  email: 'lead@example.test',
  phone: '9123456789',
  message: 'Sample brief',
  occasion: 'Diwali',
  date: '2030-05-05',
  count: 25,
  consent: true,
  notice: GIFTING_NOTICE,
  nonce: randomUUID(),
};
const request: BffRequest = {
  method: 'POST',
  path: '/gifting',
  caller: null,
  browser,
  body,
  query: {},
  correlationId: toDisplayId('req', newId('req')),
};
it('hides the form and refuses intake when synthetic records are excluded', async () => {
  const unused = (): never => {
    throw new Error('unexpected service call');
  };
  const bff = buyerBff(
    {
      confidence: unused,
      catalogue: unused,
      pieces: unused,
      artisans: unused,
      media: unused,
      provenance: unused,
      search: unused,
    },
    { includeSynthetic: false },
    { auth: unused, siteOrigin: origin, gifting: unused },
  );
  expect((await bff.handle(request)).status).toBe(404);
  expect(
    (await bff.handle({ ...request, method: 'GET', path: '/gifting-mode', body: undefined })).body,
  ).toEqual({ sample: false });
});
const reference = toDisplayId('req', newId('req'));
it('passes personal values only in wrappers and returns only a non-cacheable reference', async () => {
  const receive = jest
    .fn<(form: GiftingSubmission, id: string) => Promise<{ reference: string }>>()
    .mockResolvedValue({ reference });
  const response = await gifting(request, origin, () => ({ receive }));
  expect(response).toEqual({
    status: 200,
    headers: { 'cache-control': 'no-store' },
    body: { reference },
  });
  const call = receive.mock.calls[0];
  if (call === undefined) throw new Error('Missing submission');
  const [form, id] = call;
  expect(id).toBe(request.correlationId);
  for (const key of ['name', 'company', 'email', 'phone', 'message', 'nonce'] as const) {
    expect(form[key].reveal()).toBe(body[key]);
    expect(JSON.stringify(form)).not.toContain(body[key]);
  }
  expect(form.count).toBe(25);
  expect(
    (await gifting(request, origin, () => ({ receive: () => Promise.resolve(null) }))).status,
  ).toBe(400);
});
it('requires a matching browser origin and refuses cross-site posts', async () => {
  for (const over of [
    { origin: undefined },
    { origin: 'https://elsewhere.test' },
    { fetchSite: 'cross-site' },
  ]) {
    const res = await gifting({ ...request, browser: { ...browser, ...over } }, origin, () => {
      throw new Error('reached desk');
    });
    expect(res.status).toBe(403);
  }
});
it.each([
  { consent: false },
  { consent: 'yes' },
  { notice: 'other' },
  { nonce: 'invalid' },
  { company: ' ' },
  { name: ' ' },
  { email: 'a@example.org' },
  { phone: '111' },
  { occasion: 'other' },
  { date: '2027-02-29' },
  { count: -1 },
  { count: 1.5 },
  { count: 100000 },
  { message: 'a'.repeat(1025) },
  { isSynthetic: false },
])('rejects malformed or non-sample input %# without reflecting it', async (over) => {
  const res = await gifting({ ...request, body: { ...body, ...over } }, origin, () => {
    throw new Error('reached desk');
  });
  expect(res.status).toBe(400);
  expect(res.body).toBeUndefined();
});
