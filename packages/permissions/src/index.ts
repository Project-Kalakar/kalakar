// D-15, DM-02 §02 and §06: the permission catalogue, and how a guarded path asks.
export {
  authorise,
  guarded,
  needsElevation,
  NotPermitted,
  refusal,
  secondPersonDiffers,
  STEP_UP_MINUTES,
  type AccessContract,
  type AccessRequest,
  type ActionScope,
  type Caller,
  type Decision,
  type DenyReason,
} from './access.js';
export { type ActingSession, type Authority, type Elevation, type Granted } from './authority.js';
export {
  ALL_PERMISSIONS,
  catalogueHash,
  catalogueRows,
  CATALOGUE_VERSION,
  isPermission,
  permissionGroup,
  PERMISSIONS,
  permissionSpec,
  type CatalogueRow,
  type Permission,
  type PermissionSpec,
  type Sensitivity,
} from './catalogue.js';
export { SYSTEM_PRINCIPALS, systemAuthority, type SystemPrincipal } from './system.js';
