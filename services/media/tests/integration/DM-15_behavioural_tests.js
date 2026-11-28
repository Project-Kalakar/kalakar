// DM-15 behavioural tests. Run as the administrator against a server on which
// DM-15_schema.js has just been run from empty; the suite is not idempotent.
//   mongo --port 27018 -u root -p … --authenticationDatabase admin DM-15_behavioural_tests.js
// Every refusal is audited: the refused document (or the post-image of a refused
// update) is copied into an unvalidated scratch collection, every named clause of
// the live validator is evaluated alone, and the test passes only if exactly the
// clause it names fails. Unique-index refusals must name their index; grant
// refusals must be code 13. The audit is the pass criterion, not a second step.
// Revision 1.1: revision 1.0's assertions with one departure (X11's real topics
// gain the support topic, blueprint 1.1 §09); section R proves the errata, X33
// the help-article source, and section Z shows the harness wrong expectations.
if (typeof APP_PW === 'undefined') { var APP_PW = 'app-local'; }
if (typeof MIGRATOR_PW === 'undefined') { var MIGRATOR_PW = 'migrator-local'; }
var HOST = db.getMongo().host;
var R = db.getSiblingDB('kalakar_media');                 // administrator: reads only
var AUD = db.getSiblingDB('kalakar_media_audit');         // unvalidated scratch
function login(user, pw) {
  var c = new Mongo(HOST);
  if (!c.getDB('admin').auth(user, pw)) { throw new Error('auth ' + user); }
  return c.getDB('kalakar_media');
}
var A = login('kalakar_media_app', APP_PW);
var M = login('kalakar_media_migrator', MIGRATOR_PW);
var PASS = 0, FAIL = 0, SERIES = {};
function report(id, ok, msg) {
  var s = id.match(/^[A-Z]+/)[0];
  SERIES[s] = (SERIES[s] || 0) + 1;
  if (ok) { PASS++; } else { FAIL++; print('FAIL ' + id + ' — ' + msg); }
}

// ── Fixtures: deterministic, type-preserving ──────────────────────────────────
function I(n) { return NumberInt(n); }
function u(n) {   // a valid UUIDv7 string, never read from the clock (DM-14's lesson)
  return '0190a000-0000-7000-8000-' + ('000000000000' + n.toString(16)).slice(-12);
}
function P(n) { return 'user_' + ('00000000000000000000000000' + n).slice(-26); }
var BASE = new Date('2026-10-01T04:30:00Z').getTime();
function T(min) { return new Date(BASE + min * 60000); }
var HEX = 'ab'; while (HEX.length < 64) { HEX += HEX; } HEX = HEX.slice(0, 64);
// DM-10's defect: a JSON round-trip turns NumberInt(1) into the double 1, and every
// refusal built from the copy is then answered by the shape. Copy by type.
function clone(o) {
  if (o === null || typeof o !== 'object') { return o; }
  if (o instanceof Date) { return new Date(o.getTime()); }
  if (o instanceof NumberInt) { return NumberInt(o.valueOf()); }
  if (o instanceof NumberLong) { return NumberLong(o.toString()); }
  if (Array.isArray(o)) { return o.map(clone); }
  var r = {};
  Object.keys(o).forEach(function (k) { r[k] = clone(o[k]); });
  return r;
}
var UNSET = { unset: true };
function W(base, changes) {          // with: dotted paths set or removed
  var d = clone(base);
  Object.keys(changes).forEach(function (path) {
    var parts = path.split('.'), o = d;
    for (var i = 0; i < parts.length - 1; i++) { o = o[parts[i]]; }
    var last = parts[parts.length - 1];
    if (changes[path] === UNSET) { delete o[last]; } else { o[last] = clone(changes[path]); }
  });
  return d;
}
// Crockford base32 of a UUID, as a display ID is derived (DM-00 §06).
function crock(uuid) {
  var hex = uuid.replace(/-/g, ''), bits = '00';
  for (var i = 0; i < hex.length; i++) {
    bits += ('0000' + parseInt(hex.charAt(i), 16).toString(2)).slice(-4);
  }
  var A32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', out = '';
  for (var j = 0; j < 130; j += 5) { out += A32.charAt(parseInt(bits.substr(j, 5), 2)); }
  return out;
}

// ── The harness ───────────────────────────────────────────────────────────────
function attempt(fn) {
  try {
    var r = fn();
    if (r && typeof r.hasWriteError === 'function' && r.hasWriteError()) {
      var e = r.getWriteError(); return { code: e.code, msg: e.errmsg };
    }
    if (r && typeof WriteCommandError !== 'undefined' && r instanceof WriteCommandError) {
      return { code: r.code, msg: r.errmsg };
    }
    if (r && r.ok === 0) { return { code: r.code, msg: r.errmsg }; }
    return { code: 0, result: r };
  } catch (e) { return { code: e.code || -1, msg: String(e) }; }
}
function clausesOf(coll) {
  return R.getCollectionInfos({ name: coll })[0].options.validator.$and;
}
function failingClauses(coll, doc) {
  AUD.scratch.drop(); AUD.scratch.insert(doc);
  return clausesOf(coll).filter(function (c) {
    return AUD.scratch.find(c).count() === 0;
  }).map(function (c) { return c.$comment; });
}
function verdict(id, coll, res, doc, clause) {
  if (res.code !== 121) {
    return report(id, false, 'expected validation failure, got ' + tojson(res));
  }
  var f = failingClauses(coll, doc);
  report(id, f.length === 1 && f[0] === clause,
         'expected only ' + clause + ', audit found ' + tojson(f));
}
function no(id, coll, doc, clause) {
  verdict(id, coll, attempt(function () { return A[coll].insert(doc); }), doc, clause);
}
function noUpd(id, coll, docId, update, clause) {
  var before = R[coll].findOne({ _id: docId });
  var res = attempt(function () { return A[coll].update({ _id: docId }, update); });
  AUD.post.drop(); AUD.post.insert(before); AUD.post.update({ _id: docId }, update);
  verdict(id, coll, res, AUD.post.findOne({ _id: docId }), clause);
}
function ok(id, fn, expectMatched) {
  var res = attempt(fn);
  var good = res.code === 0;
  if (good && expectMatched !== undefined && res.result && res.result.nMatched !== undefined) {
    good = res.result.nMatched === expectMatched;
  }
  report(id, good, 'expected success, got ' + tojson(res));
  return res.result;
}
function dup(id, fn, index) {
  var res = attempt(fn);
  report(id, res.code === 11000 && String(res.msg).indexOf(index) >= 0,
         'expected duplicate on ' + index + ', got ' + tojson(res));
}
function denied(id, fn) {
  var res = attempt(fn);
  report(id, res.code === 13, 'expected code 13, got ' + tojson(res));
}
function check(id, cond, msg) { report(id, !!cond, msg || 'condition false'); }

// ── Fixture values. Illustrative numbers for the suite, never policy: no source
// gives a threshold, a lifetime or a size, and none ships (DM-15 §04). ─────────
var GT = {   // gate → [direction, threshold, detector, reason]; background unset
  resolution:  ['min', 1600, 'det-res-1', 'MEDIA.RESOLUTION_BELOW_FLOOR'],
  blur:        ['min', 4000, 'det-blur-1', 'MEDIA.BLURRED'],
  colour_cast: ['max', 1500, 'det-cast-1', 'MEDIA.COLOUR_CAST'],
  aspect:      ['max', 300, 'det-aspect-1', 'MEDIA.ASPECT_RATIO_OUT_OF_RANGE']
};
var RV1 = { _id: u(1), rule_set: 'media.intake', version: I(1), effective_from: T(0),
  upload: { session_lifetime_seconds: I(900), max_image_bytes: I(25000000),
            max_document_bytes: I(10000000) },
  gates: { resolution: { threshold: I(1600), detector_version: 'det-res-1' },
           blur: { threshold: I(4000), detector_version: 'det-blur-1' },
           colour_cast: { threshold: I(1500), detector_version: 'det-cast-1' },
           aspect: { threshold: I(300), detector_version: 'det-aspect-1',
             allowed_ratios: [{ w: I(1), h: I(1) }, { w: I(3), h: I(2) },
                              { w: I(4), h: I(5) }] } },
  variant_profiles: [{ profile: 'tiny', long_edge_px: I(160) },
                     { profile: 'thumb', long_edge_px: I(400) },
                     { profile: 'card', long_edge_px: I(1200) }],
  requested_by: P(10), approved_by: P(11), approved_at: T(0), is_synthetic: false };
var USG = {   // usage → subject, gates (public) or null (internal)
  piece_primary: ['piece', ['resolution', 'blur', 'background', 'colour_cast', 'aspect']],
  work_in_progress: ['piece', ['resolution', 'blur']],
  banner: ['banner', ['resolution', 'blur', 'aspect']],
  artisan_portrait: ['artisan', ['resolution', 'blur']],
  condition_note: ['piece', null], qc_finding: ['piece', null],
  delivery_receipt: ['corporate_order', null], impact_report: ['corporate_order', null],
  corporate_logo: ['hamper_definition', null], applicant_work: ['applicant', null]
};
function kindOf(usage) { return usage === 'impact_report' ? 'document' : 'image'; }
function personOf(usage, opts) { return usage === 'artisan_portrait' || !!opts.person; }

