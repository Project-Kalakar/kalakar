import { createPool, databaseSettings, transaction, type Pool, type Tx } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import { VaultError } from '../domain/errors.js';
import { fixtureHash, NORMALISERS } from '../domain/normalisers/index.js';
import { keyName, type KeyProvider } from './keys/index.js';

type Env = Readonly<Record<string, string | undefined>>;
type Row = readonly (string | number | boolean | null)[];

interface SeedTable {
  readonly table: string;
  readonly columns: readonly string[];
  readonly key: readonly string[];
  readonly rows: readonly Row[];
}

/**
 * What must exist before the first request (DM-01 §15), from DM-01 §06 and §08. The ceilings on bytes
 * are technical limits: DM-01's suite gives four and the column's own maximum the fifth; the rest are
 * the longest the value's form allows, or generous.
 */
export const REFERENCE: readonly SeedTable[] = [
  {
    table: 'retention_class',
    columns: [
      'retention_class',
      'display_name',
      'floor_months',
      'clock_start',
      'survives_erasure',
      'statutory_basis',
    ],
    key: ['retention_class'],
    rows: [
      [
        'financial',
        'Financial records',
        84,
        'record_date',
        false,
        'Blueprint §17 seven-year floor',
      ],
      [
        'operational',
        'Orders and support',
        36,
        'closure_date',
        false,
        'Blueprint §17 three years after closure',
      ],
      ['identity', 'Account identity', 0, 'erasure_request', false, 'No statutory floor'],
      ['marketing', 'Marketing contact', 0, 'consent_withdrawal', false, 'No statutory floor'],
      ['pseudonymous', 'Pseudonym key', 0, 'erasure_request', false, 'No statutory floor'],
    ],
  },
  {
    table: 'token_class',
    columns: [
      'token_class',
      'display_name',
      'is_searchable',
      'normaliser_name',
      'default_retention_class',
      'max_plaintext_bytes',
    ],
    key: ['token_class'],
    rows: [
      ['full_name', 'Full name', true, 'name_nfc', 'identity', 256],
      ['phone', 'Phone number', true, 'phone_e164', 'identity', 24],
      ['email', 'Email address', true, 'email_lower', 'identity', 254],
      ['postal_address', 'Postal address', false, null, 'operational', 1024],
      ['bank_account', 'Bank account', false, null, 'financial', 64],
      ['upi_vpa', 'UPI address', false, null, 'financial', 255],
      ['gstin_individual', 'GSTIN of an individual', false, null, 'financial', 15],
      ['ip_address', 'IP address', false, null, 'operational', 64],
      ['likeness_ref', 'Likeness reference', false, null, 'identity', 64],
      ['user_agent', 'Browser or app', false, null, 'operational', 1024],
      ['message_body', 'Free text: a message or a brief', false, null, 'operational', 4096],
    ],
  },
  {
    // DM-01 §06's worked rows, and the three SVC-01 needs for DM-02's email, phone and full-name
    // token columns. The other services' rows are added with the service that needs them.
    table: 'service_token_grant',
    columns: ['service_id', 'token_class', 'retention_class', 'may_issue', 'may_detokenise'],
    key: ['service_id', 'token_class', 'retention_class'],
    rows: [
      ['SVC-01', 'email', 'identity', true, true],
      ['SVC-01', 'phone', 'identity', true, false],
      ['SVC-01', 'full_name', 'identity', true, true],
      ['SVC-01', 'ip_address', 'operational', true, false],
      ['SVC-01', 'user_agent', 'operational', true, false],
      ['SVC-02', 'phone', 'identity', true, true],
      ['SVC-02', 'full_name', 'identity', true, true],
      // Decision 0093: Order keeps a delivery address as a token it may issue; 0101 widens it.
      ['SVC-09', 'postal_address', 'operational', true, true],
      // 0109. Sealed return notes, read only on request while awaiting a decision.
      ['SVC-09', 'message_body', 'operational', true, true],
      ['SVC-10', 'full_name', 'financial', true, false],
      ['SVC-10', 'bank_account', 'financial', true, false],
      ['SVC-12', 'postal_address', 'operational', true, true],
      ['SVC-13', 'bank_account', 'financial', false, true],
      // 0114. Enquiry intake can issue tokens only.
      ['SVC-14', 'email', 'identity', true, false],
      ['SVC-14', 'phone', 'identity', true, false],
      ['SVC-14', 'full_name', 'identity', true, false],
      ['SVC-14', 'message_body', 'operational', true, false],
      ['SVC-15', 'phone', 'identity', false, true],
      ['SVC-15', 'email', 'identity', false, true],
      ['SVC-17', 'full_name', 'operational', true, true],
      ['SVC-17', 'email', 'operational', true, false],
      ['SVC-17', 'message_body', 'operational', true, true],
      ['ENG-06', 'message_body', 'operational', true, false],
    ],
  },
  {
    table: 'consent_purpose',
    columns: ['purpose_code', 'principal_type', 'display_name', 'is_refusable', 'requires_opt_in'],
    key: ['purpose_code'],
    rows: [
      ['gifting_reply', 'corporate_contact', 'Reply to a gifting enquiry', true, true],
      ['transactional', 'buyer', 'Transactional messages', false, false],
      ['marketing', 'buyer', 'Marketing', true, true],
      ['lifecycle', 'buyer', 'Lifecycle messages', true, false],
      ['platform_display', 'artisan', 'Platform display', true, true],
      ['press', 'artisan', 'Press and media', true, true],
      ['likeness', 'artisan', 'Photographs and video of the person', true, true],
      ['artisan_marketing', 'artisan', 'Marketing', true, true],
      ['social_media', 'artisan', 'Social media', true, true],
      ['third_party_reuse', 'artisan', 'Third-party reuse', true, true],
    ],
  },
];

