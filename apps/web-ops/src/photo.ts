import { call } from './api.js';
import { uuidOf, uuidV7 } from './kh.js';

type Kind = 'image/jpeg' | 'image/png' | 'image/heic' | 'image/webp';
const KINDS: readonly string[] = ['image/jpeg', 'image/png', 'image/heic', 'image/webp'];

/**
 * A photograph of a piece taken at a bench, sent to Media as a QC finding's evidence (DM-09 §05): the
 * upload link, the bytes, the receipt. Answers the picture's `asset_…`.
 */
export async function sendPhoto(piece: string, file: File): Promise<string> {
  if (!KINDS.includes(file.type))
    throw new Error('Take the photo as a JPEG, PNG, HEIC or WebP picture.');
  const uploadId = uuidV7();
  const ticket = await call('openUpload', {
    uploadId,
    usage: 'qc_finding',
    subjectId: uuidOf(piece),
    depictsPerson: false,
    contentType: file.type as Kind,
    bytes: file.size,
  });
  if (ticket.upload === null) throw new Error('The upload link has expired. Try again.');
  const put = await fetch(ticket.upload.url, {
    method: 'PUT',
    headers: ticket.upload.headers,
    body: file,
  });
  if (!put.ok) throw new Error('Storage refused the picture. Try again.');
  const confirmed = await call('confirmUpload', { uploadId });
  return confirmed.assetRef;
}
