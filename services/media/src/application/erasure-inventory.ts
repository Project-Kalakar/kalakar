import { ErasureCompleted, type Envelope } from '@kalakar/events';
import { fromDisplayId, isUuidV7 } from '@kalakar/ids';
import type { AssetDocument } from '../domain/asset.js';
import {
  owned,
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

function checkSubject(event: Envelope, asset: AssetDocument) {
  const { principal_id: principal } = ErasureCompleted.read(event);
  if (
    event.aggregate_type !== 'principal' ||
    !isUuidV7(event.event_id) ||
    event.event_version !== ErasureCompleted.eventVersion ||
    !isUuidV7(asset._id) ||
    !asset.depicts_person ||
    asset.likeness_principal_id !== principal ||
    fromDisplayId('principal', event.aggregate_id) !== principal ||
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

/** Run only after publication has stopped and the writer and replication barriers are in place.
 * This is an inventory, never a purge record or a processed-event claim. */
export async function planErasure(
  event: Envelope,
  asset: AssetDocument,
  copies: Copies,
): Promise<ErasurePlan> {
  checkSubject(event, asset);
  const primary = copies['ap-south-1'].bucket;
  const secondary = copies['ap-south-2'].bucket;
  if (!primary || !secondary || primary === secondary)
    throw new Error('two media buckets required');
  const required = new Set(['master/' + asset._id]);
  for (const variant of asset.variants ?? []) {
    if (variant.key !== 'variant/' + asset._id + '/' + variant.profile + '.' + variant.format)
      throw new Error('variant key mismatch');
    required.add(variant.key);
    if (asset.state === 'withdrawn')
      required.add('pub/' + asset._id + '/' + variant.profile + '.' + variant.format);
  }
  if (asset.state === 'withdrawn' && !asset.variants?.length)
    throw new Error('missing public variant list');
  const objects: ObjectVersion[] = [];
  const seen = new Set<string>();
  const present = new Set<string>();
  for (const region of regions) {
    for (const item of await copies[region].versions(asset._id)) {
      if (!owned(asset._id, item.key) || !item.version_id.trim() || item.version_id === 'null')
        throw new Error('unsafe inventory');
      const identity = JSON.stringify([region, item.key, item.version_id]);
      if (seen.has(identity)) throw new Error('duplicate version');
      seen.add(identity);
      required.add(item.key);
      if (!item.marker) present.add(region + '/' + item.key);
      objects.push({ key: item.key, version_id: item.version_id, marker: item.marker, region });
    }
  }
  for (const key of required) {
    for (const region of regions)
      if (!present.has(region + '/' + key)) throw new Error('missing regional copy');
  }
  return {
    asset: asset._id,
    revision: asset.version,
    trigger: event.event_id,
    buckets: { 'ap-south-1': primary, 'ap-south-2': secondary },
    objects,
  };
}
