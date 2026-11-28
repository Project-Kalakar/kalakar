// =================================================================================
// DM-10 Catalogue & Craft Taxonomy · behavioural tests · kalakar_catalogue
// Run against an empty server immediately after DM-10_schema.js, as the platform
// administrator, with the same two credentials:
//   mongo … --eval "var KLK_MIGRATOR_PW='…', KLK_APP_PW='…'" DM-10_behavioural_tests.js
// Not idempotent: rebuild before every run (DM-08).
// Revision 1.1: sections 1-13 are revision 1.0's, unchanged. Section R proves
// the errata; section Z shows the audit wrong expectations it must reject.
//
// Every refusal is audited, not merely observed. For a validator refusal (code 121)
// the refused document is copied into an unvalidated scratch collection and every
// named clause of the live validator is evaluated against it on its own; the test
// passes only if exactly the clause it names fails. MongoDB 3.6 reports "Document
// failed validation" without saying which rule, so this is the only way to know a
// test is refused for the reason it claims. Unique-index refusals must name the
// index; grant refusals must be authorisation failures.
// =================================================================================

var DBN = 'kalakar_catalogue';
var HOST = db.getMongo().host;
var adm = db.getMongo();
var A = adm.getDB(DBN);
var AUD = adm.getDB('kalakar_catalogue_test_audit');
AUD.dropDatabase();

function connect(user, pw) {
  var m = new Mongo(HOST);
  if (!m.getDB('admin').auth(user, pw)) { throw new Error('auth failed ' + user); }
  return m.getDB(DBN);
}
var APP = connect('kalakar_catalogue_app', KLK_APP_PW);
var MIG = connect('kalakar_catalogue_migrator', KLK_MIGRATOR_PW);

// ---- fixtures -------------------------------------------------------------------
// UUIDv7 generated, never typed: DM-08 lost 76 of 122 assertions to hand-written
// "UUIDs" containing non-hex letters, answered by a type error before any rule.
var UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
var CROCK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
var _ms = 1790000000000, ISSUED = [];
function hx(n) {
  var s = ''; for (var i = 0; i < n; i++) { s += '0123456789abcdef'[Math.floor(Math.random() * 16)]; }
  return s;
}
function uuid7() {
  var t = (_ms++).toString(16); while (t.length < 12) { t = '0' + t; }
  var u = t.slice(0, 8) + '-' + t.slice(8, 12) + '-7' + hx(3) + '-' +
          '89ab'[Math.floor(Math.random() * 4)] + hx(3) + '-' + hx(12);
  ISSUED.push(u); return u;
}
function uuid4() {
  return hx(8) + '-' + hx(4) + '-4' + hx(3) + '-a' + hx(3) + '-' + hx(12);
}
function display(prefix, u) {   // DM-00 §06: Crockford base32 of the same 128 bits
  var bits = '00', h = u.replace(/-/g, '');
  for (var i = 0; i < h.length; i++) {
    var b = parseInt(h[i], 16).toString(2); while (b.length < 4) { b = '0' + b; }
    bits += b;
  }
  var out = ''; for (var j = 0; j < 130; j += 5) { out += CROCK[parseInt(bits.substr(j, 5), 2)]; }
  return prefix + out;
}
var USER_A = display('user_', uuid7()), USER_B = display('user_', uuid7());
var SYS = 'system:catalogue.listing_lifecycle';
var I = function (n) { return NumberInt(n); };
var t0 = new Date('2026-09-01T04:30:00Z');
function at(min) { return new Date(t0.getTime() + min * 60000); }

// ---- harness ----------------------------------------------------------------------
var RESULTS = [];
function record(name, ok, detail) {
  RESULTS.push({ name: name, ok: ok, detail: detail || '' });
}
function clauses(coll) {
  return A.getCollectionInfos({ name: coll })[0].options.validator.$and;
}
function failing(coll, doc) {
  var sc = AUD.getCollection('s_' + coll); sc.drop(); sc.insert(doc);
  var id = doc._id, f = [];
  clauses(coll).forEach(function (c) {
    if (sc.find({ _id: id, $nor: [c] }).count() === 1) { f.push(c.$comment); }
  });
  return f;
}
function writeErr(r) {
  if (r.ok !== 1) { return { code: r.code, msg: r.errmsg }; }
  if (r.writeErrors && r.writeErrors.length) {
    return { code: r.writeErrors[0].code, msg: r.writeErrors[0].errmsg };
  }
  return null;
}
function audit121(name, coll, doc, expect, r) {
  var e = writeErr(r);
  if (!e || e.code !== 121) { record(name, false, 'not refused by validator: ' + tojson(e)); return; }
  var f = failing(coll, doc);
  var ok = f.length === 1 && f[0] === expect;
  record(name, ok, ok ? expect : 'expected [' + expect + '] got [' + f.join(', ') + ']');
}
function refuseInsert(name, conn, coll, doc, clause) {
  audit121(name, coll, doc, clause, conn.runCommand({ insert: coll, documents: [doc] }));
}
function refuseUpdate(name, conn, coll, q, u, clause) {
  var pre = A.getCollection(coll).findOne(q);
  if (!pre) { record(name, false, 'fixture missing'); return; }
  var r = conn.runCommand({ update: coll, updates: [{ q: q, u: u }] });
  var sc = AUD.getCollection('p_' + coll); sc.drop(); sc.insert(pre);
  sc.update({ _id: pre._id }, u);
  audit121(name, coll, sc.findOne({ _id: pre._id }), clause, r);
}
function refuseDup(name, conn, coll, doc, index) {
  var e = writeErr(conn.runCommand({ insert: coll, documents: [doc] }));
  var ok = !!e && e.code === 11000 && e.msg.indexOf('index: ' + index + ' ') >= 0;
  record(name, ok, ok ? index : tojson(e));
}
function refuseDupUpdate(name, conn, coll, q, u, index) {
  var e = writeErr(conn.runCommand({ update: coll, updates: [{ q: q, u: u }] }));
  var ok = !!e && e.code === 11000 && e.msg.indexOf('index: ' + index + ' ') >= 0;
  record(name, ok, ok ? index : tojson(e));
}
function refuseAuth(name, conn, cmd) {
  var r = conn.runCommand(cmd), e = writeErr(r);
  var ok = !!e && e.code === 13 && /not authorized/.test(e.msg);
  record(name, ok, ok ? 'unauthorised: ' + Object.keys(cmd)[0] : tojson(r));
}
function accept(name, conn, cmd, n) {
  var r = conn.runCommand(cmd), e = writeErr(r);
  var ok = !e && r.ok === 1 && (n === undefined || r.n === n);
  record(name, ok, ok ? 'accepted' : tojson(r));
  return ok;
}
function ins(conn, coll, doc) {
  var e = writeErr(conn.runCommand({ insert: coll, documents: [doc] }));
  if (e) { throw new Error('fixture insert ' + coll + ': ' + tojson(e) + ' ' + tojson(doc)); }
  return doc;
}
function upd(conn, coll, q, u) {
  var r = conn.runCommand({ update: coll, updates: [{ q: q, u: u }] });
  var e = writeErr(r);
  if (e || r.n !== 1) { throw new Error('fixture update ' + coll + ': ' + tojson(r)); }
}

