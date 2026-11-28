// ================================================================================
// DM-10 Catalogue & Craft Taxonomy · SVC-05 · database kalakar_catalogue · MongoDB
// Executable schema: roles, users, collections with named validator clauses,
// indexes, reference seeds. Executed against MongoDB 3.6.8, using only the 3.6
// feature subset, which every later server (and Atlas) accepts. See DM-10 §01.
//
// Run as the platform administrator, passing the two service credentials:
//   mongo --port P -u <admin> -p <pw> --authenticationDatabase admin \
//     --eval "var KLK_MIGRATOR_PW='…', KLK_APP_PW='…'" DM-10_schema.js
// Migration 0000 runs as the administrator (it is the bootstrap). Every later
// migration authenticates as kalakar_catalogue_migrator — the Mongo analogue of
// DM-00 §10's SET ROLE: no DDL is ever issued with the administrator credential.
// Revision 1.1: the outbox admits this service's AuditRecorded on the audit topic
// (DM-00 2.2 §15, in §23's document form), and an event's key decodes to a UUID.
// ================================================================================

if (typeof KLK_MIGRATOR_PW === 'undefined' || typeof KLK_APP_PW === 'undefined') {
  throw new Error('KLK: pass KLK_MIGRATOR_PW and KLK_APP_PW with --eval');
}

var DBN = 'kalakar_catalogue';
var TOPIC = 'kalakar.demand.catalogue.v1';

function must(res, what) {
  if (!res || res.ok !== 1) {
    throw new Error('KLK migration failed at ' + what + ': ' + tojson(res));
  }
  return res;
}

// ---- shared patterns (DM-00 §05, §06, §04) -----------------------------------
var UUID7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
var CROCK = '[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}';
var PRINCIPAL = '^(user_' + CROCK + '|system:[a-z_]+\\.[a-z_]+)$';
var SLUG = '^[a-z0-9]+(-[a-z0-9]+)*$';
var LOCALE = '^[a-z]{2,3}-[A-Z]{2}$';
var NOT_BLANK = '\\S';
var reason = function (ns) { return '^' + ns + '\\.[A-Z][A-Z_]*$'; };

// ---- clause builders ---------------------------------------------------------
// Every validator is {$and: [clause, clause, …]} and every clause carries its name
// in $comment. The name is stored in the live validator, so listCollections shows
// it, a 5.0+ server's errInfo points at it, and the refusal audit evaluates each
// clause on its own. It is the document-store form of DM-00 §04's constraint name.
function js(name, schema) { return { $comment: name, $jsonSchema: schema }; }
function ex(name, expr) { return { $comment: name, $expr: expr }; }
// "if the document matches `when`, it must also match `then`" — one direction only.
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
function fmt(name, fields, pattern) {
  var p = {};
  fields.forEach(function (f) { p[f] = { pattern: pattern }; });
  return js(name, { properties: p });
}
var MISSING = function (f) { return { $eq: [{ $type: '$' + f }, 'missing'] }; };
var ARR = function (f) { return { $cond: [{ $isArray: '$' + f }, '$' + f, []] }; };
// a <= b, vacuous when either side is absent
function notBefore(name, a, b) {
  return ex(name, { $or: [MISSING(a), MISSING(b), { $lte: ['$' + a, '$' + b] }] });
}

var S = { str: { bsonType: 'string' }, date: { bsonType: 'date' },
          bool: { bsonType: 'bool' }, int: { bsonType: 'int' },
          strs: { bsonType: 'array', items: { bsonType: 'string' } } };
function shape(name, required, props) {
  props._id = props._id || S.str;
  return js(name, { bsonType: 'object', required: required,
                    additionalProperties: false, properties: props });
}

// ================================================================================
// 0000_bootstrap — run by the platform administrator, once
// ================================================================================
var admin = db.getSiblingDB('admin');

// The six collection classes of DM-00 §23 (revision 1.5). The class decides the
// application's actions; nothing else does.
var CLASSES = {
  locale:           'reference',
  craft:            'retained',
  slug_history:     'permanent',
  craft_alias:      'permanent',
  craft_operation:  'retained',
  category:         'retained',
  listing:          'retained',
  localised_text:   'mutable',
  collection:       'retained',
  collection_entry: 'mutable',
  invariant:        'reference',
  outbox:           'outbox',
  processed_event:  'processed_event'
};
var APP_ACTIONS = {
  mutable:         ['find', 'insert', 'update', 'remove'],
  retained:        ['find', 'insert', 'update'],
  permanent:       ['find', 'insert'],
  reference:       ['find'],
  outbox:          ['find', 'insert', 'update'],
  processed_event: ['find', 'insert']
};
// The owner may change any document except a permanent one. No role in this
// database holds dropCollection, dropDatabase or bypassDocumentValidation: removing
// a permanent collection is a platform-administrator act, visible and audited.
var OWNER_ROW_ACTIONS = {
  mutable: ['update', 'remove'], retained: ['update', 'remove'],
  reference: ['update', 'remove'], outbox: ['update', 'remove'],
  processed_event: ['update', 'remove'], permanent: []
};

var ownerPrivs = [{
  resource: { db: DBN, collection: '' },
  actions: ['createCollection', 'collMod', 'createIndex', 'dropIndex',
            'listCollections', 'listIndexes', 'find', 'insert']
}];
var appPrivs = [];
Object.keys(CLASSES).forEach(function (c) {
  var cls = CLASSES[c];
  if (OWNER_ROW_ACTIONS[cls].length) {
    ownerPrivs.push({ resource: { db: DBN, collection: c },
                      actions: OWNER_ROW_ACTIONS[cls] });
  }
  appPrivs.push({ resource: { db: DBN, collection: c },
                  actions: APP_ACTIONS[cls] });
});

// A role cannot authenticate in MongoDB: the exact analogue of NOLOGIN (DM-00 §10).
must(admin.runCommand({ createRole: 'kalakar_catalogue_owner',
  privileges: ownerPrivs, roles: [] }), 'createRole owner');
must(admin.runCommand({ createRole: 'kalakar_catalogue_app',
  privileges: appPrivs, roles: [] }), 'createRole app');
