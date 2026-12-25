// Pass just the requested window. Never forward credentials or redirects to storage.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ asset: string; profile: string }> },
): Promise<Response> {
  const { asset, profile } = await params;
  const missing = () =>
    new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  if (
    !/^asset_[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(asset) ||
    !['poster', '480p', '720p'].includes(profile)
  )
    return missing();
  const origin = process.env['BUYER_API_ORIGIN'] ?? 'http://127.0.0.1:3000';
  const range = request.headers.get('range');
  const upstream = await fetch(origin + '/api/buyer/videos/' + asset + '/' + profile, {
    cache: 'no-store',
    redirect: 'error',
    signal: request.signal,
    headers: { 'accept-encoding': 'identity', ...(range !== null && { range }) },
  });
  const headers = new Headers({
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
  });
  const contentRange = upstream.headers.get('content-range');
  if (upstream.status === 416) {
    await upstream.body?.cancel();
    if (contentRange && /^bytes \*\/\d+$/.test(contentRange))
      headers.set('content-range', contentRange);
    return new Response(null, { status: 416, headers });
  }
  const type = profile === 'poster' ? 'image/jpeg' : 'video/mp4';
  const length = upstream.headers.get('content-length');
  if (
    ![200, 206].includes(upstream.status) ||
    upstream.headers.get('content-type') !== type ||
    !length ||
    !/^\d+$/.test(length) ||
    (upstream.status === 206 && (!contentRange || !/^bytes \d+-\d+\/\d+$/.test(contentRange)))
  ) {
    await upstream.body?.cancel();
    if (upstream.status === 404) return missing();
    return new Response(null, { status: 502, headers });
  }
  if (upstream.status === 206 && contentRange) headers.set('content-range', contentRange);
  headers.set('content-length', length);
  headers.set('content-type', type);
  return new Response(upstream.body, { status: upstream.status, headers });
}
