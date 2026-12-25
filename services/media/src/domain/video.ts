import type { VideoLimits } from '../application/intake-rules.js';
import type { AssetDocument } from './asset.js';
import type { Playback, cleanVideo } from './video-probe.js';

export interface VideoGate {
  gate: 'resolution' | 'duration' | 'size';
  measured: number;
  threshold: number;
  detector_version: string;
  outcome: 'passed' | 'failed';
  reason_code?: string;
}
interface Output {
  key: string;
  width_px: number;
  height_px: number;
  bytes: number;
  is_watermarked: boolean;
  clean: typeof cleanVideo;
}
export type VideoAsset = Omit<
  AssetDocument,
  'media_kind' | 'variants' | 'gate_results' | 'usage' | 'subject_kind'
> & {
  media_kind: 'video';
  usage: 'piece_video' | 'artisan_at_work' | 'work_in_progress';
  subject_kind: 'piece' | 'artisan';
  video?: {
    limits: VideoLimits;
    source_bytes: number;
    stream_had_location: boolean;
    container_had_location: boolean;
    master: Playback;
  };
  gate_results?: VideoGate[];
  outputs?: { hd: Playback & Output; sd: Playback & Output; poster: Output };
  audio_reviewed?: true;
};

export function videoGates(
  master: NonNullable<VideoAsset['master']>,
  video: NonNullable<VideoAsset['video']>,
): VideoGate[] {
  const { limits } = video;
  const judge = (
    gate: VideoGate['gate'],
    measured: number,
    threshold: number,
    code: string,
  ): VideoGate => {
    const failed = gate === 'resolution' ? measured < threshold : measured > threshold;
    return {
      gate,
      measured,
      threshold,
      detector_version: limits.detector_version,
      outcome: failed ? 'failed' : 'passed',
      ...(failed && { reason_code: code }),
    };
  };
  return [
    judge(
      'resolution',
      Math.min(master.width_px, master.height_px),
      limits.min_short_edge_px,
      'MEDIA.RESOLUTION_BELOW_FLOOR',
    ),
    judge('duration', video.master.duration_ms, limits.max_duration_ms, 'MEDIA.DURATION_EXCEEDED'),
    judge('size', video.source_bytes, limits.max_bytes, 'MEDIA.SIZE_EXCEEDED'),
  ];
}

export type ReviewAsset = AssetDocument | VideoAsset;
export const clipScope = {
  media_kind: 'video',
  is_synthetic: true,
  fence_id: { $exists: false },
} as const;
export const clipFiles = ['720p.mp4', '480p.mp4', 'poster.jpeg'] as const;