function session(n, usage, state, opts) {
  opts = opts || {};
  var kind = opts.kind || kindOf(usage);
  var s = { _id: u(2000 + n), asset_id: u(1000 + n), usage: usage, media_kind: kind,
    subject_kind: USG[usage][0], subject_id: u(3000 + n),
    depicts_person: personOf(usage, opts), uploaded_by: P(1),
    declared_content_type: kind === 'image' ? 'image/jpeg' : 'application/pdf',
    declared_bytes: I(2400000), rule_version: I(1),
    max_bytes: kind === 'image' ? I(25000000) : I(10000000),
    lifetime_seconds: I(900), state: 'open', opened_at: T(10), expires_at: T(25),
    version: I(1), is_synthetic: false };
  if (s.depicts_person) { s.likeness_principal_id = u(4000 + n); }
  if (state === 'received') { s.state = 'received'; s.received_at = T(11); s.version = I(2); }
  if (state === 'expired') {
    s.state = 'expired'; s.expired_at = T(26); s.reason_code = 'MEDIA.SESSION_EXPIRED';
    s.version = I(2);
  }
  return s;
}
function gates(usage, failing) {
  return USG[usage][1].map(function (g) {
    if (!GT[g]) { return { gate: g, outcome: 'not_configured',
                           detector_version: 'det-' + g + '-1' }; }
    var fail = failing && failing.indexOf(g) >= 0, t = GT[g];
    var pass = t[0] === 'min' ? t[1] + 100 : t[1] - 100;
    var bad = t[0] === 'min' ? t[1] - 100 : t[1] + 100;
    var r = { gate: g, outcome: fail ? 'failed' : 'passed', measured: I(fail ? bad : pass),
              threshold: I(t[1]), detector_version: t[2] };
    if (fail) { r.reason_code = t[3]; }
    return r;
  });
}
var DIMS = { tiny: [160, 107], thumb: [400, 267], card: [1200, 800] };
function variants(id, usage) {
  var v = [];
  ['tiny', 'thumb', 'card'].forEach(function (p) {
    ['avif', 'webp', 'jpeg'].forEach(function (f) {
      v.push({ profile: p, format: f, key: 'variant/' + id + '/' + p + '.' + f,
               width_px: I(DIMS[p][0]), height_px: I(DIMS[p][1]), bytes: I(40000),
               is_watermarked: usage === 'work_in_progress' });
    });
  });
  return v;
}
// One consistent document per (n, usage, state). Every refusal changes one field
// of a document this builder produced and the B-style acceptances proved valid.
function asset(n, usage, state, opts) {
  opts = opts || {};
  var id = u(1000 + n), kind = opts.kind || kindOf(usage);
  var d = { _id: id, upload_session_id: u(2000 + n), usage: usage, media_kind: kind,
    subject_kind: USG[usage][0], subject_id: u(3000 + n),
    depicts_person: personOf(usage, opts), uploaded_by: P(1), rule_version: I(1),
    state: 'received', received_at: T(11), version: I(1), is_synthetic: false,
    created_at: T(11), updated_at: T(11) };
  if (d.depicts_person) { d.likeness_principal_id = u(4000 + n); }
  if (state === 'received') { return d; }
  d.quarantine_purged_at = T(12);
  if (state === 'rejected_intake') {
    d.state = 'rejected'; d.version = I(2); d.updated_at = T(12);
    d.rejection = { stage: 'intake', reason_codes: ['MEDIA.CORRUPT_FILE'],
                    decided_by: 'system:media.intake_pipeline', decided_at: T(12) };
    return d;
  }
  d.master = { key: 'master/' + id, sha256: HEX, bytes: I(2400000),
               content_type: kind === 'image' ? 'image/jpeg' : 'application/pdf' };
  if (kind === 'image') { d.master.width_px = I(3000); d.master.height_px = I(2000); }
  d.sanitisation = { stripper_version: 'strip-1', arrived_with_location: true,
                     verified_at: T(12) };
  d.state = 'sanitised'; d.version = I(2); d.updated_at = T(12);
  if (state === 'sanitised') { return d; }
  if (state === 'rejected_gate') {
    d.gate_results = gates(usage, ['blur']);
    d.state = 'rejected'; d.version = I(3); d.updated_at = T(13);
    d.rejection = { stage: 'gate', reason_codes: ['MEDIA.BLURRED'],
                    decided_by: 'system:media.quality_gate', decided_at: T(13) };
    return d;
  }
  if (USG[usage][1]) { d.gate_results = gates(usage); }
  if (kind === 'image') { d.variants = variants(id, usage); }
  d.version = I(3); d.updated_at = T(13);
  if (!USG[usage][1]) { d.state = 'filed'; return d; }
  d.state = 'awaiting_review';
  if (state === 'awaiting_review') { return d; }
  if (state === 'rejected_review') {
    d.state = 'rejected'; d.version = I(4); d.updated_at = T(20);
    d.rejection = { stage: 'review', reason_codes: ['MEDIA.WRONG_SUBJECT'],
                    decided_by: P(2), decided_at: T(20) };
    return d;
  }
  d.state = 'approved'; d.version = I(4); d.updated_at = T(20);
  d.review = { decided_by: P(2), decided_at: T(20) };
  d.cdn_prefix = 'pub/' + id + '/'; d.published_at = T(20);
  if (d.depicts_person) {
    d.likeness_consent = { vault_consent_seq: I(3), notice_version: I(1),
                           checked_at: T(20) };
  }
  if (state === 'approved') { return d; }
  delete d.cdn_prefix;
  d.state = 'withdrawn'; d.version = I(5); d.updated_at = T(30);
  d.withdrawal = { reason_code: opts.withdraw || 'MEDIA.REPLACED',
                   withdrawn_by: opts.withdrawn_by || P(2), withdrawn_at: T(30),
                   cdn_invalidation_id: 'I2NJAJXLZC3KB7' };
  if (state === 'withdrawn') { return d; }
  ['master', 'sanitisation', 'variants', 'likeness_principal_id',
   'likeness_consent'].forEach(function (f) { delete d[f]; });
  delete d.withdrawal;
  d.state = 'erased'; d.version = I(6); d.updated_at = T(40);
  d.erasure = { reason_code: 'MEDIA.PRINCIPAL_ERASED', purge_record_id: u(5000 + n),
                trigger_event_id: u(6000 + n), erased_at: T(40) };
  return d;   // state === 'erased'
}
function purge(n) {
  var id = u(1000 + n), objs = [];
  ['master/' + id, 'variant/' + id + '/tiny.jpeg', 'pub/' + id + '/tiny.jpeg']
    .forEach(function (k, i) {
      ['ap-south-1', 'ap-south-2'].forEach(function (r) {
        objs.push({ region: r, key: k, version_id: 'v' + i + '.' + r });
      });
    });
  return { _id: u(5000 + n), asset_id: id, trigger_event_id: u(6000 + n),
    reason_code: 'MEDIA.PRINCIPAL_ERASED', objects: objs,
    cdn_invalidation_id: 'I3XQ0PZ4B1R2M9', executed_by: 'system:media.erasure_executor',
    executed_at: T(40) };
}
function envelope(n, type, version, payload) {
  var id = u(7000 + n), agg = 'asset_' + crock(u(1000 + n));
  var p = clone(payload || {}); p.aggregate_version = I(version);
  return { _id: id, aggregate_type: 'asset', aggregate_id: agg,
    aggregate_version: I(version), event_type: type, event_version: I(1),
    topic: 'kalakar.platform.media.v1', status: 'unsent', attempt_count: I(0),
    created_at: T(20),
    envelope: { event_id: id, event_type: type, event_version: I(1),
      aggregate_type: 'asset', aggregate_id: agg, occurred_at: T(20),
      recorded_at: T(20), client_occurred_at: null, observation_confidence: 'confirmed',
      correlation_id: u(8000 + n), causation_id: null, actor: P(2),
      on_behalf_of: null, is_synthetic: false, schema_version: I(1), payload: p } };
}
// Lands an asset the way the pipeline does: session opened, upload received, asset
// born received. Returns nothing; the caller walks it onward by conditional update.
function land(n, usage, opts) {
  A.upload_session.insert(session(n, usage, 'open', opts));
  A.upload_session.update({ _id: u(2000 + n), state: 'open', version: I(1) },
                          session(n, usage, 'received', opts));
  return A.asset.insert(asset(n, usage, 'received', opts));
}
// Edge: a replacement filtered on from-state and the version the writer read.
function step(n, usage, from, fromVersion, to, opts) {
  return A.asset.update({ _id: u(1000 + n), state: from, version: I(fromVersion) },
                        asset(n, usage, to, opts));
}

// ── V · intake_rule_version: approved once, by two people, never edited ───────
ok('V01 a version approved by a second person is accepted',
   function () { return A.intake_rule_version.insert(RV1); });
var RV2 = W(RV1, { _id: u(2), version: I(2), effective_from: T(600),
                   approved_at: T(600), 'gates.blur.threshold': I(4200) });
dup('V02 a version number is issued once',
    function () { return A.intake_rule_version.insert(W(RV2, { version: I(1) })); },
    'intake_rule_version_one_per_number');
dup('V03 two versions cannot take effect at one instant',
    function () { return A.intake_rule_version.insert(W(RV2, { effective_from: T(0),
                                                             approved_at: T(0) })); },
    'intake_rule_version_by_instant');
var RVX = W(RV2, { _id: u(3), version: I(9), effective_from: T(900), approved_at: T(900) });
no('V04 the requester cannot approve their own thresholds', 'intake_rule_version',
   W(RVX, { approved_by: P(10) }), 'intake_rule_version_approver_differs');
no('V05 a version takes effect when approved, never later', 'intake_rule_version',
   W(RVX, { effective_from: T(1000) }), 'intake_rule_version_effective_at_approval');
no('V06 another service\'s rule set is refused', 'intake_rule_version',
   W(RVX, { rule_set: 'qc.checklist.kangra' }), 'intake_rule_version_rule_set_is_own');
no('V07 a version with no tiny profile is refused', 'intake_rule_version',
   W(RVX, { variant_profiles: [{ profile: 'thumb', long_edge_px: I(400) }] }),
   'intake_rule_version_has_tiny');
no('V08 the tiny variant must be the smallest', 'intake_rule_version',
   W(RVX, { 'variant_profiles.0.long_edge_px': I(800) }),
   'intake_rule_version_tiny_is_smallest');
no('V09 a profile is named once', 'intake_rule_version',
   W(RVX, { variant_profiles: [{ profile: 'tiny', long_edge_px: I(160) },
     { profile: 'card', long_edge_px: I(1200) }, { profile: 'card', long_edge_px: I(900) }] }),
   'intake_rule_version_profiles_distinct');
no('V10 a basis-point threshold above 10,000 is refused', 'intake_rule_version',
   W(RVX, { 'gates.blur.threshold': I(12000) }), 'intake_rule_version_bp_range');
no('V11 a resolution floor of zero is refused', 'intake_rule_version',
   W(RVX, { 'gates.resolution.threshold': I(0) }),
   'intake_rule_version_resolution_positive');
no('V12 a profile outside the vocabulary is refused', 'intake_rule_version',
   W(RVX, { 'variant_profiles.2.profile': 'huge' }),
   'intake_rule_version_profile_vocabulary');
no('V13 an undeclared gate cannot be configured', 'intake_rule_version',
   W(RVX, { 'gates.sharpness': { threshold: I(1), detector_version: 'x' } }),
   'intake_rule_version_shape');
no('V14 a system principal cannot request a version', 'intake_rule_version',
   W(RVX, { requested_by: 'system:media.quality_gate' }),
   'intake_rule_version_actor_format');
no('V15 a zero upload lifetime is refused', 'intake_rule_version',
   W(RVX, { 'upload.session_lifetime_seconds': I(0) }),
   'intake_rule_version_upload_positive');
no('V16 an aspect ratio of 0:1 is refused', 'intake_rule_version',
   W(RVX, { 'gates.aspect.allowed_ratios.0.w': I(0) }),
   'intake_rule_version_ratio_positive');
ok('V17 a version may configure no gate at all (each then routes to review)',
   function () { return A.intake_rule_version.insert(W(RV2, { gates: {} })); });
denied('V18 the application cannot edit an approved version',
   function () { return A.intake_rule_version.update({ _id: u(1) },
     { $set: { 'gates.blur.threshold': I(1) } }); });
denied('V19 the migrator cannot edit an approved version either',
   function () { return M.intake_rule_version.update({ _id: u(1) },
     { $set: { 'gates.blur.threshold': I(1) } }); });
denied('V20 no credential in the database can remove a version',
   function () { return M.intake_rule_version.remove({ _id: u(1) }); });
