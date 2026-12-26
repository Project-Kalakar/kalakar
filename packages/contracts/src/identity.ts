import type { Caller, Permission } from '@kalakar/permissions';
import type { Personal } from '@kalakar/privacy';
import type { AccessTokenVerifier } from './bff.js';
import { contract } from './registry.js';

/** Where a request came from. Both are personal data, and are kept as vault tokens only. */
export interface ClientInfo {
  readonly ip: Personal | null;
  readonly userAgent: Personal | null;
  readonly correlationId: string;
}

export interface TokenPair {
  readonly accessToken: string;
  readonly accessExpiresAt: Date;
  /** Good once. Using it again ends the session. */
  readonly refreshToken: string;
  readonly sessionExpiresAt: Date;
  /** When the refresh token lapses unused, if before the session's end (a buyer's 30 days, 0050). */
  readonly refreshExpiresAt?: Date;
}

/** Shown once, to be scanned by an authenticator. */
export interface Enrolment {
  readonly userRef: string;
  readonly otpauthUri: string;
}

export interface StaffMember {
  readonly userRef: string;
  readonly status: 'active' | 'suspended' | 'locked' | 'pending_activation' | 'closed';
  readonly emailToken: string | null;
  readonly fullNameToken: string | null;
  readonly roles: readonly string[];
  readonly registeredAt: Date;
  readonly lastLoginAt: Date | null;
}

export interface StaffRole {
  readonly name: string;
  readonly description: string;
  readonly permissions: readonly Permission[];
  readonly invitable: boolean;
  readonly assignable: boolean;
}

export interface PendingInvitation {
  readonly invitationId: string;
  readonly roleName: string;
  readonly expiresAt: Date;
}

export interface ApprovalRequest {
  readonly requestId: string;
  readonly permission: Permission;
  readonly subjectRef: string;
  readonly justification: string;
  readonly requestedBy: string;
  readonly requestedAt: Date;
  readonly expiresAt: Date;
}

export interface ConsoleSession {
  readonly userRef: string;
  readonly isSynthetic: boolean;
  readonly elevatedUntil: Date | null;
  readonly sessionExpiresAt: Date;
  readonly permissions: readonly Permission[];
  /** Holds a two-person permission, so requests may wait for their decision. */
  readonly mayApprove: boolean;
}

export interface OwnApprovalRequest extends ApprovalRequest {
  readonly state: 'pending' | 'approved' | 'rejected' | 'expired' | 'used';
}