must(admin.runCommand({ createUser: 'kalakar_catalogue_migrator',
  pwd: KLK_MIGRATOR_PW,
  roles: [{ role: 'kalakar_catalogue_owner', db: 'admin' }] }),
  'createUser migrator');
must(admin.runCommand({ createUser: 'kalakar_catalogue_app', pwd: KLK_APP_PW,
  roles: [{ role: 'kalakar_catalogue_app', db: 'admin' }] }), 'createUser app');

// Every later migration runs as the migrator.
var mig = new Mongo(db.getMongo().host);
mig.getDB('admin').auth('kalakar_catalogue_migrator', KLK_MIGRATOR_PW);
var cdb = mig.getDB(DBN);

function create(name, clauses) {
  must(cdb.runCommand({ create: name, validator: { $and: clauses },
    validationLevel: 'strict', validationAction: 'error' }), 'create ' + name);
}
function indexes(coll, specs) {
  must(cdb.runCommand({ createIndexes: coll, indexes: specs }), 'indexes ' + coll);
}

// ================================================================================
// 0001_locale — T-10.01 · reference
// ================================================================================
create('locale', [
  shape('locale_shape', ['_id', 'fallback_chain', 'is_root', 'created_at'], {
    fallback_chain: { bsonType: 'array', minItems: 1, uniqueItems: true,
                      items: { bsonType: 'string' } },
    is_root: S.bool, created_at: S.date }),
  js('locale_code_format', { properties: { _id: { pattern: LOCALE },
    fallback_chain: { items: { pattern: LOCALE } } } }),
  // A chain is read left to right; its first entry is always the locale itself.
  ex('locale_chain_starts_here',
     { $eq: [{ $arrayElemAt: [ARR('fallback_chain'), 0] }, '$_id'] }),
  ex('locale_root_chain_is_itself',
     { $or: [{ $ne: ['$is_root', true] },
             { $eq: [{ $size: ARR('fallback_chain') }, 1] }] }),
  ex('locale_other_chains_fall_back',
     { $or: [{ $ne: ['$is_root', false] },
             { $gte: [{ $size: ARR('fallback_chain') }, 2] }] })
]);
indexes('locale', [
  { key: { is_root: 1 }, name: 'locale_one_root', unique: true,
    partialFilterExpression: { is_root: true } }
]);

// ================================================================================
// 0002_craft — T-10.02 · retained. No status field: retirement is a craft_alias.
// ================================================================================
create('craft', [
  shape('craft_shape',
    ['_id', 'slug', 'version', 'is_synthetic', 'created_by', 'created_at',
     'updated_at'],
    { slug: S.str, version: S.int, is_synthetic: S.bool, created_by: S.str,
      created_at: S.date, updated_at: S.date, created_by_operation_id: S.str }),
  fmt('craft_id_format', ['_id', 'created_by_operation_id'], UUID7),
  fmt('craft_slug_format', ['slug'], SLUG),
  fmt('craft_actor_format', ['created_by'], PRINCIPAL),
  js('craft_version_positive', { properties: { version: { minimum: 1 } } }),
  notBefore('craft_time_order', 'created_at', 'updated_at')
]);
indexes('craft', [
  { key: { slug: 1 }, name: 'craft_by_slug', unique: true }
]);

// ================================================================================
// 0003_slug_history — T-10.03 · permanent. Every slug ever issued, never reissued.
// ================================================================================
create('slug_history', [
  shape('slug_history_shape',
    ['_id', 'namespace', 'slug', 'subject_id', 'issued_by', 'issued_at'],
    { namespace: S.str, slug: S.str, subject_id: S.str, issued_by: S.str,
      issued_at: S.date }),
  fmt('slug_history_id_format', ['_id', 'subject_id'], UUID7),
  js('slug_history_namespace_vocabulary', { properties: { namespace:
    { enum: ['craft', 'listing', 'category', 'collection'] } } }),
  fmt('slug_history_slug_format', ['slug'], SLUG),
  fmt('slug_history_actor_format', ['issued_by'], PRINCIPAL)
]);
indexes('slug_history', [
  { key: { namespace: 1, slug: 1 }, name: 'slug_history_never_reissued',
    unique: true },
  { key: { subject_id: 1, issued_at: 1 }, name: 'slug_history_by_subject' }
]);

// ================================================================================
// 0004_craft_alias — T-10.04 · permanent. _id IS the retired craft ID (D-35).
// ================================================================================
create('craft_alias', [
  shape('craft_alias_shape',
    ['_id', 'operation_id', 'operation_kind', 'successor_craft_ids',
     'redirect_craft_id', 'reason_code', 'retired_by', 'retired_at'],
    { operation_id: S.str, operation_kind: S.str,
      successor_craft_ids: { bsonType: 'array', minItems: 1, uniqueItems: true,
                             items: { bsonType: 'string' } },
      redirect_craft_id: S.str, reason_code: S.str, retired_by: S.str,
      retired_at: S.date }),
  js('craft_alias_id_format', { properties: {
    _id: { pattern: UUID7 }, operation_id: { pattern: UUID7 },
    redirect_craft_id: { pattern: UUID7 },
    successor_craft_ids: { items: { pattern: UUID7 } } } }),
  js('craft_alias_kind_vocabulary',
     { properties: { operation_kind: { enum: ['merge', 'split'] } } }),
  implies('craft_alias_merge_has_one_successor', is('operation_kind', ['merge']),
          { properties: { successor_craft_ids: { maxItems: 1 } } }),
  implies('craft_alias_split_has_several', is('operation_kind', ['split']),
          { properties: { successor_craft_ids: { minItems: 2 } } }),
  ex('craft_alias_redirect_is_successor',
     { $in: ['$redirect_craft_id', ARR('successor_craft_ids')] }),
  ex('craft_alias_not_own_successor',
     { $not: [{ $in: ['$_id', ARR('successor_craft_ids')] }] }),
  fmt('craft_alias_reason_format', ['reason_code'], reason('CRAFT')),
  fmt('craft_alias_actor_format', ['retired_by'], PRINCIPAL)
]);
indexes('craft_alias', [
  { key: { successor_craft_ids: 1 }, name: 'craft_alias_formerly_known_as' },
  { key: { operation_id: 1 }, name: 'craft_alias_by_operation' }
]);

