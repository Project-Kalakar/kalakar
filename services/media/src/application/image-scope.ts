// DM-15 1.2 shares these collections with multipart video. Only the erasure
// executor may touch a fenced record, even while its signed URL is still live.
export const imageScope = { media_kind: 'image', fence_id: { $exists: false } } as const;