/**
 * Grants a decision widened after they were first seeded, each named. Nothing else of a seeded row
 * is ever changed.
 */
const WIDENED = [
  // Decision 0032: a member of staff's name, and whom an invitation is for.
  ['SVC-01', 'full_name', 'identity'],
  ['SVC-01', 'email', 'identity'],
  // Decision 0042: an applicant's or an artisan's name and phone, when staff ask.
  ['SVC-02', 'full_name', 'identity'],
  ['SVC-02', 'phone', 'identity'],
  // Decision 0101: Order reads a saved address back to the buyer whose it is, through `readOwn`.
  ['SVC-09', 'postal_address', 'operational'],
] as const;

/** Runs as the migrator: the application only reads these tables. Insert-if-absent. */
export async function seedReference(env: Env): Promise<void> {
  const pool = createPool({ ...databaseSettings(env, 'kalakar_vault', 'migrator'), max: 1 });
  try {
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query('SET LOCAL ROLE kalakar_vault_owner');
      for (const table of REFERENCE) {
        for (const row of table.rows) await insertIfAbsent(tx, table, row);
      }
      for (const grant of WIDENED) {
        await tx.query(
          `UPDATE app.service_token_grant SET may_detokenise = true
            WHERE service_id = $1 AND token_class = $2 AND retention_class = $3
              AND NOT may_detokenise`,
          [...grant],
        );
      }
    });
    await checkReference(pool, 'kalakar_vault_owner');
  } finally {
    await pool.end();
  }
}

/**
 * Compares the reference tables with what this release expects. A row that differs is reported and
 * left alone: what it says may already be relied on.
 */
export async function checkReference(pool: Pool, role?: string): Promise<void> {
  await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    if (role !== undefined) await tx.query(`SET LOCAL ROLE ${role}`);
    for (const table of REFERENCE) {
      const { rows } = await tx.query(`SELECT ${table.columns.join(', ')} FROM app.${table.table}`);
      for (const expected of table.rows) {
        const found = rows.find((row) =>
          table.key.every((column) => row[column] === expected[table.columns.indexOf(column)]),
        );
        const name = `${table.table} ${table.key
          .map((column) => String(expected[table.columns.indexOf(column)]))
          .join(' ')}`;
        if (found === undefined) throw new VaultError('PRIVACY.SEED_MISSING', name);
        if (table.columns.some((column, i) => found[column] !== expected[i])) {
          throw new VaultError('PRIVACY.SEED_DIFFERS', name);
        }
      }
    }
  });
}

/**
 * Registers this year's master key for each clock, the search pepper and the normalisers, as the
 * application, which writes these tables. A new year's key seals the one before it: keys already
 * wrapped under it still open.
 */