// ================================================================================
// 0005_craft_operation — T-10.05 · retained. A merge or split: proposed, decided
// by a second person, applied once.
// ================================================================================
var OPEN = ['proposed', 'approved'];
var CLOSED = ['applied', 'rejected', 'withdrawn'];
var MERGE_ONLY = ['survivor_craft_id', 'retiring_craft_ids',
                  'qc_checklist_from_craft_id', 'pricing_band_from_craft_id'];
var SPLIT_ONLY = ['parent_craft_id', 'children'];
var MERGE_INPUTS = { $concatArrays: [['$survivor_craft_id'],
                                     ARR('retiring_craft_ids')] };
var CHILD_IDS = { $map: { input: ARR('children'), as: 'c', in: '$$c.craft_id' } };

create('craft_operation', [
  shape('craft_operation_shape',
    ['_id', 'kind', 'status', 'is_open', 'involved_craft_ids', 'redirect_craft_id',
     'reason_code', 'requested_by', 'requested_at', 'version', 'is_synthetic'],
    { kind: S.str, status: S.str, is_open: S.bool,
      involved_craft_ids: { bsonType: 'array', minItems: 2, uniqueItems: true,
                            items: { bsonType: 'string' } },
      survivor_craft_id: S.str,
      retiring_craft_ids: { bsonType: 'array', minItems: 1, uniqueItems: true,
                            items: { bsonType: 'string' } },
      qc_checklist_from_craft_id: S.str, pricing_band_from_craft_id: S.str,
      parent_craft_id: S.str,
      children: { bsonType: 'array', minItems: 2, items: {
        bsonType: 'object', additionalProperties: false,
        required: ['craft_id', 'slug', 'qc_checklist_basis', 'pricing_band_basis'],
        properties: { craft_id: S.str, slug: S.str, qc_checklist_basis: S.str,
                      pricing_band_basis: S.str } } },
      redirect_craft_id: S.str, reason_code: S.str, requested_by: S.str,
      requested_at: S.date, decided_by: S.str, decided_at: S.date,
      decision_reason_code: S.str, applied_by: S.str, applied_at: S.date,
      version: S.int, is_synthetic: S.bool }),
  js('craft_operation_id_format', { properties: {
    _id: { pattern: UUID7 }, survivor_craft_id: { pattern: UUID7 },
    parent_craft_id: { pattern: UUID7 }, redirect_craft_id: { pattern: UUID7 },
    qc_checklist_from_craft_id: { pattern: UUID7 },
    pricing_band_from_craft_id: { pattern: UUID7 },
    involved_craft_ids: { items: { pattern: UUID7 } },
    retiring_craft_ids: { items: { pattern: UUID7 } },
    children: { items: { properties: { craft_id: { pattern: UUID7 },
                                       slug: { pattern: SLUG } } } } } }),
  js('craft_operation_kind_vocabulary',
     { properties: { kind: { enum: ['merge', 'split'] } } }),
  js('craft_operation_status_vocabulary',
     { properties: { status: { enum: OPEN.concat(CLOSED) } } }),
  js('craft_operation_basis_vocabulary', { properties: { children: { items: {
    properties: { qc_checklist_basis: { enum: ['parent', 'authored'] },
                  pricing_band_basis: { enum: ['parent', 'authored'] } } } } } }),
  // D-35: the surviving craft's band and checklist are chosen explicitly. A merge
  // that names neither cannot be written, so "merged automatically" has no row.
  implies('craft_operation_merge_names_inputs', is('kind', ['merge']),
          present(MERGE_ONLY)),
  implies('craft_operation_merge_has_no_children', is('kind', ['merge']),
          absent(SPLIT_ONLY)),
  implies('craft_operation_split_names_children', is('kind', ['split']),
          present(SPLIT_ONLY)),
  implies('craft_operation_split_has_no_survivor', is('kind', ['split']),
          absent(MERGE_ONLY)),
  ex('craft_operation_survivor_not_retiring', { $or: [MISSING('survivor_craft_id'),
     { $not: [{ $in: ['$survivor_craft_id', ARR('retiring_craft_ids')] }] }] }),
  // Each choice must be one of the crafts being merged. Silent when the choice is
  // missing: that is merge_names_inputs' question, and one refusal has one cause.
  ex('craft_operation_checklist_from_inputs', { $or: [{ $ne: ['$kind', 'merge'] },
     MISSING('qc_checklist_from_craft_id'), MISSING('survivor_craft_id'),
     { $in: ['$qc_checklist_from_craft_id', MERGE_INPUTS] }] }),
  ex('craft_operation_band_from_inputs', { $or: [{ $ne: ['$kind', 'merge'] },
     MISSING('pricing_band_from_craft_id'), MISSING('survivor_craft_id'),
     { $in: ['$pricing_band_from_craft_id', MERGE_INPUTS] }] }),
  ex('craft_operation_merge_redirects_to_survivor', { $or: [
     { $ne: ['$kind', 'merge'] },
     { $eq: ['$redirect_craft_id', '$survivor_craft_id'] }] }),
  ex('craft_operation_split_redirects_to_child', { $or: [
     { $ne: ['$kind', 'split'] }, { $not: [{ $isArray: '$children' }] },
     { $in: ['$redirect_craft_id', CHILD_IDS] }] }),
  ex('craft_operation_children_distinct', { $eq: [
     { $size: { $setUnion: [CHILD_IDS, []] } }, { $size: ARR('children') }] }),
  // A split never keeps the parent's ID: a child under the old ID would quietly
  // narrow what every historical reference to it meant.
  ex('craft_operation_parent_not_child', { $or: [MISSING('parent_craft_id'),
     { $not: [{ $in: ['$parent_craft_id', CHILD_IDS] }] }] }),
  // involved_craft_ids feeds the one-open-operation-per-craft index, so it must be
  // exactly the crafts the operation touches — no more, no fewer.
  // Silent until the operation's own structure is complete, for the same reason.
  ex('craft_operation_involved_complete', { $or: [
     { $not: [{ $in: ['$kind', ['merge', 'split']] }] },
     { $and: [{ $eq: ['$kind', 'merge'] }, { $or: [MISSING('survivor_craft_id'),
       { $not: [{ $isArray: '$retiring_craft_ids' }] }] }] },
     { $and: [{ $eq: ['$kind', 'split'] }, { $or: [MISSING('parent_craft_id'),
       { $not: [{ $isArray: '$children' }] }] }] },
     { $setEquals: [ARR('involved_craft_ids'),
       { $cond: [{ $eq: ['$kind', 'merge'] }, MERGE_INPUTS,
                 { $concatArrays: [['$parent_craft_id'], CHILD_IDS] }] }] }] }),
  implies('craft_operation_open_flag_set', is('status', OPEN),
          { properties: { is_open: { enum: [true] } } }),
  implies('craft_operation_open_flag_cleared', is('status', CLOSED),
          { properties: { is_open: { enum: [false] } } }),
  implies('craft_operation_decision_recorded',
          is('status', ['approved', 'applied', 'rejected', 'withdrawn']),
          present(['decided_by', 'decided_at'])),
  implies('craft_operation_undecided_is_bare', is('status', ['proposed']),
          absent(['decided_by', 'decided_at', 'decision_reason_code'])),
  // Requester ≠ approver, on the row (DM-01, DM-02, DM-03, DM-05, DM-06).
  ex('craft_operation_approver_differs', { $or: [
     { $not: [{ $in: ['$status', ['approved', 'applied', 'rejected']] }] },
     { $ne: ['$decided_by', '$requested_by'] }] }),
  ex('craft_operation_withdrawn_by_requester', { $or: [
     { $ne: ['$status', 'withdrawn'] },
     { $eq: ['$decided_by', '$requested_by'] }] }),
  implies('craft_operation_terminal_reason',
          is('status', ['rejected', 'withdrawn']),
          present(['decision_reason_code'])),
  implies('craft_operation_reason_only_when_refused',
          is('status', ['approved', 'applied']),
          absent(['decision_reason_code'])),
  implies('craft_operation_applied_recorded', is('status', ['applied']),
          present(['applied_by', 'applied_at'])),
  implies('craft_operation_unapplied_is_bare',
          is('status', ['proposed', 'approved', 'rejected', 'withdrawn']),
          absent(['applied_by', 'applied_at'])),
  fmt('craft_operation_reason_format', ['reason_code', 'decision_reason_code'],
      reason('CRAFT')),
  fmt('craft_operation_actor_format', ['requested_by', 'decided_by', 'applied_by'],
      PRINCIPAL),
  js('craft_operation_version_positive',
     { properties: { version: { minimum: 1 } } }),
  notBefore('craft_operation_decided_after_request', 'requested_at', 'decided_at'),
  notBefore('craft_operation_applied_after_decision', 'decided_at', 'applied_at')
]);
indexes('craft_operation', [
  // A craft may sit in at most one open operation. Unique over a multikey field:
  // no two open documents may share any element of involved_craft_ids.
  { key: { involved_craft_ids: 1 }, name: 'craft_operation_one_open_per_craft',
    unique: true, partialFilterExpression: { is_open: true } },
  { key: { status: 1, requested_at: 1 }, name: 'craft_operation_awaiting_decision' }
]);

