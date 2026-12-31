import {
  GetBucketVersioningCommand,
  ListObjectVersionsCommand,
  type ListObjectVersionsCommandOutput,
  type S3Client,
} from '@aws-sdk/client-s3';
import { isUuidV7 } from '@kalakar/ids';

/** Storage-side evidence for DM-15 §09. No ordinary Media library has delete-version access. */
export const regions = ['ap-south-1', 'ap-south-2'] as const;
export type Region = (typeof regions)[number];
export interface ObjectVersion {
  readonly region: Region;
  readonly key: string;
  readonly version_id: string;
  readonly marker: boolean;
}
export interface RegionalInventory {
  readonly bucket: string;
  readonly versions: (asset: string) => Promise<readonly Omit<ObjectVersion, 'region'>[]>;
}

export function safeVersion(id: string) {
  return typeof id === 'string' && id.length > 0 && id !== 'null' && !/\s/.test(id);
}

export function owned(asset: string, key: string) {
  if (typeof key !== 'string') return false;
  if (key === 'master/' + asset) return true;
  return ['variant/', 'pub/'].some((area) => {
    const prefix = area + asset + '/';
    return (
      key.startsWith(prefix) &&
      /^((tiny|thumb|card|detail|zoom|wide)\.(avif|webp|jpeg)|(720p|480p)\.mp4|poster\.jpeg)$/.test(
        key.slice(prefix.length),
      )
    );
  });
}

/** Scan historical keys too, including old public copies no longer named on the asset. */
export function versionInventory(client: S3Client, bucket: string): RegionalInventory {
  return {
    bucket,
    async versions(asset) {
      if (!isUuidV7(asset)) throw new Error('invalid asset');
      const state = await client.send(new GetBucketVersioningCommand({ Bucket: bucket }));
      if (state.Status !== 'Enabled') throw new Error('media bucket is not versioned');
      const objects: Omit<ObjectVersion, 'region'>[] = [];
      for (const prefix of ['master/' + asset, 'variant/' + asset + '/', 'pub/' + asset + '/']) {
        const cursors = new Set<string>();
        let cursor: { KeyMarker: string; VersionIdMarker: string } | undefined;
        for (;;) {
          const page: ListObjectVersionsCommandOutput = await client.send(
            new ListObjectVersionsCommand({ Bucket: bucket, Prefix: prefix, ...cursor }),
          );
          const append = (
            key: string | undefined,
            version: string | undefined,
            marker: boolean,
          ) => {
            if (!key?.startsWith(prefix) || !owned(asset, key) || !version || !safeVersion(version))
              throw new Error('unsafe version listing');
            objects.push({ key, version_id: version, marker });
          };
          for (const row of page.Versions ?? []) append(row.Key, row.VersionId, false);
          for (const row of page.DeleteMarkers ?? []) append(row.Key, row.VersionId, true);
          if (page.IsTruncated === false) break;
          const { NextKeyMarker: key, NextVersionIdMarker: version } = page;
          const token = JSON.stringify([key, version]);
          if (
            page.IsTruncated !== true ||
            !key?.startsWith(prefix) ||
            !version ||
            cursors.has(token)
          )
            throw new Error('incomplete version listing');
          cursors.add(token);
          cursor = { KeyMarker: key, VersionIdMarker: version };
        }
      }
      return objects;
    },
  };
}