// ---- builders --------------------------------------------------------------------
function craft(slug, extra) {
  var d = { _id: uuid7(), slug: slug, version: I(1), is_synthetic: true,
            created_by: USER_A, created_at: at(0), updated_at: at(0) };
  return Object.assign(d, extra || {});
}
function slugRow(ns, slug, subject) {
  return { _id: uuid7(), namespace: ns, slug: slug, subject_id: subject,
           issued_by: USER_A, issued_at: at(0) };
}
function text(kind, subject, locale, fields, state) {
  return { _id: uuid7(), subject_kind: kind, subject_id: subject, locale: locale,
           state: state || 'published', fields: fields, version: I(1),
           updated_by: USER_A, updated_at: at(1) };
}
function newCraft(slug, enName, hiName) {   // the full write an editor's save makes
  var c = ins(APP, 'craft', craft(slug));
  ins(APP, 'slug_history', slugRow('craft', slug, c._id));
  ins(APP, 'localised_text', text('craft', c._id, 'en-IN', { name: enName }));
  if (hiName) { ins(APP, 'localised_text', text('craft', c._id, 'hi-IN', { name: hiName })); }
  return c;
}
function category(slug, extra) {
  return Object.assign({ _id: uuid7(), slug: slug, status: 'active', version: I(1),
    created_by: USER_A, created_at: at(0), updated_at: at(0) }, extra || {});
}
function listing(kind, craftId, catId, extra) {
  var d = { _id: uuid7(), listing_kind: kind, craft_id: craftId, category_id: catId,
            artisan_id: uuid7(), status: 'draft', version: I(1), is_synthetic: true,
            created_by: USER_A, created_at: at(0), updated_at: at(0) };
  if (kind === 'unique') { d.piece_id = uuid7(); }
  if (kind === 'sibling_set') { d.sibling_set_id = uuid7(); }
  return Object.assign(d, extra || {});
}
function publishedListing(craftId, catId, slug) {
  return listing('unique', craftId, catId, { status: 'published', slug: slug,
    first_published_at: at(5), published_at: at(5) });
}
function mergeOp(survivor, retiring, extra) {
  return Object.assign({ _id: uuid7(), kind: 'merge', status: 'proposed', is_open: true,
    involved_craft_ids: [survivor].concat(retiring), survivor_craft_id: survivor,
    retiring_craft_ids: retiring, qc_checklist_from_craft_id: survivor,
    pricing_band_from_craft_id: survivor, redirect_craft_id: survivor,
    reason_code: 'CRAFT.DUPLICATE_ENTRY', requested_by: USER_A, requested_at: at(10),
    version: I(1), is_synthetic: true }, extra || {});
}
function splitOp(parent, kids, extra) {
  return Object.assign({ _id: uuid7(), kind: 'split', status: 'proposed', is_open: true,
    involved_craft_ids: [parent].concat(kids), parent_craft_id: parent,
    children: kids.map(function (k, i) {
      return { craft_id: k, slug: 'split-child-' + k.slice(-6), qc_checklist_basis:
               i === 0 ? 'parent' : 'authored', pricing_band_basis: 'parent' };
    }),
    redirect_craft_id: kids[0], reason_code: 'CRAFT.REGISTRY_ALIGNMENT',
    requested_by: USER_A, requested_at: at(10), version: I(1),
    is_synthetic: true }, extra || {});
}
function alias(retired, op, kind, successors, extra) {
  return Object.assign({ _id: retired, operation_id: op, operation_kind: kind,
    successor_craft_ids: successors, redirect_craft_id: successors[0],
    reason_code: 'CRAFT.DUPLICATE_ENTRY', retired_by: USER_B, retired_at: at(30) },
    extra || {});
}
function envelope(id, type, aggType, aggId, ver) {
  return { event_id: id, event_type: type, event_version: I(1), aggregate_type: aggType,
    aggregate_id: aggId, occurred_at: '2026-09-01T04:40:00.000Z',
    recorded_at: '2026-09-01T04:40:00.120Z', client_occurred_at: null,
    observation_confidence: 'confirmed', correlation_id: null, causation_id: null,
    actor: USER_A, on_behalf_of: null, is_synthetic: true, schema_version: I(1),
    payload: { aggregate_version: I(ver) } };
}
function outbox(type, aggType, aggUuid, ver, extra) {
  var id = uuid7(), pre = { listing: 'listing_', craft: 'craft_', collection: 'coll_' };
  var agg = display(pre[aggType], aggUuid);
  return Object.assign({ _id: id, aggregate_type: aggType, aggregate_id: agg,
    aggregate_version: I(ver), event_type: type, event_version: I(1),
    topic: 'kalakar.demand.catalogue.v1', envelope: envelope(id, type, aggType, agg, ver),
    status: 'unsent', attempt_count: I(0), created_at: at(40) }, extra || {});
}
// A deep copy that keeps BSON types. The first version round-tripped through JSON,
// which turns NumberInt(1) into the double 1 — so every refusal built from a copy
// was answered by the shape clause's bsonType 'int', not by the rule it named.
function clone(v) {
  if (v === null || typeof v !== 'object' || v instanceof Date ||
      v instanceof NumberInt || v instanceof ObjectId) { return v; }
  if (Array.isArray(v)) { return v.map(clone); }
  var o = {}; for (var k in v) { o[k] = clone(v[k]); } return o;
}
function with_(doc, patch) {   // copy with fields replaced; null value = remove field
  var d = clone(doc), k;
  for (k in patch) { if (patch[k] === null) { delete d[k]; } else { d[k] = patch[k]; } }
  return d;
}
function fresh(doc, patch) { var d = with_(doc, patch); d._id = uuid7(); return d; }

// =================================================================================
// SECTION 1 · gates — read the live database, never the migration file
// =================================================================================
var roles = adm.getDB('admin').runCommand({ rolesInfo: [
  { role: 'kalakar_catalogue_owner', db: 'admin' },
  { role: 'kalakar_catalogue_app', db: 'admin' }], showPrivileges: true }).roles;
var R = {}; roles.forEach(function (r) { R[r.role] = r.privileges; });
var CLASS_OF = {
  locale: 'reference', craft: 'retained', slug_history: 'permanent',
  craft_alias: 'permanent', craft_operation: 'retained', category: 'retained',
  listing: 'retained', localised_text: 'mutable', collection: 'retained',
  collection_entry: 'mutable', invariant: 'reference', outbox: 'outbox',
  processed_event: 'processed_event' };
var CLASS_ACTIONS = {
  mutable: 'find,insert,remove,update', retained: 'find,insert,update',
  permanent: 'find,insert', reference: 'find', outbox: 'find,insert,update',
  processed_event: 'find,insert' };

(function gateAppGrants() {
  var bad = [];
  var seen = {};
  R.kalakar_catalogue_app.forEach(function (p) {
    var c = p.resource.collection, want = CLASS_ACTIONS[CLASS_OF[c]];
    var got = p.actions.slice().sort().join(',');
    seen[c] = true;
    if (p.resource.db !== DBN || want === undefined || got !== want) {
      bad.push(c + ':' + got);
    }
  });
  Object.keys(CLASS_OF).forEach(function (c) { if (!seen[c]) { bad.push(c + ':none'); } });
  record('G1 app privileges are exactly its collection classes, nothing database-wide',
         bad.length === 0, bad.join(' '));
})();
(function gateNoBypass() {
  var bad = [];
  ['kalakar_catalogue_owner', 'kalakar_catalogue_app'].forEach(function (r) {
    R[r].forEach(function (p) {
      p.actions.forEach(function (a) {
        if (['bypassDocumentValidation', 'dropCollection', 'dropDatabase',
             'dropRole', 'grantRole', 'createUser'].indexOf(a) >= 0) { bad.push(r + ':' + a); }
      });
    });
  });
  record('G2 no catalogue role may bypass validation or drop a collection',
         bad.length === 0, bad.join(' '));
})();
(function gatePermanent() {
  var bad = [];
  ['kalakar_catalogue_owner', 'kalakar_catalogue_app'].forEach(function (r) {
    R[r].forEach(function (p) {
      var c = p.resource.collection;
      if (CLASS_OF[c] === 'permanent' || c === '') {
        p.actions.forEach(function (a) {
          if (a === 'update' || a === 'remove') { bad.push(r + ':' + (c || '*') + ':' + a); }
        });
      }
    });
  });
  record('G3 no role holds update or remove on a permanent collection',
         bad.length === 0, bad.join(' '));
})();
var INFOS = A.getCollectionInfos();
(function gateStrict() {
  var bad = INFOS.filter(function (i) {
    return i.options.validationLevel !== 'strict' || i.options.validationAction !== 'error';
  }).map(function (i) { return i.name; });
  record('G4 every collection validates strictly and refuses rather than warns',
         bad.length === 0 && INFOS.length === 13, bad.join(' ') + ' n=' + INFOS.length);
})();
function walk(schema, path, fn) {
  if (!schema || typeof schema !== 'object') { return; }
  fn(schema, path);
  ['properties', 'patternProperties'].forEach(function (k) {
    if (schema[k]) { Object.keys(schema[k]).forEach(function (p) {
      walk(schema[k][p], path + '.' + p, fn); }); }
  });
  if (schema.items) { walk(schema.items, path + '[]', fn); }
  ['anyOf', 'allOf', 'oneOf'].forEach(function (k) {
    if (schema[k]) { schema[k].forEach(function (s) { walk(s, path, fn); }); }
  });
  if (schema.not) { walk(schema.not, path, fn); }
}
function openObjects(infos) {
  var bad = [];
  infos.forEach(function (i) {
    var shapeClause = i.options.validator.$and.filter(function (c) {
      return /_shape$/.test(c.$comment); })[0];
    walk(shapeClause.$jsonSchema, i.name, function (s, path) {
      if (s.bsonType === 'object' && s.additionalProperties !== false &&
          path !== 'outbox.envelope.payload') { bad.push(path); }
    });
  });
  return bad;
}
function countOrPriceFields(infos) {
  var bad = [], RX = /avail|quantit|qty|stock|member_count|price|_minor$|currency|amount/;
  infos.forEach(function (i) {
    i.options.validator.$and.forEach(function (c) {
      if (c.$jsonSchema) { walk(c.$jsonSchema, i.name, function (s, path) {
        if (RX.test(path.split('.').pop())) { bad.push(path); } }); }
    });
  });
  return bad;
}
var b5 = openObjects(INFOS), b6 = countOrPriceFields(INFOS);
record('G5 every object in every shape is closed, except the declared payload',
       b5.length === 0, b5.join(' '));
