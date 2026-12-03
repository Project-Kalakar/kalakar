import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';
import { isUuidV7, parseDisplayId } from '@kalakar/ids';
import { buildEnvelope } from '@kalakar/events';
import {
  MINIO_IMAGE,
  MONGO_IMAGE,
  MONGO_SCHEMA_SHELL_IMAGE,
  POSTGRES_IMAGE,
} from '../../src/images.js';
import { REPO_ROOT, mint, testContext } from '../../src/index.js';

const read = (file: string) => readFile(path.join(REPO_ROOT, file), 'utf8');

describe('images', () => {
  it('are the ones the development server runs', async () => {
    const compose = await read('infra/compose/compose.yaml');
    expect(compose).toContain(`image: ${POSTGRES_IMAGE}\n`);
    expect(compose).toContain(`image: ${MINIO_IMAGE}\n`);
  });

  it('are the ones the suites run on', async () => {
    const mongo = await read('infra/scripts/bootstrap-mongo.sh');
    expect(mongo).toContain(MONGO_IMAGE);
    expect(mongo).toContain(MONGO_SCHEMA_SHELL_IMAGE);
    expect(await read('infra/test-images/postgres/Dockerfile')).toContain(
      `FROM ${POSTGRES_IMAGE}\n`,
    );
  });
});

describe('fixtures', () => {
  it('mint one key in both forms', () => {
    const piece = mint('piece');
    expect(isUuidV7(piece.id)).toBe(true);
    expect(parseDisplayId(piece.displayId)).toEqual({ prefix: 'piece', id: piece.id });
  });

  it('make a context an envelope accepts, marked synthetic', () => {
    const envelope = buildEnvelope({
      topic: 'kalakar.supply.piece.v1',
      eventType: 'PieceCreated',
      eventVersion: 1,
      aggregateType: 'piece',
      aggregateId: mint('piece').displayId,
      payload: {},
      context: testContext(),
    });
    expect(envelope.is_synthetic).toBe(true);
  });
});
