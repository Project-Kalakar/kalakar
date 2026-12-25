import type { BffResponse, PublicVideo } from '@kalakar/contracts';
import { BUYER_VIDEO_PATH, type BuyerVideo } from '@kalakar/contracts/buyer';
import { isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import type { Reader } from './compose.js';
import { byteWindow } from './byte-window.js';

export function clipOf({ asset, width, height, durationMs, hasAudio }: PublicVideo): BuyerVideo {
  return { asset, width, height, durationMs, hasAudio };
}

// Check the page that disclosed the video again. A copied URL cannot
// override a withheld maker, unpublished listing or hidden timeline link.
async function onPage(item: PublicVideo, reader: Reader) {
  const { subjectId, usage, depictsPerson } = item;
  if (usage === 'artisan_at_work') {
    const artisan = toDisplayId('artisan', subjectId as Id<'artisan'>);
    return (await reader.makers([artisan])).get(artisan)?.maker.kind === 'shown';
  }
  const piece = toDisplayId('piece', subjectId as Id<'piece'>);
  const source = (await reader.pieces([piece])).get(piece);
  if (!source) return false;
  const listings = await reader.sources.catalogue().listings({ piece }, reader.view);
  const listing = listings.find((l) => l.piece === piece);
  if (!listing) return false;
  if (
    depictsPerson &&
    (await reader.makers([listing.artisan])).get(listing.artisan)?.maker.kind !== 'shown'
  )
    return false;
  if (usage === 'piece_video') return true;
  if (!source.verificationRef) return false;
  const page = await reader.sources.provenance().verify(source.verificationRef);
  return (
    page?.piece === piece &&
    (!depictsPerson || page.maker.kind === 'shown') &&
    page.making.some((m) => m.shown && m.asset === item.asset)
  );
}

export async function playVideo(
  reader: Reader,
  path: string,
  range: string | undefined,
): Promise<BffResponse> {
  const missing = { status: 404, headers: { 'cache-control': 'no-store' } };
  const service = reader.sources.media().videos;
  const parts = path.slice(BUYER_VIDEO_PATH.length + 1).split('/');
  const [ref, part] = parts;
  if (
    !service ||
    !reader.view.includeSynthetic ||
    !ref ||
    !isDisplayId('asset', ref) ||
    parts.length !== 2 ||
    (part !== 'poster' && part !== '480p' && part !== '720p')
  )
    return missing;
  const item = await service.find(ref, reader.view);
  if (item?.asset !== ref || !(await onPage(item, reader))) return missing;
  const size = item.sizes[part];
  const window = byteWindow(range, size);
  const common = {
    'accept-ranges': 'bytes',
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  };
  if (!window)
    return { status: 416, headers: { ...common, 'content-range': 'bytes */' + String(size) } };
  const { start, end, partial } = window;
  const body = await service.read(ref, part, start, end, reader.view);
  if (body?.byteLength !== end - start + 1) return missing;
  return {
    status: partial ? 206 : 200,
    body,
    headers: {
      ...common,
      'content-type': part === 'poster' ? 'image/jpeg' : 'video/mp4',
      'content-length': String(body.byteLength),
      ...(partial && {
        'content-range': 'bytes ' + String(start) + '-' + String(end) + '/' + String(size),
      }),
    },
  };
}