record('G6 no field anywhere can hold a count, an availability or a price (D-05)',
       b6.length === 0, b6.join(' '));
// A gate that cannot fail proves nothing. Each is shown one bad schema it must name.
var PLANTED = [{ name: 'listing', options: { validator: { $and: [{
  $comment: 'listing_shape', $jsonSchema: { bsonType: 'object',
  additionalProperties: false, properties: { seo: { bsonType: 'object',
  properties: { available_count: { bsonType: 'int' } } } } } }] } } }];
record('G5a the closure gate names a planted open subdocument',
       openObjects(PLANTED).join() === 'listing.seo', openObjects(PLANTED).join());
record('G6a the D-05 gate names a planted count, however deeply nested',
       countOrPriceFields(PLANTED).join() === 'listing.seo.available_count',
       countOrPriceFields(PLANTED).join());
(function gateIndexNames() {
  var bad = [];
  INFOS.forEach(function (i) {
    A.getCollection(i.name).getIndexes().forEach(function (x) {
      if (x.name !== '_id_' && x.name.indexOf(i.name + '_') !== 0) { bad.push(x.name); }
      if (/_-?1(_|$)/.test(x.name)) { bad.push(x.name); }
    });
  });
  record('G7 every index is named for its collection and its question',
         bad.length === 0, bad.join(' '));
})();
(function gateClauseNames() {
  var bad = [], all = {};
  INFOS.forEach(function (i) {
    i.options.validator.$and.forEach(function (c) {
      var n = c.$comment;
      if (!n || n.indexOf(i.name + '_') !== 0 || all[n]) { bad.push(i.name + ':' + n); }
      all[n] = true;
    });
  });
  record('G8 every validator clause is named, uniquely, after its collection',
         bad.length === 0, bad.join(' ') + ' clauses=' + Object.keys(all).length);
})();

// =================================================================================
// SECTION 2 · fixture hygiene, and the clean happy path as the application
// =================================================================================
var CAT = ins(APP, 'category', category('wall-art'));
ins(APP, 'slug_history', slugRow('category', 'wall-art', CAT._id));
ins(APP, 'localised_text', text('category', CAT._id, 'en-IN', { name: 'Wall art' }));
var RUMAL = newCraft('chamba-rumal', 'Chamba Rumal', 'चंबा रुमाल');
var KANGRA = newCraft('kangra-painting', 'Kangra painting', 'कांगड़ा चित्रकला');
var PAHARI = newCraft('pahari-miniature', 'Pahari miniature', 'पहाड़ी लघुचित्र');
var SPARE = newCraft('spare-craft', 'Spare craft');
record('A1 every fixture identifier is a well-formed UUIDv7',
       ISSUED.every(function (u) { return UUID7.test(u); }) && ISSUED.length > 10,
       ISSUED.length + ' issued');

var L1 = listing('unique', RUMAL._id, CAT._id);
accept('D1 the application creates a draft unique listing', APP,
       { insert: 'listing', documents: [L1] }, 1);
ins(APP, 'localised_text', text('listing', L1._id, 'en-IN', { title: 'Rumal, Gaddi wedding' }));
ins(APP, 'slug_history', slugRow('listing', 'rumal-gaddi-wedding', L1._id));
accept('D2 the application publishes it', APP, { update: 'listing', updates: [{
  q: { _id: L1._id, version: I(1) }, u: { $set: { status: 'published',
  slug: 'rumal-gaddi-wedding', first_published_at: at(5), published_at: at(5),
  version: I(2), updated_at: at(5) } } }] }, 1);
accept('D3 the application unpublishes it with a reason', APP, { update: 'listing',
  updates: [{ q: { _id: L1._id, version: I(2) }, u: { $set: { status: 'unpublished',
  unpublished_at: at(6), unpublish_reason_code: 'LISTING.PIECE_REJECTED',
  version: I(3), updated_at: at(6) } } }] }, 1);
accept('D4 and republishes it, clearing the reason in the same write', APP,
  { update: 'listing', updates: [{ q: { _id: L1._id, version: I(3) }, u: {
  $set: { status: 'published', published_at: at(7), version: I(4), updated_at: at(7) },
  $unset: { unpublished_at: '', unpublish_reason_code: '' } } }] }, 1);
var LS = listing('sibling_set', KANGRA._id, CAT._id);
accept('D5 the application creates a sibling-set listing, with no count on it', APP,
       { insert: 'listing', documents: [LS] }, 1);
var DRAFT_TXT = text('craft', SPARE._id, 'hi-IN', { name: 'मसौदा' }, 'draft');
ins(APP, 'localised_text', DRAFT_TXT);
accept('D6 the application may discard a draft translation (mutable class)', APP,
       { delete: 'localised_text', deletes: [{ q: { _id: DRAFT_TXT._id }, limit: 1 }] }, 1);
var COLL = ins(APP, 'collection', { _id: uuid7(), status: 'draft', version: I(1),
  is_synthetic: true, created_by: USER_A, created_at: at(0), updated_at: at(0) });
var E1 = { _id: uuid7(), collection_id: COLL._id, listing_id: L1._id, position: I(1),
           added_by: USER_A, added_at: at(8) };
accept('D7 the application curates a collection entry', APP,
       { insert: 'collection_entry', documents: [E1] }, 1);
accept('D8 and removes it again (membership is mutable)', APP,
       { delete: 'collection_entry', deletes: [{ q: { _id: E1._id }, limit: 1 }] }, 1);
var OB = outbox('ListingPublished', 'listing', L1._id, 2);
accept('D9 the application writes an outbox event in the shape DM-00 §16 publishes',
       APP, { insert: 'outbox', documents: [OB] }, 1);
accept('D10 the relay marks it sent', APP, { update: 'outbox', updates: [{
  q: { _id: OB._id }, u: { $set: { status: 'sent', sent_at: at(41) } } }] }, 1);
var PE = { _id: uuid7(), consumer_group: 'catalogue.listing_lifecycle', event_id: uuid7(),
           topic: 'kalakar.supply.piece.v1', processed_at: at(42) };
accept('D11 a consumer records an event as processed', APP,
       { insert: 'processed_event', documents: [PE] }, 1);
refuseDup('D12 the same event for the same group is refused: already handled', APP,
          'processed_event', fresh(PE, {}), 'processed_event_once');
accept('D13 the same event under a second consumer group is accepted', APP,
       { insert: 'processed_event', documents: [fresh(PE, {
         consumer_group: 'catalogue.maker_consent' })] }, 1);

// ---- a merge, end to end: Pahari miniature is folded into Kangra painting ----------
var M1 = mergeOp(KANGRA._id, [PAHARI._id], { qc_checklist_from_craft_id: PAHARI._id });
accept('D14 an editor proposes a merge naming the checklist and band explicitly', APP,
       { insert: 'craft_operation', documents: [M1] }, 1);
