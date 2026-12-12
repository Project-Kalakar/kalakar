/**
 * A picture's public copy, passed on from the BFF (decision 0040: no CDN until hosting). The BFF's
 * address is read when the request comes, so one build serves any deployment.
 */
const SAFE = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ asset: string; profile: string }> },
): Promise<Response> {
  const { asset, profile } = await params;
  if (!SAFE.test(asset) || !SAFE.test(profile)) return new Response(null, { status: 404 });
  const origin = process.env['BUYER_API_ORIGIN'] ?? 'http://127.0.0.1:3000';
  const upstream = await fetch(`${origin}/api/buyer/pictures/${asset}/${profile}`, {
    cache: 'no-store',
  });
  if (!upstream.ok) return new Response(null, { status: upstream.status === 404 ? 404 : 502 });
  return new Response(upstream.body, {
    status: 200,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'cache-control': upstream.headers.get('cache-control') ?? 'public, max-age=300',
      'x-content-type-options': 'nosniff',
    },
  });
}
