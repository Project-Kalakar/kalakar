import { createHash } from 'node:crypto';
import { AssetRejected, MEDIA_TOPIC } from '@kalakar/events';
import { newId, toDisplayId, type Id } from '@kalakar/ids';
import type { ServiceMongo } from '@kalakar/mongo';
import { writeMongoOutbox } from '@kalakar/outbox';
import { systemAuthority } from '@kalakar/permissions';
import { MediaError } from '../domain/errors.js';
import { clipScope, videoGates, type VideoAsset } from '../domain/video.js';
import { cleanVideo, maxTestVideo, videoDetector, VideoRefusal } from '../domain/video-probe.js';
import { writeMediaAudit } from '../events/audit-actions.js';
import type { Library } from '../infrastructure/library.js';
import type { quarantine, Verdict } from '../infrastructure/quarantine.js';
import { sanitiseClip, variantsForClip } from '../infrastructure/video-codec.js';
import { ruleInForce } from './intake-rules.js';
import type { VideoSession } from './video-uploads.js';

const pipeline = 'system:media.pipeline';
const scope = clipScope;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const stripper = 'ffmpeg.clean.v1';
const detector = videoDetector;
interface Options {
  mongo: ServiceMongo;
  storage: ReturnType<typeof quarantine>;
  library: Library;
}
type Master = Awaited<ReturnType<typeof sanitiseClip>>;
export function videoEligibility(db: ServiceMongo['db']) {
  const sessions = db.collection<VideoSession>('upload_session');
  const assets = db.collection<VideoAsset>('asset');
  async function eligible(asset: VideoAsset): Promise<VideoSession> {
    const row = await sessions.findOne({
      ...scope,
      _id: asset.upload_session_id,
      asset_id: asset._id,
      state: 'received',
    });
    if (
      row?.rule_version !== asset.rule_version ||
      row.likeness_principal_id !== asset.likeness_principal_id ||
      row.subject_id !== asset.subject_id ||
      row.subject_kind !== asset.subject_kind ||
      row.usage !== asset.usage ||
      row.uploaded_by !== asset.uploaded_by ||
      row.depicts_person !== asset.depicts_person
    )
      throw new MediaError('MEDIA.SESSION_MISSING');
    const rule = await ruleInForce(db, row.opened_at, true);
    if (
      !rule?.video ||
      rule.version !== row.rule_version ||
      rule.requested_by === rule.approved_by ||
      row.max_bytes !== rule.video.max_bytes ||
      rule.video.detector_version !== detector ||
      row.video.detector_version !== detector ||
      row.video.max_bytes !== rule.video.max_bytes ||
      row.video.max_duration_ms !== rule.video.max_duration_ms ||
      row.video.min_short_edge_px !== rule.video.min_short_edge_px ||
      row.video.min_short_edge_px < 720
    )
      throw new MediaError('MEDIA.RULE_MISSING');
    if (
      asset.depicts_person &&
      !(await db
        .collection<{ _id: string; decision: string; updated_at: Date }>('likeness_consent')
        .findOne({
          _id: asset.likeness_principal_id ?? '',
          decision: 'granted',
          updated_at: { $lte: row.opened_at },
        }))
    )
      throw new MediaError('MEDIA.LIKENESS_NOT_CONSENTED');
    if (
      !(await assets.findOne(
        { ...scope, _id: asset._id, state: asset.state, version: asset.version },
        { projection: { _id: 1 } },
      ))
    )
      throw new MediaError('MEDIA.ASSET_CHANGED');
    return row;
  }

  return eligible;
}
export function videoIntake({ mongo, storage, library }: Options) {
  const { db } = mongo;
  const assets = db.collection<VideoAsset>('asset');
  const sessions = db.collection<VideoSession>('upload_session');
  let running = false;
  let after: string | undefined;

  const eligible = videoEligibility(db);

  async function move(from: VideoAsset, to: VideoAsset) {
    const authority = systemAuthority(pipeline, 'media.intake.process', {
      correlationId: toDisplayId('req', newId('req')),
      isSynthetic: true,
    });
    await eligible(from);
    await mongo.transaction(async (session) => {
      const changed = await assets.replaceOne(
        { ...scope, _id: from._id, state: from.state, version: from.version },
        to,
        { session },
      );
      if (!changed.matchedCount) throw new MediaError('MEDIA.ASSET_CHANGED');
      await writeMediaAudit(db, session, {
        ...authority,
        entityType: 'media_asset',
        entityId: from._id,
        action:
          to.state === 'sanitised'
            ? 'video_sanitised'
            : to.state === 'rejected'
              ? 'video_rejected'
              : 'video_queued',
        change: { kind: 'update', before: { state: from.state }, after: { state: to.state } },
      });
      if (to.rejection) {
        const { stage, reason_codes } = to.rejection;
        const event = AssetRejected.create({
          aggregateId: toDisplayId('asset', to._id as Id<'asset'>),
          payload: {
            media_kind: 'video',
            usage: to.usage,
            subject_kind: to.subject_kind,
            subject_id: to.subject_id,
            stage,
            reason_codes,
          },
          context: authority.context,
        });
        await writeMongoOutbox(db, session, MEDIA_TOPIC, event, to.version);
      }
    });
  }

  // Versioned storage. Do not create another version when resuming a partial write.
  async function save(
    key: string,
    bytes: Buffer,
    contentType: string,
    metadata: Record<string, string> = {},
  ) {
    const sha256 = digest(bytes);
    const exists = await library.head(key);
    if (exists === null) await library.put(key, bytes, contentType, { ...metadata, sha256 });
    const stored = exists ?? (await library.head(key));
    if (
      stored?.contentType !== contentType ||
      stored.bytes !== bytes.length ||
      stored.metadata['sha256'] !== sha256 ||
      Object.entries(metadata).some(([k, v]) => stored.metadata[k] !== v)
    )
      throw new MediaError('MEDIA.MASTER_MISMATCH');
  }

  async function readBack(key: string, sha256: string) {
    const head = await library.head(key);
    if (!head || head.bytes <= 0 || head.bytes > maxTestVideo || head.metadata['sha256'] !== sha256)
      throw new MediaError('MEDIA.MASTER_MISMATCH');
    const bytes = await library.get(key);
    if (bytes?.length !== head.bytes || digest(bytes) !== sha256)
      throw new MediaError('MEDIA.MASTER_MISMATCH');
    return bytes;
  }

  async function sanitise(asset: VideoAsset, row: VideoSession) {
    const key = 'master/' + asset._id;
    const info = await storage.inspect(asset._id);
    if (!info) throw new MediaError('MEDIA.RAW_MISSING');
    let verdict: Verdict;
    if (
      info.bytes !== 0 &&
      (info.bytes !== row.declared_bytes || info.contentType !== row.declared_content_type)
    )
      throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
    const held = info.bytes > maxTestVideo ? null : await storage.read(asset._id);
    if (!held && info.bytes <= maxTestVideo) throw new MediaError('MEDIA.RAW_MISSING');
    if (held?.kind === 'purged') {
      verdict = held.verdict;
    } else {
      let output: Master | undefined;
      try {
        if (!held) throw new VideoRefusal('MEDIA.SIZE_EXCEEDED');
        if (held.body.length !== row.declared_bytes || info.bytes !== row.declared_bytes)
          throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
        output = await sanitiseClip(held.body, row.declared_content_type);
        verdict = {
          outcome: 'clean',
          arrivedWithLocation: output.stream_had_location || output.container_had_location,
          stripperVersion: stripper,
          verifiedAt: new Date(),
          purgedAt: new Date(),
        };
      } catch (error) {
        if (!(error instanceof VideoRefusal)) throw error;
        verdict = { outcome: error.reason, purgedAt: new Date() };
      }
      await eligible(asset);
      if (output) {
        await save(key, output.bytes, 'video/mp4', {
          'width-px': String(output.width_px),
          'height-px': String(output.height_px),
          'duration-ms': String(output.playback.duration_ms),
          'audio-codec': output.playback.audio_codec,
          'stream-location': String(output.stream_had_location),
          'container-location': String(output.container_had_location),
        });
        await readBack(key, digest(output.bytes));
      }
      verdict = { ...verdict, purgedAt: new Date() };
      await storage.purge(asset._id, verdict);
    }
    const now = new Date();
    const common = {
      ...asset,
      quarantine_purged_at: verdict.purgedAt,
      version: asset.version + 1,
      updated_at: now,
    };
    if (verdict.outcome !== 'clean') {
      await move(asset, {
        ...common,
        state: 'rejected',
        rejection: {
          stage: 'intake',
          reason_codes: [verdict.outcome],
          decided_by: pipeline,
          decided_at: now,
        },
      });
      return;
    }
    const head = await library.head(key);
    if (
      !head ||
      !verdict.verifiedAt ||
      verdict.stripperVersion !== stripper ||
      head.contentType !== 'video/mp4'
    )
      throw new MediaError('MEDIA.VERDICT_UNREADABLE');
    const m = head.metadata;
    const width = Number(m['width-px']),
      height = Number(m['height-px']),
      ms = Number(m['duration-ms']);
    const audio = m['audio-codec'];
    if (
      (audio !== 'none' && audio !== 'aac') ||
      ![width, height, ms].every((v) => Number.isSafeInteger(v) && v > 0) ||
      !['true', 'false'].includes(m['stream-location'] ?? '') ||
      !['true', 'false'].includes(m['container-location'] ?? '')
    )
      throw new MediaError('MEDIA.VERDICT_UNREADABLE');
    const sha256 = m['sha256'] ?? '';
    await readBack(key, sha256);
    await move(asset, {
      ...common,
      state: 'sanitised',
      sanitisation: {
        stripper_version: stripper,
        verified_at: verdict.verifiedAt,
        arrived_with_location: verdict.arrivedWithLocation === true,
      },
      master: {
        key,
        sha256,
        bytes: head.bytes,
        width_px: width,
        height_px: height,
        content_type: 'video/mp4',
      },
      video: {
        limits: row.video,
        source_bytes: row.declared_bytes,
        stream_had_location: m['stream-location'] === 'true',
        container_had_location: m['container-location'] === 'true',
        master: { video_codec: 'h264', audio_codec: audio, duration_ms: ms, clean: cleanVideo },
      },
    });
  }

  async function judge(asset: VideoAsset, row: VideoSession) {
    const { master, video } = asset;
    if (!master || !video) throw new MediaError('MEDIA.MASTER_MISSING');
    if (
      video.source_bytes !== row.declared_bytes ||
      video.limits.detector_version !== row.video.detector_version ||
      video.limits.min_short_edge_px !== row.video.min_short_edge_px ||
      video.limits.max_duration_ms !== row.video.max_duration_ms ||
      video.limits.max_bytes !== row.video.max_bytes
    )
      throw new MediaError('MEDIA.RULE_MISSING');
    if (master.key !== 'master/' + asset._id) throw new MediaError('MEDIA.MASTER_MISMATCH');
    const gates = videoGates(master, video);
    const reasons = gates.flatMap((g) => (g.reason_code ? [g.reason_code] : []));
    const common = { ...asset, gate_results: gates, version: asset.version + 1 };
    if (reasons.length) {
      const now = new Date();
      await move(asset, {
        ...common,
        state: 'rejected',
        updated_at: now,
        rejection: { stage: 'gate', reason_codes: reasons, decided_by: pipeline, decided_at: now },
      });
      return;
    }
    const mark = asset.usage === 'work_in_progress';
    const { hd, sd, poster } = await variantsForClip(
      await readBack(master.key, master.sha256),
      mark,
    );
    const store = async (file: string, output: typeof poster) => {
      await eligible(asset);
      const key = 'variant/' + asset._id + '/' + file;
      await save(key, output.bytes, file === 'poster.jpeg' ? 'image/jpeg' : 'video/mp4');
      return {
        key,
        width_px: output.width_px,
        height_px: output.height_px,
        bytes: output.bytes.length,
        is_watermarked: mark,
        clean: cleanVideo,
      };
    };
    const outputs = {
      hd: { ...(await store('720p.mp4', hd)), ...hd.playback },
      sd: { ...(await store('480p.mp4', sd)), ...sd.playback },
      poster: await store('poster.jpeg', poster),
    };
    await move(asset, { ...common, state: 'awaiting_review', outputs, updated_at: new Date() });
  }

  // One item per run. Walk past a blocked item so another file can be processed.
  async function processOne() {
    if (running) return;
    running = true;
    try {
      const query = {
        ...scope,
        state: { $in: ['received', 'sanitised'] as VideoAsset['state'][] },
      };
      const next =
        (await assets.findOne(
          { ...query, ...(after && { _id: { $gt: after } }) },
          { sort: { _id: 1 } },
        )) ?? (after ? await assets.findOne(query, { sort: { _id: 1 } }) : null);
      if (!next) return;
      after = next._id;
      const row = await eligible(next);
      if (next.state === 'received') await sanitise(next, row);
      else await judge(next, row);
    } finally {
      running = false;
    }
  }
  // Use a bounded page of receipts and the same grace period as image links.
  // A withdrawal or retention fence can leave a raw object for a separate process.
  let cursor: string | undefined;
  async function sweep(now = new Date()) {
    const page = await sessions
      .find({
        ...scope,
        state: 'received',
        expires_at: { $lte: new Date(now.getTime() - 5 * 60_000) },
        ...(cursor && { _id: { $gt: cursor } }),
      })
      .sort({ _id: 1 })
      .limit(32)
      .toArray();
    cursor = page.length === 32 ? page.at(-1)?._id : undefined;
    for (const row of page) {
      const id = row.asset_id;
      const asset = await assets.findOne({ ...scope, _id: id, upload_session_id: row._id });
      if (!asset?.quarantine_purged_at || asset.state === 'received') continue;
      if ((await storage.inspect(id))?.bytes !== 0) continue;
      const marker = await storage.read(id);
      if (
        marker?.kind === 'purged' &&
        marker.verdict.purgedAt.getTime() === asset.quarantine_purged_at.getTime()
      )
        await storage.remove(id);
    }
  }
  return { processOne, sweep };
}