accept('D15 a second person approves it', APP, { update: 'craft_operation', updates: [{
  q: { _id: M1._id, status: 'proposed' }, u: { $set: { status: 'approved',
  decided_by: USER_B, decided_at: at(20), version: I(2) } } }] }, 1);
accept('D16 applying it writes the permanent alias for the retired ID', APP,
       { insert: 'craft_alias', documents: [alias(PAHARI._id, M1._id, 'merge',
         [KANGRA._id])] }, 1);
accept('D17 and closes the operation', APP, { update: 'craft_operation', updates: [{
  q: { _id: M1._id, status: 'approved' }, u: { $set: { status: 'applied', is_open: false,
  applied_by: USER_B, applied_at: at(30), version: I(3) } } }] }, 1);

// ---- a split: Chamba Rumal into two new crafts -------------------------------------
var K1 = uuid7(), K2 = uuid7();
var S1 = splitOp(RUMAL._id, [K1, K2]);
ins(APP, 'craft_operation', S1);
upd(APP, 'craft_operation', { _id: S1._id }, { $set: { status: 'approved',
  decided_by: USER_B, decided_at: at(20), version: I(2) } });
S1.children.forEach(function (ch, i) {
  ins(APP, 'craft', craft(ch.slug, { _id: ch.craft_id, created_by_operation_id: S1._id,
      created_by: USER_B }));
  ins(APP, 'slug_history', slugRow('craft', ch.slug, ch.craft_id));
  ins(APP, 'localised_text', text('craft', ch.craft_id, 'en-IN',
      { name: 'Rumal child ' + (i + 1) }));
});
accept('D18 applying a split writes one alias with every child as a successor', APP,
       { insert: 'craft_alias', documents: [alias(RUMAL._id, S1._id, 'split', [K1, K2],
         { reason_code: 'CRAFT.REGISTRY_ALIGNMENT' })] }, 1);
upd(APP, 'craft_operation', { _id: S1._id }, { $set: { status: 'applied', is_open: false,
  applied_by: USER_B, applied_at: at(31), version: I(3) } });
accept('D19 after a merge applies, its survivor can take part in a new operation', APP,
       { insert: 'craft_operation', documents: [mergeOp(KANGRA._id, [SPARE._id])] }, 1);
accept('D20 the migrator can still change a validator (DDL belongs to the owner)', MIG,
       { collMod: 'category', validationLevel: 'strict' });

// ---- resolution, the derived value every reader depends on ---------------------------
function resolve(id) {
  var r = A.craft_alias.aggregate([{ $match: { _id: id } }, { $graphLookup: {
    from: 'craft_alias', startWith: '$redirect_craft_id',
    connectFromField: 'redirect_craft_id', connectToField: '_id', as: 'chain',
    depthField: 'depth', maxDepth: 31 } }, { $project: { resolved: { $cond: [
    { $eq: [{ $size: '$chain' }, 0] }, '$redirect_craft_id', { $reduce: {
      input: '$chain', initialValue: { d: -1, id: null }, in: { $cond: [
      { $gt: ['$$this.depth', '$$value.d'] },
      { d: '$$this.depth', id: '$$this.redirect_craft_id' }, '$$value'] } } }] } } },
    { $project: { resolved: { $ifNull: ['$resolved.id', '$resolved'] } } }])
    .toArray();
  return r.length ? r[0].resolved : id;
}
// A second merge folds Kangra itself into a new craft: Pahari now resolves two hops.
var HILL = newCraft('pahari-painting', 'Pahari painting');
var OPEN_SPARE = A.craft_operation.findOne({ survivor_craft_id: KANGRA._id,
                                             status: 'proposed' });
upd(APP, 'craft_operation', { _id: OPEN_SPARE._id }, { $set: { status: 'withdrawn',
  is_open: false, decided_by: USER_A, decided_at: at(25),
  decision_reason_code: 'CRAFT.WITHDRAWN_BY_EDITOR', version: I(2) } });
var M2 = mergeOp(HILL._id, [KANGRA._id], { status: 'applied', is_open: false,
  decided_by: USER_B, decided_at: at(40), applied_by: USER_B, applied_at: at(41) });
ins(APP, 'craft_operation', M2);
ins(APP, 'craft_alias', alias(KANGRA._id, M2._id, 'merge', [HILL._id],
    { retired_at: at(41) }));
record('D21 a twice-merged craft resolves through both hops to the live one',
       resolve(PAHARI._id) === HILL._id && resolve(KANGRA._id) === HILL._id &&
       resolve(HILL._id) === HILL._id, resolve(PAHARI._id));
record('D22 a split parent resolves to the child the admin chose as redirect',
       resolve(RUMAL._id) === K1, resolve(RUMAL._id));
var hiSorted = A.localised_text.find({ subject_kind: 'craft', locale: 'hi-IN',
  state: 'published' }).collation({ locale: 'hi', strength: 2 }).sort({ 'fields.name': 1 })
  .hint('localised_text_craft_names_hi').toArray().map(function (d) {
    return d.fields.name; });
record('D23 Devanagari craft names sort through the hi collation index',
       hiSorted.length === 3 && hiSorted[0] === 'कांगड़ा चित्रकला', hiSorted.join(' | '));
// The re-point job: listings on a retired craft are moved to what it resolves to.
upd(APP, 'listing', { _id: LS._id }, { $set: { craft_id: resolve(LS.craft_id),
  review_reason_code: 'LISTING.CRAFT_RESTRUCTURED', review_raised_at: at(45),
  version: I(2), updated_at: at(45) } });
upd(APP, 'listing', { _id: L1._id }, { $set: { craft_id: resolve(L1.craft_id),
  review_reason_code: 'LISTING.CRAFT_RESTRUCTURED', review_raised_at: at(45),
  version: I(5), updated_at: at(45) } });
record('D24 a re-pointed listing names a live craft and is flagged for editorial review',
       A.listing.count({ craft_id: { $in: [RUMAL._id, KANGRA._id, PAHARI._id] } }) === 0 &&
       A.listing.count({ review_reason_code: 'LISTING.CRAFT_RESTRUCTURED' }) === 2, '');

// ---- the fallback read: one query, the chain decides --------------------------------
function readText(kind, subjectId, locale) {
  var r = APP.locale.aggregate([{ $match: { _id: locale } },
    { $lookup: { from: 'localised_text', let: { chain: '$fallback_chain' }, as: 't',
      pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$subject_kind', kind] },
        { $eq: ['$subject_id', subjectId] }, { $eq: ['$state', 'published'] },
        { $in: ['$locale', '$$chain'] }] } } }] } },
    { $unwind: '$t' },
    { $addFields: { rank: { $indexOfArray: ['$fallback_chain', '$t.locale'] } } },
    { $sort: { rank: 1 } }, { $limit: 1 }, { $replaceRoot: { newRoot: '$t' } }])
    .toArray();
  return r.length ? r[0] : null;
}
var ht = readText('craft', HILL._id, 'hi-IN'), lt = readText('listing', L1._id, 'hi-IN');
record('D26 a Hindi reader of a craft with no Hindi name is given the English one',
       ht !== null && ht.locale === 'en-IN' && ht.fields.name === 'Pahari painting',
       ht && ht.locale);
ins(APP, 'localised_text', text('listing', L1._id, 'hi-IN', { title: 'रुमाल, गद्दी विवाह' }));
lt = readText('listing', L1._id, 'hi-IN');
record('D27 and the Hindi title as soon as one is published',
       lt !== null && lt.locale === 'hi-IN', lt && lt.locale);

// ---- every invariant holds on the clean sequence ---------------------------------------
function runInvariant(name) {
  var inv = APP.invariant.findOne({ _id: name });
  return APP.getCollection(inv.collection).aggregate(JSON.parse(inv.pipeline_json))
           .toArray();
}
var INV = APP.invariant.find().toArray().map(function (i) { return i._id; });
var dirty = INV.filter(function (n) { return runInvariant(n).length > 0; });
record('D25 all fourteen invariants hold after the clean sequence, read by the app',
       INV.length === 14 && dirty.length === 0, dirty.join(' ') + ' n=' + INV.length);

