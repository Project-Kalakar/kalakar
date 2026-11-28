// DM-15 Media & Search · SVC-07 kalakar_media (MongoDB) · SVC-06 index templates
// Run as the platform administrator for 0000_bootstrap only; every later
// migration authenticates as kalakar_media_migrator (DM-00 §23).
//   mongo --port 27018 -u root -p … --authenticationDatabase admin DM-15_schema.js
// Loaded with DM15_SEARCH_ONLY = true, it defines the SVC-06 templates and stops.
// Revision 1.1: the outbox admits this service's AuditRecorded on the audit topic
// (DM-00 2.2 §15), a display ID's first symbol is 0-7, a support attachment is a
// usage, the dedup row names the topic consumed, and help articles have a source.

// ── Patterns ───────────────────────────────────────────────────────────────────
var UUID7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
// 26 symbols carry 130 bits and a UUID 128, so the first is 0-7 (DM-00 2.2 §06).
var CROCK = '[0-7][0-9A-HJKMNP-TV-Z]{25}';
var PRINCIPAL = '^(user_' + CROCK + '|system:[a-z_]+\\.[a-z_]+)$';
var PERSON = '^user_' + CROCK + '$';
var SYSTEM_MEDIA = '^system:media\\.[a-z_]+$';
var SHA256 = '^[0-9a-f]{64}$';
function reason(ns) { return '^' + ns + '\\.[A-Z_]+$'; }

// ── Clause builders (DM-10 §01): every rule small, named, one-directional ──────
function js(name, schema) { return { $comment: name, $jsonSchema: schema }; }
function ex(name, expr) { return { $comment: name, $expr: expr }; }
function implies(name, when, then) {
  return js(name, { anyOf: [{ not: when }, then] });
}
function is(field, values) {
  var p = {}; p[field] = { enum: values };
  return { required: [field], properties: p };
}
function present(fields) { return { required: fields }; }
function absent(fields) {
  return { allOf: fields.map(function (f) { return { not: { required: [f] } }; }) };
}
function MISSING(f) { return { $eq: [{ $type: '$' + f }, 'missing'] }; }
function ARR(f) { return { $cond: [{ $isArray: '$' + f }, '$' + f, []] }; }
function fmt(name, fields, pattern) {
  var p = {};
  fields.forEach(function (f) { p[f] = { pattern: pattern }; });
  return js(name, { properties: p });
}
function notBefore(name, earlier, later) {
  return ex(name, { $or: [MISSING(earlier), MISSING(later),
                          { $lte: ['$' + earlier, '$' + later] }] });
}
var S = { str: { bsonType: 'string' }, int: { bsonType: 'int' },
          bool: { bsonType: 'bool' }, date: { bsonType: 'date' } };
function obj(required, props) {
  var o = { bsonType: 'object', additionalProperties: false, properties: props };
  if (required.length) { o.required = required; }   // 3.6 refuses required: []
  return o;
}
function shape(name, required, props) {
  var p = { _id: S.str };
  Object.keys(props).forEach(function (k) { p[k] = props[k]; });
  return js(name, obj(required, p));
}