export async function seedRegisters(
  pool: Pool,
  keys: KeyProvider,
  env: Env,
  now: Date,
): Promise<void> {
  const year = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric' }).format(now),
  );
  await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
    const { rows: classes } = await tx.query<{ retention_class: string }>(
      `SELECT retention_class FROM app.retention_class WHERE is_active ORDER BY 1`,
    );
    for (const { retention_class: cmk } of classes) {
      const arn = named(keys, keyName(keys, env, { cmk, year }), `${cmk} ${year.toString()}`);
      const { rowCount } = await tx.query(
        `INSERT INTO app.cmk_register
           (cmk_id, kms_key_arn, retention_class, vintage_year, activated_at)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (retention_class, vintage_year) DO NOTHING`,
        [newUuidV7(now), arn, cmk, year, now],
      );
      if (rowCount === 1) {
        await tx.query(
          `UPDATE app.cmk_register SET status = 'sealed', sealed_at = $3
            WHERE retention_class = $1 AND vintage_year < $2 AND status = 'active'`,
          [cmk, year, now],
        );
      }
    }
    // Version 1 only: a later one is a rotation, not a seed (DM-01 §11).
    const pepper = named(keys, keyName(keys, env, { pepper: 1 }), 'pepper 1');
    await tx.query(
      `INSERT INTO app.pepper_register (pepper_version, kms_key_arn, status, activated_at)
       VALUES (1, $1, 'active', $2) ON CONFLICT (pepper_version) DO NOTHING`,
      [pepper, now],
    );
    for (const n of NORMALISERS) {
      await tx.query(
        `INSERT INTO app.normaliser_register
           (normaliser_name, normaliser_version, specification, implementation_hash, fixture_hash,
            effective_from)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (normaliser_name, normaliser_version) DO NOTHING`,
        [
          n.name,
          n.version,
          n.specification,
          Buffer.from(n.implementationHash, 'hex'),
          Buffer.from(fixtureHash(n), 'hex'),
          now,
        ],
      );
    }
  });
}

/**
 * Refuses to start on registers this release or these keys do not fit: a normaliser whose behaviour
 * is not the one the stored codes were made with, or keys of another kind (decision 0019).
 */
export async function checkRegisters(pool: Pool, keys: KeyProvider): Promise<void> {
  const { rows: arns } = await pool.query<{ kms_key_arn: string }>(
    `SELECT kms_key_arn FROM app.cmk_register WHERE status <> 'destroyed'
     UNION ALL SELECT kms_key_arn FROM app.pepper_register WHERE status <> 'destroyed'`,
  );
  if (arns.length === 0) throw new VaultError('PRIVACY.SEED_MISSING', 'key registers');
  if (arns.some(({ kms_key_arn }) => !keys.owns(kms_key_arn))) {
    throw new VaultError('PRIVACY.KEYS_OF_ANOTHER_KIND', keys.kind);
  }
  if (keys.kind === 'local') {
    const { rowCount } = await pool.query(
      `SELECT 1 FROM app.principal WHERE NOT is_synthetic LIMIT 1`,
    );
    if (rowCount !== 0) throw new VaultError('PRIVACY.REAL_DATA_ON_LOCAL_KEYS');
  }
  for (const n of NORMALISERS) {
    const { rows } = await pool.query<{ implementation_hash: Buffer; fixture_hash: Buffer }>(
      `SELECT implementation_hash, fixture_hash FROM app.normaliser_register
        WHERE normaliser_name = $1 AND normaliser_version = $2 AND status = 'active'`,
      [n.name, n.version],
    );
    const [row] = rows;
    if (row === undefined) throw new VaultError('PRIVACY.SEED_MISSING', n.name);
    if (
      row.implementation_hash.toString('hex') !== n.implementationHash ||
      row.fixture_hash.toString('hex') !== fixtureHash(n)
    ) {
      throw new VaultError('PRIVACY.SEED_DIFFERS', n.name);
    }
  }
}

function named(keys: KeyProvider, arn: string | undefined, what: string): string {
  if (arn === undefined || !keys.owns(arn)) {
    throw new VaultError('PRIVACY.NO_ACTIVE_KEY', `no key is set for ${what}`);
  }
  return arn;
}

async function insertIfAbsent(tx: Tx, table: SeedTable, row: Row): Promise<void> {
  const places = row.map((_value, i) => `$${(i + 1).toString()}`).join(', ');
  await tx.query(
    `INSERT INTO app.${table.table} (${table.columns.join(', ')}) VALUES (${places})
     ON CONFLICT DO NOTHING`,
    [...row],
  );
}