function versionAt(t) {
  return A.intake_rule_version.find({ rule_set: 'media.intake',
    effective_from: { $lte: t } }).sort({ effective_from: -1 }).limit(1).toArray()[0];
}
check('V21 read by instant: version 1 before version 2 took effect, 2 after',
      versionAt(T(300)).version == 1 && versionAt(T(700)).version == 2 &&
      versionAt(new Date(BASE - 60000)) === undefined,
      'read-by-instant returned the wrong version');

// ── U · upload_session: what was presigned is what may arrive ─────────────────
ok('U01 an open session for a piece photograph is accepted',
   function () { return A.upload_session.insert(session(1, 'piece_primary', 'open')); });
var SX = session(90, 'piece_primary', 'open');
no('U02 a declared size above the pinned maximum is refused', 'upload_session',
   W(SX, { declared_bytes: I(30000000) }), 'upload_session_within_pinned_max');
no('U03 the expiry must be the pinned lifetime after opening', 'upload_session',
   W(SX, { expires_at: T(40) }), 'upload_session_expiry_is_pinned_lifetime');
no('U04 a PDF declared for an image is refused', 'upload_session',
   W(SX, { declared_content_type: 'application/pdf' }),
   'upload_session_content_type_fits_kind');
no('U05 an impact report cannot be an image', 'upload_session',
   W(session(91, 'impact_report', 'open'), { media_kind: 'image',
     declared_content_type: 'image/jpeg', max_bytes: I(25000000) }),
   'upload_session_usage_kind');
no('U06 a banner\'s subject is a banner, not a piece', 'upload_session',
   W(session(92, 'banner', 'open'), { subject_kind: 'piece' }),
   'upload_session_usage_subject');
no('U07 a portrait always depicts a person', 'upload_session',
   W(session(93, 'artisan_portrait', 'open'), { depicts_person: false,
     likeness_principal_id: UNSET }), 'upload_session_portrait_depicts_person');
no('U08 a picture of a person names whose likeness it is', 'upload_session',
   W(SX, { depicts_person: true }), 'upload_session_person_names_principal');
no('U09 a picture of no one names no one', 'upload_session',
   W(SX, { likeness_principal_id: u(4999) }), 'upload_session_no_person_no_principal');
no('U10 a received session records when', 'upload_session',
   W(SX, { state: 'received' }), 'upload_session_received_recorded');
no('U11 an expired session carries its reason', 'upload_session',
   W(SX, { state: 'expired', expired_at: T(26) }), 'upload_session_expired_recorded');
no('U12 an open session has received nothing', 'upload_session',
   W(SX, { received_at: T(11) }), 'upload_session_open_is_bare');
no('U13 an upload after the URL expired is refused', 'upload_session',
   W(SX, { state: 'received', received_at: T(26) }), 'upload_session_received_in_time');
no('U14 an expired session never received anything', 'upload_session',
   W(session(94, 'piece_primary', 'expired'), { received_at: T(11) }),
   'upload_session_expired_never_received');
no('U15 a session cannot expire before its expiry', 'upload_session',
   W(session(95, 'piece_primary', 'expired'), { expired_at: T(20) }),
   'upload_session_expired_after_expiry');
no('U16 a state outside the vocabulary is refused', 'upload_session',
   W(SX, { state: 'pending' }), 'upload_session_state_vocabulary');
no('U17 the uploader is a principal', 'upload_session',
   W(SX, { uploaded_by: 'ramesh' }), 'upload_session_actor_format');
no('U18 a received session is not also expired', 'upload_session',
   W(session(96, 'piece_primary', 'received'), { reason_code: 'MEDIA.SESSION_EXPIRED' }),
   'upload_session_received_not_expired');
dup('U19 an asset ID is presigned once',
    function () { return A.upload_session.insert(W(session(97, 'piece_primary', 'open'),
                                                   { asset_id: u(1001) })); },
    'upload_session_one_per_asset');
ok('U20 a stale writer matches nothing and changes nothing', function () {
  return A.upload_session.update({ _id: u(2001), state: 'open', version: I(7) },
                                 session(1, 'piece_primary', 'received')); }, 0);
ok('U21 open → received, filtered on state and version', function () {
  return A.upload_session.update({ _id: u(2001), state: 'open', version: I(1) },
                                 session(1, 'piece_primary', 'received')); }, 1);
ok('U22 the sweeper expires an unused session', function () {
  A.upload_session.insert(session(98, 'banner', 'open'));
  return A.upload_session.update({ _id: u(2098), state: 'open', version: I(1) },
                                 session(98, 'banner', 'expired')); }, 1);

// ── H · hygiene: every remaining clause, refused once, by itself ──────────────
function noAs(id, conn, coll, doc, clause) {
  verdict(id, coll, attempt(function () { return conn[coll].insert(doc); }), doc, clause);
}
no('H01 an unknown medium is refused by the vocabulary, not by the usage', 'asset',
   W(asset(500, 'piece_primary', 'received'), { media_kind: 'video' }),
   'asset_kind_vocabulary');
no('H02 a session for an unknown usage is refused', 'upload_session',
   W(SX, { usage: 'gallery' }), 'upload_session_usage_vocabulary');
no('H03 a session for an unknown medium is refused', 'upload_session',
   W(SX, { media_kind: 'video' }), 'upload_session_kind_vocabulary');
no('H04 a session is closed: no file name is kept', 'upload_session',
   W(SX, { file_name: 'IMG_2231.HEIC' }), 'upload_session_shape');
no('H05 a session\'s subject is a UUID', 'upload_session',
   W(SX, { subject_id: 'piece_01J' }), 'upload_session_id_format');
no('H06 a session pins a real rule version', 'upload_session',
   W(SX, { rule_version: I(0) }), 'upload_session_sizes_positive');
no('H07 a session\'s version starts at one', 'upload_session',
   W(SX, { version: I(0) }), 'upload_session_version_positive');
no('H08 a rule version\'s ID is a UUIDv7', 'intake_rule_version',
   W(RVX, { _id: 'media-intake-9' }), 'intake_rule_version_id_format');
no('H09 rule versions are numbered from one', 'intake_rule_version',
   W(RVX, { version: I(0) }), 'intake_rule_version_number_positive');
no('H10 a profile has a size', 'intake_rule_version',
   W(RVX, { 'variant_profiles.0.long_edge_px': I(0) }), 'intake_rule_version_edge_positive');
no('H30 an unknown subject is refused by the vocabulary, not by the usage',
   'upload_session', W(SX, { subject_kind: 'listing' }), 'upload_session_subject_vocabulary');
no('H31 and on the asset', 'asset',
   W(asset(500, 'piece_primary', 'received'), { subject_kind: 'listing' }),
   'asset_subject_vocabulary');

// ── K · the asset machine, walked by conditional updates ──────────────────────
// Piece photograph 1: received → sanitised → awaiting_review → approved.
ok('K01 an upload is born received, and nothing else', function () {
  return A.asset.insert(asset(1, 'piece_primary', 'received')); });
ok('K02 received → sanitised: master, sanitisation and the raw purge together',
   function () { return step(1, 'piece_primary', 'received', 1, 'sanitised'); }, 1);
ok('K03 sanitised → awaiting_review with gate results and variants',
   function () { return step(1, 'piece_primary', 'sanitised', 2, 'awaiting_review'); }, 1);
ok('K04 a second writer holding version 2 matches nothing',
   function () { return step(1, 'piece_primary', 'sanitised', 2, 'approved'); }, 0);
ok('K05 awaiting_review → approved by a second person, published',
   function () { return step(1, 'piece_primary', 'awaiting_review', 3, 'approved'); }, 1);
check('K06 the review queue no longer holds it, and holds what is waiting',
  A.asset.find({ state: 'awaiting_review' }).hint('asset_review_queue').count() === 0,
  'approved asset still in the review queue');
// Work in progress 2, watermarked; withdrawn later as replaced.
land(2, 'work_in_progress');
step(2, 'work_in_progress', 'received', 1, 'sanitised');
step(2, 'work_in_progress', 'sanitised', 2, 'awaiting_review');
ok('K07 a watermarked work-in-progress image is approved',
   function () { return step(2, 'work_in_progress', 'awaiting_review', 3, 'approved'); }, 1);
ok('K08 approved → withdrawn: the CDN prefix goes, the binary stays',
   function () { return step(2, 'work_in_progress', 'approved', 4, 'withdrawn'); }, 1);
// Evidence 3 and 4: filed, never reviewed, never published.
land(3, 'condition_note');
step(3, 'condition_note', 'received', 1, 'sanitised');
ok('K09 a damage photograph is filed straight from sanitised',
   function () { return step(3, 'condition_note', 'sanitised', 2, 'filed'); }, 1);
land(4, 'impact_report');
step(4, 'impact_report', 'received', 1, 'sanitised');
ok('K10 a rendered impact report is filed with no variants',
   function () { return step(4, 'impact_report', 'sanitised', 2, 'filed'); }, 1);
// 5: rejected at the gate; 6: rejected at intake; 7: rejected at review.
land(5, 'piece_primary');
step(5, 'piece_primary', 'received', 1, 'sanitised');
ok('K11 a blurred photograph is rejected with MEDIA.BLURRED, by the gate',
   function () { return step(5, 'piece_primary', 'sanitised', 2, 'rejected_gate'); }, 1);
land(6, 'banner');
ok('K12 a corrupt file is rejected at intake and never gets a master',
   function () { return step(6, 'banner', 'received', 1, 'rejected_intake'); }, 1);
land(7, 'banner');
step(7, 'banner', 'received', 1, 'sanitised');
step(7, 'banner', 'sanitised', 2, 'awaiting_review');
ok('K13 a reviewer rejects with a specific reason',
   function () { return step(7, 'banner', 'awaiting_review', 3, 'rejected_review'); }, 1);
ok('K14 a delivery receipt may be a scanned document',
   function () { land(8, 'delivery_receipt', { kind: 'document' });
     return step(8, 'delivery_receipt', 'received', 1, 'sanitised',
                 { kind: 'document' }); }, 1);
land(9, 'piece_primary');
step(9, 'piece_primary', 'received', 1, 'sanitised');
ok('K16 a photograph waits in the review queue, found by its index',
   function () { step(9, 'piece_primary', 'sanitised', 2, 'awaiting_review');
     return { nMatched: A.asset.find({ state: 'awaiting_review' })
                          .hint('asset_review_queue').count() }; }, 1);
ok('K15 a pipeline write that names the wrong from-state matches nothing',
   function () { return step(6, 'banner', 'sanitised', 2, 'awaiting_review'); }, 0);

// ── N · refusals, each audited to exactly one clause ──────────────────────────
var RX = asset(500, 'piece_primary', 'received');
var SA = asset(500, 'piece_primary', 'sanitised');
var AW = asset(500, 'piece_primary', 'awaiting_review');
var AP = asset(500, 'piece_primary', 'approved');
var WD = asset(500, 'piece_primary', 'withdrawn');
var RG = asset(500, 'piece_primary', 'rejected_gate');
var RR = asset(500, 'banner', 'rejected_review');
var FI = asset(500, 'condition_note', 'filed');
var DOC = asset(500, 'impact_report', 'filed');
var WIP = asset(500, 'work_in_progress', 'awaiting_review');
var PT = asset(500, 'artisan_portrait', 'approved');
var ER = asset(500, 'artisan_portrait', 'erased');
// EXIF stripping as structure.
no('N01 a received upload has no purge record yet, because the raw is still there',
   'asset', W(RX, { quarantine_purged_at: T(12) }), 'asset_received_is_raw');