if (typeof DM15_SEARCH_ONLY === 'undefined') {

// ── 0000_bootstrap · as the platform administrator, once ───────────────────────
// The seven collection classes of DM-00 §23 (revision 2.0). The class decides the
// application's actions; nothing else does.
var DBNAME = 'kalakar_media';
var CLASSES = {
  intake_rule_version: 'permanent',
  upload_session:      'retained',
  asset:               'retained',
  likeness_consent:    'retained',
  purge_record:        'permanent',
  invariant:           'reference',
  outbox:              'outbox',
  processed_event:     'processed_event'
};
var APP_ACTIONS = {
  mutable:         ['find', 'insert', 'update', 'remove'],
  retained:        ['find', 'insert', 'update'],
  permanent:       ['find', 'insert'],
  reference:       ['find'],
  outbox:          ['find', 'insert', 'update'],
  processed_event: ['find', 'insert']
};
var OWNER_ROW_ACTIONS = {
  mutable: ['update', 'remove'], retained: ['update', 'remove'],
  reference: ['update', 'remove'], outbox: ['update', 'remove'],
  processed_event: ['update', 'remove'], permanent: []
};
var OWNER_DDL = ['createCollection', 'collMod', 'createIndex', 'dropIndex',
                 'listCollections', 'listIndexes', 'find', 'insert'];
if (typeof MIGRATOR_PW === 'undefined') { var MIGRATOR_PW = 'migrator-local'; }
if (typeof APP_PW === 'undefined') { var APP_PW = 'app-local'; }

var ADMIN = db.getSiblingDB('admin');
function privs(actionsFor) {
  return Object.keys(CLASSES).filter(function (c) {
    return actionsFor(CLASSES[c]).length > 0;
  }).map(function (c) {
    return { resource: { db: DBNAME, collection: c },
             actions: actionsFor(CLASSES[c]) };
  });
}
ADMIN.createRole({ role: 'kalakar_media_owner', roles: [],
  privileges: [{ resource: { db: DBNAME, collection: '' }, actions: OWNER_DDL }]
    .concat(privs(function (k) { return OWNER_ROW_ACTIONS[k]; })) });
ADMIN.createRole({ role: 'kalakar_media_app', roles: [],
  privileges: privs(function (k) { return APP_ACTIONS[k]; }) });
ADMIN.createUser({ user: 'kalakar_media_migrator', pwd: MIGRATOR_PW,
                   roles: [{ role: 'kalakar_media_owner', db: 'admin' }] });
ADMIN.createUser({ user: 'kalakar_media_app', pwd: APP_PW,
                   roles: [{ role: 'kalakar_media_app', db: 'admin' }] });

// Everything after the bootstrap runs as the migrator, never as the administrator.
var MIG = new Mongo(db.getMongo().host);
if (!MIG.getDB('admin').auth('kalakar_media_migrator', MIGRATOR_PW)) {
  throw new Error('migrator cannot authenticate');
}
var MDB = MIG.getDB(DBNAME);
function create(name, clauses) {
  var r = MDB.runCommand({ create: name, validator: { $and: clauses },
                           validationLevel: 'strict', validationAction: 'error' });
  if (!r.ok) { throw new Error('create ' + name + ': ' + tojson(r)); }
}
function indexes(name, specs) {
  var r = MDB.runCommand({ createIndexes: name, indexes: specs });
  if (!r.ok) { throw new Error('indexes ' + name + ': ' + tojson(r)); }
}

// ── Vocabularies ──────────────────────────────────────────────────────────────
// Eleven usages. A usage fixes what the asset is of, who may see it, whether a
// person reviews it, and which automated gates apply. It is the document-store
// form of DM-07's provenance_event_type: the rules travel with the vocabulary.
var USAGES = {
  piece_primary:    { subject: 'piece', audience: 'public', kinds: ['image'],
                      gates: ['resolution', 'blur', 'background', 'colour_cast',
                              'aspect'] },
  work_in_progress: { subject: 'piece', audience: 'public', kinds: ['image'],
                      gates: ['resolution', 'blur'] },
  banner:           { subject: 'banner', audience: 'public', kinds: ['image'],
                      gates: ['resolution', 'blur', 'aspect'] },
  artisan_portrait: { subject: 'artisan', audience: 'public', kinds: ['image'],
                      gates: ['resolution', 'blur'] },
  condition_note:   { subject: 'piece', audience: 'internal', kinds: ['image'] },
  qc_finding:       { subject: 'piece', audience: 'internal', kinds: ['image'] },
  delivery_receipt: { subject: 'corporate_order', audience: 'internal',
                      kinds: ['image', 'document'] },
  impact_report:    { subject: 'corporate_order', audience: 'internal',
                      kinds: ['document'] },
  corporate_logo:   { subject: 'hamper_definition', audience: 'internal',
                      kinds: ['image'] },
  applicant_work:   { subject: 'applicant', audience: 'internal', kinds: ['image'] },
  // Revision 1.1: a customer's photograph on a support ticket (DM-16 §10).
  support_attachment: { subject: 'ticket', audience: 'internal', kinds: ['image'] }
};
var USAGE_NAMES = Object.keys(USAGES);
var PUBLIC = USAGE_NAMES.filter(function (u) {
  return USAGES[u].audience === 'public';
});
var INTERNAL = USAGE_NAMES.filter(function (u) {
  return USAGES[u].audience === 'internal';
});
var SUBJECTS = ['piece', 'banner', 'artisan', 'corporate_order', 'hamper_definition',
                'applicant', 'ticket'];
var KINDS = ['image', 'document'];
var CONTENT_TYPES = { image: ['image/jpeg', 'image/png', 'image/heic', 'image/webp'],
                      document: ['application/pdf'] };
var MASTER_TYPES = { image: ['image/jpeg', 'image/png'],
                     document: ['application/pdf'] };
// Five gates, each with its direction and the one reason code that names it.
var GATES = {
  resolution:  { cmp: 'min', code: 'MEDIA.RESOLUTION_BELOW_FLOOR' },
  blur:        { cmp: 'min', code: 'MEDIA.BLURRED' },
  background:  { cmp: 'min', code: 'MEDIA.BACKGROUND_INCONSISTENT' },
  colour_cast: { cmp: 'max', code: 'MEDIA.COLOUR_CAST' },
  aspect:      { cmp: 'max', code: 'MEDIA.ASPECT_RATIO_OUT_OF_RANGE' }
};
var GATE_NAMES = Object.keys(GATES);
var MAX_GATES = GATE_NAMES.filter(function (g) { return GATES[g].cmp === 'max'; });
var GATE_CODES = GATE_NAMES.map(function (g) { return GATES[g].code; });
var INTAKE_CODES = ['MEDIA.UNSUPPORTED_FORMAT', 'MEDIA.CORRUPT_FILE',
                    'MEDIA.CONTENT_TYPE_MISMATCH', 'MEDIA.SIZE_EXCEEDED',
                    'MEDIA.METADATA_NOT_REMOVABLE'];
var REVIEW_CODES = ['MEDIA.WRONG_SUBJECT', 'MEDIA.UNCONSENTED_PERSON',
                    'MEDIA.LOCATION_VISIBLE', 'MEDIA.MISREPRESENTS_OBJECT'];
var WITHDRAW_CODES = ['MEDIA.CONSENT_WITHDRAWN', 'MEDIA.REPLACED', 'MEDIA.TAKEDOWN'];
var ERASE_CODES = ['MEDIA.PRINCIPAL_ERASED'];
var STATES = ['received', 'sanitised', 'rejected', 'awaiting_review', 'approved',
              'filed', 'withdrawn', 'erased'];
var HAS_MASTER = ['sanitised', 'awaiting_review', 'approved', 'filed', 'withdrawn'];
var USABLE = ['awaiting_review', 'approved', 'filed', 'withdrawn'];
var PROFILES = ['tiny', 'thumb', 'card', 'detail', 'zoom', 'wide'];
var FORMATS = ['avif', 'webp', 'jpeg'];
var REGIONS = ['ap-south-1', 'ap-south-2'];

// A clause that declines a usage it does not know: the vocabulary clause answers.
function perUsage(name, field, valuesOf, vocabulary) {
  var p = {}; p[field] = { enum: vocabulary };
  return js(name, { anyOf: [
    { not: { required: ['usage'], properties: { usage: { enum: USAGE_NAMES } } } },
    { not: { required: [field], properties: p } }
  ].concat(USAGE_NAMES.map(function (u) {
    var p = { usage: { enum: [u] } }; p[field] = { enum: valuesOf(u) };
    return { properties: p };
  })) });
}
function usageSubject(name) {
  return perUsage(name, 'subject_kind', function (u) { return [USAGES[u].subject]; },
                  SUBJECTS);
}
function usageKind(name) {
  return perUsage(name, 'media_kind', function (u) { return USAGES[u].kinds; },
                  KINDS);
}

// ── 0001_intake_rule_version · the document-store form of DM-00 §19 ────────────
// Permanent: a version is written once, at approval, and no credential can edit
// or remove it. It takes effect at the instant it is approved — a permanent
// document cannot be retracted, so a scheduled future version would be a mistake
// nobody could stop. Ships with no version: no source gives a single figure.
var GATE_RULE = obj(['threshold', 'detector_version'],
                    { threshold: S.int, detector_version: S.str });
var BP_GATES = ['blur', 'background', 'colour_cast', 'aspect'];
var bpThresholds = {};
BP_GATES.forEach(function (g) {
  bpThresholds[g] = { properties: { threshold: { minimum: 0, maximum: 10000 } } };
});
var PROFILE_EDGES = { $map: { input: ARR('variant_profiles'), as: 'p',
                              in: '$$p.long_edge_px' } };
var TINY_EDGE = { $arrayElemAt: [{ $map: { input: { $filter: {
  input: ARR('variant_profiles'), as: 'p', cond: { $eq: ['$$p.profile', 'tiny'] } } },
  as: 'p', in: '$$p.long_edge_px' } }, 0] };
create('intake_rule_version', [
  shape('intake_rule_version_shape',
    ['_id', 'rule_set', 'version', 'effective_from', 'upload', 'gates',
     'variant_profiles', 'requested_by', 'approved_by', 'approved_at',
     'is_synthetic'],
    { rule_set: S.str, version: S.int, effective_from: S.date,
      upload: obj(['session_lifetime_seconds', 'max_image_bytes',
                   'max_document_bytes'],
                  { session_lifetime_seconds: S.int, max_image_bytes: S.int,
                    max_document_bytes: S.int }),
      gates: obj([], { resolution: GATE_RULE, blur: GATE_RULE, background: GATE_RULE,
        colour_cast: GATE_RULE,
        aspect: obj(['threshold', 'detector_version', 'allowed_ratios'],
          { threshold: S.int, detector_version: S.str,
            allowed_ratios: { bsonType: 'array', minItems: 1, uniqueItems: true,
              items: obj(['w', 'h'], { w: S.int, h: S.int }) } }) }),
      variant_profiles: { bsonType: 'array', minItems: 1,
        items: obj(['profile', 'long_edge_px'],
                   { profile: S.str, long_edge_px: S.int }) },
      requested_by: S.str, approved_by: S.str, approved_at: S.date,
      is_synthetic: S.bool }),
  fmt('intake_rule_version_id_format', ['_id'], UUID7),
  js('intake_rule_version_rule_set_is_own',
     { properties: { rule_set: { enum: ['media.intake'] } } }),
  js('intake_rule_version_number_positive',
     { properties: { version: { minimum: 1 } } }),
  ex('intake_rule_version_effective_at_approval',
     { $eq: ['$effective_from', '$approved_at'] }),
  // Every photograph on the platform is judged by these numbers. Two people.
  ex('intake_rule_version_approver_differs',
     { $ne: ['$approved_by', '$requested_by'] }),
  fmt('intake_rule_version_actor_format', ['requested_by', 'approved_by'], PERSON),
  js('intake_rule_version_upload_positive', { properties: { upload: { properties: {
    session_lifetime_seconds: { minimum: 1 }, max_image_bytes: { minimum: 1 },
    max_document_bytes: { minimum: 1 } } } } }),
  js('intake_rule_version_resolution_positive', { properties: { gates: {
    properties: { resolution: { properties: { threshold: { minimum: 1 } } } } } } }),
  js('intake_rule_version_bp_range',
     { properties: { gates: { properties: bpThresholds } } }),
  js('intake_rule_version_ratio_positive', { properties: { gates: { properties: {
    aspect: { properties: { allowed_ratios: { items: { properties: {
      w: { minimum: 1 }, h: { minimum: 1 } } } } } } } } } }),
  js('intake_rule_version_profile_vocabulary', { properties: { variant_profiles: {
    items: { properties: { profile: { enum: PROFILES } } } } } }),
  js('intake_rule_version_edge_positive', { properties: { variant_profiles: {
    items: { properties: { long_edge_px: { minimum: 1 } } } } } }),
  ex('intake_rule_version_profiles_distinct', { $eq: [
    { $size: { $setUnion: [{ $map: { input: ARR('variant_profiles'), as: 'p',
                                     in: '$$p.profile' } }, []] } },
    { $size: ARR('variant_profiles') }] }),
  ex('intake_rule_version_has_tiny', { $in: ['tiny', { $map: {
    input: ARR('variant_profiles'), as: 'p', in: '$$p.profile' } }] }),
  // "Deliberately tiny" (blueprint §10): strictly smaller than every other profile.
  // Silent when there is no tiny profile — has_tiny's question.
  ex('intake_rule_version_tiny_is_smallest', { $or: [
    { $not: [{ $in: ['tiny', { $map: { input: ARR('variant_profiles'), as: 'p',
                                       in: '$$p.profile' } }] }] },
    { $allElementsTrue: [{ $map: { input: ARR('variant_profiles'), as: 'p',
      in: { $or: [{ $eq: ['$$p.profile', 'tiny'] },
                  { $lt: [TINY_EDGE, '$$p.long_edge_px'] }] } } }] }] })
]);
indexes('intake_rule_version', [
  { key: { rule_set: 1, version: 1 }, name: 'intake_rule_version_one_per_number',
    unique: true },
  // Read by explicit instant: effective_from <= t, newest first, limit 1.
  { key: { rule_set: 1, effective_from: 1 }, name: 'intake_rule_version_by_instant',
    unique: true }
]);

// ── 0002_upload_session · presigned, pinned, and dead at its expiry ────────────
var SESSION_STATES = ['open', 'received', 'expired'];
create('upload_session', [
  shape('upload_session_shape',
    ['_id', 'asset_id', 'usage', 'media_kind', 'subject_kind', 'subject_id',
     'depicts_person', 'uploaded_by', 'declared_content_type', 'declared_bytes',
     'rule_version', 'max_bytes', 'lifetime_seconds', 'state', 'opened_at',
     'expires_at', 'version', 'is_synthetic'],
    { asset_id: S.str, usage: S.str, media_kind: S.str, subject_kind: S.str,
      subject_id: S.str, depicts_person: S.bool, likeness_principal_id: S.str,
      uploaded_by: S.str, declared_content_type: S.str, declared_bytes: S.int,
      rule_version: S.int, max_bytes: S.int, lifetime_seconds: S.int,
      state: S.str, opened_at: S.date, expires_at: S.date, received_at: S.date,
      expired_at: S.date, reason_code: S.str, version: S.int,
      is_synthetic: S.bool }),
  fmt('upload_session_id_format',
      ['_id', 'asset_id', 'subject_id', 'likeness_principal_id'], UUID7),
  js('upload_session_usage_vocabulary',
     { properties: { usage: { enum: USAGE_NAMES } } }),
  js('upload_session_kind_vocabulary',
     { properties: { media_kind: { enum: KINDS } } }),
  js('upload_session_state_vocabulary',
     { properties: { state: { enum: SESSION_STATES } } }),
  js('upload_session_subject_vocabulary',
     { properties: { subject_kind: { enum: SUBJECTS } } }),
  usageSubject('upload_session_usage_subject'),
  usageKind('upload_session_usage_kind'),
  js('upload_session_content_type_fits_kind', { anyOf: [
    { not: { required: ['media_kind'],
             properties: { media_kind: { enum: KINDS } } } },
    { properties: { media_kind: { enum: ['image'] },
                    declared_content_type: { enum: CONTENT_TYPES.image } } },
    { properties: { media_kind: { enum: ['document'] },
                    declared_content_type: { enum: CONTENT_TYPES.document } } }] }),
  implies('upload_session_portrait_depicts_person', is('usage', ['artisan_portrait']),
          { properties: { depicts_person: { enum: [true] } } }),
  implies('upload_session_person_names_principal', is('depicts_person', [true]),
          present(['likeness_principal_id'])),
  implies('upload_session_no_person_no_principal', is('depicts_person', [false]),
          absent(['likeness_principal_id'])),
  js('upload_session_sizes_positive', { properties: {
    declared_bytes: { minimum: 1 }, max_bytes: { minimum: 1 },
    lifetime_seconds: { minimum: 1 }, rule_version: { minimum: 1 } } }),
  // The pinned limit beside the value it limits (DM-08's pattern): the check the
  // application made at presign becomes one a validator can repeat.
  ex('upload_session_within_pinned_max',
     { $lte: ['$declared_bytes', '$max_bytes'] }),
  ex('upload_session_expiry_is_pinned_lifetime', { $eq: [
     { $subtract: ['$expires_at', '$opened_at'] },
     { $multiply: ['$lifetime_seconds', 1000] }] }),
  implies('upload_session_received_recorded', is('state', ['received']),
          present(['received_at'])),
  implies('upload_session_open_is_bare', is('state', ['open']),
          absent(['received_at', 'expired_at', 'reason_code'])),
  implies('upload_session_expired_recorded', is('state', ['expired']),
          { required: ['expired_at', 'reason_code'],
            properties: { reason_code: { enum: ['MEDIA.SESSION_EXPIRED'] } } }),
  implies('upload_session_expired_never_received', is('state', ['expired']),
          absent(['received_at'])),
  implies('upload_session_received_not_expired', is('state', ['received']),
          absent(['expired_at', 'reason_code'])),
  // S3 refuses a presigned PUT after its expiry; the record must agree.
  ex('upload_session_received_in_time', { $or: [MISSING('received_at'),
     { $lte: ['$received_at', '$expires_at'] }] }),
  ex('upload_session_expired_after_expiry', { $or: [MISSING('expired_at'),
     { $gte: ['$expired_at', '$expires_at'] }] }),
  fmt('upload_session_actor_format', ['uploaded_by'], PRINCIPAL),
  js('upload_session_version_positive', { properties: { version: { minimum: 1 } } })
]);
indexes('upload_session', [
  // The asset ID is minted at open, because the object key is signed into the URL.
  { key: { asset_id: 1 }, name: 'upload_session_one_per_asset', unique: true },
  { key: { expires_at: 1 }, name: 'upload_session_expiry_sweep',
    partialFilterExpression: { state: 'open' } },
  { key: { uploaded_by: 1, opened_at: 1 }, name: 'upload_session_by_uploader' }
]);

// ── 0003_asset · eight states, and a raw upload that is never addressable ──────
var GATE_RESULT = obj(['gate', 'outcome', 'detector_version'],
  { gate: S.str, outcome: S.str, measured: S.int, threshold: S.int,
    detector_version: S.str, reason_code: S.str });
var VARIANT = obj(['profile', 'format', 'key', 'width_px', 'height_px', 'bytes',
                   'is_watermarked'],
  { profile: S.str, format: S.str, key: S.str, width_px: S.int, height_px: S.int,
    bytes: S.int, is_watermarked: S.bool });
var FAILED = { $filter: { input: ARR('gate_results'), as: 'g',
                          cond: { $eq: ['$$g.outcome', 'failed'] } } };
var NOT_RECEIVED = { not: is('state', ['received']) };
function inStates(states) { return is('state', states); }
function gateItems(name, rule) {
  return js(name, { properties: { gate_results: { items: rule } } });
}
create('asset', [
  shape('asset_shape',
    ['_id', 'upload_session_id', 'usage', 'media_kind', 'subject_kind', 'subject_id',
     'depicts_person', 'uploaded_by', 'rule_version', 'state', 'received_at',
     'version', 'is_synthetic', 'created_at', 'updated_at'],
    { upload_session_id: S.str, usage: S.str, media_kind: S.str,
      subject_kind: S.str, subject_id: S.str, depicts_person: S.bool,
      likeness_principal_id: S.str,
      likeness_consent: obj(['vault_consent_seq', 'notice_version', 'checked_at'],
        { vault_consent_seq: S.int, notice_version: S.int, checked_at: S.date }),
      uploaded_by: S.str, rule_version: S.int, state: S.str, received_at: S.date,
      quarantine_purged_at: S.date,
      master: obj(['key', 'sha256', 'bytes', 'content_type'],
        { key: S.str, sha256: S.str, bytes: S.int, content_type: S.str,
          width_px: S.int, height_px: S.int }),
      sanitisation: obj(['stripper_version', 'arrived_with_location', 'verified_at'],
        { stripper_version: S.str, arrived_with_location: S.bool,
          verified_at: S.date }),
      gate_results: { bsonType: 'array', minItems: 1, items: GATE_RESULT },
      variants: { bsonType: 'array', minItems: 3, items: VARIANT },
      cdn_prefix: S.str, published_at: S.date,
      review: obj(['decided_by', 'decided_at'],
                  { decided_by: S.str, decided_at: S.date }),
      rejection: obj(['stage', 'reason_codes', 'decided_by', 'decided_at'],
        { stage: S.str, reason_codes: { bsonType: 'array', minItems: 1,
            uniqueItems: true, items: S.str }, decided_by: S.str,
          decided_at: S.date }),
      withdrawal: obj(['reason_code', 'withdrawn_by', 'withdrawn_at',
                       'cdn_invalidation_id'],
        { reason_code: S.str, withdrawn_by: S.str, withdrawn_at: S.date,
          cdn_invalidation_id: S.str }),
      erasure: obj(['reason_code', 'purge_record_id', 'trigger_event_id',
                    'erased_at'],
        { reason_code: S.str, purge_record_id: S.str, trigger_event_id: S.str,
          erased_at: S.date }),
      version: S.int, is_synthetic: S.bool, created_at: S.date,
      updated_at: S.date }),
  js('asset_id_format', { properties: {
    _id: { pattern: UUID7 }, upload_session_id: { pattern: UUID7 },
    subject_id: { pattern: UUID7 }, likeness_principal_id: { pattern: UUID7 },
    erasure: { properties: { purge_record_id: { pattern: UUID7 },
                             trigger_event_id: { pattern: UUID7 } } } } }),
  js('asset_usage_vocabulary', { properties: { usage: { enum: USAGE_NAMES } } }),
  js('asset_kind_vocabulary', { properties: { media_kind: { enum: KINDS } } }),
  js('asset_state_vocabulary', { properties: { state: { enum: STATES } } }),
  js('asset_subject_vocabulary',
     { properties: { subject_kind: { enum: SUBJECTS } } }),
  usageSubject('asset_usage_subject'),
  usageKind('asset_usage_kind'),

  // ── Who is in the picture ──
  implies('asset_portrait_depicts_person', is('usage', ['artisan_portrait']),
          { properties: { depicts_person: { enum: [true] } } }),
  implies('asset_person_names_principal',
          { allOf: [is('depicts_person', [true]), { not: inStates(['erased']) }] },
          present(['likeness_principal_id'])),
  implies('asset_no_person_no_likeness', is('depicts_person', [false]),
          absent(['likeness_principal_id', 'likeness_consent'])),
  implies('asset_approved_person_consented',
          { allOf: [is('depicts_person', [true]), inStates(['approved'])] },
          present(['likeness_consent'])),
  implies('asset_consent_only_at_approval', present(['likeness_consent']),
          inStates(['approved', 'withdrawn'])),

  // ── EXIF stripping as structure, not as a step ──
  implies('asset_master_has_sanitisation', present(['master']),
          present(['sanitisation'])),
  // The sanitisation requirement is master_has_sanitisation's alone: if this
  // clause also demanded it, one of the two messages could never be reached.
  implies('asset_sanitised_onward_has_master', inStates(HAS_MASTER),
          present(['master'])),
  implies('asset_received_is_raw', inStates(['received']),
          absent(['master', 'sanitisation', 'gate_results', 'variants', 'review',
                  'rejection', 'withdrawal', 'erasure', 'cdn_prefix', 'published_at',
                  'quarantine_purged_at', 'likeness_consent'])),
  implies('asset_raw_purged_after_intake', NOT_RECEIVED,
          present(['quarantine_purged_at'])),
  ex('asset_master_key_is_own', { $or: [MISSING('master'),
     { $eq: ['$master.key', { $concat: ['master/', '$_id'] }] }] }),
  js('asset_master_sha256', { properties: { master: { properties: {
    sha256: { pattern: SHA256 }, bytes: { minimum: 1 },
    width_px: { minimum: 1 }, height_px: { minimum: 1 } } } } }),
  js('asset_master_type_fits_kind', { anyOf: [
    { not: { required: ['media_kind', 'master'],
             properties: { media_kind: { enum: KINDS } } } },
    { properties: { media_kind: { enum: ['image'] }, master: { properties: {
        content_type: { enum: MASTER_TYPES.image } } } } },
    { properties: { media_kind: { enum: ['document'] }, master: { properties: {
        content_type: { enum: MASTER_TYPES.document } } } } }] }),
  implies('asset_image_master_has_size', is('media_kind', ['image']),
          { properties: { master: { required: ['width_px', 'height_px'] } } }),
  implies('asset_document_master_has_no_size', is('media_kind', ['document']),
          { properties: { master: absent(['width_px', 'height_px']) } }),
  implies('asset_sanitised_has_no_verdict', inStates(['sanitised']),
          absent(['gate_results', 'review', 'rejection', 'withdrawal', 'erasure',
                  'cdn_prefix', 'published_at', 'likeness_consent'])),

  // ── Gates: the verdict must agree with its own numbers ──
  implies('asset_gates_only_when_public', present(['gate_results']),
          is('usage', PUBLIC)),
  ex('asset_gate_set_is_usages', { $or: [
     { $not: [{ $isArray: '$gate_results' }] },
     { $not: [{ $in: ['$usage', PUBLIC] }] },
     { $not: [{ $setIsSubset: [{ $map: { input: '$gate_results', as: 'g',
                                         in: '$$g.gate' } }, GATE_NAMES] }] },
     { $and: [
       { $setEquals: [{ $map: { input: '$gate_results', as: 'g', in: '$$g.gate' } },
         { $switch: { branches: PUBLIC.map(function (u) {
             return { case: { $eq: ['$usage', u] }, then: USAGES[u].gates }; }),
           default: [] } }] },
       { $eq: [{ $size: '$gate_results' }, { $switch: { branches: PUBLIC.map(
           function (u) { return { case: { $eq: ['$usage', u] },
                                   then: USAGES[u].gates.length }; }),
           default: 0 } }] }] }] }),
  gateItems('asset_gate_vocabulary', { properties: {
    gate: { enum: GATE_NAMES },
    outcome: { enum: ['passed', 'failed', 'not_configured'] } } }),
  gateItems('asset_gate_judged_has_numbers', { anyOf: [
    { not: { required: ['outcome'],
             properties: { outcome: { enum: ['passed', 'failed'] } } } },
    { required: ['measured', 'threshold'] }] }),
  gateItems('asset_gate_unjudged_is_bare', { anyOf: [
    { not: { required: ['outcome'],
             properties: { outcome: { enum: ['not_configured'] } } } },
    absent(['measured', 'threshold', 'reason_code'])] }),
  ex('asset_gate_verdict_agrees', { $allElementsTrue: [{ $map: {
    input: ARR('gate_results'), as: 'g', in: { $or: [
      { $not: [{ $in: ['$$g.gate', GATE_NAMES] }] },
      { $not: [{ $in: ['$$g.outcome', ['passed', 'failed']] }] },
      { $eq: [{ $type: '$$g.measured' }, 'missing'] },
      { $eq: [{ $type: '$$g.threshold' }, 'missing'] },
      { $eq: [{ $eq: ['$$g.outcome', 'passed'] },
              { $cond: [{ $in: ['$$g.gate', MAX_GATES] },
                        { $lte: ['$$g.measured', '$$g.threshold'] },
                        { $gte: ['$$g.measured', '$$g.threshold'] }] }] }] } } }] }),
  // A failure names its own gate's reason, never a generic one: "failed" has no code.
  gateItems('asset_gate_failure_names_its_reason', { allOf: GATE_NAMES.map(
    function (g) { return { anyOf: [
      { not: { required: ['gate', 'outcome'], properties: {
        gate: { enum: [g] }, outcome: { enum: ['failed'] } } } },
      { required: ['reason_code'],
        properties: { reason_code: { enum: [GATES[g].code] } } }] }; }) }),
  gateItems('asset_gate_pass_has_no_reason', { anyOf: [
    { not: { required: ['outcome'], properties: { outcome: { enum: ['passed'] } } } },
    absent(['reason_code'])] }),
  implies('asset_review_follows_gates',
          { allOf: [is('usage', PUBLIC),
                    inStates(['awaiting_review', 'approved', 'withdrawn'])] },
          present(['gate_results'])),
  ex('asset_no_failed_gate_unless_rejected', { $or: [
     { $eq: ['$state', 'rejected'] }, { $eq: [{ $size: FAILED }, 0] }] }),

  // ── Rejection: one terminal state, three stages, specific reasons only ──
  implies('asset_rejected_recorded', inStates(['rejected']), present(['rejection'])),
  implies('asset_rejection_only_when_rejected', present(['rejection']),
          inStates(['rejected'])),
  js('asset_rejection_stage_vocabulary', { properties: { rejection: { properties: {
    stage: { enum: ['intake', 'gate', 'review'] } } } } }),
  js('asset_rejection_codes_fit_stage', { properties: { rejection: { anyOf: [
    { not: { required: ['stage'],
             properties: { stage: { enum: ['intake', 'gate', 'review'] } } } },
    { properties: { stage: { enum: ['intake'] },
                    reason_codes: { items: { enum: INTAKE_CODES } } } },
    { properties: { stage: { enum: ['gate'] },
                    reason_codes: { items: { enum: GATE_CODES } } } },
    { properties: { stage: { enum: ['review'] },
                    reason_codes: { items: {
                      enum: REVIEW_CODES.concat(GATE_CODES) } } } }
  ] } } }),
  implies('asset_intake_rejection_has_no_master',
          { required: ['rejection'],
            properties: { rejection: is('stage', ['intake']) } },
          absent(['master', 'sanitisation', 'gate_results', 'variants'])),
  implies('asset_later_rejection_has_master',
          { required: ['rejection'],
            properties: { rejection: is('stage', ['gate', 'review']) } },
          present(['master', 'gate_results'])),
  implies('asset_gate_rejection_has_no_variants',
          { required: ['rejection'],
            properties: { rejection: is('stage', ['gate']) } },
          absent(['variants'])),
  // The verdict checked against its own evidence (DM-09): a gate rejection's codes
  // are exactly its failed gates' codes. Silent where another clause owns the defect.
  ex('asset_gate_rejection_agrees', { $or: [
     { $ne: ['$rejection.stage', 'gate'] }, { $not: [{ $isArray: '$gate_results' }] },
     { $not: [{ $setIsSubset: [ARR('rejection.reason_codes'), GATE_CODES] }] },
     { $not: [{ $allElementsTrue: [{ $map: { input: FAILED, as: 'g',
       in: { $ne: [{ $type: '$$g.reason_code' }, 'missing'] } } }] }] },
     { $setEquals: [ARR('rejection.reason_codes'),
                    { $map: { input: FAILED, as: 'g',
                              in: '$$g.reason_code' } }] }] }),
  js('asset_rejector_fits_stage', { properties: { rejection: { anyOf: [
    { not: { required: ['stage'],
             properties: { stage: { enum: ['intake', 'gate', 'review'] } } } },
    { properties: { stage: { enum: ['intake', 'gate'] },
                    decided_by: { pattern: SYSTEM_MEDIA } } },
    { properties: { stage: { enum: ['review'] }, decided_by: { pattern: PERSON } } }
  ] } } }),
  ex('asset_review_rejector_differs', { $or: [
     { $ne: ['$rejection.stage', 'review'] },
     { $ne: ['$rejection.decided_by', '$uploaded_by'] }] }),

  // ── Audience: internal evidence is filed, never reviewed or published ──
  implies('asset_internal_never_reviewed', is('usage', INTERNAL),
          { not: inStates(['awaiting_review', 'approved', 'withdrawn']) }),
  implies('asset_public_never_filed', is('usage', PUBLIC),
          { not: inStates(['filed']) }),

  // ── Review and publication ──
  implies('asset_approved_reviewed', inStates(['approved', 'withdrawn']),
          present(['review'])),
  // An erased asset keeps the record of who approved it; only the person goes.
  implies('asset_review_only_when_approved', present(['review']),
          inStates(['approved', 'withdrawn', 'erased'])),
  js('asset_reviewer_is_person', { properties: { review: { properties: {
    decided_by: { pattern: PERSON } } } } }),
  ex('asset_reviewer_differs', { $or: [MISSING('review'),
     { $ne: ['$review.decided_by', '$uploaded_by'] }] }),
  implies('asset_approved_published', inStates(['approved']),
          present(['cdn_prefix', 'published_at'])),
  implies('asset_cdn_only_when_approved', present(['cdn_prefix']),
          inStates(['approved'])),
  ex('asset_cdn_prefix_is_own', { $or: [MISSING('cdn_prefix'),
     { $eq: ['$cdn_prefix', { $concat: ['pub/', '$_id', '/'] }] }] }),
  implies('asset_withdrawn_recorded', inStates(['withdrawn']),
          present(['withdrawal'])),
  implies('asset_withdrawal_only_when_withdrawn', present(['withdrawal']),
          inStates(['withdrawn'])),

  // ── Variants: bounded by vocabulary, complete per profile, keyed to the asset ──
  implies('asset_image_variants_when_usable',
          { allOf: [is('media_kind', ['image']), inStates(USABLE)] },
          present(['variants'])),
  implies('asset_no_variants_before_gates', inStates(['received', 'sanitised']),
          absent(['variants'])),
  implies('asset_document_has_no_variants', is('media_kind', ['document']),
          absent(['variants'])),
  js('asset_variant_vocabulary', { properties: { variants: { items: { properties: {
    profile: { enum: PROFILES }, format: { enum: FORMATS },
    width_px: { minimum: 1 }, height_px: { minimum: 1 },
    bytes: { minimum: 1 } } } } } }),
  ex('asset_variants_complete', { $allElementsTrue: [{ $map: {
    input: ARR('variants'), as: 'v', in: { $eq: [{ $size: { $setUnion: [{ $map: {
      input: { $filter: { input: ARR('variants'), as: 'w',
                          cond: { $eq: ['$$w.profile', '$$v.profile'] } } },
      as: 'w', in: '$$w.format' } }, []] } }, FORMATS.length] } } }] }),
  ex('asset_variant_pairs_unique', { $eq: [{ $size: ARR('variants') },
    { $size: { $setUnion: [{ $map: { input: ARR('variants'), as: 'v',
      in: { $concat: ['$$v.profile', '.', '$$v.format'] } } }, []] } }] }),
  ex('asset_variants_include_tiny', { $or: [{ $not: [{ $isArray: '$variants' }] },
     { $in: ['tiny', { $map: { input: '$variants', as: 'v',
                               in: '$$v.profile' } }] }] }),
  // A variant's key is derived from its asset, profile and format, so no variant
  // can be pointed at the quarantine, at another asset, or at the public prefix.
  ex('asset_variant_keys_are_own', { $allElementsTrue: [{ $map: {
    input: ARR('variants'), as: 'v', in: { $eq: ['$$v.key', { $concat: [
      'variant/', '$_id', '/', '$$v.profile', '.', '$$v.format'] }] } } }] }),
  implies('asset_wip_is_watermarked', is('usage', ['work_in_progress']),
          { properties: { variants: { items: { properties: {
            is_watermarked: { enum: [true] } } } } } }),
  implies('asset_only_wip_is_watermarked',
          is('usage', USAGE_NAMES.filter(function (u) {
            return u !== 'work_in_progress'; })),
          { properties: { variants: { items: { properties: {
            is_watermarked: { enum: [false] } } } } } }),

  // ── Erasure: the binary goes, the record of a decision stays ──
  implies('asset_erased_recorded', inStates(['erased']), present(['erasure'])),
  implies('asset_erasure_only_when_erased', present(['erasure']),
          inStates(['erased'])),
  implies('asset_erased_was_a_person', inStates(['erased']),
          { properties: { depicts_person: { enum: [true] } } }),
  implies('asset_erased_is_bare', inStates(['erased']),
          absent(['master', 'sanitisation', 'variants', 'cdn_prefix',
                  'likeness_principal_id', 'likeness_consent'])),

  // ── Hygiene ──
  js('asset_reason_vocabulary', { properties: {
    withdrawal: { properties: { reason_code: { enum: WITHDRAW_CODES } } },
    erasure: { properties: { reason_code: { enum: ERASE_CODES } } } } }),
  js('asset_actor_format', { properties: { uploaded_by: { pattern: PRINCIPAL },
    withdrawal: { properties: { withdrawn_by: { pattern: PRINCIPAL } } } } }),
  js('asset_numbers_positive', { properties: { version: { minimum: 1 },
    rule_version: { minimum: 1 }, likeness_consent: { properties: {
      vault_consent_seq: { minimum: 1 }, notice_version: { minimum: 1 } } } } }),
  notBefore('asset_time_order', 'created_at', 'updated_at'),
  notBefore('asset_purged_after_receipt', 'received_at', 'quarantine_purged_at'),
  ex('asset_reviewed_after_receipt', { $or: [MISSING('review'),
     { $gte: ['$review.decided_at', '$received_at'] }] })
]);
indexes('asset', [
  { key: { upload_session_id: 1 }, name: 'asset_one_per_session', unique: true },
  { key: { received_at: 1 }, name: 'asset_review_queue',
    partialFilterExpression: { state: 'awaiting_review' } },
  // 3.6 refuses a second index on the same key with a different partial filter,
  // so the backlog index leads with state rather than repeat the queue's key.
  { key: { state: 1, received_at: 1 }, name: 'asset_pipeline_backlog',
    partialFilterExpression: { state: 'received' } },
  { key: { subject_kind: 1, subject_id: 1, usage: 1 }, name: 'asset_by_subject' },
  { key: { likeness_principal_id: 1 }, name: 'asset_by_likeness_principal',
    partialFilterExpression: { likeness_principal_id: { $exists: true } } }
]);

// ── 0004_likeness_consent · a mirror of one purpose, with its high-water mark ──
// DM-05's consent_reference, for one purpose (DM-01 §08 likeness). Keyed by the
// principal: one document each, and the key is the argument (DM-00 §23).
create('likeness_consent', [
  shape('likeness_consent_shape',
    ['_id', 'decision', 'vault_consent_seq', 'notice_version', 'source_event_id',
     'updated_at'],
    { decision: S.str, vault_consent_seq: S.int, notice_version: S.int,
      source_event_id: S.str, updated_at: S.date }),
  fmt('likeness_consent_id_format', ['_id', 'source_event_id'], UUID7),
  js('likeness_consent_decision_vocabulary',
     { properties: { decision: { enum: ['granted', 'withdrawn'] } } }),
  js('likeness_consent_numbers_positive', { properties: {
    vault_consent_seq: { minimum: 1 }, notice_version: { minimum: 1 } } })
]);

// ── 0005_purge_record · the evidence that an erasure reached every copy ────────
// Permanent. One per erased asset; every key it names was purged, by version, in
// both regions — a versioned bucket's DELETE is only a delete marker.
var PURGE_KEY_OK = function (k) { return { $or: [
  { $eq: [k, { $concat: ['master/', '$asset_id'] }] },
  { $eq: [{ $substrCP: [k, 0, 45] }, { $concat: ['variant/', '$asset_id', '/'] }] },
  { $eq: [{ $substrCP: [k, 0, 41] }, { $concat: ['pub/', '$asset_id', '/'] }] }] }; };
create('purge_record', [
  shape('purge_record_shape',
    ['_id', 'asset_id', 'trigger_event_id', 'reason_code', 'objects',
     'cdn_invalidation_id', 'executed_by', 'executed_at'],
    { asset_id: S.str, trigger_event_id: S.str, reason_code: S.str,
      objects: { bsonType: 'array', minItems: 2, uniqueItems: true,
        items: obj(['region', 'key', 'version_id'],
                   { region: S.str, key: S.str, version_id: S.str }) },
      cdn_invalidation_id: S.str, executed_by: S.str, executed_at: S.date }),
  fmt('purge_record_id_format', ['_id', 'asset_id', 'trigger_event_id'], UUID7),
  js('purge_record_region_vocabulary', { properties: { objects: { items: {
    properties: { region: { enum: REGIONS } } } } } }),
  js('purge_record_reason_vocabulary',
     { properties: { reason_code: { enum: ERASE_CODES } } }),
  // Every key purged in one region was purged in every region.
  ex('purge_record_every_key_every_region', { $allElementsTrue: [{ $map: {
    input: ARR('objects'), as: 'o', in: { $setIsSubset: [REGIONS, { $map: {
      input: { $filter: { input: ARR('objects'), as: 'p',
                          cond: { $eq: ['$$p.key', '$$o.key'] } } },
      as: 'p', in: '$$p.region' } }] } } }] }),
  ex('purge_record_keys_are_the_assets', { $allElementsTrue: [{ $map: {
    input: ARR('objects'), as: 'o', in: PURGE_KEY_OK('$$o.key') } }] }),
  ex('purge_record_master_included', { $in: [{ $concat: ['master/', '$asset_id'] },
    { $map: { input: ARR('objects'), as: 'o', in: '$$o.key' } }] }),
  js('purge_record_version_not_blank', { properties: { objects: { items: {
    properties: { version_id: { pattern: '\\S' } } } } } }),
  fmt('purge_record_executor_format', ['executed_by'], SYSTEM_MEDIA)
]);
indexes('purge_record', [
  { key: { asset_id: 1 }, name: 'purge_record_one_per_asset', unique: true },
  { key: { trigger_event_id: 1 }, name: 'purge_record_by_trigger' }
]);

// ── 0006_invariant · the rules no single document can see ─────────────────────
create('invariant', [
  shape('invariant_shape', ['_id', 'collection', 'pipeline_json', 'meaning'],
    { collection: S.str, pipeline_json: S.str, meaning: S.str }),
  fmt('invariant_name_format', ['_id'], '^inv_[a-z_]+$'),
  js('invariant_collection_vocabulary', { properties: { collection:
     { enum: Object.keys(CLASSES) } } })
]);

// ── 0007_outbox · one topic, four events, all keyed by the asset ──────────────
var TOPIC = 'kalakar.platform.media.v1';
var EVENTS = { AssetApproved: 'asset', AssetRejected: 'asset',
               AssetWithdrawn: 'asset', AssetErased: 'asset' };
var PREFIX = { asset: 'asset_' };
// Revision 1.1. Every service writes its own AuditRecorded onto the audit topic
// (blueprint §09, DM-17 §03): the one other topic this outbox may carry, for that
// one event, aggregate type and key (DM-00 2.2 §15).
var AUDIT_TOPIC = 'kalakar.platform.audit.v1';
var ENVELOPE = obj(['event_id', 'event_type', 'event_version', 'aggregate_type',
  'aggregate_id', 'occurred_at', 'recorded_at', 'client_occurred_at',
  'observation_confidence', 'correlation_id', 'causation_id', 'actor',
  'on_behalf_of', 'is_synthetic', 'schema_version', 'payload'],
  { event_id: S.str, event_type: S.str, event_version: S.int,
    aggregate_type: S.str, aggregate_id: S.str, occurred_at: S.date,
    recorded_at: S.date, client_occurred_at: { bsonType: ['date', 'null'] },
    observation_confidence: S.str, correlation_id: S.str,
    causation_id: { bsonType: ['string', 'null'] }, actor: S.str,
    on_behalf_of: { bsonType: ['string', 'null'] }, is_synthetic: S.bool,
    schema_version: S.int,
    payload: { bsonType: 'object' } });   // the one open object (DM-00 §16)
create('outbox', [
  shape('outbox_shape',
    ['_id', 'aggregate_type', 'aggregate_id', 'aggregate_version', 'event_type',
     'event_version', 'topic', 'envelope', 'status', 'attempt_count', 'created_at'],
    { aggregate_type: S.str, aggregate_id: S.str, aggregate_version: S.int,
      event_type: S.str, event_version: S.int, topic: S.str, envelope: ENVELOPE,
      status: S.str, attempt_count: S.int, last_error: S.str, created_at: S.date,
      sent_at: S.date }),
  fmt('outbox_id_format', ['_id'], UUID7),
  // Its own topic, or the audit topic for AuditRecorded about an audit record.
  js('outbox_topic_is_own', { anyOf: [
    { properties: { topic: { enum: [TOPIC] } } },
    { required: ['topic', 'event_type', 'aggregate_type', 'aggregate_id'],
      properties: { topic: { enum: [AUDIT_TOPIC] },
        event_type: { enum: ['AuditRecorded'] },
        aggregate_type: { enum: ['audit_record'] },
        aggregate_id: { pattern: '^audit_' + CROCK + '$' } } }] }),
  // The four events, on this service's own topic; the audit topic is the topic
  // clause's question, so this one declines it.
  js('outbox_event_vocabulary', { anyOf: [
    { properties: { topic: { not: { enum: [TOPIC] } } } },
    { properties: { event_type: { enum: Object.keys(EVENTS) } } }] }),
  // An audit record is the topic clause's question too.
  js('outbox_aggregate_vocabulary', { anyOf: [
    { required: ['event_type'],
      properties: { event_type: { enum: ['AuditRecorded'] } } },
    { properties: { aggregate_type: { enum: Object.keys(PREFIX) } } }] }),
  js('outbox_aggregate_prefix', { anyOf: [
    { properties: { aggregate_type: { not: { enum: Object.keys(PREFIX) } } } }
  ].concat(Object.keys(PREFIX).map(function (a) {
    return { properties: { aggregate_type: { enum: [a] },
      aggregate_id: { pattern: '^' + PREFIX[a] + CROCK + '$' } } };
  })) }),
  js('outbox_status_vocabulary',
     { properties: { status: { enum: ['unsent', 'sent', 'parked'] } } }),
  implies('outbox_sent_recorded', is('status', ['sent']), present(['sent_at'])),
  implies('outbox_unsent_is_bare', is('status', ['unsent', 'parked']),
          absent(['sent_at'])),
  js('outbox_attempts_non_negative',
     { properties: { attempt_count: { minimum: 0 } } }),
  js('outbox_version_positive', { properties: { aggregate_version: { minimum: 1 },
     event_version: { minimum: 1 } } }),
  ex('outbox_envelope_agrees', { $and: [
    { $eq: ['$envelope.event_id', '$_id'] },
    { $eq: ['$envelope.event_type', '$event_type'] },
    { $eq: ['$envelope.event_version', '$event_version'] },
    { $eq: ['$envelope.aggregate_type', '$aggregate_type'] },
    { $eq: ['$envelope.aggregate_id', '$aggregate_id'] },
    { $eq: ['$envelope.payload.aggregate_version', '$aggregate_version'] }] }),
  // DM-00 §07: no field-observed event here; every envelope is server-observed.
  js('outbox_confirmed_only', { properties: { envelope: { properties: {
    observation_confidence: { enum: ['confirmed'] },
    client_occurred_at: { bsonType: 'null' } } } } }),
  // An event about a person's picture never names the person (DM-01 §13's rule,
  // applied to the one identifier this database holds about someone).
  js('outbox_payload_names_no_person', { properties: { envelope: { properties: {
    payload: absent(['likeness_principal_id', 'uploaded_by']) } } } }),
  js('outbox_actor_format', { properties: { envelope: { properties: {
    actor: { pattern: PRINCIPAL } } } } })
]);
indexes('outbox', [
  { key: { aggregate_id: 1, aggregate_version: 1, created_at: 1 },
    name: 'outbox_sweep', partialFilterExpression: { status: 'unsent' } },
  { key: { aggregate_id: 1, aggregate_version: 1, event_type: 1 },
    name: 'outbox_one_event_per_version', unique: true },
  { key: { sent_at: 1 }, name: 'outbox_purge_sent_after_seven_days',
    expireAfterSeconds: 604800, partialFilterExpression: { status: 'sent' } }
]);

// ── 0008_processed_event · keyed by consumer group and event ──────────────────
create('processed_event', [
  shape('processed_event_shape',
    ['_id', 'consumer_group', 'event_id', 'topic', 'processed_at'],
    { consumer_group: S.str, event_id: S.str, topic: S.str, processed_at: S.date }),
  fmt('processed_event_id_format', ['_id', 'event_id'], UUID7),
  fmt('processed_event_group_is_own', ['consumer_group'], '^media\\.[a-z_]+$'),
  fmt('processed_event_topic_format', ['topic'],
      '^kalakar\\.[a-z]+\\.[a-z_]+\\.v[0-9]+$'),
  // Revision 1.1: the topics Media consumes, so a subscription to a topic nobody
  // writes is refused at its first event (DM-07 1.1). A malformed name is the
  // format clause's question, so this one declines it.
  js('processed_event_topic_consumed', { anyOf: [
    { properties: { topic: { not: {
        pattern: '^kalakar\\.[a-z]+\\.[a-z_]+\\.v[0-9]+$' } } } },
    { properties: { topic: { enum: ['kalakar.platform.privacy.v1'] } } }] })
]);
indexes('processed_event', [
  { key: { consumer_group: 1, event_id: 1 }, name: 'processed_event_once',
    unique: true },
  { key: { processed_at: 1 }, name: 'processed_event_expiry_thirty_days',
    expireAfterSeconds: 2592000 }
]);

// ── 0009_seed · insert-if-absent (DM-00 §20) ──────────────────────────────────
// Eleven invariants, each a pipeline over one collection whose empty result means
// the rule holds. CI and the night job run these exact texts.
var RULE = function (as) { return { $lookup: { from: 'intake_rule_version',
  let: { v: '$rule_version' }, as: as, pipeline: [{ $match: { $expr: { $and: [
    { $eq: ['$rule_set', 'media.intake'] },
    { $eq: ['$version', '$$v'] }] } } }] } }; };
var UNWIND_R = { $unwind: { path: '$r', preserveNullAndEmptyArrays: true } };
var ID_ONLY = { $project: { _id: 1 } };
var INVARIANTS = [
  ['inv_received_session_has_asset', 'upload_session',
   'A received session\'s asset exists and names the session back.',
   [{ $match: { state: 'received' } },
    { $lookup: { from: 'asset', localField: 'asset_id', foreignField: '_id',
                 as: 'a' } },
    { $match: { $expr: { $not: [{ $in: ['$_id', '$a.upload_session_id'] }] } } },
    ID_ONLY]],
  ['inv_expired_session_has_no_asset', 'upload_session',
   'An expired session produced no asset: its URL died before anything arrived.',
   [{ $match: { state: 'expired' } },
    { $lookup: { from: 'asset', localField: 'asset_id', foreignField: '_id',
                 as: 'a' } },
    { $match: { a: { $ne: [] } } }, ID_ONLY]],
  ['inv_asset_has_received_session', 'asset',
   'Every asset arrived through a session that was received and names it.',
   [{ $lookup: { from: 'upload_session', localField: 'upload_session_id',
                 foreignField: '_id', as: 's' } },
    { $match: { $expr: { $not: [{ $in: ['$_id', { $map: { input: { $filter: {
      input: '$s', as: 'x', cond: { $eq: ['$$x.state', 'received'] } } },
      as: 'x', in: '$$x.asset_id' } }] }] } } }, ID_ONLY]],
  ['inv_asset_agrees_with_session', 'asset',
   'What the uploader declared at presign is what the asset says it is.',
   [{ $lookup: { from: 'upload_session', localField: 'upload_session_id',
                 foreignField: '_id', as: 's' } },
    { $unwind: '$s' },
    { $match: { $expr: { $or: [
      { $ne: ['$usage', '$s.usage'] }, { $ne: ['$media_kind', '$s.media_kind'] },
      { $ne: ['$subject_kind', '$s.subject_kind'] },
      { $ne: ['$subject_id', '$s.subject_id'] },
      { $ne: ['$uploaded_by', '$s.uploaded_by'] },
      { $ne: ['$rule_version', '$s.rule_version'] },
      { $ne: ['$depicts_person', '$s.depicts_person'] },
      { $and: [{ $ne: ['$state', 'erased'] },
               { $ne: ['$likeness_principal_id', '$s.likeness_principal_id'] }] }
    ] } } }, ID_ONLY]],
  ['inv_session_pins_its_rule', 'upload_session',
   'A session\'s pinned lifetime and size limit are its rule version\'s.',
   [RULE('r'), UNWIND_R,
    { $match: { $expr: { $or: [{ $eq: [{ $type: '$r' }, 'missing'] },
      { $ne: ['$lifetime_seconds', '$r.upload.session_lifetime_seconds'] },
      { $ne: ['$max_bytes', { $cond: [{ $eq: ['$media_kind', 'image'] },
        '$r.upload.max_image_bytes', '$r.upload.max_document_bytes'] }] }] } } },
    ID_ONLY]],
  ['inv_rule_versions_in_order', 'intake_rule_version',
   'Version n follows version n - 1, in number and in time; no gaps.',
   [{ $match: { version: { $gt: 1 } } },
    { $lookup: { from: 'intake_rule_version', as: 'prev',
      let: { v: '$version', rs: '$rule_set', t: '$effective_from' },
      pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$rule_set', '$$rs'] },
        { $eq: ['$version', { $subtract: ['$$v', 1] }] },
        { $lt: ['$effective_from', '$$t'] }] } } }] } },
    { $match: { prev: { $size: 0 } } }, ID_ONLY]],
  ['inv_gate_results_cite_their_rule', 'asset',
   'Each judged gate used its version\'s threshold and detector; a gate the\n' +
   'version does not configure was not judged.',
   [{ $match: { gate_results: { $exists: true } } }, RULE('r'), UNWIND_R,
    { $project: { bad: { $filter: { input: '$gate_results', as: 'g', cond: {
      $let: { vars: { rg: { $arrayElemAt: [{ $filter: {
        input: { $objectToArray: { $ifNull: ['$r.gates', {}] } }, as: 'kv',
        cond: { $eq: ['$$kv.k', '$$g.gate'] } } }, 0] } },
      in: { $cond: [{ $eq: [{ $type: '$$rg' }, 'missing'] },
        { $ne: ['$$g.outcome', 'not_configured'] },
        { $or: [{ $eq: ['$$g.outcome', 'not_configured'] },
                { $ne: ['$$g.threshold', '$$rg.v.threshold'] },
                { $ne: ['$$g.detector_version', '$$rg.v.detector_version'] }] }] }
    } } } } } },
    { $match: { bad: { $ne: [] } } }, ID_ONLY]],
  ['inv_variants_follow_their_rule', 'asset',
   'An image has exactly its version\'s profiles, each no larger than the\n' +
   'profile and never upscaled past the master.',
   [{ $match: { variants: { $exists: true } } }, RULE('r'), UNWIND_R,
    { $project: {
      profiles_ok: { $setEquals: [
        { $map: { input: '$variants', as: 'v', in: '$$v.profile' } },
        { $map: { input: { $ifNull: ['$r.variant_profiles', []] }, as: 'p',
                  in: '$$p.profile' } }] },
      edges_ok: { $allElementsTrue: [{ $map: { input: '$variants', as: 'v', in: {
        $let: { vars: { pe: { $arrayElemAt: [{ $map: { input: { $filter: {
          input: { $ifNull: ['$r.variant_profiles', []] }, as: 'p',
          cond: { $eq: ['$$p.profile', '$$v.profile'] } } }, as: 'p',
          in: '$$p.long_edge_px' } }, 0] } },
        in: { $eq: [{ $max: ['$$v.width_px', '$$v.height_px'] },
          { $min: ['$$pe', { $max: ['$master.width_px', '$master.height_px'] }] }] }
      } } } }] } } },
    { $match: { $or: [{ profiles_ok: false }, { edges_ok: false }] } }, ID_ONLY]],
  ['inv_published_person_still_consents', 'asset',
   'No approved picture of a person whose likeness consent is not granted.',
   [{ $match: { state: 'approved', likeness_principal_id: { $exists: true } } },
    { $lookup: { from: 'likeness_consent', localField: 'likeness_principal_id',
                 foreignField: '_id', as: 'c' } },
    { $match: { $expr: { $not: [{ $in: ['granted', '$c.decision'] }] } } },
    ID_ONLY]],
  ['inv_erased_asset_has_purge', 'asset',
   'Every erased asset cites the purge record that names it.',
   [{ $match: { state: 'erased' } },
    { $lookup: { from: 'purge_record', localField: 'erasure.purge_record_id',
                 foreignField: '_id', as: 'p' } },
    { $match: { $expr: { $not: [{ $in: ['$_id', '$p.asset_id'] }] } } }, ID_ONLY]],
  ['inv_purge_names_erased_asset', 'purge_record',
   'A purge record exists only for an asset that is erased and cites it.',
   [{ $lookup: { from: 'asset', localField: 'asset_id', foreignField: '_id',
                 as: 'a' } },
    { $match: { $expr: { $not: [{ $in: ['$_id', { $map: { input: { $filter: {
      input: '$a', as: 'x', cond: { $eq: ['$$x.state', 'erased'] } } },
      as: 'x', in: '$$x.erasure.purge_record_id' } }] }] } } }, ID_ONLY]]
];
INVARIANTS.forEach(function (i) {
  var r = MDB.invariant.insert({ _id: i[0], collection: i[1],
                                 pipeline_json: JSON.stringify(i[3]),
                                 meaning: i[2] });
  if (r.hasWriteError() && r.getWriteError().code !== 11000) {
    throw new Error('seed ' + i[0] + ': ' + tojson(r.getWriteError()));
  }
});
// No intake_rule_version is seeded. No source gives a figure for any of its
// fields, so the service opens no upload session until two people approve one.
print('kalakar_media: ' + MDB.getCollectionNames().length + ' collections, ' +
      INVARIANTS.length + ' invariants');
}

