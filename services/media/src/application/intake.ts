import { createHash } from 'node:crypto';
import { newId, toDisplayId } from '@kalakar/ids';
import type { ServiceMongo } from '@kalakar/mongo';
import { systemAuthority, type Authority } from '@kalakar/permissions';
import { MediaError } from '../domain/errors.js';
import type { ImageType } from '../domain/formats.js';
import { isPublic, judge, type GateResult } from '../domain/gates.js';
import { writeMediaAudit } from '../events/audit-actions.js';
import type { Images } from '../infrastructure/images.js';
import type { Library } from '../infrastructure/library.js';
import type { QuarantineIntake, Verdict } from '../infrastructure/quarantine.js';
import type { IntakeRule } from './intake-rules.js';

const PIPELINE = 'system:media.pipeline';
/** At most this many pictures a run, one at a time, so that the host stops quickly. */
const BATCH = 10;
/** Room for the storage's clock against ours before a signed link is taken to be dead. */
const LINK_SKEW_MS = 5 * 60_000;

/** DM-15 T-15.03, the fields this pipeline writes. */
export interface AssetDocument {
  _id: string;
  upload_session_id: string;
  usage: string;
  media_kind: 'image';
  subject_kind: string;
  subject_id: string;
  depicts_person: boolean;
  likeness_principal_id?: string;
  uploaded_by: string;
  rule_version: number;
  state: 'received' | 'sanitised' | 'rejected' | 'awaiting_review' | 'filed';
  received_at: Date;
  quarantine_purged_at?: Date;
  master?: {
    key: string;
    sha256: string;
    bytes: number;
    content_type: string;
    width_px: number;
    height_px: number;
  };
  sanitisation?: { stripper_version: string; arrived_with_location: boolean; verified_at: Date };
  gate_results?: GateResult[];
  variants?: {
    profile: string;
    format: string;
    key: string;
    width_px: number;
    height_px: number;
    bytes: number;
    is_watermarked: boolean;
  }[];
  rejection?: {
    stage: 'intake' | 'gate' | 'review';
    reason_codes: string[];
    decided_by: string;
    decided_at: Date;
  };
  version: number;
  is_synthetic: boolean;
  created_at: Date;
  updated_at: Date;
}

interface SessionDocument {
  _id: string;
  asset_id: string;
  state: 'open' | 'received' | 'expired';
  declared_content_type: ImageType;
  max_bytes: number;
  expires_at: Date;
}

interface IntakeDeps {
  readonly mongo: ServiceMongo;
  readonly quarantine: QuarantineIntake;
  readonly library: Library;
  readonly images: Images;
  /** Tests only: when the sweep thinks it is, so that it can be asked about later. */
  readonly clock?: () => Date;
}

type MasterFacts = NonNullable<AssetDocument['master']>;