no('N02 a master never exists without sanitisation evidence', 'asset',
   W(SA, { sanitisation: UNSET }), 'asset_master_has_sanitisation');
no('N03 a sanitised asset has a master', 'asset',
   W(SA, { master: UNSET, sanitisation: UNSET }), 'asset_sanitised_onward_has_master');
no('N04 nothing leaves received without the raw upload\'s purge recorded', 'asset',
   W(SA, { quarantine_purged_at: UNSET }), 'asset_raw_purged_after_intake');
no('N05 the master cannot be the quarantined original', 'asset',
   W(SA, { 'master.key': 'quarantine/' + u(1500) }), 'asset_master_key_is_own');
no('N06 a master\'s hash is SHA-256 hex', 'asset',
   W(SA, { 'master.sha256': 'abc' }), 'asset_master_sha256');
no('N07 an image master is an image', 'asset',
   W(SA, { 'master.content_type': 'application/pdf' }), 'asset_master_type_fits_kind');
no('N08 an image master has dimensions', 'asset',
   W(SA, { 'master.width_px': UNSET }), 'asset_image_master_has_size');
no('N09 a document master has none', 'asset',
   W(DOC, { 'master.width_px': I(10) }), 'asset_document_master_has_no_size');
no('N10 a coordinate cannot be stored beside the stripped master', 'asset',
   W(SA, { 'sanitisation.gps_latitude': '32.55' }), 'asset_shape');
no('N11 a sanitised asset has not yet been judged', 'asset',
   W(SA, { gate_results: gates('piece_primary') }), 'asset_sanitised_has_no_verdict');
// Gates.
no('N12 internal evidence is never gated', 'asset',
   W(FI, { gate_results: gates('piece_primary') }), 'asset_gates_only_when_public');
no('N13 a piece photograph is judged by all five gates', 'asset',
   W(AW, { gate_results: gates('work_in_progress') }), 'asset_gate_set_is_usages');
no('N14 a gate the platform does not have is refused', 'asset',
   W(AW, { 'gate_results.0.gate': 'sharpness' }), 'asset_gate_vocabulary');
no('N15 a judged gate carries its measurement and threshold', 'asset',
   W(AW, { 'gate_results.0.measured': UNSET }), 'asset_gate_judged_has_numbers');
no('N16 an unconfigured gate carries no numbers', 'asset',
   W(AW, { 'gate_results.2.measured': I(5000) }), 'asset_gate_unjudged_is_bare');
no('N17 "passed" below a minimum is refused', 'asset',
   W(AW, { 'gate_results.1.measured': I(3000) }), 'asset_gate_verdict_agrees');
no('N18 "passed" above a maximum is refused — direction matters', 'asset',
   W(AW, { 'gate_results.3.measured': I(1600) }), 'asset_gate_verdict_agrees');
no('N19 a failure names its own gate\'s reason', 'asset',
   W(RG, { 'gate_results.1.reason_code': 'MEDIA.RESOLUTION_BELOW_FLOOR',
           'rejection.reason_codes': ['MEDIA.RESOLUTION_BELOW_FLOOR'] }),
   'asset_gate_failure_names_its_reason');
no('N20 a failure without a reason is "failed", which is unrepresentable', 'asset',
   W(RG, { 'gate_results.1.reason_code': UNSET }), 'asset_gate_failure_names_its_reason');
no('N21 a pass carries no reason', 'asset',
   W(AW, { 'gate_results.0.reason_code': 'MEDIA.BLURRED' }),
   'asset_gate_pass_has_no_reason');
no('N22 a public asset reaches review only through the gates', 'asset',
   W(AW, { gate_results: UNSET }), 'asset_review_follows_gates');
no('N23 a failed gate cannot sit in the review queue', 'asset',
   W(AW, { gate_results: gates('piece_primary', ['blur']) }),
   'asset_no_failed_gate_unless_rejected');
// Rejection.
no('N24 a gate rejection\'s reasons are exactly its failed gates', 'asset',
   W(RG, { 'rejection.reason_codes': ['MEDIA.BLURRED', 'MEDIA.COLOUR_CAST'] }),
   'asset_gate_rejection_agrees');
no('N25 an intake rejection cannot cite a gate', 'asset',
   W(asset(500, 'banner', 'rejected_intake'),
     { 'rejection.reason_codes': ['MEDIA.BLURRED'] }), 'asset_rejection_codes_fit_stage');
no('N26 "MEDIA.FAILED" is not a reason at review either', 'asset',
   W(RR, { 'rejection.reason_codes': ['MEDIA.FAILED'] }),
   'asset_rejection_codes_fit_stage');
no('N27 a stage outside the vocabulary is refused', 'asset',
   W(RR, { 'rejection.stage': 'quality' }), 'asset_rejection_stage_vocabulary');
no('N28 the gate is a system principal, not a person', 'asset',
   W(RG, { 'rejection.decided_by': P(2) }), 'asset_rejector_fits_stage');
no('N29 an uploader cannot reject their own photograph at review', 'asset',
   W(RR, { 'rejection.decided_by': P(1) }), 'asset_review_rejector_differs');
no('N30 a rejected asset carries its rejection', 'asset',
   W(RG, { rejection: UNSET }), 'asset_rejected_recorded');
no('N31 an approved asset carries no rejection', 'asset',
   W(AP, { rejection: RR.rejection }), 'asset_rejection_only_when_rejected');
no('N32 an intake rejection has no master', 'asset',
   W(asset(500, 'banner', 'rejected_intake'), { master: SA.master,
     sanitisation: SA.sanitisation }), 'asset_intake_rejection_has_no_master');
no('N33 a review rejection got as far as the gates', 'asset',
   W(RR, { gate_results: UNSET }), 'asset_later_rejection_has_master');
no('N34 a gate rejection never produced variants', 'asset',
   W(RG, { variants: variants(u(1500), 'piece_primary') }),
   'asset_gate_rejection_has_no_variants');
// Audience.
no('N35 internal evidence never waits for review', 'asset',
   W(FI, { state: 'awaiting_review' }), 'asset_internal_never_reviewed');
no('N36 a public photograph is never merely filed', 'asset',
   W(AW, { state: 'filed' }), 'asset_public_never_filed');
// Review and publication.
no('N37 an approved asset records its reviewer', 'asset',
   W(AP, { review: UNSET }), 'asset_approved_reviewed');
no('N38 a review decision exists only on approved assets', 'asset',
   W(AW, { review: AP.review }), 'asset_review_only_when_approved');
no('N39 the uploader cannot approve their own photograph', 'asset',
   W(AP, { 'review.decided_by': P(1) }), 'asset_reviewer_differs');
no('N40 a reviewer is a person', 'asset',
   W(AP, { 'review.decided_by': 'system:media.quality_gate' }),
   'asset_reviewer_is_person');
no('N41 an approved asset is published', 'asset',
   W(AP, { cdn_prefix: UNSET }), 'asset_approved_published');
no('N42 a withdrawn asset has no CDN prefix', 'asset',
   W(WD, { cdn_prefix: 'pub/' + u(1500) + '/' }), 'asset_cdn_only_when_approved');
no('N43 the CDN prefix is the asset\'s own', 'asset',
   W(AP, { cdn_prefix: 'pub/' + u(1001) + '/' }), 'asset_cdn_prefix_is_own');
no('N44 a withdrawn asset carries its withdrawal', 'asset',
   W(WD, { withdrawal: UNSET }), 'asset_withdrawn_recorded');
no('N45 an approved asset carries no withdrawal', 'asset',
   W(AP, { withdrawal: WD.withdrawal }), 'asset_withdrawal_only_when_withdrawn');
no('N46 a withdrawal names a withdrawal reason', 'asset',
   W(WD, { 'withdrawal.reason_code': 'MEDIA.CHANGED_MIND' }), 'asset_reason_vocabulary');
// Variants.
no('N47 an approved image has variants', 'asset',
   W(AP, { variants: UNSET }), 'asset_image_variants_when_usable');
no('N48 nothing is generated before the gates', 'asset',
   W(SA, { variants: variants(u(1500), 'piece_primary') }),
   'asset_no_variants_before_gates');
no('N49 a document has no variants', 'asset',
   W(DOC, { variants: variants(u(1500), 'impact_report') }),
   'asset_document_has_no_variants');
no('N50 a profile and format appear once', 'asset',
   W(AP, { variants: AP.variants.concat([AP.variants[8]]) }),
   'asset_variant_pairs_unique');
var AP_NOWEBP = clone(AP); AP_NOWEBP.variants.splice(7, 1);
no('N51 a profile missing its WebP is refused', 'asset', AP_NOWEBP,
   'asset_variants_complete');
no('N52 the deliberately tiny variant is always there', 'asset',
   W(AP, { variants: AP.variants.slice(3) }), 'asset_variants_include_tiny');
no('N53 a variant key cannot point at the quarantine', 'asset',
   W(AP, { 'variants.0.key': 'quarantine/' + u(1500) }), 'asset_variant_keys_are_own');
no('N54 a profile outside the vocabulary is refused', 'asset',
   (function () { var d = clone(AP); d.variants.forEach(function (v) {
     if (v.profile === 'card') { v.profile = 'huge';
       v.key = 'variant/' + u(1500) + '/huge.' + v.format; } }); return d; })(),
   'asset_variant_vocabulary');
no('N55 work in progress is watermarked, every variant', 'asset',
   W(WIP, { 'variants.4.is_watermarked': false }), 'asset_wip_is_watermarked');
no('N56 nothing else is', 'asset',
   W(AW, { 'variants.4.is_watermarked': true }), 'asset_only_wip_is_watermarked');
// People.
no('N57 a portrait always depicts a person', 'asset',
   W(asset(500, 'artisan_portrait', 'received'), { depicts_person: false,
     likeness_principal_id: UNSET }), 'asset_portrait_depicts_person');
no('N58 a picture of a person names whose likeness it is', 'asset',
   W(RX, { depicts_person: true }), 'asset_person_names_principal');
no('N59 a picture of no one names no one', 'asset',
   W(RX, { likeness_principal_id: u(4999) }), 'asset_no_person_no_likeness');
no('N60 a person is published only with their likeness consent pinned', 'asset',
   W(PT, { likeness_consent: UNSET }), 'asset_approved_person_consented');
no('N61 consent is pinned at the approval decision, not before', 'asset',
   W(asset(500, 'artisan_portrait', 'awaiting_review'),
     { likeness_consent: PT.likeness_consent }), 'asset_consent_only_at_approval');
// Erasure.
no('N62 an erased asset names no one', 'asset',
   W(ER, { likeness_principal_id: u(4500) }), 'asset_erased_is_bare');
no('N63 an erased asset cites its erasure', 'asset',
   W(ER, { erasure: UNSET }), 'asset_erased_recorded');
no('N64 only an erased asset carries an erasure', 'asset',
   W(AP, { erasure: ER.erasure }), 'asset_erasure_only_when_erased');