// ════════════════════════════════════════════════════════════════════════════
// SVC-06 Search & Discovery · OpenSearch · index templates, NOT EXECUTED
// No OpenSearch server is reachable from the build sandbox (DM-15 §01). These are
// the composable index templates the deployment applies, as JSON, and the gates
// in DM-15_behavioural_tests.js run against these objects in the shell's own
// JavaScript engine. Nothing below has been accepted or refused by OpenSearch.
// ════════════════════════════════════════════════════════════════════════════
var SEARCH = (function () {
  var K = { type: 'keyword' };
  var BOOL = { type: 'boolean' };
  var DATE = { type: 'date' };
  var LONG = { type: 'long' };
  // A name buyers type in two scripts and many spellings: the words as written,
  // a Latin phonetic key, and a Devanagari-aware field.
  function name() {
    return { type: 'text', analyzer: 'kalakar_text', fields: {
      key: { type: 'text', analyzer: 'kalakar_latin_key' },
      deva: { type: 'text', analyzer: 'kalakar_devanagari' },
      exact: { type: 'keyword' } } };
  }
  function text() { return { type: 'text', analyzer: 'kalakar_text' }; }
  // DM-10's two launch locales. A third is an additive mapping change: an
  // analyzer is chosen per field, so here a language is a field, not a row.
  function perLocale(fields) {
    var locales = {};
    ['en_IN', 'hi_IN'].forEach(function (l) {
      var p = {};
      Object.keys(fields).forEach(function (f) { p[f] = fields[f](); });
      locales[l] = { type: 'object', dynamic: 'strict', properties: p };
    });
    return { type: 'object', dynamic: 'strict', properties: locales };
  }
  var ANALYSIS = {
    char_filter: {
      // Generated from the repository's transliteration map (DM-15 §12), pinned
      // by config release: rumaal, roomaal and rumal share one key.
      kalakar_translit: { type: 'mapping',
        mappings_path: 'analysis/kalakar/${config_release}/translit.txt' } },
    filter: {
      kalakar_synonyms: { type: 'synonym_graph', updateable: true,
        synonyms_path: 'analysis/kalakar/${config_release}/synonyms.txt' },
      kalakar_to_latin: { type: 'icu_transform', id: 'Any-Latin; Latin-ASCII' } },
    analyzer: {
      kalakar_text: { type: 'custom', tokenizer: 'icu_tokenizer',
                      filter: ['icu_folding'] },
      kalakar_latin_key: { type: 'custom', char_filter: ['kalakar_translit'],
                           tokenizer: 'standard',
                           filter: ['lowercase', 'icu_folding'] },
      kalakar_devanagari: { type: 'custom', tokenizer: 'icu_tokenizer',
                            filter: ['kalakar_to_latin', 'lowercase'] },
      kalakar_query: { type: 'custom', char_filter: ['kalakar_translit'],
                       tokenizer: 'standard',
                       filter: ['lowercase', 'icu_folding', 'kalakar_synonyms'] } } };
  function template(index, meta, props, extraSettings) {
    var settings = { analysis: ANALYSIS };
    Object.keys(extraSettings || {}).forEach(function (k) {
      settings[k] = extraSettings[k]; });
    return { index_patterns: [index + '-*'], priority: 100, version: 1,
      _meta: meta,
      template: { settings: settings,
        mappings: { dynamic: 'strict', _source: { enabled: true },
                    properties: props } } };
  }
  var REBUILD = 'bulk_export_then_catch_up';
  var T = {};
  T.listing = template('listing', { owner: 'SVC-06', rebuild: REBUILD,
      projection_of: ['SVC-05', 'SVC-08'],
      consumed_topics: ['kalakar.demand.catalogue.v1',
                        'kalakar.demand.availability.v1'] }, {
    listing_id: K, listing_kind: K, piece_id: K, sibling_set_id: K, craft_id: K,
    category_id: K, artisan_id: K, slug: K,
    text: perLocale({ title: name, description: text }),
    craft_names: name(),                 // every name the craft has ever had
    availability_confidence: K,          // DM-11's ConfidenceChanged; never a count
    confidence_seq: LONG,
    published_at: DATE, source_version: LONG, is_synthetic: BOOL,
    config_release: K });
  T.craft = template('craft', { owner: 'SVC-06', rebuild: REBUILD,
      projection_of: ['SVC-05'], consumed_topics: ['kalakar.demand.catalogue.v1'] }, {
    craft_id: K, slug: K,
    text: perLocale({ name: name, summary: text, history: text, technique: text,
                      identification: text }),
    former_names: name(),                // DM-10 craft_alias, via CraftMerged/Split
    source_version: LONG, is_synthetic: BOOL, config_release: K });
  T.artisan = template('artisan', { owner: 'SVC-06', rebuild: REBUILD,
      projection_of: ['SVC-02'], consumed_topics: ['kalakar.supply.artisan.v1'] }, {
    artisan_id: K,
    public_display_name: name(),         // DM-05 §10's consented projection, and
    public_village: text(),              // nothing else about a person. A document
    public_story: text(),                // exists only while a name is public.
    primary_craft_id: K, source_version: LONG, is_synthetic: BOOL,
    config_release: K });
  T.collection = template('collection', { owner: 'SVC-06', rebuild: REBUILD,
      projection_of: ['SVC-05'], consumed_topics: ['kalakar.demand.catalogue.v1'] }, {
    collection_id: K, slug: K,
    text: perLocale({ title: name, description: text }),
    listing_ids: K, source_version: LONG, is_synthetic: BOOL, config_release: K });
  // Revision 1.1: fed by DM-16's HelpArticlePublished and HelpArticleWithdrawn
  // (amendment 34) and rebuilt from SVC-17's bulk export.
  T.help_article = template('help_article', { owner: 'SVC-06', rebuild: REBUILD,
      projection_of: ['SVC-17'], consumed_topics: ['kalakar.platform.support.v1'] }, {
    article_id: K, slug: K, locale: K, title: name(), body: text(),
    source_version: LONG, config_release: K });
  // Query analytics and the zero-result log: what was typed, redacted, and never
  // who typed it. One index per IST day, deleted whole by the retention policy.
  T.search_event = template('search_event', { owner: 'SVC-06',
      rebuild: 'not_rebuildable_authored_by_svc06', projection_of: [],
      consumed_topics: [], retention_days: 30 }, {
    occurred_at: DATE, ist_date: DATE, surface: K, locale: K,
    query_redacted: { type: 'keyword', fields: { text: text() } },
    query_key: { type: 'keyword' },
    is_zero_result: BOOL, routed_to: K, was_transliterated: BOOL, was_fuzzy: BOOL,
    config_release: K });

  // ── Authored configuration: in the repository, never only in an index ──
  // services/search/config/<release>/ holds these files; CI validates them against
  // these closed shapes; a release is deployed as a whole and every index records it.
  var CONFIG_SHAPES = {
    synonym_set: { required: ['schema', 'locale', 'entries'], props: {
      schema: 'string', locale: 'string', entries: ['synonym_entry'] } },
    synonym_entry: { required: ['terms'], props: { terms: ['string'] } },
    transliteration_map: { required: ['schema', 'rules', 'examples', 'must_differ'],
      props: { schema: 'string', rules: ['translit_rule'],
               examples: ['translit_example'], must_differ: ['string_pair'] } },
    translit_rule: { required: ['from', 'to'],
                     props: { from: 'string', to: 'string' } },
    translit_example: { required: ['input', 'expect'],
                        props: { input: 'string', expect: 'string' } },
    string_pair: { required: ['a', 'b'], props: { a: 'string', b: 'string' } },
    ranking_profile: { required: ['schema', 'index', 'fields', 'fuzziness'], props: {
      schema: 'string', index: 'string', fields: ['field_boost'],
      fuzziness: 'string' } },
    field_boost: { required: ['field', 'boost_bp'],
                   props: { field: 'string', boost_bp: 'int' } }
  };
  // The v1 transliteration map. Rules fold vowel length and two consonant
  // spellings; they never touch a consonant that separates two crafts.
  var TRANSLIT = { schema: 'kalakar.search.transliteration/1',
    rules: [{ from: 'aa', to: 'a' }, { from: 'ee', to: 'i' }, { from: 'ii', to: 'i' },
            { from: 'oo', to: 'u' }, { from: 'uu', to: 'u' }, { from: 'ph', to: 'f' },
            { from: 'w', to: 'v' }],
    examples: [{ input: 'rumaal', expect: 'rumal' },
               { input: 'Chamba Rumaal', expect: 'chamba rumal' },
               { input: 'roomaal', expect: 'rumal' },
               { input: 'phulkari', expect: 'fulkari' },
               { input: 'Kalamkaari', expect: 'kalamkari' },
               { input: 'dhokraa', expect: 'dhokra' }],
    must_differ: [{ a: 'kantha', b: 'kanta' }, { a: 'bidri', b: 'bindi' },
                  { a: 'pattachitra', b: 'patachitra' }] };
  // Lucene's MappingCharFilter, reimplemented to run the map's own examples: longest
  // match at each position, left to right, no rescanning of replaced text. Rules are
  // emitted in lower and title case because the filter runs before lowercasing.
  function applyMap(map, s) {
    var rules = [];
    map.rules.forEach(function (r) {
      rules.push(r);
      rules.push({ from: r.from.charAt(0).toUpperCase() + r.from.slice(1),
                   to: r.to });
    });
    rules.sort(function (x, y) { return y.from.length - x.from.length; });
    var out = '', i = 0;
    while (i < s.length) {
      var hit = null;
      for (var k = 0; k < rules.length; k++) {
        if (s.substr(i, rules[k].from.length) === rules[k].from) {
          hit = rules[k]; break;
        }
      }
      if (hit) { out += hit.to; i += hit.from.length; }
      else { out += s.charAt(i); i++; }
    }
    return out.toLowerCase();
  }
  // What a buyer typed, before it is written anywhere: an e-mail-shaped token and any
  // run of ten or more digits (an Indian mobile number is ten, DM-01's E.164 phone
  // normaliser) are replaced. Names cannot be found this way, and DM-15 §13 says so.
  function redact(q) {
    return q.replace(/\S+@\S+/g, '\u2039email\u203a')
            .replace(/(?:\+?\d[\s-]?){10,}/g, function (m) {
              return (/\s$/.test(m) ? '\u2039number\u203a ' : '\u2039number\u203a');
            }).replace(/\s+/g, ' ').trim();
  }
  return { templates: T, analysis: ANALYSIS, config_shapes: CONFIG_SHAPES,
           translit: TRANSLIT, applyMap: applyMap, redact: redact };
})();