// ================================================================================
// 0006_category — T-10.06 · retained. Flat: the URL has one category segment.
// ================================================================================
create('category', [
  shape('category_shape',
    ['_id', 'slug', 'status', 'version', 'created_by', 'created_at', 'updated_at'],
    { slug: S.str, status: S.str, version: S.int, created_by: S.str,
      created_at: S.date, updated_at: S.date, retired_at: S.date,
      retired_reason_code: S.str }),
  fmt('category_id_format', ['_id'], UUID7),
  fmt('category_slug_format', ['slug'], SLUG),
  js('category_status_vocabulary',
     { properties: { status: { enum: ['active', 'retired'] } } }),
  implies('category_retired_recorded', is('status', ['retired']),
          present(['retired_at', 'retired_reason_code'])),
  implies('category_active_is_bare', is('status', ['active']),
          absent(['retired_at', 'retired_reason_code'])),
  fmt('category_reason_format', ['retired_reason_code'], reason('CATEGORY')),
  fmt('category_actor_format', ['created_by'], PRINCIPAL),
  js('category_version_positive', { properties: { version: { minimum: 1 } } }),
  notBefore('category_time_order', 'created_at', 'updated_at')
]);
indexes('category', [
  { key: { slug: 1 }, name: 'category_by_slug', unique: true }
]);