no('N65 erasure is for pictures of people', 'asset',
   W(asset(500, 'work_in_progress', 'erased', { person: true }),
     { depicts_person: false }), 'asset_erased_was_a_person');
// Hygiene.
no('N66 a usage outside the vocabulary is refused', 'asset',
   W(RX, { usage: 'gallery' }), 'asset_usage_vocabulary');
no('N67 a state outside the vocabulary is refused', 'asset',
   W(SA, { state: 'published' }), 'asset_state_vocabulary');
no('N68 a banner\'s subject is a banner', 'asset',
   W(asset(500, 'banner', 'received'), { subject_kind: 'piece' }), 'asset_usage_subject');
no('N69 an impact report is a document', 'asset',
   W(asset(500, 'impact_report', 'received'), { media_kind: 'image' }),
   'asset_usage_kind');
no('N70 a reviewer cannot decide before the upload arrived', 'asset',
   W(AP, { 'review.decided_at': T(5) }), 'asset_reviewed_after_receipt');
no('N71 versions start at one', 'asset', W(RX, { version: I(0) }),
   'asset_numbers_positive');
no('N72 created after updated is refused', 'asset',
   W(RX, { created_at: T(12) }), 'asset_time_order');
no('N73 a raw purge cannot precede the upload', 'asset',
   W(SA, { quarantine_purged_at: T(5) }), 'asset_purged_after_receipt');
no('N74 the subject is a UUID', 'asset', W(RX, { subject_id: 'piece_01J' }),
   'asset_id_format');
no('N75 the uploader is a principal', 'asset', W(RX, { uploaded_by: 'ramesh' }),
   'asset_actor_format');
no('N76 a version number is an int, never a double', 'asset',
   W(RX, { version: 1 }), 'asset_shape');
dup('N77 one asset per upload session',
    function () { return A.asset.insert(W(asset(500, 'piece_primary', 'received'),
                                          { upload_session_id: u(2001) })); },
    'asset_one_per_session');
noUpd('N78 an edit cannot approve without a review', 'asset', u(1009),
      { $set: { state: 'approved', cdn_prefix: 'pub/' + u(1009) + '/',
                published_at: T(20) } }, 'asset_approved_reviewed');
noUpd('N79 a $set cannot add a count to a published asset', 'asset', u(1001),
      { $set: { available_count: I(4) } }, 'asset_shape');
noUpd('N80 a later write cannot re-open the quarantine', 'asset', u(1003),
      { $unset: { quarantine_purged_at: 1 } }, 'asset_raw_purged_after_intake');

// ── L · likeness consent: a mirror that cannot go backwards ───────────────────
var PR = u(4010);
function consent(seq, decision, ev) {
  return { _id: PR, decision: decision, vault_consent_seq: I(seq),
           notice_version: I(1), source_event_id: u(9000 + ev), updated_at: T(15 + seq) };
}
function mirror(seq, decision, ev) {
  return A.likeness_consent.update({ _id: PR, vault_consent_seq: { $lt: I(seq) } },
                                   consent(seq, decision, ev), { upsert: true });
}
ok('L01 ConsentRecorded for likeness is mirrored with its vault sequence',
   function () { return mirror(3, 'granted', 1); });
dup('L02 an older consent event arriving late cannot overwrite a newer one',
    function () { return mirror(2, 'withdrawn', 2); }, '_id_');
no('L03 a decision outside the vocabulary is refused', 'likeness_consent',
   W(consent(1, 'granted', 3), { _id: u(4011), decision: 'maybe' }),
   'likeness_consent_decision_vocabulary');
land(10, 'artisan_portrait');
step(10, 'artisan_portrait', 'received', 1, 'sanitised');
step(10, 'artisan_portrait', 'sanitised', 2, 'awaiting_review');
ok('L04 a portrait is approved with consent sequence 3 pinned on it', function () {
  var c = A.likeness_consent.findOne({ _id: PR, decision: 'granted' });
  return A.asset.update({ _id: u(1010), state: 'awaiting_review', version: I(3) },
    W(asset(10, 'artisan_portrait', 'approved'),
      // The legacy shell reads an int32 back as a plain number and would write
      // it as a double; the validator refuses that, so the copy is retyped.
      { 'likeness_consent.vault_consent_seq': NumberInt(c.vault_consent_seq) })); }, 1);
function runInv(name) {
  var d = R.invariant.findOne({ _id: name });
  return A[d.collection].aggregate(JSON.parse(d.pipeline_json)).toArray()
           .map(function (x) { return x._id; });
}
check('L05 the published portrait holds: its principal consents',
      runInv('inv_published_person_still_consents').length === 0);
ok('L06 ConsentWithdrawn (sequence 4) is mirrored',
   function () { return mirror(4, 'withdrawn', 4); });
check('L07 until the consumer acts, the invariant names the portrait',
      tojson(runInv('inv_published_person_still_consents')) === tojson([u(1010)]),
      'expected the invariant to name ' + u(1010));
ok('L08 the consumer withdraws it with MEDIA.CONSENT_WITHDRAWN', function () {
  return step(10, 'artisan_portrait', 'approved', 4, 'withdrawn',
    { withdraw: 'MEDIA.CONSENT_WITHDRAWN',
      withdrawn_by: 'system:media.likeness_consumer' }); }, 1);
check('L09 and the invariant is empty again',
      runInv('inv_published_person_still_consents').length === 0);
check('L10 the consumer finds a principal\'s pictures by its own index',
      A.asset.find({ likeness_principal_id: PR }).hint('asset_by_likeness_principal')
             .count() === 1);
denied('L11 the application cannot delete a consent mirror',
       function () { return A.likeness_consent.remove({ _id: PR }); });

// ── P · purge records: erasure reaches every copy, and says so for good ───────
ok('P01 the erasure executor records the purge of every version in both regions',
   function () { return A.purge_record.insert(purge(10)); });
ok('P02 withdrawn → erased: the asset keeps its decisions and loses its person',
   function () { return step(10, 'artisan_portrait', 'withdrawn', 5, 'erased'); }, 1);
check('P03 the erased asset names no one and has no binary left to name',
      (function () { var d = A.asset.findOne({ _id: u(1010) });
        return !d.likeness_principal_id && !d.master && !d.variants &&
               d.erasure.purge_record_id === u(5010); })());
dup('P04 one purge record per asset',
    function () { return A.purge_record.insert(W(purge(10), { _id: u(5999) })); },
    'purge_record_one_per_asset');
var PX = W(purge(20), {});
no('P05 a key purged in one region only is refused', 'purge_record',
   W(PX, { objects: PX.objects.slice(0, 5) }), 'purge_record_every_key_every_region');
no('P06 a purge cannot name another asset\'s object', 'purge_record',
   W(PX, { objects: PX.objects.concat([
     { region: 'ap-south-1', key: 'master/' + u(1001), version_id: 'x1' },
     { region: 'ap-south-2', key: 'master/' + u(1001), version_id: 'x2' }]) }),
   'purge_record_keys_are_the_assets');
no('P07 a purge that misses the master is refused', 'purge_record',
   W(PX, { objects: PX.objects.slice(2) }), 'purge_record_master_included');
no('P08 a region outside the platform\'s two is refused', 'purge_record',
   W(PX, { objects: PX.objects.concat([{ region: 'us-east-1',
     key: 'master/' + u(1020), version_id: 'x3' }]) }), 'purge_record_region_vocabulary');
no('P09 the executor is a media system principal', 'purge_record',
   W(PX, { executed_by: P(2) }), 'purge_record_executor_format');
no('P10 every purged object names its S3 version', 'purge_record',
   W(PX, { 'objects.0.version_id': ' ' }), 'purge_record_version_not_blank');
denied('P11 the application cannot edit a purge record',
       function () { return A.purge_record.update({ _id: u(5010) },
                                                  { $set: { executed_at: T(1) } }); });
denied('P12 the migrator cannot remove one',
       function () { return M.purge_record.remove({ _id: u(5010) }); });

// ── E · outbox and dedup ──────────────────────────────────────────────────────
ok('E01 AssetApproved is written for asset 1 at version 4',
   function () { return A.outbox.insert(envelope(1, 'AssetApproved', 4,
     { usage: 'piece_primary', subject_kind: 'piece', subject_id: u(3001) })); });
dup('E02 one event per aggregate version',
    function () { var e = envelope(2, 'AssetApproved', 4);
      e.aggregate_id = e.envelope.aggregate_id = envelope(1, 'x', 4).aggregate_id;
      return A.outbox.insert(e); }, 'outbox_one_event_per_version');
var EX = envelope(50, 'AssetRejected', 3);
no('E03 another service\'s topic is refused', 'outbox',
   W(EX, { topic: 'kalakar.supply.piece.v1' }), 'outbox_topic_is_own');
no('E04 an event this service does not publish is refused', 'outbox',
   W(EX, { event_type: 'AssetUploaded', 'envelope.event_type': 'AssetUploaded' }),
   'outbox_event_vocabulary');
no('E05 an asset event is keyed by asset_', 'outbox',
   W(EX, { aggregate_id: 'piece_' + crock(u(1050)),
           'envelope.aggregate_id': 'piece_' + crock(u(1050)) }),
   'outbox_aggregate_prefix');
no('E06 the envelope agrees with the row it rides in', 'outbox',
   W(EX, { 'envelope.aggregate_id': 'asset_' + crock(u(1051)) }),
   'outbox_envelope_agrees');
no('E07 an event about a picture never names the person in it', 'outbox',
   W(EX, { 'envelope.payload.likeness_principal_id': u(4050) }),
   'outbox_payload_names_no_person');
no('E08 every media event is server-observed', 'outbox',
   W(EX, { 'envelope.observation_confidence': 'reported' }), 'outbox_confirmed_only');
no('E09 a sent row records when', 'outbox', W(EX, { status: 'sent' }),
   'outbox_sent_recorded');
no('E10 the envelope is closed at its top level', 'outbox',
   W(EX, { 'envelope.trace_id': 'x' }), 'outbox_shape');
ok('E11 the relay marks a row sent', function () {
  return A.outbox.update({ _id: u(7001), status: 'unsent' },
    { $set: { status: 'sent', sent_at: T(21), attempt_count: I(1) } }); }, 1);
denied('E12 the application cannot delete from the outbox (the purge is a TTL)',
       function () { return A.outbox.remove({ _id: u(7001) }); });
function pe(n, group, ev) {
  return { _id: u(9500 + n), consumer_group: group, event_id: u(9000 + ev),
           topic: 'kalakar.platform.privacy.v1', processed_at: T(17) };
}
ok('E13 the likeness consumer records the event it handled',
   function () { return A.processed_event.insert(pe(1, 'media.likeness', 1)); });
dup('E14 the same event twice is one row',
    function () { return A.processed_event.insert(pe(2, 'media.likeness', 1)); },
    'processed_event_once');
ok('E15 a different consumer group may handle the same event',
   function () { return A.processed_event.insert(pe(3, 'media.erasure', 1)); });
