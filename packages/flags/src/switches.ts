import type { Tx } from '@kalakar/db';
import type { ClientSession, Db } from '@kalakar/mongo';

/** A transaction, or a pool for a read outside one. */
export type Queryable = Pick<Tx, 'query'>;

/**
 * Whether a switch is engaged, that is, whether the thing it guards is stopped. Fails closed: a
 * switch with no row reads as engaged.
 *
 * Read in the transaction that is about to act, every time; never cached, because a switch exists
 * to stop something now. Changed only by a person, through the admin console, never by a
 * migration (plan §B1.12); there is no writer here.
 *
 * This is DM-00 §19's `app.switch_engaged(k)`, written out because DM-14 gives its function
 * another name.
 */
export async function switchEngaged(db: Queryable, key: string): Promise<boolean> {
  const { rows } = await db.query<{ engaged: boolean }>(
    `SELECT COALESCE((SELECT is_engaged FROM app.kill_switch WHERE switch_key = $1), true) AS engaged`,
    [key],
  );
  return rows[0]?.engaged !== false;
}

/** The same switch in a document store (DM-16). */
export async function switchEngagedInMongo(
  db: Db,
  key: string,
  session?: ClientSession,
): Promise<boolean> {
  const found = await db
    .collection<{ _id: string; is_engaged: boolean }>('kill_switch')
    .findOne({ _id: key }, session === undefined ? {} : { session });
  return found?.is_engaged !== false;
}
