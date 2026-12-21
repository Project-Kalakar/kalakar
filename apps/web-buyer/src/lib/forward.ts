/**
 * Passes a browser's request for a buyer's own route (sign-in, the session; decision 0091) to the
 * BFF and its answer back, cookies and redirects included: the buyer's cookies live on this site's
 * address, and only the BFF reads them. The BFF's address is read when the request comes, so one
 * build serves any deployment.
 */
const PASSED_ON = ['cookie', 'origin', 'sec-fetch-site', 'user-agent', 'accept', 'content-type'];
const PASSED_BACK = [
  'content-type',
  'location',
  'cache-control',
  'retry-after',
  'content-security-policy',
];

export async function forward(request: Request, path: string): Promise<Response> {
  const origin = process.env['BUYER_API_ORIGIN'] ?? 'http://127.0.0.1:3000';
  const headers = new Headers();
  for (const name of PASSED_ON) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const search = new URL(request.url).search;
  const upstream = await fetch(`${origin}/api/buyer${path}${search}`, {
    method: request.method,
    headers,
    ...(request.method === 'GET' ? {} : { body: await request.arrayBuffer() }),
    redirect: 'manual',
    cache: 'no-store',
  });
  const back = new Headers({ 'x-content-type-options': 'nosniff' });
  for (const name of PASSED_BACK) {
    const value = upstream.headers.get(name);
    if (value !== null) back.set(name, value);
  }
  for (const cookie of upstream.headers.getSetCookie()) back.append('set-cookie', cookie);
  const empty = upstream.status === 204 || upstream.status === 303;
  return new Response(empty ? null : upstream.body, { status: upstream.status, headers: back });
}