// ================================================================================
// 0007_listing — T-10.07 · retained. Two shapes. No count, no price, no
// availability: the shape is closed, so an unnamed field cannot be stored (D-05).
// ================================================================================
var LISTING_STATES = ['draft', 'published', 'unpublished'];
create('listing', [
  shape('listing_shape',
    ['_id', 'listing_kind', 'craft_id', 'category_id', 'artisan_id', 'status',
     'version', 'is_synthetic', 'created_by', 'created_at', 'updated_at'],
    { listing_kind: S.str, piece_id: S.str, sibling_set_id: S.str, craft_id: S.str,
      category_id: S.str, artisan_id: S.str, slug: S.str, status: S.str,
      version: S.int, is_synthetic: S.bool, created_by: S.str, created_at: S.date,
      updated_at: S.date, first_published_at: S.date, published_at: S.date,
      unpublished_at: S.date, unpublish_reason_code: S.str,
      review_reason_code: S.str, review_raised_at: S.date }),
  fmt('listing_id_format', ['_id', 'piece_id', 'sibling_set_id', 'craft_id',
      'category_id', 'artisan_id'], UUID7),
  js('listing_kind_vocabulary',
     { properties: { listing_kind: { enum: ['unique', 'sibling_set'] } } }),
  js('listing_status_vocabulary',
     { properties: { status: { enum: LISTING_STATES } } }),
  // Blueprint §05: a listing references exactly one piece_id or one sibling_set_id.
  // Four one-directional clauses, never one biconditional (DM-08).
  implies('listing_unique_names_piece', is('listing_kind', ['unique']),
          present(['piece_id'])),
  implies('listing_unique_has_no_set', is('listing_kind', ['unique']),
          absent(['sibling_set_id'])),
  implies('listing_set_names_set', is('listing_kind', ['sibling_set']),
          present(['sibling_set_id'])),
  implies('listing_set_has_no_piece', is('listing_kind', ['sibling_set']),
          absent(['piece_id'])),
  implies('listing_published_has_slug', is('status', ['published']),
          present(['slug'])),
  implies('listing_published_recorded', is('status', ['published']),
          present(['published_at', 'first_published_at'])),
  implies('listing_draft_never_published', is('status', ['draft']),
          absent(['first_published_at', 'published_at', 'unpublished_at'])),
  implies('listing_unpublished_recorded', is('status', ['unpublished']),
          present(['unpublished_at', 'unpublish_reason_code',
                   'first_published_at'])),
  implies('listing_reason_only_when_unpublished',
          is('status', ['draft', 'published']),
          absent(['unpublished_at', 'unpublish_reason_code'])),
  implies('listing_review_has_time', present(['review_reason_code']),
          present(['review_raised_at'])),
  implies('listing_review_time_has_reason', present(['review_raised_at']),
          present(['review_reason_code'])),
  fmt('listing_reason_format', ['unpublish_reason_code', 'review_reason_code'],
      reason('LISTING')),
  fmt('listing_slug_format', ['slug'], SLUG),
  fmt('listing_actor_format', ['created_by'], PRINCIPAL),
  js('listing_version_positive', { properties: { version: { minimum: 1 } } }),
  notBefore('listing_time_order', 'created_at', 'updated_at'),
  notBefore('listing_first_publication_first', 'first_published_at', 'published_at')
]);
indexes('listing', [
  { key: { piece_id: 1 }, name: 'listing_one_per_piece', unique: true,
    partialFilterExpression: { piece_id: { $exists: true } } },
  { key: { sibling_set_id: 1 }, name: 'listing_one_per_set', unique: true,
    partialFilterExpression: { sibling_set_id: { $exists: true } } },
  { key: { slug: 1 }, name: 'listing_by_slug', unique: true,
    partialFilterExpression: { slug: { $exists: true } } },
  { key: { craft_id: 1, published_at: -1 }, name: 'listing_published_by_craft',
    partialFilterExpression: { status: 'published' } },
  { key: { category_id: 1, published_at: -1 },
    name: 'listing_published_by_category',
    partialFilterExpression: { status: 'published' } },
  { key: { craft_id: 1 }, name: 'listing_on_craft_any_status' },
  { key: { artisan_id: 1 }, name: 'listing_by_maker' },
  { key: { review_raised_at: 1 }, name: 'listing_awaiting_review',
    partialFilterExpression: { review_reason_code: { $exists: true } } }
]);

// ================================================================================
// 0008_localised_text — T-10.08 · mutable. One document per subject, locale and
// state; adding a language is inserting documents (blueprint §10).
// ================================================================================
var TEXT = { bsonType: 'string' };
var KIND_FIELDS = {
  craft:      ['name', 'summary', 'history_md', 'technique_md', 'identification_md',
               'gi_context_md', 'care_md', 'seo_title', 'seo_description'],
  listing:    ['title', 'description_md', 'seo_title', 'seo_description'],
  category:   ['name', 'seo_title', 'seo_description'],
  collection: ['title', 'description_md', 'seo_title', 'seo_description']
};
var KIND_REQUIRED = { craft: 'name', listing: 'title', category: 'name',
                      collection: 'title' };
var ALL_FIELDS = {};
Object.keys(KIND_FIELDS).forEach(function (k) {
  KIND_FIELDS[k].forEach(function (f) { ALL_FIELDS[f] = TEXT; });
});
function kindClause(kind) {
  var others = Object.keys(ALL_FIELDS).filter(function (f) {
    return KIND_FIELDS[kind].indexOf(f) < 0;
  });
  return implies('localised_text_' + kind + '_fields', is('subject_kind', [kind]),
    { required: ['fields'], properties: { fields: { allOf: [
      { required: [KIND_REQUIRED[kind]] }, absent(others)] } } });
}
var notBlank = {};
Object.keys(ALL_FIELDS).forEach(function (f) {
  notBlank[f] = { pattern: NOT_BLANK };
});
create('localised_text', [
  shape('localised_text_shape',
    ['_id', 'subject_kind', 'subject_id', 'locale', 'state', 'fields', 'version',
     'updated_by', 'updated_at'],
    { subject_kind: S.str, subject_id: S.str, locale: S.str, state: S.str,
      fields: { bsonType: 'object', additionalProperties: false,
                properties: ALL_FIELDS },
      version: S.int, updated_by: S.str, updated_at: S.date }),
  fmt('localised_text_id_format', ['_id', 'subject_id'], UUID7),
  js('localised_text_kind_vocabulary', { properties: { subject_kind:
     { enum: Object.keys(KIND_FIELDS) } } }),
  js('localised_text_state_vocabulary',
     { properties: { state: { enum: ['draft', 'published'] } } }),
  fmt('localised_text_locale_format', ['locale'], LOCALE),
  kindClause('craft'), kindClause('listing'), kindClause('category'),
  kindClause('collection'),
  js('localised_text_not_blank',
     { properties: { fields: { properties: notBlank } } }),
  fmt('localised_text_actor_format', ['updated_by'], PRINCIPAL),
  js('localised_text_version_positive', { properties: { version: { minimum: 1 } } })
]);
indexes('localised_text', [
  { key: { subject_kind: 1, subject_id: 1, locale: 1, state: 1 },
    name: 'localised_text_one_per_state', unique: true },
  // DM-00 §10's collation register: one index per collation, partial on locale.
  // MongoDB has no en_IN collation; 'en' is the nearest and is what en-IN-x-icu
  // maps to (DM-00 revision 1.5).
  { key: { 'fields.name': 1 }, name: 'localised_text_craft_names_hi',
    collation: { locale: 'hi', strength: 2 },
    partialFilterExpression: { subject_kind: 'craft', locale: 'hi-IN',
                               state: 'published' } },
  { key: { 'fields.name': 1 }, name: 'localised_text_craft_names_en',
    collation: { locale: 'en', strength: 2 },
    partialFilterExpression: { subject_kind: 'craft', locale: 'en-IN',
                               state: 'published' } }
]);