// =================================================================================
// SECTION 3 · grants — the class decides what the application may do
// =================================================================================
refuseAuth('C1 the application cannot delete a craft', APP,
           { delete: 'craft', deletes: [{ q: { _id: SPARE._id }, limit: 1 }] });
refuseAuth('C2 the application cannot edit an alias', APP, { update: 'craft_alias',
           updates: [{ q: { _id: PAHARI._id }, u: { $set: { redirect_craft_id: SPARE._id } } }] });
refuseAuth('C3 the application cannot delete an alias', APP,
           { delete: 'craft_alias', deletes: [{ q: { _id: PAHARI._id }, limit: 1 }] });
refuseAuth('C4 nor can the migrator delete one', MIG,
           { delete: 'craft_alias', deletes: [{ q: { _id: PAHARI._id }, limit: 1 }] });
refuseAuth('C5 nor edit one', MIG, { update: 'craft_alias', updates: [{
           q: { _id: PAHARI._id }, u: { $set: { reason_code: 'CRAFT.EDITED' } } }] });
refuseAuth('C6 nor drop the collection that holds them', MIG, { drop: 'craft_alias' });
refuseAuth('C7 the application cannot delete an issued slug', APP,
           { delete: 'slug_history', deletes: [{ q: { slug: 'chamba-rumal' }, limit: 1 }] });
refuseAuth('C8 the application cannot add a locale (reference data)', APP,
           { insert: 'locale', documents: [{ _id: 'ta-IN', fallback_chain: ['ta-IN',
             'en-IN'], is_root: false, created_at: at(0) }] });
refuseAuth('C9 the application cannot rewrite the invariants it is judged by', APP,
           { update: 'invariant', updates: [{ q: { _id: 'inv_listing_craft_exists' },
             u: { $set: { pipeline_json: '[]' } } }] });
refuseAuth('C10 the application cannot widen a validator', APP,
           { collMod: 'listing', validator: {} });
refuseAuth('C11 the application cannot skip validation on a write', APP,
           { insert: 'listing', documents: [listing('unique', SPARE._id, CAT._id,
             { available: 4 })], bypassDocumentValidation: true });
refuseAuth('C12 nor can the migrator', MIG,
           { insert: 'listing', documents: [listing('unique', SPARE._id, CAT._id,
             { available: 4 })], bypassDocumentValidation: true });
refuseAuth('C13 a typo cannot create an unvalidated collection', APP,
           { insert: 'listings', documents: [{ _id: uuid7(), available: 4 }] });
refuseAuth('C14 the application cannot drop a collection', APP, { drop: 'listing' });
refuseAuth('C15 the application cannot build an index', APP, { createIndexes: 'listing',
           indexes: [{ key: { status: 1 }, name: 'listing_status_1' }] });
refuseAuth('C16 the application cannot purge the outbox (the TTL index does)', APP,
           { delete: 'outbox', deletes: [{ q: { _id: OB._id }, limit: 1 }] });
refuseAuth('C17 the application cannot edit a processed-event record', APP,
           { update: 'processed_event', updates: [{ q: { _id: PE._id },
             u: { $set: { topic: 'kalakar.supply.piece.v2' } } }] });

// =================================================================================
// SECTION 4 · locale
// =================================================================================
var LOC = function (id, chain, root) {
  return { _id: id, fallback_chain: chain, is_root: root, created_at: at(0) };
};
refuseInsert('E1 a locale code must be language-REGION', MIG, 'locale',
             LOC('ta-in', ['ta-in', 'en-IN'], false), 'locale_code_format');
refuseInsert('E2 a fallback chain begins with the locale itself', MIG, 'locale',
             LOC('ta-IN', ['en-IN', 'ta-IN'], false), 'locale_chain_starts_here');
refuseInsert('E3 the root locale falls back to nothing', MIG, 'locale',
             LOC('ta-IN', ['ta-IN', 'en-IN'], true), 'locale_root_chain_is_itself');
refuseInsert('E4 every other locale falls back to something', MIG, 'locale',
             LOC('ta-IN', ['ta-IN'], false), 'locale_other_chains_fall_back');
refuseDup('E5 there is exactly one root', MIG, 'locale', LOC('ta-IN', ['ta-IN'], true),
          'locale_one_root');

// =================================================================================
// SECTION 5 · craft and slug history
// =================================================================================
refuseInsert('F1 a craft identifier is never an ObjectId', APP, 'craft',
             with_(craft('oid-craft'), { _id: ObjectId() }), 'craft_shape');
refuseInsert('F2 nor a UUIDv4', APP, 'craft', with_(craft('v4-craft'), { _id: uuid4() }),
             'craft_id_format');
refuseInsert('F3 a slug is lowercase and hyphenated', APP, 'craft',
             craft('Chamba_Rumal'), 'craft_slug_format');
refuseInsert('F4 a version starts at one', APP, 'craft', craft('v0', { version: I(0) }),
             'craft_version_positive');
refuseInsert('F5 a version is an integer, not a double a driver happened to send', APP,
             'craft', craft('vd', { version: 1 }), 'craft_shape');
refuseInsert('F6 a craft cannot be updated before it was created', APP, 'craft',
             craft('time-craft', { updated_at: at(-5) }), 'craft_time_order');
refuseInsert('F7 a craft has no status: retirement is an alias, not a field', APP,
             'craft', craft('status-craft', { status: 'retired' }), 'craft_shape');
refuseInsert('F8 an actor is a user or a system principal', APP, 'craft',
             craft('actor-craft', { created_by: 'priya' }), 'craft_actor_format');
refuseDup('F9 two live crafts cannot share a slug', APP, 'craft', craft('chamba-rumal'),
          'craft_by_slug');
refuseDup('F10 a retired craft ID can never be issued again', APP, 'craft',
          with_(craft('reborn-pahari'), { _id: PAHARI._id }), '_id_');
refuseDup('F11 nor can its old slug go to another craft', APP, 'slug_history',
          slugRow('craft', 'pahari-miniature', SPARE._id), 'slug_history_never_reissued');
accept('F12 the same slug may exist in another namespace', APP, { insert: 'slug_history',
       documents: [slugRow('collection', 'pahari-miniature', COLL._id)] }, 1);
refuseInsert('F13 slug namespaces are a closed set', APP, 'slug_history',
             slugRow('artisan', 'some-maker', SPARE._id),
             'slug_history_namespace_vocabulary');

// =================================================================================
// SECTION 6 · craft_alias
// =================================================================================
var X = uuid7(), Y = uuid7(), Z = uuid7();
refuseDup('H1 a retired ID is retired once', APP, 'craft_alias',
          alias(PAHARI._id, M1._id, 'merge', [SPARE._id]), '_id_');
refuseInsert('H2 a merged craft has exactly one successor', APP, 'craft_alias',
             alias(X, M1._id, 'merge', [Y, Z]), 'craft_alias_merge_has_one_successor');
refuseInsert('H3 a split craft has more than one', APP, 'craft_alias',
             alias(X, S1._id, 'split', [Y]), 'craft_alias_split_has_several');
refuseInsert('H4 the redirect is one of the successors', APP, 'craft_alias',
             alias(X, S1._id, 'split', [Y, Z], { redirect_craft_id: SPARE._id }),
             'craft_alias_redirect_is_successor');
refuseInsert('H5 a craft is never its own successor', APP, 'craft_alias',
             alias(X, M1._id, 'merge', [X]), 'craft_alias_not_own_successor');
refuseInsert('H6 a retirement carries a CRAFT. reason', APP, 'craft_alias',
             alias(X, M1._id, 'merge', [Y], { reason_code: 'LISTING.DUPLICATE' }),
             'craft_alias_reason_format');
refuseInsert('H7 an alias says whether it came from a merge or a split', APP,
             'craft_alias', alias(X, M1._id, 'rename', [Y]), 'craft_alias_kind_vocabulary');