no('E16 another service\'s consumer group is refused', 'processed_event',
   pe(4, 'catalogue.listing_lifecycle', 5), 'processed_event_group_is_own');
check('E17 sent rows expire after seven days; dedup rows after thirty',
  (function () { var o = R.outbox.getIndexes().filter(function (i) {
      return i.name === 'outbox_purge_sent_after_seven_days'; })[0];
    var p = R.processed_event.getIndexes().filter(function (i) {
      return i.name === 'processed_event_expiry_thirty_days'; })[0];
    return o.expireAfterSeconds === 604800 && o.partialFilterExpression.status === 'sent'
        && p.expireAfterSeconds === 2592000; })());
no('H11 a consent mirror is closed: no purpose field, the collection is the purpose',
   'likeness_consent', W(consent(1, 'granted', 3), { _id: u(4012), purpose: 'likeness' }),
   'likeness_consent_shape');
no('H12 a consent mirror is keyed by the principal\'s UUID', 'likeness_consent',
   W(consent(1, 'granted', 3), { _id: 'principal-12' }), 'likeness_consent_id_format');
no('H13 vault sequences start at one', 'likeness_consent',
   W(consent(1, 'granted', 3), { _id: u(4013), vault_consent_seq: I(0) }),
   'likeness_consent_numbers_positive');
no('H14 a purge record is closed', 'purge_record', W(PX, { note: 'done' }),
   'purge_record_shape');
no('H15 a purge cites the event that ordered it, by UUID', 'purge_record',
   W(PX, { trigger_event_id: 'erasure-7' }), 'purge_record_id_format');
no('H16 a purge carries the erasure reason', 'purge_record',
   W(PX, { reason_code: 'MEDIA.CLEANUP' }), 'purge_record_reason_vocabulary');
no('H17 an outbox ID is the event\'s UUIDv7', 'outbox',
   W(EX, { _id: 'evt-1', 'envelope.event_id': 'evt-1' }), 'outbox_id_format');
no('H18 the only aggregate here is the asset', 'outbox',
   W(EX, { aggregate_type: 'piece', 'envelope.aggregate_type': 'piece' }),
   'outbox_aggregate_vocabulary');
no('H19 a status outside the relay\'s vocabulary is refused', 'outbox',
   W(EX, { status: 'queued' }), 'outbox_status_vocabulary');
no('H20 an unsent row has not been sent', 'outbox', W(EX, { sent_at: T(21) }),
   'outbox_unsent_is_bare');
no('H21 attempts are never negative', 'outbox', W(EX, { attempt_count: I(-1) }),
   'outbox_attempts_non_negative');
no('H22 event versions start at one', 'outbox',
   W(EX, { event_version: I(0), 'envelope.event_version': I(0) }),
   'outbox_version_positive');
no('H23 an envelope\'s actor is a principal', 'outbox', W(EX, { 'envelope.actor': 'bob' }),
   'outbox_actor_format');
no('H24 a dedup record is closed', 'processed_event',
   W(pe(5, 'media.likeness', 6), { partition: I(3) }), 'processed_event_shape');
no('H25 a dedup record names a UUIDv7 event', 'processed_event',
   W(pe(5, 'media.likeness', 6), { event_id: 'evt-1' }), 'processed_event_id_format');
no('H26 a dedup record names a real topic form', 'processed_event',
   W(pe(5, 'media.likeness', 6), { topic: 'privacy' }), 'processed_event_topic_format');
var IV = { _id: 'inv_example', collection: 'asset', pipeline_json: '[]', meaning: 'x' };
noAs('H27 an invariant is closed', M, 'invariant', W(IV, { owner: 'ops' }),
     'invariant_shape');
noAs('H28 an invariant is named inv_…', M, 'invariant', W(IV, { _id: 'inv-Bad' }),
     'invariant_name_format');
noAs('H29 an invariant runs over a collection this database has', M, 'invariant',
     W(IV, { collection: 'listing' }), 'invariant_collection_vocabulary');

// ── G · gates, each run against the live server, and each shown it can fail ───
var COLLS = { intake_rule_version: 'permanent', upload_session: 'retained',
  asset: 'retained', likeness_consent: 'retained', purge_record: 'permanent',
  invariant: 'reference', outbox: 'outbox', processed_event: 'processed_event' };
var APP_EXPECT = { retained: 'find,insert,update', permanent: 'find,insert',
  reference: 'find', outbox: 'find,insert,update', processed_event: 'find,insert' };
function rolePrivs(role) {
  return db.getSiblingDB('admin').getRole(role, { showPrivileges: true }).privileges;
}
check('G1 the application holds exactly its classes\' actions, nothing database-wide',
  (function () {
    var p = rolePrivs('kalakar_media_app'), seen = {};
    var good = p.every(function (x) {
      var c = x.resource.collection, a = x.actions.slice().sort().join(',');
      seen[c] = true;
      return x.resource.db === 'kalakar_media' && c !== '' && COLLS[c] &&
             a === APP_EXPECT[COLLS[c]];
    });
    return good && Object.keys(COLLS).every(function (c) { return seen[c]; });
  })(), 'application privileges differ from the class table');
var FORBIDDEN = ['bypassDocumentValidation', 'dropCollection', 'dropDatabase',
  'createRole', 'createUser', 'dropRole', 'dropUser', 'grantRole', 'revokeRole',
  'changePassword', 'changeOwnPassword'];
check('G2 no media role can skip validation, drop, or manage roles and users',
  ['kalakar_media_owner', 'kalakar_media_app'].every(function (r) {
    return rolePrivs(r).every(function (x) {
      return x.actions.every(function (a) { return FORBIDDEN.indexOf(a) < 0; }); });
  }));
check('G3 no role may update or remove a permanent document, by name or database-wide',
  ['kalakar_media_owner', 'kalakar_media_app'].every(function (r) {
    return rolePrivs(r).every(function (x) {
      var c = x.resource.collection;
      var touches = c === '' || COLLS[c] === 'permanent';
      return !touches || (x.actions.indexOf('update') < 0 && x.actions.indexOf('remove') < 0);
    }); }));
check('G4 eight collections, every one strict and error',
  (function () { var infos = R.getCollectionInfos();
    return infos.length === 8 && infos.every(function (i) {
      return i.options.validationLevel === 'strict' &&
             i.options.validationAction === 'error'; }); })());
// Walk every $jsonSchema node in every clause, with its path.
function walk(node, path, visit) {
  if (!node || typeof node !== 'object') { return; }
  visit(node, path);
  if (node.properties) {
    Object.keys(node.properties).forEach(function (k) {
      walk(node.properties[k], path + '.' + k, visit); });
  }
  if (node.items) { walk(node.items, path + '[]', visit); }
  ['anyOf', 'allOf'].forEach(function (k) {
    (node[k] || []).forEach(function (s) { walk(s, path, visit); }); });
  if (node.not) { walk(node.not, path, visit); }
}
function openObjects(coll, clauses) {
  var out = [];
  clauses.forEach(function (c) {
    if (!c.$jsonSchema) { return; }
    walk(c.$jsonSchema, coll, function (n, p) {
      if (n.bsonType === 'object' && n.additionalProperties !== false &&
          p !== 'outbox.envelope.payload') { out.push(p); }
    });
  });
  return out;
}
function allOpen(override) {
  var out = [];
  Object.keys(COLLS).forEach(function (c) {
    out = out.concat(openObjects(c, override && override[c] ? override[c] : clausesOf(c)));
  });
  return out;
}
check('G5 every object in every shape is closed, except the event payload',
      allOpen().length === 0, tojson(allOpen()));
var PLANT = clone(clausesOf('asset'));
PLANT[0].$jsonSchema.properties.master.properties.exif = { bsonType: 'object' };
check('G5a shown a planted open subdocument, the gate names it',
      tojson(allOpen({ asset: PLANT })) === tojson(['asset.master.exif']),
      tojson(allOpen({ asset: PLANT })));
function namesLike(re, override, exempt) {
  var out = [];
  Object.keys(COLLS).forEach(function (c) {
    (override && override[c] ? override[c] : clausesOf(c)).forEach(function (cl) {
      if (!cl.$jsonSchema) { return; }
      walk(cl.$jsonSchema, c, function (n, p) {
        var leaf = p.split('.').pop().replace('[]', '');
        if (p !== c && re.test(leaf) && (exempt || []).indexOf(p) < 0 &&
            out.indexOf(p) < 0) { out.push(p); }
      });
    });
  });
  return out;
}
var COUNTISH = /(^|_)(count|qty|quantity|available|availability|stock|price|amount|minor|sold)(_|$)/;
var COUNT_EXEMPT = ['outbox.attempt_count'];   // delivery attempts, DM-00 §15's own
check('G6 no property is named like a count, an availability or a price',
      namesLike(COUNTISH, null, COUNT_EXEMPT).length === 0,
      tojson(namesLike(COUNTISH, null, COUNT_EXEMPT)));
var PLANT6 = clone(clausesOf('asset'));
PLANT6[0].$jsonSchema.properties.master.properties.available_count = { bsonType: 'int' };
check('G6a shown a planted nested count, the gate names it',
      tojson(namesLike(COUNTISH, { asset: PLANT6 }, COUNT_EXEMPT)) ===
      tojson(['asset.master.available_count']));
check('G7 every index is named for its collection, none in the field_1 form',
  Object.keys(COLLS).every(function (c) {
    return R[c].getIndexes().every(function (i) {
      return i.name === '_id_' ||
             (i.name.indexOf(c + '_') === 0 && !/_-?1$/.test(i.name)); }); }));
check('G8 every clause is named, uniquely, after its collection',
  (function () { var seen = {}, good = true;
    Object.keys(COLLS).forEach(function (c) {
      clausesOf(c).forEach(function (cl) {
        var n = cl.$comment;
        if (!n || n.indexOf(c + '_') !== 0 || seen[n]) { good = false; }
        seen[n] = true; }); });
    return good; })());
// D-?? via blueprint §17: exact coordinates are never published. Here they cannot
// be stored: no property in this database is named like one (DM-08's gate, again).
var COORD = /(^|_)(lat|latitude|lon|lng|longitude|gps|geo|coord|coords|coordinates)(_|$)/;
check('G9 no property anywhere is named like a coordinate',
      namesLike(COORD).length === 0, tojson(namesLike(COORD)));
var PLANT9 = clone(clausesOf('asset'));
PLANT9[0].$jsonSchema.properties.sanitisation.properties.gps_lat = { bsonType: 'string' };
check('G9a shown a planted coordinate, the gate names it',
      tojson(namesLike(COORD, { asset: PLANT9 })) ===
      tojson(['asset.sanitisation.gps_lat']));

// ── C · grants: refusals, and proof each credential can still do its job ──────
denied('C01 the application cannot delete an asset',
       function () { return A.asset.remove({ _id: u(1001) }); });
denied('C02 the application cannot add an invariant',
       function () { return A.invariant.insert({ _id: 'inv_x', collection: 'asset',
         pipeline_json: '[]', meaning: 'x' }); });
denied('C03 the application cannot rewrite an invariant it is judged by',
       function () { return A.invariant.update({ _id: 'inv_erased_asset_has_purge' },
         { $set: { pipeline_json: '[{"$match":{"_id":null}}]' } }); });