/** SVC-01 for the consoles: how staff come in, sign in and act (DM-02 §03 to §11). */
export interface StaffContract {
  readonly consoleSession: (caller: Caller) => Promise<ConsoleSession>;
  /** The invitation's link secret, returned once; it is sent to that address and nowhere else. */
  readonly invite: (
    caller: Caller,
    input: { readonly email: Personal; readonly roleName: string },
  ) => Promise<{ readonly invitationId: string; readonly token: string; readonly expiresAt: Date }>;
  readonly revokeInvitation: (caller: Caller, invitationId: string) => Promise<void>;
  /** Sets the password and gives the secret to scan. The account cannot sign in yet. */
  readonly acceptInvitation: (
    input: {
      readonly token: string;
      readonly password: Personal;
      readonly fullName: Personal;
    },
    client: ClientInfo,
  ) => Promise<Enrolment>;
  /** Proves the authenticator works, which is what makes the account active. */
  readonly completeEnrolment: (
    input: {
      readonly email: Personal;
      readonly password: Personal;
      readonly code: string;
      /** Needed when the password was set for them. */
      readonly newPassword?: Personal;
    },
    client: ClientInfo,
  ) => Promise<void>;
  readonly signIn: (
    input: { readonly email: Personal; readonly password: Personal; readonly code: string },
    client: ClientInfo,
  ) => Promise<TokenPair>;
  readonly refresh: (refreshToken: string, client: ClientInfo) => Promise<TokenPair>;
  readonly signOut: (caller: Caller) => Promise<void>;
  /** Re-authenticates for fifteen minutes. `permission` is what it is for, if known. */
  readonly stepUp: (
    caller: Caller,
    input: { readonly code: string; readonly permission?: Permission },
  ) => Promise<{ readonly elevatedUntil: Date }>;
  readonly changePassword: (
    caller: Caller,
    input: { readonly current: Personal; readonly next: Personal },
  ) => Promise<void>;
  readonly listStaff: (caller: Caller) => Promise<readonly StaffMember[]>;
  readonly listRoles: (caller: Caller) => Promise<readonly StaffRole[]>;
  readonly pendingInvitations: (caller: Caller) => Promise<readonly PendingInvitation[]>;
  /** One person's name, read from the vault under step-up and logged there. Null once erased. */
  readonly staffName: (caller: Caller, userRef: string) => Promise<Personal | null>;
  /** The address one of the caller's own pending invitations was made for. */
  readonly invitationEmail: (caller: Caller, invitationId: string) => Promise<Personal | null>;
  readonly suspend: (
    caller: Caller,
    input: { readonly userRef: string; readonly reasonCode: string },
  ) => Promise<void>;
  readonly reinstate: (caller: Caller, userRef: string) => Promise<void>;
  readonly grantRole: (
    caller: Caller,
    input: {
      readonly userRef: string;
      readonly roleName: string;
      /** The approved request, for SUPER_ADMIN. */
      readonly approvalId?: string;
    },
  ) => Promise<void>;
  readonly revokeRole: (
    caller: Caller,
    input: { readonly userRef: string; readonly roleName: string; readonly reasonCode: string },
  ) => Promise<void>;
  readonly requestApproval: (
    caller: Caller,
    input: {
      readonly permission: Permission;
      readonly subjectRef: string;
      readonly justification: string;
    },
  ) => Promise<{ readonly requestId: string; readonly expiresAt: Date }>;
  readonly pendingApprovals: (caller: Caller) => Promise<readonly ApprovalRequest[]>;
  readonly ownApprovals: (caller: Caller) => Promise<readonly OwnApprovalRequest[]>;
  readonly decideApproval: (
    caller: Caller,
    input: {
      readonly requestId: string;
      readonly decision: 'approved' | 'rejected';
      readonly reasonCode?: string;
      /** Internal only, after Notification verified this reader's stored preview. */
      readonly reviewedTemplate?: string;
    },
  ) => Promise<void>;
}

export const STAFF = contract<StaffContract>('identity.staff');

/** A sign-in with Google begun: where to send the browser, and what it keeps meanwhile. */
export interface GoogleStart {
  readonly url: string;
  /** For an HttpOnly cookie, sent back with the answer; it proves the answer is to this browser. */
  readonly cookie: string;
  readonly cookieExpiresAt: Date;
}

export interface BuyerSession {
  readonly userRef: string;
  readonly isSynthetic: boolean;
  readonly sessionExpiresAt: Date;
}

/** What a buyer sees of themselves (decision 0101). */
export interface BuyerProfile {
  readonly name: Personal | null;
  readonly email: Personal | null;
}

/**
 * A buyer's sign-in, with Google only (DM-02 §03, D-19; decision 0050): 30 days away at most, and
 * always again within 90. The client secret and the check of Google's answer stay in SVC-01.
 */
export interface BuyerAuthContract {
  /** `returnTo` is a path on the buyer site; anything else returns to its home page. */
  readonly googleStart: (returnTo: string) => Promise<GoogleStart>;
  readonly googleFinish: (
    input: { readonly code: string; readonly state: string; readonly cookie: string },
    client: ClientInfo,
  ) => Promise<{ readonly pair: TokenPair; readonly returnTo: string }>;
  /** Development and tests only, where no Google client is configured: a stand-in's code. */
  readonly standInCode: (input: {
    readonly email: Personal;
    readonly name?: Personal;
    readonly state: string;
  }) => string;
  readonly refresh: (token: string, client: ClientInfo) => Promise<TokenPair>;
  readonly signOut: (caller: Caller) => Promise<void>;
  readonly session: (caller: Caller) => Promise<BuyerSession>;
  /**
   * The signed-in buyer's own name and address, read through the vault as their own (decision
   * 0101). Null for a value there is none of, or that cannot be shown (erased, or refused).
   */
  readonly profile: (caller: Caller) => Promise<BuyerProfile>;
}

export const BUYER_AUTH = contract<BuyerAuthContract>('identity.buyerAuth');

/** SVC-01: who a bearer token is, checked against the live session each time. */
export const ACCESS_TOKENS = contract<AccessTokenVerifier>('identity.accessTokens');