// ================================================================================
// 0009_collection — T-10.09 · retained. Identity, membership and editorial.
// ================================================================================
create('collection', [
  shape('collection_shape',
    ['_id', 'status', 'version', 'is_synthetic', 'created_by', 'created_at',
     'updated_at'],
    { slug: S.str, status: S.str, version: S.int, is_synthetic: S.bool,
      created_by: S.str, created_at: S.date, updated_at: S.date,
      first_published_at: S.date, published_at: S.date, unpublished_at: S.date,
      unpublish_reason_code: S.str }),
  fmt('collection_id_format', ['_id'], UUID7),
  js('collection_status_vocabulary',
     { properties: { status: { enum: LISTING_STATES } } }),
  implies('collection_published_has_slug', is('status', ['published']),
          present(['slug'])),
  implies('collection_published_recorded', is('status', ['published']),
          present(['published_at', 'first_published_at'])),
  implies('collection_draft_never_published', is('status', ['draft']),
          absent(['first_published_at', 'published_at', 'unpublished_at'])),
  implies('collection_unpublished_recorded', is('status', ['unpublished']),
          present(['unpublished_at', 'unpublish_reason_code',
                   'first_published_at'])),
  implies('collection_reason_only_when_unpublished',
          is('status', ['draft', 'published']),
          absent(['unpublished_at', 'unpublish_reason_code'])),
  fmt('collection_reason_format', ['unpublish_reason_code'], reason('COLLECTION')),
  fmt('collection_slug_format', ['slug'], SLUG),
  fmt('collection_actor_format', ['created_by'], PRINCIPAL),
  js('collection_version_positive', { properties: { version: { minimum: 1 } } }),
  notBefore('collection_time_order', 'created_at', 'updated_at')
]);
indexes('collection', [
  { key: { slug: 1 }, name: 'collection_by_slug', unique: true,
    partialFilterExpression: { slug: { $exists: true } } }
]);

// ================================================================================
// 0010_collection_entry — T-10.10 · mutable. Membership outside the document,
// because DM-00 §23 forbids an array that grows without bound.
// ================================================================================
create('collection_entry', [
  shape('collection_entry_shape',
    ['_id', 'collection_id', 'listing_id', 'position', 'added_by', 'added_at'],
    { collection_id: S.str, listing_id: S.str, position: S.int, added_by: S.str,
      added_at: S.date }),
  fmt('collection_entry_id_format', ['_id', 'collection_id', 'listing_id'], UUID7),
  js('collection_entry_position_positive',
     { properties: { position: { minimum: 1 } } }),
  fmt('collection_entry_actor_format', ['added_by'], PRINCIPAL)
]);
indexes('collection_entry', [
  { key: { collection_id: 1, listing_id: 1 }, name: 'collection_entry_listed_once',
    unique: true },
  { key: { collection_id: 1, position: 1 },
    name: 'collection_entry_one_per_position',
    unique: true },
  { key: { listing_id: 1 }, name: 'collection_entry_by_listing' }
]);

// ================================================================================
// 0011_invariant — T-10.11 · reference. The cross-document rules a validator
// cannot see, held as data so CI and the nightly job run one text. Empty = holds.
// ================================================================================
create('invariant', [
  shape('invariant_shape', ['_id', 'collection', 'pipeline_json', 'meaning'],
    { collection: S.str, pipeline_json: S.str, meaning: S.str }),
  fmt('invariant_name_format', ['_id'], '^inv_[a-z_]+$'),
  js('invariant_collection_vocabulary', { properties: { collection:
     { enum: Object.keys(CLASSES) } } })
]);

