import { MongoServerError, type Db } from 'mongodb';

/** Each collection's validator clause names, in validator order. */
export type ClauseNames = Readonly<Record<string, readonly string[]>>;

/**
 * Why a write was refused: names only. A server error also carries the refused document's values
 * (in `errInfo`, and in a duplicate key's message), so it is never logged as it is.
 */
export type Refusal =
  | { readonly kind: 'clause'; readonly collection: string; readonly clauses: readonly string[] }
  | { readonly kind: 'unique'; readonly collection: string; readonly index: string }
  | { readonly kind: 'grant'; readonly collection: string };

const DOCUMENT_VALIDATION = 121;
const DUPLICATE_KEY = 11000;
const UNAUTHORIZED = 13;

/**
 * Names the validator clauses, the unique index or the missing grant that refused a write to
 * `collection`; undefined for any other error.
 *
 * Every Kalakar validator is an `$and` of clauses named in `$comment` (DM-00 §23). The server
 * reports the failing clauses by position, and `names` turns a position into its name.
 */
export function refusalOf(
  error: unknown,
  collection: string,
  names: ClauseNames,
): Refusal | undefined {
  if (!(error instanceof MongoServerError)) return undefined;
  if (error.code === UNAUTHORIZED) return { kind: 'grant', collection };
  if (error.code === DUPLICATE_KEY) {
    const index = /index: (\S+) dup key/.exec(error.message)?.[1] ?? '(unknown index)';
    return { kind: 'unique', collection, index };
  }
  if (error.code !== DOCUMENT_VALIDATION) return undefined;
  const known = names[collection] ?? [];
  const clauses = failedPositions(error).map(
    (position) => known[position] ?? `${collection}#${position.toString()}`,
  );
  return { kind: 'clause', collection, clauses };
}

/**
 * Reads the clause names from the live validators.
 *
 * Needs `listCollections`, which a service's `_app` user does not hold: run it as the migrator
 * (or in a test), store the result with the service, and test that the two agree.
 */
export async function readClauseNames(db: Db): Promise<ClauseNames> {
  const collections = await db.listCollections().toArray();
  return Object.fromEntries(
    collections
      .flatMap((info) => {
        const validator = 'options' in info ? (info.options['validator'] as unknown) : undefined;
        const clauses = isRecord(validator) ? validator['$and'] : undefined;
        if (!Array.isArray(clauses)) return [];
        return [[info.name, clauses.map(commentOf)] as const];
      })
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

function commentOf(clause: unknown, position: number): string {
  const comment = isRecord(clause) ? clause['$comment'] : undefined;
  if (typeof comment !== 'string') throw new Error(`clause ${position.toString()} has no name`);
  return comment;
}

function failedPositions(error: MongoServerError): number[] {
  const details = isRecord(error.errInfo) ? error.errInfo['details'] : undefined;
  const failed = isRecord(details) ? details['clausesNotSatisfied'] : undefined;
  if (!Array.isArray(failed)) return [];
  return failed.flatMap((clause) => {
    const index: unknown = isRecord(clause) ? clause['index'] : undefined;
    return typeof index === 'number' ? [index] : [];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