export function intake({
  mongo,
  quarantine,
  library,
  images,
  clock = () => new Date(),
}: IntakeDeps): {
  readonly process: () => Promise<void>;
  readonly sweep: () => Promise<void>;
} {
  const { db } = mongo;
  const assets = db.collection<AssetDocument>('asset');
  const sessions = db.collection<SessionDocument>('upload_session');
  const rules = db.collection<IntakeRule>('intake_rule_version');

  const authorityFor = (asset: AssetDocument): Authority =>
    systemAuthority(PIPELINE, 'media.intake.process', {
      correlationId: toDisplayId('req', newId('req')),
      isSynthetic: asset.is_synthetic,
    });

  /** The version the upload pinned, never the one in force now (DM-15 I05, I08). */
  async function pinnedRule(asset: AssetDocument): Promise<IntakeRule> {
    const rule = await rules.findOne({
      rule_set: 'media.intake',
      version: asset.rule_version,
      is_synthetic: asset.is_synthetic,
    });
    if (rule === null) throw new MediaError('MEDIA.RULE_MISSING');
    return rule;
  }

  /** One edge of the machine: a replacement on the state and version that were read. */
  async function move(
    from: AssetDocument,
    to: AssetDocument,
    action: string,
    after: Record<string, string>,
  ): Promise<boolean> {
    return mongo.transaction(async (session) => {
      const { matchedCount } = await assets.replaceOne(
        { _id: from._id, state: from.state, version: from.version },
        to,
        { session },
      );
      if (matchedCount === 0) return false;
      await writeMediaAudit(db, session, {
        ...authorityFor(from),
        entityType: 'media_asset',
        entityId: from._id,
        action,
        // Both sides name the same fields: what was not there before is null.
        change: {
          kind: 'update',
          before: Object.fromEntries(
            Object.keys(after).map((name) => [name, name === 'state' ? from.state : null]),
          ),
          after,
        },
      });
      return true;
    });
  }

  /** received → sanitised, or → rejected at intake. The raw upload is purged first (DM-15 N04). */
  async function sanitise(
    asset: AssetDocument,
  ): Promise<{ asset: AssetDocument; master?: Buffer } | null> {
    const session = await sessions.findOne({ _id: asset.upload_session_id });
    if (session === null) throw new MediaError('MEDIA.SESSION_MISSING');
    const held = await quarantine.read(asset._id);
    if (held === null) throw new MediaError('MEDIA.RAW_MISSING');
    const key = 'master/' + asset._id;
    let verdict: Verdict;
    let facts: MasterFacts | undefined;
    let master: Buffer | undefined;
    if (held.kind === 'raw') {
      const result = await images.sanitise(
        held.body,
        session.declared_content_type,
        session.max_bytes,
      );
      // Recorded no earlier than the upload: storage's clock may be ahead of ours.
      const purgedAt = new Date(Math.max(Date.now(), asset.received_at.getTime()));
      if (result.kind === 'clean') {
        const { bytes, contentType, width, height, sha256 } = result.master;
        await library.put(key, bytes, contentType, {
          sha256,
          'width-px': String(width),
          'height-px': String(height),
        });
        master = bytes;
        facts = factsOf(key, sha256, bytes.length, contentType, width, height);
        verdict = {
          outcome: 'clean',
          purgedAt,
          arrivedWithLocation: result.arrivedWithLocation,
          verifiedAt: result.verifiedAt,
          stripperVersion: images.stripperVersion,
        };
      } else {
        verdict = { outcome: result.code, purgedAt };
      }
      await quarantine.purge(asset._id, verdict);
    } else {
      // An earlier run purged it and stopped before the database heard: finish its work.
      verdict = held.verdict;
      if (verdict.outcome === 'clean') {
        const stored = await library.head(key);
        if (stored === null) throw new MediaError('MEDIA.MASTER_MISSING');
        const { sha256 = '', 'width-px': width = '', 'height-px': height = '' } = stored.metadata;
        facts = factsOf(
          key,
          sha256,
          stored.bytes,
          stored.contentType,
          Number(width),
          Number(height),
        );
      }
    }
    const now = new Date();
    const common = {
      ...asset,
      quarantine_purged_at: verdict.purgedAt,
      version: asset.version + 1,
      updated_at: now,
    };
    if (verdict.outcome !== 'clean') {
      const next: AssetDocument = {
        ...common,
        state: 'rejected',
        rejection: {
          stage: 'intake',
          reason_codes: [verdict.outcome],
          decided_by: PIPELINE,
          decided_at: now,
        },
      };
      const moved = await move(asset, next, 'rejected', {
        state: 'rejected',
        'rejection.stage': 'intake',
        'rejection.reason_codes': verdict.outcome,
      });
      return moved ? { asset: next } : null;
    }
    if (
      facts === undefined ||
      verdict.verifiedAt === undefined ||
      verdict.arrivedWithLocation === undefined ||
      verdict.stripperVersion === undefined
    ) {
      throw new MediaError('MEDIA.VERDICT_UNREADABLE');
    }
    const next: AssetDocument = {
      ...common,
      state: 'sanitised',
      master: facts,
      sanitisation: {
        stripper_version: verdict.stripperVersion,
        arrived_with_location: verdict.arrivedWithLocation,
        verified_at: verdict.verifiedAt,
      },
    };
    const moved = await move(asset, next, 'sanitised', { state: 'sanitised' });
    return moved ? { asset: next, ...(master === undefined ? {} : { master }) } : null;
  }

  /** sanitised → awaiting_review or rejected at the gate (public), or → filed (evidence). */
  async function judgeAndFile(asset: AssetDocument, held?: Buffer): Promise<void> {
    const { master } = asset;
    if (master === undefined) throw new MediaError('MEDIA.MASTER_MISSING');
    const rule = await pinnedRule(asset);
    const now = new Date();
    const common = { ...asset, version: asset.version + 1, updated_at: now };
    let gateResults: GateResult[] | undefined;
    if (isPublic(asset.usage)) {
      gateResults = judge(asset.usage, rule.gates, {
        width: master.width_px,
        height: master.height_px,
      });
      const failed = gateResults.flatMap((result) =>
        result.outcome === 'failed' ? [result.reason_code] : [],
      );
      if (failed.length > 0) {
        await move(
          asset,
          {
            ...common,
            state: 'rejected',
            gate_results: gateResults,
            rejection: {
              stage: 'gate',
              reason_codes: failed,
              decided_by: PIPELINE,
              decided_at: now,
            },
          },
          'rejected',
          {
            state: 'rejected',
            'rejection.stage': 'gate',
            'rejection.reason_codes': failed.join(' '),
          },
        );
        return;
      }
    }
    // Decision 0039: no watermark has been chosen, so work in progress is never opened.
    if (asset.usage === 'work_in_progress') throw new MediaError('MEDIA.WATERMARK_NOT_CHOSEN');
    // Read back, it must be the master the record describes, byte for byte.
    const bytes = held ?? (await library.get(master.key));
    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== master.sha256) {
      throw new MediaError('MEDIA.MASTER_MISMATCH');
    }
    const variants = [];
    for (const rendition of await images.variants(bytes, rule.variant_profiles)) {
      const key = `variant/${asset._id}/${rendition.profile}.${rendition.format}`;
      await library.put(key, rendition.bytes, `image/${rendition.format}`);
      variants.push({
        profile: rendition.profile,
        format: rendition.format,
        key,
        width_px: rendition.width,
        height_px: rendition.height,
        bytes: rendition.bytes.length,
        is_watermarked: false,
      });
    }
    const state = gateResults === undefined ? 'filed' : 'awaiting_review';
    await move(
      asset,
      {
        ...common,
        state,
        variants,
        ...(gateResults === undefined ? {} : { gate_results: gateResults }),
      },
      state === 'filed' ? 'filed' : 'queued_for_review',
      { state },
    );
  }

  return {
    async process() {
      const due = [
        ...(await assets.find({ state: 'sanitised' }).limit(BATCH).toArray()),
        ...(await assets
          .find({ state: 'received' })
          .sort({ received_at: 1 })
          .limit(BATCH)
          .toArray()),
      ].slice(0, BATCH);
      let failed = 0;
      for (const asset of due) {
        try {
          if (asset.state === 'sanitised') {
            await judgeAndFile(asset);
            continue;
          }
          const sanitised = await sanitise(asset);
          if (sanitised?.asset.state === 'sanitised') {
            await judgeAndFile(sanitised.asset, sanitised.master);
          }
        } catch {
          failed += 1; // the others go on; this one is tried again at the next run
        }
      }
      if (failed > 0) throw new MediaError('MEDIA.INTAKE_INCOMPLETE');
    },

    /**
     * Empties the quarantine of what may go: a purged upload's empty record, and an upload that came
     * after its session ended. Only once its signed link is dead, or the key could be written again.
     */
    async sweep() {
      const now = clock().getTime();
      let failed = 0;
      for (const assetId of await quarantine.list()) {
        try {
          const session = await sessions.findOne({ asset_id: assetId });
          if (session === null || session.state === 'open') continue;
          if (now < session.expires_at.getTime() + LINK_SKEW_MS) continue;
          if (session.state === 'received') {
            const asset = await assets.findOne({ _id: assetId }, { projection: { state: 1 } });
            if (asset === null || asset.state === 'received') continue;
          }
          await quarantine.remove(assetId);
        } catch {
          failed += 1;
        }
      }
      if (failed > 0) throw new MediaError('MEDIA.SWEEP_INCOMPLETE');
    },
  };
}

function factsOf(
  key: string,
  sha256: string,
  bytes: number,
  contentType: string,
  width: number,
  height: number,
): MasterFacts {
  return { key, sha256, bytes, content_type: contentType, width_px: width, height_px: height };
}