var ROOT_TEXT = function (kind) {
  return { $lookup: { from: 'localised_text', let: { sid: '$_id' }, as: 'root_text',
    pipeline: [
      { $match: { $expr: { $and: [{ $eq: ['$subject_kind', kind] },
        { $eq: ['$subject_id', '$$sid'] }, { $eq: ['$state', 'published'] }] } } },
      { $lookup: { from: 'locale', localField: 'locale', foreignField: '_id',
                   as: 'loc' } },
      { $match: { 'loc.is_root': true } }] } };
};
var SLUG_RECORDED = function (ns) {
  return [{ $match: { slug: { $exists: true } } },
    { $lookup: { from: 'slug_history', let: { sid: '$_id', s: '$slug' }, as: 'h',
      pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$namespace', ns] },
        { $eq: ['$slug', '$$s'] }, { $eq: ['$subject_id', '$$sid'] }] } } }] } },
    { $match: { h: { $size: 0 } } }, { $project: { _id: 1, slug: 1 } }];
};
var INVARIANTS = [
  ['inv_alias_successor_exists', 'craft_alias',
   'Every craft an alias points to exists.',
   [{ $unwind: '$successor_craft_ids' },
    { $lookup: { from: 'craft', localField: 'successor_craft_ids',
                 foreignField: '_id', as: 'c' } },
    { $match: { c: { $size: 0 } } },
    { $project: { _id: 1, successor_craft_ids: 1 } }]],
  ['inv_alias_chain_terminates', 'craft_alias',
   'Following redirects from a retired craft reaches an active one, no loop.',
   [{ $graphLookup: { from: 'craft_alias', startWith: '$redirect_craft_id',
       connectFromField: 'redirect_craft_id', connectToField: '_id', as: 'chain',
       maxDepth: 31 } },
    { $match: { $expr: { $or: [{ $in: ['$_id', '$chain._id'] },
                                { $gte: [{ $size: '$chain' }, 32] }] } } },
    { $project: { _id: 1 } }]],
  ['inv_alias_names_applied_operation', 'craft_alias',
   'An alias exists only because an operation was applied.',
   [{ $lookup: { from: 'craft_operation', localField: 'operation_id',
                 foreignField: '_id', as: 'op' } },
    { $match: { $or: [{ op: { $size: 0 } },
                      { 'op.status': { $ne: 'applied' } }] } },
    { $project: { _id: 1, operation_id: 1 } }]],
  ['inv_applied_operation_has_aliases', 'craft_operation',
   'Every craft an applied operation retired carries that operation\'s alias.',
   [{ $match: { status: 'applied' } },
    { $project: { retired: { $cond: [{ $eq: ['$kind', 'merge'] },
                  '$retiring_craft_ids', ['$parent_craft_id']] } } },
    { $unwind: '$retired' },
    { $lookup: { from: 'craft_alias', localField: 'retired', foreignField: '_id',
                 as: 'a' } },
    { $match: { $expr: { $not: [{ $in: ['$_id', '$a.operation_id'] }] } } }]],
  ['inv_open_operation_on_active_crafts', 'craft_operation',
   'An open operation touches no craft that is already retired.',
   [{ $match: { is_open: true } }, { $unwind: '$involved_craft_ids' },
    { $lookup: { from: 'craft_alias', localField: 'involved_craft_ids',
                 foreignField: '_id', as: 'a' } },
    { $match: { a: { $ne: [] } } },
    { $project: { _id: 1, involved_craft_ids: 1 } }]],
  ['inv_listing_craft_exists', 'listing',
   'Every listing names a craft that exists (active, or resolvable by alias).',
   [{ $lookup: { from: 'craft', localField: 'craft_id', foreignField: '_id',
                 as: 'c' } },
    { $match: { c: { $size: 0 } } }, { $project: { _id: 1, craft_id: 1 } }]],
  ['inv_listing_category_exists', 'listing',
   'Every listing names a category that exists.',
   [{ $lookup: { from: 'category', localField: 'category_id', foreignField: '_id',
                 as: 'c' } },
    { $match: { c: { $size: 0 } } }, { $project: { _id: 1, category_id: 1 } }]],
  ['inv_published_listing_has_root_text', 'listing',
   'A published listing has published text in the root locale.',
   [{ $match: { status: 'published' } }, ROOT_TEXT('listing'),
    { $match: { root_text: { $size: 0 } } }, { $project: { _id: 1 } }]],
  ['inv_craft_has_root_name', 'craft',
   'Every craft has a published name in the root locale.',
   [ROOT_TEXT('craft'), { $match: { root_text: { $size: 0 } } },
    { $project: { _id: 1 } }]],
  ['inv_craft_slug_recorded', 'craft',
   'A craft\'s current slug was issued to it in slug_history.',
   SLUG_RECORDED('craft')],
  ['inv_listing_slug_recorded', 'listing',
   'A listing\'s current slug was issued to it in slug_history.',
   SLUG_RECORDED('listing')],
  ['inv_entry_targets_exist', 'collection_entry',
   'Every collection entry names a collection and a listing that exist.',
   [{ $lookup: { from: 'collection', localField: 'collection_id',
                 foreignField: '_id', as: 'c' } },
    { $lookup: { from: 'listing', localField: 'listing_id', foreignField: '_id',
                 as: 'l' } },
    { $match: { $or: [{ c: { $size: 0 } }, { l: { $size: 0 } }] } },
    { $project: { _id: 1 } }]],
  ['inv_text_locale_registered', 'localised_text',
   'Text exists only in a registered locale.',
   [{ $lookup: { from: 'locale', localField: 'locale', foreignField: '_id',
                 as: 'l' } },
    { $match: { l: { $size: 0 } } }, { $project: { _id: 1, locale: 1 } }]],
  ['inv_locale_chain_ends_at_root', 'locale',
   'Every fallback chain ends at the root locale, and names only registered ones.',
   [{ $lookup: { from: 'locale', pipeline: [{ $match: { is_root: true } }],
                 as: 'root' } },
    { $lookup: { from: 'locale', localField: 'fallback_chain', foreignField: '_id',
                 as: 'known' } },
    { $match: { $expr: { $or: [
      { $ne: [{ $arrayElemAt: ['$fallback_chain', -1] },
              { $arrayElemAt: ['$root._id', 0] }] },
      { $ne: [{ $size: '$known' }, { $size: '$fallback_chain' }] }] } } },
    { $project: { _id: 1 } }]]
];

// ================================================================================
// 0012_outbox — T-10.12 · DM-00 §23 Mongo form of §15. Purged by TTL.
// ================================================================================
var EVENTS = {
  ListingPublished: 'listing', ListingUpdated: 'listing',
  ListingUnpublished: 'listing', CraftUpdated: 'craft', CraftMerged: 'craft',
  CraftSplit: 'craft', CollectionChanged: 'collection'
};
var PREFIX = { listing: 'listing_', craft: 'craft_', collection: 'coll_' };
// Revision 1.1. Every service writes its own AuditRecorded onto the audit topic
// (blueprint §09, DM-17 §03). It is the one other topic an outbox may carry, for
// that one event, aggregate type and key (DM-00 2.2 §15). A key of 26 symbols
// carries 130 bits and a UUID 128, so its first symbol is 0-7 (DM-00 2.2 §06).
var AUDIT_TOPIC = 'kalakar.platform.audit.v1';
var KEY26 = '[0-7][0-9ABCDEFGHJKMNPQRSTVWXYZ]{25}';
var ISO = '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}' +
          '(\\.[0-9]{1,6})?Z$';
