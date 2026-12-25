import { afterEach, expect, it, jest } from '@jest/globals';
import { GET } from '../../src/app/api/buyer/videos/[asset]/[profile]/route';

const asset = 'asset_01MANDDVS5EJSTX9XPC0DDV5QT';
function request(profile = '480p', ref = asset) {
  return GET(
    new Request('http://localhost/fixture', {
      headers: {
        range: 'bytes=1-2',
        cookie: 'a=b',
        authorization: 'Bearer synthetic',
        origin: 'http://localhost',
      },
    }),
    { params: Promise.resolve({ asset: ref, profile }) },
  );
}

afterEach(() => {
  jest.restoreAllMocks();
});

it('passes only a byte window and returns just the media headers', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(new Uint8Array([1, 2]), {
      status: 206,
      headers: {
        'content-length': '2',
        'content-type': 'video/mp4',
        'content-range': 'bytes 1-2/8',
        'set-cookie': 'a=b',
        'cache-control': 'public',
      },
    }),
  );
  const response = await request();
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [path, options] = fetcher.mock.calls[0] ?? [];
  expect(typeof path === 'string' && path.endsWith('/api/buyer/videos/' + asset + '/480p')).toBe(
    true,
  );
  expect(options).toMatchObject({ cache: 'no-store', redirect: 'error' });
  expect(options?.headers).toEqual({ 'accept-encoding': 'identity', range: 'bytes=1-2' });
  expect(response.status).toBe(206);
  expect(response.headers.get('content-range')).toBe('bytes 1-2/8');
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.has('set-cookie')).toBe(false);
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2]));
});

it('blocks other keys, cancels unexpected replies and carries no upstream error body', async () => {
  const fetcher = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('unexpected request'));
  for (const r of [request('master'), request('poster', '..'), request('480p/../master')]) {
    expect((await r).status).toBe(404);
  }
  expect(fetcher).not.toHaveBeenCalled();
  for (const [status, expected, headers] of [
    [206, 502, { 'content-type': 'video/mp4', 'content-length': '1' }],
    [
      206,
      502,
      { 'content-type': 'text/html', 'content-range': 'bytes 1-1/8', 'content-length': '1' },
    ],
    [200, 502, { 'content-type': 'video/mp4' }],
    [302, 502, { location: '/elsewhere' }],
    [404, 404, {}],
    [416, 416, { 'content-range': 'bytes */8' }],
  ] as const) {
    const upstream = new Response('x', { status, headers });
    fetcher.mockResolvedValueOnce(upstream);
    const reply = await request();
    expect(reply.status).toBe(expected);
    expect(await reply.text()).toBe('');
    expect(upstream.bodyUsed).toBe(true);
    expect(reply.headers.has('location')).toBe(false);
    expect(reply.headers.get('content-range')).toBe(status === 416 ? 'bytes */8' : null);
  }
});