// =================================================================================
// SECTION 7 · craft_operation
// =================================================================================
var P = uuid7(), Q = uuid7(), Rr = uuid7(), Ch1 = uuid7(), Ch2 = uuid7();
var GOOD_M = function (x) { return mergeOp(P, [Q], x); };
var GOOD_S = function (x) { return splitOp(P, [Ch1, Ch2], x); };
refuseInsert('I1 a merge names the checklist it keeps (D-35: never automatic)', APP,
  'craft_operation', with_(GOOD_M(), { qc_checklist_from_craft_id: null }),
  'craft_operation_merge_names_inputs');
refuseInsert('I2 and the pricing band it keeps', APP, 'craft_operation',
  with_(GOOD_M(), { pricing_band_from_craft_id: null }), 'craft_operation_merge_names_inputs');
refuseInsert('I3 the checklist comes from one of the crafts being merged', APP,
  'craft_operation', GOOD_M({ qc_checklist_from_craft_id: Rr }),
  'craft_operation_checklist_from_inputs');
refuseInsert('I4 so does the band', APP, 'craft_operation',
  GOOD_M({ pricing_band_from_craft_id: Rr }), 'craft_operation_band_from_inputs');
refuseInsert('I5 a merge carries no children', APP, 'craft_operation',
  GOOD_M({ children: GOOD_S().children }), 'craft_operation_merge_has_no_children');
refuseInsert('I6 a split names its children', APP, 'craft_operation',
  with_(GOOD_S(), { children: null }), 'craft_operation_split_names_children');
refuseInsert('I7 a split has no survivor', APP, 'craft_operation',
  GOOD_S({ survivor_craft_id: P }), 'craft_operation_split_has_no_survivor');
refuseInsert('I8 the survivor is not also retiring', APP, 'craft_operation',
  mergeOp(P, [Q, P], { involved_craft_ids: [P, Q] }),
  'craft_operation_survivor_not_retiring');
refuseInsert('I9 a merge redirects to its survivor', APP, 'craft_operation',
  GOOD_M({ redirect_craft_id: Q }), 'craft_operation_merge_redirects_to_survivor');
refuseInsert('I10 a split redirects to one of its children', APP, 'craft_operation',
  GOOD_S({ redirect_craft_id: Rr }), 'craft_operation_split_redirects_to_child');
var dupKids = GOOD_S(); dupKids.children[1].craft_id = Ch1;
dupKids.involved_craft_ids = [P, Ch1];
refuseInsert('I11 a split cannot name one child twice', APP, 'craft_operation', dupKids,
  'craft_operation_children_distinct');
refuseInsert('I12 a split never keeps the parent ID for a child', APP, 'craft_operation',
  splitOp(P, [P, Ch2], { redirect_craft_id: Ch2, involved_craft_ids: [P, Ch2] }),
  'craft_operation_parent_not_child');
refuseInsert('I13 the involved set is exactly the crafts touched', APP, 'craft_operation',
  mergeOp(P, [Q, Rr], { involved_craft_ids: [P, Q] }), 'craft_operation_involved_complete');
var DEC = { decided_by: USER_A, decided_at: at(20) };
refuseInsert('I14 the requester cannot approve their own merge', APP, 'craft_operation',
  GOOD_M(Object.assign({ status: 'approved' }, DEC)), 'craft_operation_approver_differs');
refuseInsert('I15 nor reject it: refusing is a review act too', APP, 'craft_operation',
  GOOD_M(Object.assign({ status: 'rejected', is_open: false,
    decision_reason_code: 'CRAFT.NOT_DISTINCT' }, DEC)), 'craft_operation_approver_differs');
refuseInsert('I16 only the requester may withdraw', APP, 'craft_operation',
  GOOD_M({ status: 'withdrawn', is_open: false, decided_by: USER_B, decided_at: at(20),
    decision_reason_code: 'CRAFT.WITHDRAWN_BY_EDITOR' }),
  'craft_operation_withdrawn_by_requester');
refuseInsert('I17 an approval records when it happened', APP, 'craft_operation',
  GOOD_M({ status: 'approved', decided_by: USER_B }), 'craft_operation_decision_recorded');
refuseInsert('I18 a proposal carries no decision', APP, 'craft_operation',
  GOOD_M({ decided_by: USER_B }), 'craft_operation_undecided_is_bare');
refuseInsert('I19 a rejection carries a reason', APP, 'craft_operation',
  GOOD_M({ status: 'rejected', is_open: false, decided_by: USER_B, decided_at: at(20) }),
  'craft_operation_terminal_reason');
refuseInsert('I20 an approval carries none', APP, 'craft_operation',
  GOOD_M({ status: 'approved', decided_by: USER_B, decided_at: at(20),
    decision_reason_code: 'CRAFT.LOOKS_FINE' }), 'craft_operation_reason_only_when_refused');
refuseInsert('I21 an applied operation says who applied it and when', APP,
  'craft_operation', GOOD_M({ status: 'applied', is_open: false, decided_by: USER_B,
    decided_at: at(20), applied_by: USER_B }), 'craft_operation_applied_recorded');
refuseInsert('I22 an operation not yet applied carries no application', APP,
  'craft_operation', GOOD_M({ status: 'approved', decided_by: USER_B, decided_at: at(20),
    applied_by: USER_B, applied_at: at(30) }), 'craft_operation_unapplied_is_bare');
refuseInsert('I23 an open status is flagged open', APP, 'craft_operation',
  GOOD_M({ is_open: false }), 'craft_operation_open_flag_set');
refuseInsert('I24 a closed status is not', APP, 'craft_operation',
  GOOD_M({ status: 'applied', decided_by: USER_B, decided_at: at(20), applied_by: USER_B,
    applied_at: at(30) }), 'craft_operation_open_flag_cleared');
refuseInsert('I25 a decision cannot precede its request', APP, 'craft_operation',
  GOOD_M({ status: 'approved', decided_by: USER_B, decided_at: at(5) }),
  'craft_operation_decided_after_request');
var badBasis = GOOD_S(); badBasis.children[0].qc_checklist_basis = 'merged';
refuseInsert('I26 a child checklist is inherited or authored — never merged', APP,
  'craft_operation', badBasis, 'craft_operation_basis_vocabulary');
refuseInsert('I27 a rename is not an operation: it is a cosmetic CraftUpdated', APP,
  'craft_operation', GOOD_M({ kind: 'rename' }), 'craft_operation_kind_vocabulary');
ins(APP, 'craft_operation', GOOD_M());
refuseDup('I28 a craft sits in at most one open operation', APP, 'craft_operation',
  mergeOp(Rr, [Q]), 'craft_operation_one_open_per_craft');

// =================================================================================
// SECTION 8 · category
// =================================================================================
refuseInsert('J1 a retired category says why', APP, 'category',
  category('old-cat', { status: 'retired', retired_at: at(9) }), 'category_retired_recorded');
refuseInsert('J2 an active category carries no retirement', APP, 'category',
  category('live-cat', { retired_at: at(9) }), 'category_active_is_bare');
refuseInsert('J3 its reason is a CATEGORY. code', APP, 'category',
  category('old-cat', { status: 'retired', retired_at: at(9),
    retired_reason_code: 'CRAFT.MERGED' }), 'category_reason_format');
refuseDup('J4 two categories cannot share a slug', APP, 'category', category('wall-art'),
  'category_by_slug');

// =================================================================================
// SECTION 9 · listing — two shapes, no count, no price, no commercial state
// =================================================================================
refuseInsert('K1 a listing cannot store "4 available" (D-05)', APP, 'listing',
  listing('sibling_set', HILL._id, CAT._id, { available: I(4) }), 'listing_shape');
refuseUpdate('K2 nor have one added to it later', APP, 'listing', { _id: LS._id },
  { $set: { available: I(4) } }, 'listing_shape');
refuseInsert('K3 a listing cannot store a price: SVC-03 owns it (DM-00 §12)', APP,
  'listing', listing('unique', HILL._id, CAT._id, { shop_price_minor: 185000 }),
  'listing_shape');
refuseInsert('K4 a unique listing names its piece', APP, 'listing',
  with_(listing('unique', HILL._id, CAT._id), { piece_id: null }),
  'listing_unique_names_piece');
refuseInsert('K5 and no sibling set', APP, 'listing',
  listing('unique', HILL._id, CAT._id, { sibling_set_id: uuid7() }),
  'listing_unique_has_no_set');