var NULLABLE_STR = { bsonType: ['string', 'null'] };
var ENVELOPE = { bsonType: 'object', additionalProperties: false,
  required: ['event_id', 'event_type', 'event_version', 'aggregate_type',
    'aggregate_id', 'occurred_at', 'recorded_at', 'client_occurred_at',
    'observation_confidence', 'correlation_id', 'causation_id', 'actor',
    'on_behalf_of', 'is_synthetic', 'schema_version', 'payload'],
  properties: { event_id: S.str, event_type: S.str, event_version: S.int,
    aggregate_type: S.str, aggregate_id: S.str,
    occurred_at: { bsonType: 'string', pattern: ISO },
    recorded_at: { bsonType: 'string', pattern: ISO },
    client_occurred_at: NULLABLE_STR, observation_confidence: S.str,
    correlation_id: NULLABLE_STR, causation_id: NULLABLE_STR, actor: S.str,
    on_behalf_of: NULLABLE_STR, is_synthetic: S.bool, schema_version: S.int,
    // The one open object in this database: payloads are governed by the AsyncAPI
    // contract in packages/events (DM-00 §16), which CI checks in both directions.
    payload: { bsonType: 'object', required: ['aggregate_version'] } } };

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
        aggregate_id: { pattern: '^audit_' + KEY26 + '$' } } }] }),
  // The seven events, on this service's own topic; the audit topic is the topic
  // clause's question, so this one declines it.
  js('outbox_event_vocabulary', { anyOf: [
    { properties: { topic: { not: { enum: [TOPIC] } } } },
    { properties: { event_type: { enum: Object.keys(EVENTS) } } }] }),
  // An audit record is the topic clause's question too.
  js('outbox_aggregate_vocabulary', { anyOf: [
    { required: ['event_type'],
      properties: { event_type: { enum: ['AuditRecorded'] } } },
    { properties: { aggregate_type: { enum: Object.keys(PREFIX) } } }] }),
  // Both clauses decline a type they do not know: the vocabulary clauses answer it.
  js('outbox_event_matches_aggregate', { anyOf: [
    { properties: { event_type: { not: { enum: Object.keys(EVENTS) } } } },
    { properties: { aggregate_type: { not: { enum: Object.keys(PREFIX) } } } }
  ].concat(Object.keys(PREFIX).map(function (a) {
    return { properties: { aggregate_type: { enum: [a] }, event_type: { enum:
      Object.keys(EVENTS).filter(function (e) { return EVENTS[e] === a; }) } } };
  })) }),
  js('outbox_aggregate_prefix', { anyOf: [
    { properties: { aggregate_type: { not: { enum: Object.keys(PREFIX) } } } }
  ].concat(Object.keys(PREFIX).map(function (a) {
    return { properties: { aggregate_type: { enum: [a] },
      aggregate_id: { pattern: '^' + PREFIX[a] + KEY26 + '$' } } };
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
  // The envelope repeats five values the relay routes on. They must agree with
  // the columns, or Kafka receives one event under another event's key.
  ex('outbox_envelope_agrees', { $and: [
    { $eq: ['$envelope.event_id', '$_id'] },
    { $eq: ['$envelope.event_type', '$event_type'] },
    { $eq: ['$envelope.event_version', '$event_version'] },
    { $eq: ['$envelope.aggregate_type', '$aggregate_type'] },
    { $eq: ['$envelope.aggregate_id', '$aggregate_id'] },
    { $eq: ['$envelope.payload.aggregate_version', '$aggregate_version'] }] }),
  // DM-00 §07: this service has no field-observed event, so every envelope is
  // server-observed and carries no device clock.
  js('outbox_confirmed_only', { properties: { envelope: { properties: {
    observation_confidence: { enum: ['confirmed'] },
    client_occurred_at: { bsonType: 'null' } } } } }),
  js('outbox_actor_format', { properties: { envelope: { properties: {
    actor: { pattern: PRINCIPAL } } } } })
]);
indexes('outbox', [
  { key: { aggregate_id: 1, aggregate_version: 1, created_at: 1 },
    name: 'outbox_sweep',
    partialFilterExpression: { status: 'unsent' } },
  // An update that forgot to bump the aggregate's version cannot publish twice
  // under one version: consumers use the version as their high-water mark.
  { key: { aggregate_id: 1, aggregate_version: 1, event_type: 1 },
    name: 'outbox_one_event_per_version', unique: true },
  { key: { sent_at: 1 }, name: 'outbox_purge_sent_after_seven_days',
    expireAfterSeconds: 604800, partialFilterExpression: { status: 'sent' } }
]);

// ================================================================================
// 0013_processed_event — T-10.13 · DM-00 §23 Mongo form of §15. TTL at 30 days.
// ================================================================================
create('processed_event', [
  shape('processed_event_shape',
    ['_id', 'consumer_group', 'event_id', 'topic', 'processed_at'],
    { consumer_group: S.str, event_id: S.str, topic: S.str, processed_at: S.date }),
  fmt('processed_event_id_format', ['_id', 'event_id'], UUID7),
  fmt('processed_event_group_is_own', ['consumer_group'], '^catalogue\\.[a-z_]+$'),
  fmt('processed_event_topic_format', ['topic'],
      '^kalakar\\.[a-z]+\\.[a-z_]+\\.v[0-9]+$')
]);
indexes('processed_event', [
  { key: { consumer_group: 1, event_id: 1 }, name: 'processed_event_once',
    unique: true },
  { key: { processed_at: 1 }, name: 'processed_event_expiry_thirty_days',
    expireAfterSeconds: 2592000 }
]);

// ================================================================================
// 0014_seed — reference data, insert-if-absent (DM-00 §20). Run as the migrator.
// ================================================================================
var seedAt = new Date();
[{ _id: 'en-IN', fallback_chain: ['en-IN'], is_root: true, created_at: seedAt },
 { _id: 'hi-IN', fallback_chain: ['hi-IN', 'en-IN'], is_root: false,
   created_at: seedAt }]
  .forEach(function (d) {
    var r = cdb.runCommand({ insert: 'locale', documents: [d], ordered: true });
    if (r.writeErrors && r.writeErrors[0].code !== 11000) {
      throw new Error('KLK seed locale: ' + tojson(r));
    }
  });
INVARIANTS.forEach(function (i) {
  var r = cdb.runCommand({ insert: 'invariant', documents: [{ _id: i[0],
    collection: i[1], meaning: i[2], pipeline_json: JSON.stringify(i[3]) }] });
  if (r.writeErrors && r.writeErrors[0].code !== 11000) {
    throw new Error('KLK seed invariant: ' + tojson(r));
  }
});

print('KLK DM-10 schema applied: ' + Object.keys(CLASSES).length + ' collections');
