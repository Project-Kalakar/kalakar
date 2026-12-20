import type { BffRequest, BffResponse, GiftingContract } from '@kalakar/contracts';
import { giftingInput, giftingReceipt } from '@kalakar/contracts/buyer';
import { Personal } from '@kalakar/privacy';

export async function gifting(
  request: BffRequest,
  origin: string,
  desk: () => GiftingContract,
): Promise<BffResponse> {
  const headers = { 'cache-control': 'no-store' };
  if (
    request.browser?.origin !== origin ||
    (request.browser.fetchSite !== undefined && request.browser.fetchSite !== 'same-origin')
  )
    return { status: 403, headers };
  const parsed = giftingInput.safeParse(request.body);
  if (!parsed.success) return { status: 400, headers };
  const { name, email, phone, company, message, nonce, ...rest } = parsed.data;
  const receipt = await desk().receive(
    {
      ...rest,
      name: Personal.of(name),
      email: Personal.of(email),
      phone: Personal.of(phone),
      company: Personal.of(company),
      message: Personal.of(message),
      nonce: Personal.of(nonce),
    },
    request.correlationId,
  );
  return receipt === null
    ? { status: 400, headers }
    : { status: 200, headers, body: giftingReceipt.parse(receipt) };
}