refuseInsert('K6 a sibling-set listing names its set', APP, 'listing',
  with_(listing('sibling_set', HILL._id, CAT._id), { sibling_set_id: null }),
  'listing_set_names_set');
refuseInsert('K7 and no single piece', APP, 'listing',
  listing('sibling_set', HILL._id, CAT._id, { piece_id: uuid7() }),
  'listing_set_has_no_piece');
refuseDup('K8 a piece has one listing for life', APP, 'listing',
  listing('unique', HILL._id, CAT._id, { piece_id: L1.piece_id }), 'listing_one_per_piece');
refuseDup('K9 so does a sibling set', APP, 'listing',
  listing('sibling_set', HILL._id, CAT._id, { sibling_set_id: LS.sibling_set_id }),
  'listing_one_per_set');
refuseInsert('K10 a published listing has a slug', APP, 'listing',
  with_(publishedListing(HILL._id, CAT._id, 'x'), { slug: null }),
  'listing_published_has_slug');
refuseInsert('K11 and says when it was published', APP, 'listing',
  with_(publishedListing(HILL._id, CAT._id, 'k11'), { published_at: null }),
  'listing_published_recorded');
refuseUpdate('K12 a published listing cannot go back to draft', APP, 'listing',
  { _id: L1._id }, { $set: { status: 'draft' }, $unset: { published_at: '' } },
  'listing_draft_never_published');
refuseUpdate('K13 an unpublished listing says why', APP, 'listing', { _id: L1._id },
  { $set: { status: 'unpublished', unpublished_at: at(50) } },
  'listing_unpublished_recorded');
refuseInsert('K14 a published listing carries no unpublish reason', APP, 'listing',
  with_(publishedListing(HILL._id, CAT._id, 'k14'),
    { unpublish_reason_code: 'LISTING.STALE' }), 'listing_reason_only_when_unpublished');
refuseUpdate('K15 a review flag records when it was raised', APP, 'listing',
  { _id: LS._id }, { $unset: { review_raised_at: '' } }, 'listing_review_has_time');
refuseInsert('K16 and a review time has a reason', APP, 'listing',
  listing('unique', HILL._id, CAT._id, { review_raised_at: at(9) }),
  'listing_review_time_has_reason');
refuseInsert('K17 listing reasons are LISTING. codes', APP, 'listing',
  listing('unique', HILL._id, CAT._id, { review_reason_code: 'CRAFT.MERGED',
    review_raised_at: at(9) }), 'listing_reason_format');
refuseInsert('K18 a hamper is not a listing shape here (blueprint §05: SVC-14)', APP,
  'listing', listing('hamper', HILL._id, CAT._id), 'listing_kind_vocabulary');
refuseInsert('K19 "sold" is not a catalogue state: SVC-08 owns it', APP, 'listing',
  listing('unique', HILL._id, CAT._id, { status: 'sold' }), 'listing_status_vocabulary');
refuseDup('K20 two listings cannot share a slug', APP, 'listing',
  publishedListing(HILL._id, CAT._id, 'rumal-gaddi-wedding'), 'listing_by_slug');
refuseInsert('K21 first publication is not after the latest', APP, 'listing',
  with_(publishedListing(HILL._id, CAT._id, 'k21'), { first_published_at: at(9) }),
  'listing_first_publication_first');

// =================================================================================
// SECTION 10 · localised text
// =================================================================================
refuseInsert('L1 craft text has a name', APP, 'localised_text',
  text('craft', HILL._id, 'hi-IN', { summary: 'पहाड़ी' }), 'localised_text_craft_fields');
refuseInsert('L2 listing text carries listing fields only', APP, 'localised_text',
  text('listing', LS._id, 'hi-IN', { title: 'शीर्षक', name: 'नाम' }),
  'localised_text_listing_fields');
refuseInsert('L3 no count arrives through a translation either', APP, 'localised_text',
  text('listing', LS._id, 'hi-IN', { title: 'शीर्षक', available: '4' }),
  'localised_text_shape');
refuseInsert('L4 a name is not blank', APP, 'localised_text',
  text('craft', HILL._id, 'hi-IN', { name: '   ' }), 'localised_text_not_blank');
refuseDup('L5 one published text per subject and locale', APP, 'localised_text',
  text('craft', HILL._id, 'en-IN', { name: 'Pahari painting again' }),
  'localised_text_one_per_state');
refuseInsert('L6 a locale is language-REGION', APP, 'localised_text',
  text('craft', HILL._id, 'hindi', { name: 'पहाड़ी' }), 'localised_text_locale_format');
refuseInsert('L7 maker text is not catalogue content (SVC-02 owns it)', APP,
  'localised_text', text('artisan', HILL._id, 'en-IN', { name: 'A maker' }),
  'localised_text_kind_vocabulary');

// =================================================================================
// SECTION 11 · collections
// =================================================================================
refuseInsert('M1 a published collection has a slug', APP, 'collection',
  { _id: uuid7(), status: 'published', version: I(1), is_synthetic: true,
    created_by: USER_A, created_at: at(0), updated_at: at(0), first_published_at: at(1),
    published_at: at(1) }, 'collection_published_has_slug');
refuseInsert('M2 an unpublished collection gives a COLLECTION. reason', APP, 'collection',
  { _id: uuid7(), status: 'unpublished', version: I(1), is_synthetic: true,
    created_by: USER_A, created_at: at(0), updated_at: at(0), first_published_at: at(1),
    unpublished_at: at(2), unpublish_reason_code: 'LISTING.STALE' },
  'collection_reason_format');
ins(APP, 'collection_entry', E1);
refuseDup('M3 a listing appears in a collection once', APP, 'collection_entry',
  fresh(E1, { position: I(2) }), 'collection_entry_listed_once');
refuseDup('M4 one listing per position', APP, 'collection_entry',
  fresh(E1, { listing_id: LS._id }), 'collection_entry_one_per_position');
refuseInsert('M5 positions start at one', APP, 'collection_entry',
  fresh(E1, { listing_id: LS._id, position: I(0) }), 'collection_entry_position_positive');

// =================================================================================
// SECTION 12 · outbox
// =================================================================================
var O = function (x) { return outbox('ListingUpdated', 'listing', LS._id, 9, x); };
refuseInsert('N1 the outbox publishes to this service\'s topic only', APP, 'outbox',
  O({ topic: 'kalakar.supply.piece.v1' }), 'outbox_topic_is_own');
var o2 = outbox('ListingUpdated', 'listing', LS._id, 9);
o2.event_type = 'CraftRetired'; o2.envelope.event_type = 'CraftRetired';
refuseInsert('N2 the event vocabulary is closed (no CraftRetired)', APP, 'outbox', o2,
  'outbox_event_vocabulary');
var o3 = outbox('CraftMerged', 'listing', LS._id, 9);
refuseInsert('N3 a craft event is never keyed on a listing', APP, 'outbox', o3,
  'outbox_event_matches_aggregate');
var o4 = outbox('CollectionChanged', 'collection', COLL._id, 9);
o4.aggregate_id = display('craft_', COLL._id); o4.envelope.aggregate_id = o4.aggregate_id;
refuseInsert('N4 the aggregate ID carries its own type\'s prefix', APP, 'outbox', o4,
  'outbox_aggregate_prefix');
var o5 = O(); o5.envelope.event_id = uuid7();
refuseInsert('N5 the envelope\'s event ID is the row\'s', APP, 'outbox', o5,
  'outbox_envelope_agrees');
var o6 = O(); o6.envelope.payload.aggregate_version = I(8);
refuseInsert('N6 and its version is the row\'s', APP, 'outbox', o6, 'outbox_envelope_agrees');
var o7 = O(); o7.envelope.observation_confidence = 'reported';
refuseInsert('N7 catalogue events are server-observed only (DM-00 §07)', APP, 'outbox', o7,
  'outbox_confirmed_only');
refuseInsert('N8 a sent row says when', APP, 'outbox', O({ status: 'sent' }),
  'outbox_sent_recorded');
refuseInsert('N9 an unsent row does not', APP, 'outbox', O({ sent_at: at(50) }),
  'outbox_unsent_is_bare');
