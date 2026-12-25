import {
  mediaIntakeTerms,
  type MediaContract,
  type MediaIntakeTerms,
  type StaffContract,
} from '@kalakar/contracts';
import { chainHash } from '@kalakar/events';
import { isDisplayId, isUuidV7 } from '@kalakar/ids';
import type { Db, ServiceMongo } from '@kalakar/mongo';
import {
  authorise,
  NotPermitted,
  type AccessContract,
  type Authority,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { maxTestVideo, videoDetector } from '../domain/video-probe.js';
import { MediaError } from '../domain/errors.js';
import { hasDetector } from '../domain/gates.js';
import { writeMediaAudit } from '../events/audit-actions.js';

const permission = 'media.intake.approve';
type GateName = keyof MediaIntakeTerms['gates'];
interface StoredGate {
  threshold: number;
  detector_version: string;
  allowed_ratios?: { w: number; h: number }[];
}

export interface VideoLimits {
  min_short_edge_px: number;
  max_duration_ms: number;
  max_bytes: number;
  detector_version: string;
}

interface RuleParameters {
  video?: VideoLimits;
  rule_set: 'media.intake';
  version: number;
  upload: {
    session_lifetime_seconds: number;
    max_image_bytes: number;
    max_document_bytes: number;
  };
  gates: Partial<Record<GateName, StoredGate>>;
  variant_profiles: { profile: string; long_edge_px: number }[];
}

export interface IntakeRule extends RuleParameters {
  _id: string;
  effective_from: Date;
  requested_by: string;
  approved_by: string;
  approved_at: Date;
  is_synthetic: boolean;
}

export function ruleInForce(
  db: Db,
  instant: Date,
  isSynthetic: boolean,
): Promise<IntakeRule | null> {
  return db
    .collection<IntakeRule>('intake_rule_version')
    .findOne(
      { rule_set: 'media.intake', effective_from: { $lte: instant }, is_synthetic: isSynthetic },
      { sort: { effective_from: -1 } },
    );
}

export function intakeRules(
  mongo: ServiceMongo,
  access: () => AccessContract,
  staff: () => StaffContract,
  allowTestVideo = false,
): Pick<MediaContract, 'requestIntakeRule' | 'publishIntakeRule' | 'currentIntakeRule'> {
  const { db } = mongo;
  const rules = db.collection<IntakeRule>('intake_rule_version');
  return {
    async currentIntakeRule(caller) {
      const authority = await authoriseAny(access(), caller, [
        'media.upload',
        'media.review',
        'media.intake.approve',
      ]);
      const rule = await ruleInForce(db, new Date(), authority.context.isSynthetic);
      if (rule === null) return null;
      return {
        terms: termsOf(rule),
        effectiveFrom: rule.effective_from.toISOString(),
        requestedBy: rule.requested_by,
        approvedBy: rule.approved_by,
      };
    },
    async requestIntakeRule(caller, { terms, justification }) {
      const parameters = toParameters(mediaIntakeTerms.parse(terms));
      const authority = await authorise(access(), { caller, permission, dualControl: 'own_row' });
      if (parameters.video && (!allowTestVideo || !authority.context.isSynthetic))
        throw new MediaError('MEDIA.VIDEO_DISABLED');
      await requireNextVersion(db, parameters.version);
      const request = await staff().requestApproval(caller, {
        permission,
        subjectRef: approvalSubject(parameters),
        justification,
      });
      return { requestId: request.requestId, expiresAt: request.expiresAt.toISOString() };
    },
    async publishIntakeRule(caller, { terms, approvalId }) {
      const parameters = toParameters(mediaIntakeTerms.parse(terms));
      if (!isUuidV7(approvalId)) throw new MediaError('MEDIA.BAD_APPROVAL');
      const authorised = await authorise(access(), { caller, permission, dualControl: 'own_row' });
      if (parameters.video && (!allowTestVideo || !authorised.context.isSynthetic))
        throw new MediaError('MEDIA.VIDEO_DISABLED');
      const existing = await rules.findOne({ _id: approvalId });
      if (existing !== null) {
        if (
          existing.requested_by !== authorised.context.actor ||
          existing.is_synthetic !== authorised.context.isSynthetic ||
          approvalSubject(existing) !== approvalSubject(parameters)
        ) {
          throw new MediaError('MEDIA.RULE_CONFLICT');
        }
        return { version: existing.version, effectiveFrom: existing.effective_from.toISOString() };
      }
      await requireNextVersion(db, parameters.version);
      const authority = await authorise(access(), {
        caller,
        permission,
        dualControl: { requestId: approvalId, subjectRef: approvalSubject(parameters) },
      });
      const { context, elevation } = authority;
      if (
        elevation.kind !== 'dual_control' ||
        elevation.approvedBy === context.actor ||
        !isDisplayId('user', elevation.approvedBy) ||
        !isDisplayId('user', context.actor)
      ) {
        throw new MediaError('MEDIA.BAD_APPROVAL');
      }
      const now = new Date();
      const rule: IntakeRule = {
        ...parameters,
        _id: approvalId,
        effective_from: now,
        approved_at: now,
        requested_by: context.actor,
        approved_by: elevation.approvedBy,
        is_synthetic: context.isSynthetic,
      };
      await mongo.transaction(async (session) => {
        await rules.insertOne(rule, { session });
        await writeMediaAudit(db, session, {
          ...authority,
          entityType: 'media_intake_rule',
          entityId: rule._id,
          action: 'published',
          change: { kind: 'create', after: { rule_version: String(rule.version) } },
        });
      });
      return { version: rule.version, effectiveFrom: now.toISOString() };
    },
  };
}

/** The first of these permissions the caller holds; refused as the last was when they hold none. */
export async function authoriseAny(
  access: AccessContract,
  caller: Caller,
  permissions: readonly Permission[],
): Promise<Authority> {
  let refusal: unknown;
  for (const permission of permissions) {
    try {
      return await authorise(access, { caller, permission });
    } catch (error) {
      if (!(error instanceof NotPermitted)) throw error;
      refusal = error;
    }
  }
  throw refusal;
}

/** A stored version, as the console proposes one. */
function termsOf(rule: IntakeRule): MediaIntakeTerms {
  const gates: MediaIntakeTerms['gates'] = {};
  for (const [name, gate] of Object.entries(rule.gates) as [GateName, StoredGate][]) {
    const base = { threshold: gate.threshold, detectorVersion: gate.detector_version };
    if (name === 'aspect') gates.aspect = { ...base, allowedRatios: gate.allowed_ratios ?? [] };
    else gates[name] = base;
  }
  return {
    version: rule.version,
    sessionLifetimeSeconds: rule.upload.session_lifetime_seconds,
    maxImageBytes: rule.upload.max_image_bytes,
    maxDocumentBytes: rule.upload.max_document_bytes,
    ...(rule.video && {
      video: {
        minShortEdgePx: rule.video.min_short_edge_px,
        maxDurationMs: rule.video.max_duration_ms,
        maxBytes: rule.video.max_bytes,
        detectorVersion: rule.video.detector_version,
      },
    }),
    gates,
    variantProfiles: rule.variant_profiles.map(({ profile, long_edge_px }) => ({
      profile: profile as MediaIntakeTerms['variantProfiles'][number]['profile'],
      longEdgePx: long_edge_px,
    })),
  };
}

async function requireNextVersion(db: Db, version: number): Promise<void> {
  const latest = await db
    .collection<IntakeRule>('intake_rule_version')
    .findOne({ rule_set: 'media.intake' }, { sort: { version: -1 }, projection: { version: 1 } });
  if (version !== (latest?.version ?? 0) + 1) throw new MediaError('MEDIA.RULE_VERSION_NOT_NEXT');
}

function toParameters(terms: MediaIntakeTerms): RuleParameters {
  if (terms.video) {
    if (terms.video.detectorVersion !== videoDetector)
      throw new MediaError('MEDIA.UNKNOWN_DETECTOR');
    if (terms.video.maxBytes > maxTestVideo || terms.video.maxDurationMs > 120000)
      throw new MediaError('MEDIA.SIZE_EXCEEDED');
    if (terms.video.minShortEdgePx < 720) throw new MediaError('MEDIA.VIDEO_UPSCALE');
  }
  const profiles = terms.variantProfiles.toSorted((a, b) =>
    a.profile.localeCompare(b.profile, 'en'),
  );
  const tiny = profiles.find((profile) => profile.profile === 'tiny');
  if (
    tiny === undefined ||
    new Set(profiles.map(({ profile }) => profile)).size !== profiles.length ||
    profiles.some((profile) => profile !== tiny && profile.longEdgePx <= tiny.longEdgePx)
  ) {
    throw new MediaError('MEDIA.BAD_VARIANTS');
  }
  const gates: RuleParameters['gates'] = {};
  for (const name of ['aspect', 'background', 'blur', 'colour_cast', 'resolution'] as const) {
    const gate = terms.gates[name];
    if (gate === undefined) continue;
    // A detector the pipeline does not have would hold every upload at its gate.
    if (!hasDetector(name, gate.detectorVersion)) throw new MediaError('MEDIA.UNKNOWN_DETECTOR');
    gates[name] = { threshold: gate.threshold, detector_version: gate.detectorVersion };
  }
  if (terms.gates.aspect !== undefined) {
    const allowed = terms.gates.aspect.allowedRatios.toSorted((a, b) => a.w - b.w || a.h - b.h);
    if (new Set(allowed.map(({ w, h }) => [w, h].join(':'))).size !== allowed.length) {
      throw new MediaError('MEDIA.BAD_ASPECT_RATIOS');
    }
    gates.aspect = {
      threshold: terms.gates.aspect.threshold,
      detector_version: terms.gates.aspect.detectorVersion,
      allowed_ratios: allowed,
    };
  }
  return {
    rule_set: 'media.intake',
    version: terms.version,
    ...(terms.video && {
      video: {
        min_short_edge_px: terms.video.minShortEdgePx,
        max_duration_ms: terms.video.maxDurationMs,
        max_bytes: terms.video.maxBytes,
        detector_version: terms.video.detectorVersion,
      },
    }),
    upload: {
      session_lifetime_seconds: terms.sessionLifetimeSeconds,
      max_image_bytes: terms.maxImageBytes,
      max_document_bytes: terms.maxDocumentBytes,
    },
    gates,
    variant_profiles: profiles.map(({ profile, longEdgePx }) => ({
      profile,
      long_edge_px: longEdgePx,
    })),
  };
}

function approvalSubject({
  version,
  upload,
  gates,
  variant_profiles: profiles,
  video,
}: RuleParameters): string {
  const gateTerms = Object.entries(gates).map(([name, gate]) => [
    name,
    gate.threshold,
    gate.detector_version,
    JSON.stringify(gate.allowed_ratios ?? []),
  ]);
  const digest = chainHash(null, [
    version,
    upload.session_lifetime_seconds,
    upload.max_image_bytes,
    upload.max_document_bytes,
    JSON.stringify(gateTerms),
    JSON.stringify(profiles),
    ...(video ? [JSON.stringify(video)] : []),
  ]).toString('hex');
  const sizes = profiles
    .map(({ profile, long_edge_px }) => [profile, long_edge_px].join('='))
    .join(' ');
  const thresholds = Object.entries(gates)
    .map(([name, { threshold }]) => [name, threshold].join('='))
    .join(' ');
  const clip = video
    ? `video ${String(video.min_short_edge_px)}px ${String(video.max_duration_ms)}ms ${String(video.max_bytes)} bytes ${video.detector_version} | `
    : '';
  return `media.intake v${String(version)} | ${String(upload.session_lifetime_seconds)} s | images ${String(upload.max_image_bytes)} bytes | documents ${String(upload.max_document_bytes)} bytes | ${sizes} | ${thresholds} | ${clip}${digest}`;
}
