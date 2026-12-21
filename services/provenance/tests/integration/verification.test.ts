import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import { ContractRegistry, type RunningModule } from '@kalakar/contracts';
import { newUuidV7 } from '@kalakar/ids';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { newChainId } from '../../src/application/append.js';
import { DATABASE } from '../../src/application/deps.js';
import { verifyRestored } from '../../src/application/verify.js';
import { mintReference } from '../../src/domain/reference.js';
import { PROVENANCE } from '../../src/module.js';

let db: TestPostgres;
let running: RunningModule | undefined;
let stop: (() => Promise<void>) | undefined;
const snapshot = 'kalakar_provenance_restore_fixture';
const env: Record<string, string> = { KLK_PG_TRUST: 'true' };
const alarm = jest.fn();
const history = () =>
  db.asSuperuser(DATABASE, 'SELECT * FROM app.chain_verification_run ORDER BY recorded_at');
const daily = async () => {
  const job = running?.jobs?.find((j) => j.name === 'provenance.verify_chains');
  if (job === undefined) throw new Error('Missing verification job');
  expect(job.every).toEqual({ kind: 'daily', hour: 3, minute: 45 });
  await job.run();
};

beforeAll(async () => {
  db = await startPostgres(['DM-07']);
  stop = () => db.stop();
  const connection = db.connection(DATABASE, 'kalakar_provenance_app');
  env['KLK_PG_HOST'] = connection.host;
  env['KLK_PG_PORT'] = connection.port.toString();
  // A second database inside the disposable test server. Never connect to a deployment.
  await db.asSuperuser('postgres', `CREATE DATABASE ${snapshot} TEMPLATE kalakar_provenance`);
  const contracts = new ContractRegistry();
  running = await PROVENANCE.start({
    env,
    contracts,
    provide: contracts.bind.bind(contracts),
    alarm,
  });
}, 120000);
afterAll(async () => {
  try {
    await running?.stop?.();
  } finally {
    await stop?.();
  }
});

async function fixtures(database: string, n: number, genesis = true) {
  const rows = Array.from({ length: n }, () => ({
    ...newChainId(),
    ref: mintReference(),
    piece: newUuidV7(),
    event: newUuidV7(),
  }));
  await db.asSuperuser(
    database,
    `INSERT INTO app.provenance_chain
  (chain_id,display_id,piece_id,verification_ref,artisan_id,craft_id,cluster_id,is_synthetic,minted_at)
  SELECT (r->>'chainId')::uuid,r->>'display',(r->>'piece')::uuid,r->>'ref',$2,$3,$4,true,now()
    FROM jsonb_array_elements($1::jsonb) r`,
    [JSON.stringify(rows), newUuidV7(), newUuidV7(), newUuidV7()],
  );
  if (genesis) await complete(database, rows);
  return rows;
}
async function complete(database: string, rows: readonly { piece: string; event: string }[]) {
  await db.asSuperuser(
    database,
    `INSERT INTO app.provenance_event
  (provenance_event_id,piece_id,chain_seq,event_type,actor,row_hash,occurred_at,artisan_id,craft_id,
   type_is_genesis,type_is_field_observed,type_requires_reason,type_requires_asset)
  SELECT (r->>'event')::uuid,piece_id,1,'PieceRegistered','system:provenance.recorder',
  app.provenance_row_hash(NULL,app.provenance_canonical(piece_id,1,'PieceRegistered',NULL,
   'system:provenance.recorder',NULL,artisan_id,craft_id,NULL,NULL,'confirmed',minted_at)),
  minted_at,artisan_id,craft_id,true,false,false,false FROM app.provenance_chain
  JOIN jsonb_array_elements($1::jsonb) r ON piece_id=(r->>'piece')::uuid`,
    [JSON.stringify(rows)],
  );
}

it('records a complete empty walk and samples at most 1000 when the live database is larger', async () => {
  await daily();
  const incomplete = await fixtures(DATABASE, 1, false);
  await expect(daily()).rejects.toThrow('P1');
  expect(alarm).toHaveBeenCalledWith('provenance-chain-break', {
    severity: 'P1',
    kind: 'sampled_daily',
  });
  alarm.mockClear();
  await complete(DATABASE, incomplete);
  await fixtures(DATABASE, 1000);
  await daily();
  expect(await history()).toMatchObject([
    {
      run_kind: 'sampled_daily',
      chains_walked: '0',
      events_walked: '0',
      breaks_found: 0,
      snapshot_label: null,
    },
    {
      run_kind: 'sampled_daily',
      breaks_found: 1,
      first_break_piece_id: incomplete[0]?.piece,
      first_break_chain_seq: 1,
    },
    {
      run_kind: 'sampled_daily',
      chains_walked: '1000',
      events_walked: '1000',
      breaks_found: 0,
      first_break_piece_id: null,
      first_break_chain_seq: null,
      snapshot_label: null,
      hash_algo: 'sha256',
    },
  ]);
  expect(alarm).not.toHaveBeenCalled();
}, 60000);

it('refuses a missing, unrecognised or live restore name without making evidence', async () => {
  const before = await history();
  for (const name of [
    undefined,
    '',
    DATABASE,
    'kalakar_provenance_restore_',
    'kalakar_provenance_restore_bad/path',
    'kalakar_provenance_restore_' + 'a'.repeat(64),
  ]) {
    await expect(verifyRestored(env, name, alarm)).rejects.toThrow('named provenance restore');
  }
  expect(await history()).toEqual(before);
});
it('walks every restored chain, stores evidence only in the live register and raises P1 on a missing genesis', async () => {
  await fixtures(snapshot, 1002);
  await verifyRestored(env, snapshot, alarm);
  expect((await history()).at(-1)).toMatchObject({
    run_kind: 'full_quarterly',
    chains_walked: '1002',
    events_walked: '1002',
    snapshot_label: snapshot,
    breaks_found: 0,
  });
  const broken = await fixtures(snapshot, 2, false);
  await expect(verifyRestored(env, snapshot, alarm)).rejects.toThrow('P1');
  expect(alarm).toHaveBeenCalledTimes(1);
  expect(alarm).toHaveBeenCalledWith('provenance-chain-break', {
    severity: 'P1',
    kind: 'full_quarterly',
  });
  expect((await history()).at(-1)).toMatchObject({
    run_kind: 'full_quarterly',
    chains_walked: '1002',
    events_walked: '1002',
    snapshot_label: snapshot,
    breaks_found: 2,
    first_break_piece_id: broken.map((b) => b.piece).sort()[0],
    first_break_chain_seq: 1,
  });
  expect(await db.asSuperuser(snapshot, 'SELECT * FROM app.chain_verification_run')).toHaveLength(
    0,
  );
}, 60000);
it('a failed database verifier cannot leave a completion row', async () => {
  const before = await history();
  await db.asSuperuser(
    snapshot,
    'REVOKE EXECUTE ON FUNCTION app.verify_chain(uuid) FROM PUBLIC, kalakar_provenance_app',
  );
  await expect(verifyRestored(env, snapshot, alarm)).rejects.toMatchObject({ code: '42501' });
  expect(await history()).toEqual(before);
});