var o10 = O(); o10.envelope.quantity = I(4);
refuseInsert('N10 the envelope itself is closed', APP, 'outbox', o10, 'outbox_shape');
ins(APP, 'outbox', O());
refuseDup('N11 one event of a type per aggregate version', APP, 'outbox', O(),
  'outbox_one_event_per_version');
var o12 = outbox('ListingUpdated', 'listing', LS._id, 10);
o12.envelope.payload.anything = 'the contract checks this, not the validator';
accept('N12 the payload is the one open object, and the document says so', APP,
       { insert: 'outbox', documents: [o12] }, 1);
refuseInsert('N13 a consumer group is this service\'s own', APP, 'processed_event',
  fresh(PE, { consumer_group: 'hub.taxonomy', event_id: uuid7() }),
  'processed_event_group_is_own');

// =================================================================================
// SECTION 13 · invariants detect what no single document can
// =================================================================================
function invCatches(name, label, setup) {
  setup();
  var hit = runInvariant(name).length > 0;
  record(label, hit, hit ? name + ' reported it' : name + ' saw nothing');
}
invCatches('inv_listing_craft_exists', 'P1 a listing on a craft that does not exist',
  function () { ins(APP, 'listing', listing('unique', uuid7(), CAT._id)); });
invCatches('inv_alias_names_applied_operation', 'P2 an alias with no applied operation',
  function () {
    var c = newCraft('orphan-alias', 'Orphan');
    ins(APP, 'craft_alias', alias(c._id, uuid7(), 'merge', [HILL._id]));
  });
invCatches('inv_applied_operation_has_aliases', 'P3 an applied merge that retired nothing',
  function () {
    var a = newCraft('p3-a', 'P3 a'), b = newCraft('p3-b', 'P3 b');
    ins(APP, 'craft_operation', mergeOp(a._id, [b._id], { status: 'applied',
      is_open: false, decided_by: USER_B, decided_at: at(20), applied_by: USER_B,
      applied_at: at(30) }));
  });
invCatches('inv_open_operation_on_active_crafts',
  'P4 a new operation on an already-retired craft', function () {
    ins(APP, 'craft_operation', mergeOp(HILL._id, [PAHARI._id]));
  });
invCatches('inv_craft_has_root_name', 'P5 a craft with no name in the root locale',
  function () {
    var c = ins(APP, 'craft', craft('nameless'));
    ins(APP, 'slug_history', slugRow('craft', 'nameless', c._id));
  });
invCatches('inv_craft_slug_recorded', 'P6 a rename whose new slug was never recorded',
  function () { upd(APP, 'craft', { _id: SPARE._id }, { $set: { slug: 'spare-renamed',
    version: I(2), updated_at: at(60) } }); });
invCatches('inv_alias_chain_terminates', 'P7 two aliases pointing at each other',
  function () {
    var a = newCraft('loop-a', 'Loop a'), b = newCraft('loop-b', 'Loop b');
    ins(APP, 'craft_alias', alias(a._id, M1._id, 'merge', [b._id]));
    ins(APP, 'craft_alias', alias(b._id, M1._id, 'merge', [a._id]));
  });
invCatches('inv_locale_chain_ends_at_root', 'P8 a locale that falls back to nowhere',
  function () { ins(MIG, 'locale', LOC('ta-IN', ['ta-IN', 'hi-IN', 'mr-IN'], false)); });
invCatches('inv_entry_targets_exist', 'P9 a collection entry for a vanished listing',
  function () { ins(APP, 'collection_entry', fresh(E1, { listing_id: uuid7(),
    position: I(7) })); });
invCatches('inv_text_locale_registered', 'P10 text in a locale nobody registered',
  function () { ins(APP, 'localised_text', text('craft', HILL._id, 'bn-IN',
    { name: 'পাহাড়ি' })); });


// =================================================================================
// SECTION R · revision 1.1 — the audit exception (DM-00 2.2 §15) and the key form
// =================================================================================
var AU = 'kalakar.platform.audit.v1';
function auditRow(extra) {   // AuditRecorded about an audit record, on the audit topic
  var id = uuid7(), agg = display('audit_', uuid7());
  var env = envelope(id, 'AuditRecorded', 'audit_record', agg, 1);
  return Object.assign({ _id: id, aggregate_type: 'audit_record', aggregate_id: agg,
    aggregate_version: I(1), event_type: 'AuditRecorded', event_version: I(1),
    topic: AU, envelope: env, status: 'unsent', attempt_count: I(0),
    created_at: at(40) }, extra || {});
}
function rekey(doc, aggType, aggId) {
  doc.aggregate_type = aggType; doc.aggregate_id = aggId;
  doc.envelope.aggregate_type = aggType; doc.envelope.aggregate_id = aggId;
  return doc;
}
function retype(doc, type) { doc.event_type = type; doc.envelope.event_type = type; return doc; }
accept('R1 the outbox admits AuditRecorded on the audit topic', APP,
       { insert: 'outbox', documents: [auditRow()] }, 1);
refuseInsert('R2 a listing event on the audit topic is refused', APP, 'outbox',
  outbox('ListingUpdated', 'listing', LS._id, 11, { topic: AU }), 'outbox_topic_is_own');
var r3 = auditRow({ topic: 'kalakar.demand.catalogue.v1' });
refuseInsert('R3 AuditRecorded on the catalogue topic is refused', APP, 'outbox', r3,
  'outbox_event_vocabulary');
var r4 = auditRow();
rekey(r4, 'audit_record', 'audit_8' + r4.aggregate_id.slice(7));
refuseInsert('R4 an audit key that decodes to no UUID is refused', APP, 'outbox', r4,
  'outbox_topic_is_own');
var r5 = retype(outbox('ListingUpdated', 'listing', LS._id, 12, { topic: AU }),
                'AuditRecorded');
refuseInsert('R5 AuditRecorded must be about an audit record', APP, 'outbox', r5,
  'outbox_topic_is_own');
var r6 = outbox('ListingUpdated', 'listing', LS._id, 13);
rekey(r6, 'listing', 'listing_8' + r6.aggregate_id.slice(9));
refuseInsert('R6 a listing key that decodes to no UUID is refused', APP, 'outbox', r6,
  'outbox_aggregate_prefix');
var r7 = rekey(outbox('ListingUpdated', 'listing', LS._id, 14), 'audit_record',
               display('audit_', uuid7()));
refuseInsert('R7 the aggregate vocabulary declines only AuditRecorded', APP, 'outbox', r7,
  'outbox_aggregate_vocabulary');

// =================================================================================
// SECTION Z · the audit itself, shown wrong expectations (DM-16's Z-series)
// =================================================================================
function verdict(fn) {   // run one assertion, read its verdict, and remove it
  var n = RESULTS.length; fn(); var r = RESULTS.splice(n, 1)[0]; return r.ok;
}
var z2 = retype(outbox('ListingUpdated', 'listing', LS._id, 15, { topic: AU }),
                'AuditRecorded');
z2.aggregate_id = display('audit_', uuid7()); z2.envelope.aggregate_id = z2.aggregate_id;
record('Z1 a refusal claimed for the wrong clause is a failure', !verdict(function () {
  refuseInsert('z', APP, 'outbox', outbox('ListingUpdated', 'listing', LS._id, 16,
    { topic: AU }), 'outbox_event_vocabulary'); }));
record('Z2 a refusal with two causes is a failure', !verdict(function () {
  refuseInsert('z', APP, 'outbox', z2, 'outbox_topic_is_own'); }));
record('Z3 a refusal claimed for an accepted document is a failure', !verdict(function () {
  refuseInsert('z', APP, 'outbox', auditRow(), 'outbox_topic_is_own'); }));
record('Z4 the same refusal, rightly claimed, passes', verdict(function () {
  refuseInsert('z', APP, 'outbox', outbox('ListingUpdated', 'listing', LS._id, 17,
    { topic: AU }), 'outbox_topic_is_own'); }));

// =================================================================================
// report
// =================================================================================
var failed = RESULTS.filter(function (r) { return !r.ok; });
RESULTS.forEach(function (r) {
  print((r.ok ? 'ok   ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
});
print('');
print('KLK DM-10 behavioural tests: ' + (RESULTS.length - failed.length) + ' of ' +
      RESULTS.length + ' passed');
if (failed.length) { quit(1); }
