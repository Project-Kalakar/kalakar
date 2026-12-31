import { ErasureCompleted, type Envelope } from '@kalakar/events';
import { fromDisplayId, isUuidV7 } from '@kalakar/ids';
import type { ReviewAsset } from '../domain/video.js';
import type { AssetDocument } from '../domain/asset.js';
import {
  owned,
  safeVersion,
  regions,
  type Region,
  type RegionalInventory,
  type ObjectVersion,
} from '../infrastructure/version-inventory.js';

export type Copies = Readonly<Record<Region, RegionalInventory>>;
export interface ErasurePlan {
  readonly trigger: string;
  readonly asset: string;
  readonly revision: number;
  readonly buckets: Readonly<Record<Region, string>>;
  readonly objects: readonly ObjectVersion[];
}

const outputs = { hd: '720p.mp4', sd: '480p.mp4', poster: 'poster.jpeg' } as const;
export type VideoInventorySubject = Pick<
  AssetDocument,
  | '_id'
  | 'state'
  | 'depicts_person'
  | 'likeness_principal_id'
  | 'is_synthetic'
  | 'quarantine_purged_at'
  | 'version'
  | 'rejection'
> & {
  readonly media_kind: 'video';
  readonly master: { readonly key: string };
  readonly outputs: Readonly<Record<keyof typeof outputs, { readonly key: string }>>;
};
type Subject = AssetDocument | VideoInventorySubject;

export function erasurePrincipal(event: Envelope): string {
  const { principal_id: principal } = ErasureCompleted.read(event);
  if (
    event.aggregate_type !== 'principal' ||
    !isUuidV7(event.event_id) ||
    event.event_version !== ErasureCompleted.eventVersion ||
    !isUuidV7(principal) ||
    fromDisplayId('principal', event.aggregate_id) !== principal
  )
    throw new Error('erasure subject mismatch');
  return principal;
}

function checkSubject(event: Envelope, asset: Subject) {
  const principal = erasurePrincipal(event);
  if (
    !isUuidV7(asset._id) ||
    !asset.depicts_person ||
    asset.likeness_principal_id !== principal ||
    event.is_synthetic !== asset.is_synthetic
  )
    throw new Error('erasure subject mismatch');
  if (
    !asset.quarantine_purged_at ||
    asset.master?.key !== 'master/' + asset._id ||
    asset.rejection !== undefined ||
    !['withdrawn', 'filed', 'awaiting_review'].includes(asset.state)
  )
    throw new Error('asset requires separate disposition');
}

export function inventoryKeys(asset: Subject | ReviewAsset) {
  const required = new Set(['master/' + asset._id]);
  if (asset.media_kind === 'video') {
    if (!asset.outputs) {
      if (asset.state === 'rejected' && asset.rejection?.stage === 'gate') return required;
      throw new Error('missing video outputs');
    }
    for (const slot of Object.keys(outputs) as (keyof typeof outputs)[]) {
      const file = outputs[slot];
      const key = 'variant/' + asset._id + '/' + file;
      if (asset.outputs[slot].key !== key) throw new Error('video key mismatch');
      required.add(key);
      if (asset.state === 'withdrawn') required.add('pub/' + asset._id + '/' + file);
    }
  } else {
    for (const variant of asset.variants ?? []) {
      if (variant.key !== 'variant/' + asset._id + '/' + variant.profile + '.' + variant.format)
        throw new Error('variant key mismatch');
      required.add(variant.key);
      if (asset.state === 'withdrawn')
        required.add('pub/' + asset._id + '/' + variant.profile + '.' + variant.format);
    }
    if (
      !asset.variants?.length &&
      (asset.state === 'withdrawn' ||
        asset.state === 'awaiting_review' ||
        asset.state === 'filed' ||
        asset.rejection?.stage === 'review')
    )
      throw new Error('missing public variant list');
  }
  return required;
}

export function validRevision(n: number) {
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647;
}
export function validBuckets(primary: string, secondary: string) {
  return (
    [primary, secondary].every(
      (name) => typeof name === 'string' && name.length > 0 && !/\s/.test(name),
    ) && primary !== secondary
  );
}

const identity = (r: ObjectVersion) => JSON.stringify([r.region, r.key, r.version_id]);

// The same completeness test applies to the initial listing and to the
// original, sealed inventory. Only subsequent live listings may be partial.
function indexVersions(asset: string, required: Set<string>) {
  const present = new Set<string>();
  const versions = new Map<string, ObjectVersion>();
  return {
    add(row: ObjectVersion) {
      const { region, key, version_id, marker } = row;
      if (
        !regions.includes(region) ||
        typeof marker !== 'boolean' ||
        !owned(asset, key) ||
        !safeVersion(version_id)
      )
        throw new Error('invalid or unsafe inventory');
      const id = identity(row);
      if (versions.has(id)) throw new Error('invalid duplicate version');
      versions.set(id, { region, key, version_id, marker });
      required.add(key);
      if (!marker) present.add(region + '/' + key);
    },
    complete() {
      for (const key of required) {
        for (const region of regions) {
          if (!present.has(region + '/' + key))
            throw new Error('invalid inventory, missing regional copy');
        }
      }
      return versions;
    },
  };
}

/** Run only after publication has stopped and the writer and replication barriers are in place.
 * This is an inventory, never a purge record or a processed-event claim. */
export async function planErasure(
  event: Envelope,
  asset: Subject,
  copies: Copies,
): Promise<ErasurePlan> {
  checkSubject(event, asset);
  const primary = copies['ap-south-1'].bucket;
  const secondary = copies['ap-south-2'].bucket;
  if (!validRevision(asset.version)) throw new Error('invalid asset revision');
  if (!validBuckets(primary, secondary)) throw new Error('two media buckets required');
  const inventory = indexVersions(asset._id, inventoryKeys(asset));
  for (const region of regions) {
    for (const item of await copies[region].versions(asset._id)) inventory.add({ ...item, region });
  }
  const objects = [...inventory.complete().values()];
  return {
    asset: asset._id,
    revision: asset.version,
    trigger: event.event_id,
    buckets: { 'ap-south-1': primary, 'ap-south-2': secondary },
    objects,
  };
}

/** Compare a fresh listing with a previously sealed plan, never replace that
 * plan with a partial listing. Empty still requires the writer and replication
 * barriers, quarantine checks and CDN evidence before recording a purge. */
export async function remainingVersions(
  plan: ErasurePlan,
  copies: Copies,
): Promise<readonly ObjectVersion[]> {
  if (
    !isUuidV7(plan.asset) ||
    !isUuidV7(plan.trigger) ||
    !validRevision(plan.revision) ||
    !validBuckets(plan.buckets['ap-south-1'], plan.buckets['ap-south-2'])
  )
    throw new Error('invalid sealed plan');
  const inventory = indexVersions(plan.asset, new Set(['master/' + plan.asset]));
  for (const item of plan.objects) inventory.add(item);
  const planned = inventory.complete();
  const remaining: ObjectVersion[] = [];
  for (const region of regions) {
    if (copies[region].bucket !== plan.buckets[region])
      throw new Error('inventory destination changed');
    for (const row of await copies[region].versions(plan.asset)) {
      const key = identity({ ...row, region });
      const original = planned.get(key);
      if (typeof row.marker !== 'boolean' || original?.marker !== row.marker)
        throw new Error('unexpected object version');
      remaining.push(original);
      planned.delete(key);
    }
  }
  return remaining;
}
