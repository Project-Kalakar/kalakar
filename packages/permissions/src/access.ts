import type { Authority } from './authority.js';
import { permissionSpec, type Permission } from './catalogue.js';

/** Who asks, as the gateway established it, and the request it belongs to. */
export interface Caller {
  /** `user_…` */
  readonly actor: string;
  readonly onBehalfOf: string | null;
  readonly sessionId: string;
  readonly correlationId: string;
  /** The vault token of their browser, from the verified access token. */
  readonly userAgentToken?: string | null;
}

/** What the action touches, for a permission held only within a scope (DM-02 §08). */
export interface ActionScope {
  readonly cluster?: string;
  readonly craft?: string;
  readonly valueMinor?: bigint;
}

export interface AccessRequest {
  readonly caller: Caller;
  readonly permission: Permission;
  readonly scope?: ActionScope;
  /**
   * The action needs step-up here though the permission alone does not: a price outside the rules,
   * a payout rate (blueprint §13's conditions).
   */
  readonly stepUp?: true;
  /**
   * How a dual-control permission is exercised.
   *
   * - an approved request in SVC-01, which is used up by this action;
   * - `own_row`: the two people are on the row of the owning service, which refuses one person as
   *   both (DM-01 §09, and every `…_approver_differs`). The caller still holds it and steps up.
   */
  readonly dualControl?: 'own_row' | { readonly requestId: string; readonly subjectRef: string };
}

/**
 * "May this actor do this, to this?" (DM-02 §02). A type, not a boolean: "no" and "not yet" are
 * shown differently, and "not here" is not a malfunction.
 */
export type Decision =
  | { readonly kind: 'permit'; readonly authority: Authority }
  /** Holds it; must re-authenticate. A prompt, not an error. */
  | { readonly kind: 'step_up_required'; readonly factor: 'totp' | 'webauthn' }
  /** Holds it; a second person must approve a request first. */
  | { readonly kind: 'approval_required'; readonly permission: Permission }
  /** Holds it, but not for this cluster, craft or value. */
  | { readonly kind: 'out_of_scope'; readonly scope: 'cluster' | 'craft' | 'value_ceiling' }
  | { readonly kind: 'deny'; readonly reason: DenyReason };

export type DenyReason =
  | 'ACCESS.NOT_HELD'
  | 'ACCESS.SESSION_OVER'
  | 'ACCESS.ACCOUNT_NOT_ACTIVE'
  /** The approved request is missing, expired, used, or for something else. */
  | 'ACCESS.NO_APPROVAL';

/** SVC-01's answer. Never cached, never guessed: no answer is no permission (DM-02 §01). */
export interface AccessContract {
  readonly evaluate: (request: AccessRequest) => Promise<Decision>;
}

/** Anything but a permit. The decision says what the person can do about it. */
export class NotPermitted extends Error {
  override readonly name = 'NotPermitted';
  constructor(readonly decision: Exclude<Decision, { kind: 'permit' }>) {
    super(decision.kind);
  }
}

/** Asks, and returns the authority to act under, or throws `NotPermitted`. */
export async function authorise(
  access: AccessContract,
  request: AccessRequest,
): Promise<Authority> {
  const decision = await access.evaluate(request);
  if (decision.kind !== 'permit') throw new NotPermitted(decision);
  const { authority } = decision;
  // A permit for something else is a fault of the evaluator, and nothing runs on it.
  if (authority.permissionUsed !== request.permission) {
    throw new NotPermitted({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
  }
  if (needsElevation(request) && authority.elevation.kind === 'none') {
    throw new NotPermitted({ kind: 'step_up_required', factor: 'totp' });
  }
  return authority;
}

/** Whether this action needs more than holding the permission. */
export function needsElevation(request: Pick<AccessRequest, 'permission' | 'stepUp'>): boolean {
  return request.stepUp === true || permissionSpec(request.permission).sensitivity !== 'standard';
}

/**
 * Guards a handler: it runs only with an authority for `permission`, and receives it. The permission
 * is part of the handler, so there is no unguarded way to call it.
 */
export function guarded<I, O>(
  access: () => AccessContract,
  permission: Permission,
  handler: (authority: Authority, input: I) => Promise<O>,
  options: (input: I) => Omit<AccessRequest, 'caller' | 'permission'> = () => ({}),
): (caller: Caller, input: I) => Promise<O> {
  return async (caller, input) =>
    handler(await authorise(access(), { ...options(input), caller, permission }), input);
}

/** How long a step-up lasts (blueprint §13, D-16). */
export const STEP_UP_MINUTES = 15;

/** Refuses one person as both people (blueprint §13: "enforced, not asked"). */
export function secondPersonDiffers(requestedBy: string, approvedBy: string): boolean {
  return requestedBy !== approvedBy;
}

/** What a person is told, for a BFF's answer. Never more than they need to act on it. */
export function refusal(decision: Exclude<Decision, { kind: 'permit' }>): {
  readonly status: 401 | 403;
  readonly body: Readonly<Record<string, string>>;
} {
  switch (decision.kind) {
    case 'step_up_required':
      return { status: 403, body: { kind: decision.kind, factor: decision.factor } };
    case 'approval_required':
      return { status: 403, body: { kind: decision.kind, permission: decision.permission } };
    case 'out_of_scope':
      return { status: 403, body: { kind: decision.kind, scope: decision.scope } };
    case 'deny':
      return {
        status:
          decision.reason === 'ACCESS.SESSION_OVER' ||
          decision.reason === 'ACCESS.ACCOUNT_NOT_ACTIVE'
            ? 401
            : 403,
        body: { kind: decision.kind },
      };
  }
}
