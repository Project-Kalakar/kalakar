import { writeAudit } from '@kalakar/audit';
import type { HoldRulesView, PieceContract } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { isDisplayId, isUuidV7, newUuidV7 } from '@kalakar/ids';
import { authorise } from '@kalakar/permissions';
import { ruleInForceOrNone } from '@kalakar/rules';
import { PieceError } from '../domain/errors.js';
import { HOLD_RULES_SET, HOLD_RULES_V1, bodyHash, holdRulesSubject } from '../domain/hold-rules.js';
import { FORM, SERVICE, type PieceDeps } from './deps.js';

const APPROVE = 'engine.rule_version.approve';
const OWNER = 'kalakar_piece_owner';

/**
 * `hold.rules` (decisions 0041 and 0056): one founder asks for the version this release proposes, the
 * other approves it in Approvals, the first puts it in force. The application role may only read rule
 * versions (DM-06), so the one row is written as the owner, after Identity has said yes.
 */
export function holdRules(
  deps: PieceDeps,
): Pick<PieceContract, 'holdRules' | 'requestHoldRules' | 'activateHoldRules'> {
  const now = deps.now ?? (() => new Date());
  const view = async (): Promise<HoldRulesView> => {
    const inForce = await ruleInForceOrNone(deps.pool, HOLD_RULES_SET, now());
    const { rows } = await deps.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM app.rule_version WHERE rule_set = $1 AND version_no = $2`,
      [HOLD_RULES_SET, HOLD_RULES_V1.version],
    );
    return {
      inForce:
        inForce === undefined ? null : { version: inForce.versionNo, since: inForce.effectiveFrom },
      proposable:
        (rows[0]?.n ?? 0) > 0
          ? null
          : { version: HOLD_RULES_V1.version, bodyHash: bodyHash(HOLD_RULES_V1.body) },
    };
  };
  return {
    async holdRules(caller) {
      await authorise(deps.access(), { caller, permission: 'piece.view' });
      return view();
    },
    async requestHoldRules(caller, justification) {
      if ((await view()).proposable === null) throw new PieceError('PIECE.HOLD_RULES_EXIST');
      return deps.staff().requestApproval(caller, {
        permission: APPROVE,
        subjectRef: holdRulesSubject(HOLD_RULES_V1.version, HOLD_RULES_V1.body),
        justification,
      });
    },
    async activateHoldRules(caller, approvalId) {
      if (!isUuidV7(approvalId)) throw new PieceError('PIECE.HOLD_RULES_APPROVAL_REQUIRED');
      if ((await view()).proposable === null) throw new PieceError('PIECE.HOLD_RULES_EXIST');
      // Identity spends the approval here: it was for exactly this version and body, by another person.
      const authority = await authorise(deps.access(), {
        caller,
        permission: APPROVE,
        dualControl: {
          requestId: approvalId,
          subjectRef: holdRulesSubject(HOLD_RULES_V1.version, HOLD_RULES_V1.body),
        },
      });
      const proof = authority.elevation;
      const requester = authority.context.actor;
      if (
        proof.kind !== 'dual_control' ||
        proof.approvedBy === requester ||
        !isDisplayId('user', proof.approvedBy) ||
        !isDisplayId('user', requester)
      ) {
        throw new PieceError('PIECE.HOLD_RULES_APPROVAL_REQUIRED');
      }
      const ruleVersionId = newUuidV7();
      await transaction(deps.owner, { isolation: 'READ COMMITTED' }, async (tx) => {
        await tx.query(`SET LOCAL ROLE ${OWNER}`);
        const { rowCount } = await tx.query(
          `INSERT INTO app.rule_version
             (rule_version_id, rule_set, version_no, effective_from, body, status, created_by,
              approved_by)
           VALUES ($1, $2, $3, $4, $5, 'active', $6, $7)
           ON CONFLICT (rule_set, version_no) DO NOTHING`,
          [
            ruleVersionId,
            HOLD_RULES_SET,
            HOLD_RULES_V1.version,
            now(),
            JSON.stringify(HOLD_RULES_V1.body),
            requester,
            proof.approvedBy,
          ],
        );
        if (rowCount !== 1) throw new PieceError('PIECE.HOLD_RULES_EXIST');
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'rule_version',
          entityId: ruleVersionId,
          action: 'activated',
          change: {
            kind: 'create',
            after: {
              rule_set: HOLD_RULES_SET,
              version_no: String(HOLD_RULES_V1.version),
              approved_by_user_id: proof.approvedBy,
            },
          },
        });
      });
      return view();
    },
  };
}