denied('C04 the application cannot drop a collection',
       function () { return A.runCommand({ drop: 'asset' }); });
denied('C05 the application cannot build an index',
       function () { return A.runCommand({ createIndexes: 'asset',
         indexes: [{ key: { usage: 1 }, name: 'asset_x' }] }); });
denied('C06 the application cannot skip validation',
       function () { return A.runCommand({ insert: 'asset', documents: [{ _id: 'x' }],
         bypassDocumentValidation: true }); });
denied('C07 a typo cannot create an unvalidated collection',
       function () { return A.assets.insert({ _id: 'x' }); });
denied('C08 the migrator cannot drop a collection',
       function () { return M.runCommand({ drop: 'purge_record' }); });
denied('C09 the migrator cannot skip validation',
       function () { return M.runCommand({ insert: 'asset', documents: [{ _id: 'x' }],
         bypassDocumentValidation: true }); });
denied('C10 the application cannot delete a dedup record',
       function () { return A.processed_event.remove({ _id: u(9501) }); });
ok('C11 the migrator can build and drop an index (it can do its job)', function () {
  var r = M.runCommand({ createIndexes: 'asset',
    indexes: [{ key: { usage: 1, state: 1 }, name: 'asset_scratch_check' }] });
  if (!r.ok) { return r; }
  return M.runCommand({ dropIndexes: 'asset', index: 'asset_scratch_check' }); });
ok('C12 the migrator can re-apply a validator with collMod', function () {
  return M.runCommand({ collMod: 'likeness_consent',
    validator: { $and: clausesOf('likeness_consent') },
    validationLevel: 'strict', validationAction: 'error' }); });
ok('C13 the migrator can backfill a retained document',
   function () { return M.asset.update({ _id: 'no-such-asset' },
                                       { $set: { version: I(2) } }); }, 0);
ok('C14 the application can read the invariants it is judged by',
   function () { return { nMatched: A.invariant.find().count() }; }, 11);

// ── I · invariants: empty on the real state, and each able to fail ────────────
var INV = R.invariant.find().toArray().map(function (d) { return d._id; });
check('I01 all eleven invariants hold on the state this suite has built',
      INV.length === 11 && INV.every(function (n) { return runInv(n).length === 0; }),
      tojson(INV.filter(function (n) { return runInv(n).length > 0; })));
// Each plant is a write the validators accept and one rule across documents
// refuses. The administrator removes it afterwards: a real delete, never a bypass.
function planted(id, inv, write, coll, plantId, namedId) {
  var w = attempt(write);
  var hit = runInv(inv);
  check(id, w.code === 0 && hit.length === 1 && hit[0] === (namedId || plantId),
        'write ' + tojson(w) + ', invariant returned ' + tojson(hit));
  R[coll].remove({ _id: plantId });
}
planted('I02 a received session with no asset is named',
  'inv_received_session_has_asset', function () {
    return A.upload_session.insert(session(60, 'banner', 'received')); },
  'upload_session', u(2060));
planted('I03 an asset behind an expired session is named',
  'inv_expired_session_has_no_asset', function () {
    return A.asset.insert(asset(98, 'banner', 'received')); },
  'asset', u(1098), u(2098));
// I03's plant is also an asset with no received session; I04 plants that alone.
planted('I04 an asset that arrived through no session is named',
  'inv_asset_has_received_session', function () {
    return A.asset.insert(asset(61, 'banner', 'received')); }, 'asset', u(1061));
A.upload_session.insert(session(62, 'banner', 'received'));
planted('I05 an asset that is not what its session declared is named',
  'inv_asset_agrees_with_session', function () {
    return A.asset.insert(W(asset(62, 'banner', 'received'),
                            { usage: 'work_in_progress', subject_kind: 'piece' })); },
  'asset', u(1062));
R.upload_session.remove({ _id: u(2062) });
planted('I06 a session whose pinned lifetime is not its rule\'s is named',
  'inv_session_pins_its_rule', function () {
    return A.upload_session.insert(W(session(63, 'banner', 'open'),
      { lifetime_seconds: I(600), expires_at: T(20) })); }, 'upload_session', u(2063));
planted('I07 a version number with a gap below it is named',
  'inv_rule_versions_in_order', function () {
    return A.intake_rule_version.insert(W(RV2, { _id: u(4), version: I(5),
      effective_from: T(800), approved_at: T(800) })); },
  'intake_rule_version', u(4));
planted('I08 a gate judged against a threshold its version never had is named',
  'inv_gate_results_cite_their_rule', function () {
    return A.asset.insert(W(asset(64, 'banner', 'awaiting_review'),
      { 'gate_results.1.threshold': I(3900) })); }, 'asset', u(1064));
planted('I09 a variant larger than its profile is named',
  'inv_variants_follow_their_rule', function () {
    var d = asset(65, 'condition_note', 'filed');
    d.variants.forEach(function (v) { if (v.profile === 'tiny') {
      v.width_px = I(200); v.height_px = I(133); } });
    return A.asset.insert(d); }, 'asset', u(1065));
planted('I10 a published person with no consent on record is named',
  'inv_published_person_still_consents', function () {
    return A.asset.insert(asset(66, 'artisan_portrait', 'approved')); },
  'asset', u(1066));
planted('I11 an erased asset citing a purge that does not exist is named',
  'inv_erased_asset_has_purge', function () {
    return A.asset.insert(asset(67, 'artisan_portrait', 'erased')); },
  'asset', u(1067));
planted('I12 a purge of an asset that was never erased is named',
  'inv_purge_names_erased_asset', function () {
    return A.purge_record.insert(purge(1)); }, 'purge_record', u(5001));
check('I13 after every plant is removed, all eleven hold again',
      INV.every(function (n) { return runInv(n).length === 0; }));

// ── X · SVC-06 templates and configuration: gates in JavaScript, not OpenSearch ─
var DM15_SEARCH_ONLY = true;
load(typeof SCHEMA_PATH === 'undefined' ? 'DM-15_schema.js' : SCHEMA_PATH);
var TPL = SEARCH.templates;
function mwalk(props, path, visit) {
  Object.keys(props).forEach(function (k) {
    var p = props[k], here = path + '.' + k;
    visit(p, here, k);
    if (p.properties) { mwalk(p.properties, here, visit); }
    if (p.fields) { mwalk(p.fields, here, visit); }
  });
}
function overTemplates(tpls, visit) {
  Object.keys(tpls).forEach(function (n) {
    var m = tpls[n].template.mappings;
    visit(m, n, n);
    mwalk(m.properties, n, visit);
  });
}
function withPlant(name, fn) { var t = clone(TPL); fn(t[name]); return t; }
function notStrict(tpls) {
  var out = [];
  overTemplates(tpls, function (p, path) {
    if ((p.type === 'object' || p.properties) && p.dynamic !== 'strict') { out.push(path); }
  });
  return out;
}
check('X01 every object in every template is dynamic: strict', notStrict(TPL).length === 0,
      tojson(notStrict(TPL)));
check('X02 shown a planted open object, the gate names it',
  tojson(notStrict(withPlant('listing', function (t) {
    t.template.mappings.properties.seo = { type: 'object',
      properties: { title: { type: 'text' } } }; }))) === tojson(['listing.seo']));
function leafNames(tpls, re, exempt) {
  var out = [];
  overTemplates(tpls, function (p, path, key) {
    if (path.indexOf('.') > 0 && re.test(key) && (exempt || []).indexOf(path) < 0) {
      out.push(path); }
  });
  return out;
}
var X_EXEMPT = ['listing.availability_confidence'];   // DM-00 §05, qualified
check('X03 no index field is named like a count, an availability or a price',
      leafNames(TPL, COUNTISH, X_EXEMPT).length === 0,
      tojson(leafNames(TPL, COUNTISH, X_EXEMPT)));
check('X04 shown a planted count, the gate names it',
  tojson(leafNames(withPlant('listing', function (t) {
    t.template.mappings.properties.available_count = { type: 'integer' }; }),
    COUNTISH, X_EXEMPT)) === tojson(['listing.available_count']));
function coords(tpls) {
  var out = [];
  overTemplates(tpls, function (p, path, key) {
    if (path.indexOf('.') > 0 && (COORD.test(key) ||
        p.type === 'geo_point' || p.type === 'geo_shape')) { out.push(path); }
  });
  return out;
}
check('X05 no field holds a coordinate, by name or by type', coords(TPL).length === 0);
check('X06 shown a planted geo_point under an innocent name, the gate names it',
  tojson(coords(withPlant('artisan', function (t) {
    t.template.mappings.properties.village_pin = { type: 'geo_point' }; }))) ===
  tojson(['artisan.village_pin']));
var WHO = /(user|session|ip|agent|email|phone|principal|token|device|cookie|customer|buyer)/;
function identifying(tpls) {
  var out = [];
  mwalk(tpls.search_event.template.mappings.properties, 'search_event',
        function (p, path, key) { if (WHO.test(key)) { out.push(path); } });
  return out;
}
check('X07 a search event records what was typed, never who typed it',
      identifying(TPL).length === 0, tojson(identifying(TPL)));
check('X08 shown a planted session ID, the gate names it',
  tojson(identifying(withPlant('search_event', function (t) {
    t.template.mappings.properties.session_id = { type: 'keyword' }; }))) ===
  tojson(['search_event.session_id']));
var ARTISAN_OK = ['artisan_id', 'public_display_name', 'public_village', 'public_story',
                  'primary_craft_id', 'source_version', 'is_synthetic', 'config_release'];
function artisanExtra(tpls) {
  return Object.keys(tpls.artisan.template.mappings.properties).filter(function (k) {
    var p = tpls.artisan.template.mappings.properties[k];
    return ARTISAN_OK.indexOf(k) < 0 || (p.type === 'text' && k.indexOf('public_') !== 0);
  });
}
check('X09 an artisan document holds DM-05\'s consented projection and nothing else',
      artisanExtra(TPL).length === 0, tojson(artisanExtra(TPL)));
check('X10 shown a planted legal name, the gate names it',
  tojson(artisanExtra(withPlant('artisan', function (t) {
    t.template.mappings.properties.full_name = { type: 'text' }; }))) ===
  tojson(['full_name']));
var TOPICS = ['kalakar.supply.artisan.v1', 'kalakar.supply.piece.v1',
  'kalakar.demand.catalogue.v1', 'kalakar.demand.availability.v1',
  'kalakar.platform.support.v1'];
function metaDefects(tpls) {
  return Object.keys(tpls).filter(function (n) {
    var m = tpls[n]._meta;
    var rebuildable = m.rebuild === 'bulk_export_then_catch_up';
    return m.owner !== 'SVC-06' ||
      (!rebuildable && m.rebuild !== 'not_rebuildable_authored_by_svc06') ||
      (rebuildable && m.projection_of.length === 0) ||
      m.consumed_topics.some(function (t) { return TOPICS.indexOf(t) < 0; });
  });
}
check('X11 every template declares itself a projection, its sources and real topics',
      metaDefects(TPL).length === 0, tojson(metaDefects(TPL)));
