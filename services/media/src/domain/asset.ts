import type { GateResult } from './gates.js';

/** DM-15 T-15.03, the fields Media writes so far. */
export interface AssetDocument {
  _id: string;
  upload_session_id: string;
  usage: string;
  media_kind: 'image';
  subject_kind: string;
  subject_id: string;
  depicts_person: boolean;
  likeness_principal_id?: string;
  uploaded_by: string;
  rule_version: number;
  state:
    'received' | 'sanitised' | 'rejected' | 'awaiting_review' | 'approved' | 'filed' | 'withdrawn';
  received_at: Date;
  quarantine_purged_at?: Date;
  master?: {
    key: string;
    sha256: string;
    bytes: number;
    content_type: string;
    width_px: number;
    height_px: number;
  };
  sanitisation?: { stripper_version: string; arrived_with_location: boolean; verified_at: Date };
  gate_results?: GateResult[];
  variants?: {
    profile: string;
    format: string;
    key: string;
    width_px: number;
    height_px: number;
    bytes: number;
    is_watermarked: boolean;
  }[];
  likeness_consent?: { vault_consent_seq: number; notice_version: number; checked_at: Date };
  review?: { decided_by: string; decided_at: Date };
  cdn_prefix?: string;
  published_at?: Date;
  withdrawal?: {
    reason_code: string;
    withdrawn_by: string;
    withdrawn_at: Date;
    cdn_invalidation_id: string;
  };
  rejection?: {
    stage: 'intake' | 'gate' | 'review';
    reason_codes: string[];
    decided_by: string;
    decided_at: Date;
  };
  version: number;
  is_synthetic: boolean;
  created_at: Date;
  updated_at: Date;
}