check('X12 shown DM-07\'s erroneous order topic, the gate names the template',
  tojson(metaDefects(withPlant('listing', function (t) {
    t._meta.consumed_topics.push('kalakar.commerce.order.v1'); }))) ===
  tojson(['listing']));
var BUILTIN = ['standard', 'icu_tokenizer', 'lowercase', 'icu_folding'];
function unresolved(tpls) {
  var out = [];
  Object.keys(tpls).forEach(function (n) {
    var an = tpls[n].template.settings.analysis;
    Object.keys(an.analyzer).forEach(function (a) {
      var d = an.analyzer[a];
      (d.char_filter || []).forEach(function (c) {
        if (!an.char_filter[c]) { out.push(n + ':' + a + '.' + c); } });
      (d.filter || []).concat([d.tokenizer]).forEach(function (f) {
        if (!an.filter[f] && BUILTIN.indexOf(f) < 0) { out.push(n + ':' + a + '.' + f); } });
    });
    overTemplates({ x: tpls[n] }, function (p, path) {
      if (p.analyzer && !an.analyzer[p.analyzer]) { out.push(n + ':' + path); } });
  });
  return out;
}
check('X13 every analyzer and filter a field names exists', unresolved(TPL).length === 0,
      tojson(unresolved(TPL)));
check('X14 shown a field naming a missing analyzer, the gate names it',
  tojson(unresolved(withPlant('craft', function (t) {
    t.template.mappings.properties.slug = { type: 'text',
      analyzer: 'kalakar_hindi' }; }))) === tojson(['craft:x.slug']));
check('X15 only the search log is not rebuildable, and it declares its retention',
  Object.keys(TPL).filter(function (n) {
    return TPL[n]._meta.rebuild !== 'bulk_export_then_catch_up'; }).join() ===
  'search_event' && TPL.search_event._meta.retention_days === 30);
SEARCH.translit.examples.forEach(function (e, i) {
  check('X' + (16 + i) + ' transliteration: "' + e.input + '" keys to "' + e.expect + '"',
        SEARCH.applyMap(SEARCH.translit, e.input) === e.expect,
        'got ' + SEARCH.applyMap(SEARCH.translit, e.input));
});
SEARCH.translit.must_differ.forEach(function (d, i) {
  check('X' + (22 + i) + ' two crafts stay apart: ' + d.a + ' ≠ ' + d.b,
        SEARCH.applyMap(SEARCH.translit, d.a) !== SEARCH.applyMap(SEARCH.translit, d.b));
});
function shapeErrors(kind, v, path) {
  var s = SEARCH.config_shapes[kind], out = [];
  if (!v || typeof v !== 'object' || Array.isArray(v)) { return [path]; }
  Object.keys(v).forEach(function (k) { if (!s.props[k]) { out.push(path + '.' + k); } });
  s.required.forEach(function (k) { if (v[k] === undefined) { out.push(path + '.' + k); } });
  Object.keys(s.props).forEach(function (k) {
    var t = s.props[k], x = v[k];
    if (x === undefined) { return; }
    if (t === 'string' && typeof x !== 'string') { out.push(path + '.' + k); }
    if (t === 'int' && !(typeof x === 'number' && x % 1 === 0)) { out.push(path + '.' + k); }
    if (Array.isArray(t)) {
      if (!Array.isArray(x)) { out.push(path + '.' + k); return; }
      x.forEach(function (e, i) {
        out = out.concat(t[0] === 'string' ? (typeof e === 'string' ? [] :
          [path + '.' + k + '[' + i + ']']) : shapeErrors(t[0], e, path + '.' + k + '[' + i + ']'));
      });
    }
  });
  return out;
}
check('X25 the v1 transliteration map passes its closed shape',
      shapeErrors('transliteration_map', SEARCH.translit, 'map').length === 0);
check('X26 a rule carrying an undeclared key is refused, by path',
  tojson(shapeErrors('transliteration_map', W(SEARCH.translit, { 'rules.0.weight': 2 }),
                     'map')) === tojson(['map.rules[0].weight']));
var RANK = { schema: 'kalakar.search.ranking/1', index: 'listing', fuzziness: 'AUTO',
             fields: [{ field: 'craft_names', boost_bp: 30000 }] };
check('X27 a ranking boost is integer basis points, never a float',
  shapeErrors('ranking_profile', RANK, 'rank').length === 0 &&
  tojson(shapeErrors('ranking_profile', W(RANK, { 'fields.0.boost_bp': 1.5 }), 'rank')) ===
  tojson(['rank.fields[0].boost_bp']));
check('X28 a synonym set passes its closed shape',
  shapeErrors('synonym_set', { schema: 'kalakar.search.synonyms/1', locale: 'en-IN',
    entries: [{ terms: ['dhokra', 'dokra', 'bell metal casting'] }] }, 's').length === 0);
var RD = [['call 98765 43210 about the rumal', 'call \u2039number\u203a about the rumal'],
          ['+91-98765-43210', '\u2039number\u203a'],
          ['ramesh.k@example.com chamba', '\u2039email\u203a chamba'],
          ['kullu shawl 175101', 'kullu shawl 175101']];
RD.forEach(function (r, i) {
  check('X' + (29 + i) + ' redaction: "' + r[0] + '"', SEARCH.redact(r[0]) === r[1],
        'got ' + SEARCH.redact(r[0]));
});


// ── R · revision 1.1: the audit exception, 0-7 keys, a support attachment ─────
var AU = 'kalakar.platform.audit.v1';
function auditRow(n) {   // AuditRecorded about an audit record, on the audit topic
  var e = envelope(n, 'AuditRecorded', 1), key = 'audit_' + crock(u(9900 + n));
  e.topic = AU; e.aggregate_type = e.envelope.aggregate_type = 'audit_record';
  e.aggregate_id = e.envelope.aggregate_id = key;
  return e;
}
function first8(id) {    // the same display ID with its first symbol made 8
  var i = id.lastIndexOf('_') + 1; return id.slice(0, i) + '8' + id.slice(i + 1);
}
function rekey(e, key) { return W(e, { aggregate_id: key, 'envelope.aggregate_id': key }); }
ok('R01 the outbox admits AuditRecorded on the audit topic',
   function () { return A.outbox.insert(auditRow(901)); });
no('R02 an asset event on the audit topic is refused', 'outbox',
   W(envelope(902, 'AssetApproved', 1), { topic: AU }), 'outbox_topic_is_own');
no('R03 AuditRecorded on the media topic is refused', 'outbox',
   W(auditRow(903), { topic: 'kalakar.platform.media.v1' }), 'outbox_event_vocabulary');
no('R04 an audit key that decodes to no UUID is refused', 'outbox',
   rekey(auditRow(904), first8(auditRow(904).aggregate_id)), 'outbox_topic_is_own');
no('R05 AuditRecorded must be about an audit record', 'outbox',
   W(envelope(905, 'AuditRecorded', 1), { topic: AU }), 'outbox_topic_is_own');
no('R06 an asset key that decodes to no UUID is refused', 'outbox',
   rekey(envelope(906, 'AssetApproved', 1), first8(envelope(906, 'x', 1).aggregate_id)),
   'outbox_aggregate_prefix');
no('R07 the aggregate vocabulary declines only AuditRecorded', 'outbox',
   W(rekey(envelope(907, 'AssetApproved', 1), 'audit_' + crock(u(9907))),
     { aggregate_type: 'audit_record', 'envelope.aggregate_type': 'audit_record' }),
   'outbox_aggregate_vocabulary');
no('R08 a person\'s display ID begins 0-7', 'intake_rule_version',
   W(RVX, { requested_by: first8(P(10)) }), 'intake_rule_version_actor_format');
USG.support_attachment = ['ticket', null];
ok('R09 a customer\'s photograph lands for a ticket',
   function () { return land(640, 'support_attachment'); });
ok('R10 and is sanitised',
   function () { return step(640, 'support_attachment', 'received', 1, 'sanitised'); }, 1);
ok('R11 and filed: evidence, never gated, reviewed or published',
   function () { return step(640, 'support_attachment', 'sanitised', 2, 'filed'); }, 1);
no('R12 a support attachment is about a ticket', 'upload_session',
   W(session(641, 'support_attachment', 'open'), { subject_kind: 'piece' }),
   'upload_session_usage_subject');
no('R13 a support attachment never waits for review', 'asset',
   W(asset(642, 'support_attachment', 'filed'), { state: 'awaiting_review' }),
   'asset_internal_never_reviewed');
no('R14 a support attachment is a photograph, not a document', 'asset',
   W(asset(643, 'support_attachment', 'received'), { media_kind: 'document' }),
   'asset_usage_kind');
no('R15 a dedup row names a topic Media consumes', 'processed_event',
   W(pe(40, 'media.likeness', 40), { topic: 'kalakar.supply.piece.v1' }),
   'processed_event_topic_consumed');
ok('R16 the privacy topic is consumed',
   function () { return A.processed_event.insert(pe(41, 'media.erasure', 41)); });
check('X33 the help-article index is fed by the support topic (amendment 34)',
  tojson(TPL.help_article._meta.consumed_topics) ===
  tojson(['kalakar.platform.support.v1']), tojson(TPL.help_article._meta));

// ── Z · the harness, shown wrong expectations it must reject (DM-16's Z) ──────
function zv(fn) {   // run one assertion and return its verdict without recording it
  var saved = report, got = null;
  report = function (id, good) { got = good; };
  try { fn(); } finally { report = saved; }
  return got;
}
check('Z1 a refusal claimed for the wrong clause is a failure', zv(function () {
  no('z', 'outbox', W(envelope(911, 'AssetApproved', 1), { topic: AU }),
     'outbox_event_vocabulary'); }) === false);
check('Z2 a refusal with two causes is a failure', zv(function () {
  no('z', 'outbox', rekey(W(envelope(912, 'AssetApproved', 1), { topic: AU }),
     first8(envelope(912, 'x', 1).aggregate_id)), 'outbox_topic_is_own'); }) === false);
check('Z3 a refusal claimed for an accepted document is a failure', zv(function () {
  no('z', 'outbox', auditRow(913), 'outbox_topic_is_own'); }) === false);
check('Z4 the right refusal, rightly claimed, passes', zv(function () {
  no('z', 'outbox', W(envelope(914, 'AssetApproved', 1), { topic: AU }),
     'outbox_topic_is_own'); }) === true);
check('Z5 the right duplicate with the wrong index is a failure', zv(function () {
  dup('z', function () { return A.processed_event.insert(pe(42, 'media.erasure', 41)); },
      'outbox_one_event_per_version'); }) === false);
check('Z6 an allowed read claimed as denied is a failure', zv(function () {
  denied('z', function () { return A.asset.findOne({ _id: u(1640) }); }); }) === false);

// ── Summary ───────────────────────────────────────────────────────────────────
print('');
Object.keys(SERIES).forEach(function (s) { print('  ' + s + ' ' + SERIES[s]); });
print('DM-15: ' + PASS + ' passed, ' + FAIL + ' failed, ' + (PASS + FAIL) + ' assertions');
