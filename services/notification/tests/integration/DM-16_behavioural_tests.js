// ═══════════════════════════════════════════════════════════════════════════════
// DM-16 behavioural tests · harness. A refusal passes only if the write is refused
// (code 121, 11000 or 13 as named) AND the per-clause audit finds exactly the
// named clause failing on a scratch copy of the document (DM-00 §23).
// Revision 1.1: revision 1.0's assertions unchanged; section B proves the errata
// and runs before section Y, so the new clause is named before coverage is read.
// Revision 1.2: section C proves the support_assistant switch, before Y; the gates'
// class table gains the switch (one departure).
// ═══════════════════════════════════════════════════════════════════════════════
var HOST = '127.0.0.1:27018';
var PW = { notification_migrator: 'dm16-n-migrator', notification_app: 'dm16-n-app',
           support_migrator: 'dm16-s-migrator', support_app: 'dm16-s-app' };
function login(user, pwd, dbn) {
  var c = new Mongo(HOST);
  if (!c.getDB('admin').auth(user, pwd)) throw new Error('auth ' + user);
  return c.getDB(dbn);
}
var ROOT = login('root', 'rootpw', 'admin');
var DBS = {
  n:  login('kalakar_notification_app', PW.notification_app, 'kalakar_notification'),
  s:  login('kalakar_support_app', PW.support_app, 'kalakar_support'),
  nm: login('kalakar_notification_migrator', PW.notification_migrator, 'kalakar_notification'),
  sm: login('kalakar_support_migrator', PW.support_migrator, 'kalakar_support'),
  nr: ROOT.getSiblingDB('kalakar_notification'),
  sr: ROOT.getSiblingDB('kalakar_support')
};
function rootOf(k) { return k.charAt(0) === 'n' ? DBS.nr : DBS.sr; }
function dbTag(k) { return k.charAt(0) === 'n' ? 'notification' : 'support'; }
var SCR = ROOT.getSiblingDB('scratch_dm16');
var PASS = 0, FAILS = [], NAMED = { notification: {}, support: {} }, SERIES = {};

function report(id, ok, msg) {
  var s = id.replace(/[0-9]+[a-z]?$/, '');
  SERIES[s] = (SERIES[s] || 0) + 1;
  if (ok) PASS++; else { FAILS.push(id + ': ' + msg); print('FAIL ' + id + ': ' + msg); }
}

// ── Fixture identifiers: deterministic, valid by construction (DM-08, DM-14) ──
function u(n) { return '01900000-0000-7000-8000-' + ('000000000000' + n.toString(16)).slice(-12); }
function cr(n) { return '01J' + ('00000000000000000000000' + n).slice(-23); }
function P(n) { return 'user_' + cr(n); }
function tok(n) { return 'tok_' + cr(n); }
var I = NumberInt;
var T0 = ISODate('2026-10-08T04:30:00Z');             // 10:00 IST
function at(m) { return new Date(T0.getTime() + m * 60000); }
var SHA = 'aa' + Array(63).join('b').slice(0, 62);      // 64 hex characters

// ── Type-preserving copy: a JSON round trip turns NumberInt into a double ─────
function clone(o) {
  if (o === null || typeof o !== 'object') return o;
  if (o instanceof NumberInt) return NumberInt(o.valueOf());
  if (o instanceof Date) return new Date(o.getTime());
  if (Array.isArray(o)) return o.map(clone);
  var r = {}; for (var k in o) r[k] = clone(o[k]); return r;
}
var DEL = { __del: true };
function w(base, changes) {
  var d = clone(base);
  for (var path in changes) {
    var parts = path.split('.'), o = d;
    for (var i = 0; i < parts.length - 1; i++) {
      if (o[parts[i]] === undefined || o[parts[i]] === null) o[parts[i]] = {};
      o = o[parts[i]];
    }
    var last = parts[parts.length - 1], v = changes[path];
    if (v === DEL) delete o[last]; else o[last] = clone(v);
  }
  return d;
}

// ── Write outcomes ──────────────────────────────────────────────────────────
function codeOf(fn) {
  try {
    var r = fn();
    if (r && r.hasWriteError && r.hasWriteError()) return { code: r.getWriteError().code,
      msg: r.getWriteError().errmsg, r: r };
    if (r && r.code !== undefined && r.ok === 0) return { code: r.code, msg: r.errmsg, r: r };
    if (r && r.hasWriteConcernError && r.hasWriteConcernError()) return { code: -1, r: r };
    return { code: 0, r: r };
  } catch (e) { return { code: e.code || -2, msg: '' + e }; }
}

// ── The audit: every live clause, alone, against a scratch copy ──────────────
var CLAUSE_CACHE = {};
function clauses(k, coll) {
  var key = dbTag(k) + '.' + coll;
  if (!CLAUSE_CACHE[key]) CLAUSE_CACHE[key] =
    rootOf(k).getCollectionInfos({ name: coll })[0].options.validator.$and;
  return CLAUSE_CACHE[key];
}
function audit(k, coll, doc) {
  SCR.audit.drop(); SCR.audit.insert(doc);
  var failing = [];
  clauses(k, coll).forEach(function (c) {
    var q = {}; for (var f in c) if (f !== '$comment') q[f] = c[f];
    try { if (SCR.audit.find(q).count() === 0) failing.push(c.$comment); }
    catch (e) { failing.push(c.$comment + '!ERROR'); }
  });
  return failing;
}
function ok(id, k, coll, doc) {
  var r = codeOf(function () { return DBS[k][coll].insert(doc); });
  if (r.code !== 0) report(id, false, 'expected acceptance, got ' + r.code + ' ' +
    (r.code === 121 ? tojson(audit(k, coll, doc)) : (r.msg || '')));
  else report(id, true);
}
function no(id, k, coll, doc, clause) {
  var r = codeOf(function () { return DBS[k][coll].insert(doc); });
  var f = audit(k, coll, doc);
  NAMED[dbTag(k)][clause] = (NAMED[dbTag(k)][clause] || 0) + 1;
  if (r.code !== 121) return report(id, false, 'expected 121, got ' + r.code + ' ' + (r.msg || ''));
  if (f.length !== 1 || f[0] !== clause)
    return report(id, false, 'expected only ' + clause + ', audit found ' + tojson(f));
  report(id, true);
}
// An update's post-image is computed in scratch, audited, and the live update
// must then be refused by the same single clause.
function noUpd(id, k, coll, filter, update, clause) {
  var cur = rootOf(k)[coll].findOne(filter);
  if (!cur) return report(id, false, 'no document for filter');
  SCR.post.drop(); SCR.post.insert(cur); SCR.post.update({ _id: cur._id }, update);
  var post = SCR.post.findOne({ _id: cur._id });
  var f = audit(k, coll, post);
  NAMED[dbTag(k)][clause] = (NAMED[dbTag(k)][clause] || 0) + 1;
  var r = codeOf(function () { return DBS[k][coll].update(filter, update); });
  if (r.code !== 121) return report(id, false, 'expected 121, got ' + r.code);
  if (f.length !== 1 || f[0] !== clause)
    return report(id, false, 'expected only ' + clause + ', audit found ' + tojson(f));
  report(id, true);
}
function okUpd(id, k, coll, filter, update, expectN) {
  var r = codeOf(function () { return DBS[k][coll].update(filter, update); });
  if (r.code !== 0) return report(id, false, 'update refused ' + r.code + ' ' + (r.msg || ''));
  var n = r.r.nModified;
  report(id, n === expectN, 'expected ' + expectN + ' modified, got ' + n);
}
function dup(id, k, coll, doc, index) {
  var r = codeOf(function () { return DBS[k][coll].insert(doc); });
  if (r.code !== 11000) return report(id, false, 'expected 11000, got ' + r.code + ' ' + (r.msg || ''));
  report(id, (r.msg || '').indexOf(index) >= 0, 'duplicate named ' + r.msg);
}
function denied(id, fn) {
  var r = codeOf(fn);
  report(id, r.code === 13, 'expected 13, got ' + r.code + ' ' + (r.msg || ''));
}
function check(id, cond, msg) { report(id, !!cond, msg || 'check failed'); }

// ── Invariants run from their stored text, exactly as CI and the night job do ──
function runInv(k, name) {
  var d = rootOf(k), i = d.invariant.findOne({ _id: name });
  return d[i.collection].aggregate(JSON.parse(i.pipeline_json)).toArray()
    .map(function (x) { return '' + x._id; }).sort();
}
function inv(id, k, name, expect) {
  var got = runInv(k, name), want = expect.map(function (x) { return '' + x; }).sort();
  report(id, tojson(got) === tojson(want), name + ' expected ' + tojson(want) + ' got ' + tojson(got));
}
function allInv(id, k) {
  var bad = [];
  rootOf(k).invariant.find().forEach(function (i) {
    var r = runInv(k, i._id); if (r.length) bad.push(i._id + '=' + tojson(r)); });
  report(id, bad.length === 0, 'non-empty: ' + bad.join('; '));
}

// ═══════════════════════════════════════════════════════════════════════════════
// kalakar_notification
// ═══════════════════════════════════════════════════════════════════════════════
// Fixture categories, templates and timings are test values so that assertions
// have something to disagree with. None is seeded and none is a recommendation.
var CATS = [
  { name: 'sale_alert', purpose: 'transactional', is_urgent: true, allows_opt_out: false,
    throttle_window_seconds: I(3600), chains: { artisan: ['whatsapp', 'sms'] } },
  { name: 'order_update', purpose: 'transactional', is_urgent: false, allows_opt_out: false,
    chains: { buyer: ['email', 'sms'], corporate_contact: ['email'] } },
  { name: 'new_collections', purpose: 'marketing', is_urgent: false, allows_opt_out: true,
    chains: { buyer: ['email'] } }
];
function ruleV(v) {
  return { _id: u(100 + v), rule_set: 'notification.delivery', version: I(v),
    effective_from: at(-600 + v), approved_at: at(-600 + v), requested_by: P(1),
    approved_by: P(2), is_synthetic: false, categories: clone(CATS),
    quiet_hours: { start_minute: I(1320), end_minute: I(420) } };
}
var RV = ruleV(1);
function cat(i, ch) { var c = {}; for (var k in ch) c['categories.' + i + '.' + k] = ch[k]; return c; }

// ── V · delivery_rule_version ─────────────────────────────────────────────────
ok('V01', 'n', 'delivery_rule_version', RV);
no('V02', 'n', 'delivery_rule_version', w(ruleV(2), { colour: 'red' }), 'delivery_rule_version_shape');
no('V03', 'n', 'delivery_rule_version', w(ruleV(2), { _id: 'v2' }), 'delivery_rule_version_id_format');
no('V04', 'n', 'delivery_rule_version', w(ruleV(2), { rule_set: 'media.intake' }),
   'delivery_rule_version_rule_set_is_own');
no('V05', 'n', 'delivery_rule_version', w(ruleV(2), { version: I(0) }),
   'delivery_rule_version_number_positive');
no('V06', 'n', 'delivery_rule_version', w(ruleV(2), { effective_from: at(500) }),
   'delivery_rule_version_effective_at_approval');
no('V07', 'n', 'delivery_rule_version', w(ruleV(2), { approved_by: P(1) }),
   'delivery_rule_version_approver_differs');
no('V08', 'n', 'delivery_rule_version', w(ruleV(2), { requested_by: 'system:notification.seed' }),
   'delivery_rule_version_actor_format');
var SEVEN = ['a_a', 'b_b', 'c_c', 'd_d', 'e_e', 'f_f', 'g_g'].map(function (n) {
  return { name: n, purpose: 'transactional', is_urgent: false, allows_opt_out: false,
           chains: { buyer: ['email'] } }; });
no('V09', 'n', 'delivery_rule_version', w(ruleV(2), { categories: SEVEN }),
   'delivery_rule_version_at_most_six');
no('V10', 'n', 'delivery_rule_version', w(ruleV(2), cat(0, { name: 'SaleAlert' })),
   'delivery_rule_version_category_name_format');
no('V11', 'n', 'delivery_rule_version', w(ruleV(2), cat(1, { name: 'sale_alert' })),
   'delivery_rule_version_category_names_distinct');
no('V12', 'n', 'delivery_rule_version', w(ruleV(2), cat(1, { purpose: 'promotional' })),
   'delivery_rule_version_purpose_vocabulary');
no('V13', 'n', 'delivery_rule_version', w(ruleV(2), cat(1, { allows_opt_out: true })),
   'delivery_rule_version_transactional_not_refusable');
no('V14', 'n', 'delivery_rule_version', w(ruleV(2), cat(2, { allows_opt_out: false })),
   'delivery_rule_version_marketing_refusable');
no('V15', 'n', 'delivery_rule_version', w(ruleV(2), cat(2, { is_urgent: true })),
   'delivery_rule_version_marketing_never_urgent');
no('V16', 'n', 'delivery_rule_version', w(ruleV(2), cat(1, { 'chains.buyer': ['email', 'post'] })),
   'delivery_rule_version_chain_vocabulary');
no('V17', 'n', 'delivery_rule_version', w(ruleV(2), cat(1, { 'chains.buyer': ['email', 'email'] })),
   'delivery_rule_version_chains_distinct');
no('V18', 'n', 'delivery_rule_version', w(ruleV(2), cat(1, { 'chains.buyer': ['whatsapp', 'sms'] })),
   'delivery_rule_version_whatsapp_for_artisans');
no('V19', 'n', 'delivery_rule_version', w(ruleV(2), cat(0, { 'chains.artisan': ['whatsapp'] })),
   'delivery_rule_version_whatsapp_falls_to_sms');
no('V20', 'n', 'delivery_rule_version', w(ruleV(2), cat(0, { 'chains.artisan': ['whatsapp', 'email', 'sms'] })),
   'delivery_rule_version_whatsapp_falls_to_sms');
no('V21', 'n', 'delivery_rule_version', w(ruleV(2), cat(0, { throttle_window_seconds: I(0) })),
   'delivery_rule_version_throttle_positive');
no('V22', 'n', 'delivery_rule_version', w(ruleV(2), { 'quiet_hours.start_minute': I(1440) }),
   'delivery_rule_version_quiet_hours_range');
no('V23', 'n', 'delivery_rule_version', w(ruleV(2), { 'quiet_hours.end_minute': I(1320) }),
   'delivery_rule_version_quiet_hours_not_empty');
ok('V24', 'n', 'delivery_rule_version', w(ruleV(2), { quiet_hours: DEL,
   categories: [CATS[0], CATS[1], CATS[2],
     { name: 'payout_confirmation', purpose: 'transactional', is_urgent: false,
       allows_opt_out: false, chains: { artisan: ['sms'] } }] }));
dup('V25', 'n', 'delivery_rule_version', w(ruleV(3), { version: I(2) }),
    'delivery_rule_version_one_per_number');
dup('V26', 'n', 'delivery_rule_version', w(ruleV(3), { effective_from: at(-598),
    approved_at: at(-598) }), 'delivery_rule_version_by_instant');
// Permanent: no credential in the database edits or removes a version.
denied('V27', function () { return DBS.n.delivery_rule_version.update({ _id: RV._id },
  { $set: { 'categories.0.is_urgent': false } }); });
denied('V28', function () { return DBS.nm.delivery_rule_version.update({ _id: RV._id },
  { $set: { 'categories.0.is_urgent': false } }); });
denied('V29', function () { return DBS.n.delivery_rule_version.remove({ _id: RV._id }); });
denied('V30', function () { return DBS.nm.delivery_rule_version.remove({ _id: RV._id }); });
// Read by explicit instant: the newest version effective at or before it.
check('V31', DBS.n.delivery_rule_version.find({ rule_set: 'notification.delivery',
  effective_from: { $lte: at(-599) } }).sort({ effective_from: -1 }).limit(1).next().version == 1 &&
  DBS.n.delivery_rule_version.find({ rule_set: 'notification.delivery',
  effective_from: { $lte: at(0) } }).sort({ effective_from: -1 }).limit(1).next().version == 2,
  'read by instant');

// ── M · template_version ──────────────────────────────────────────────────────
function tpl(n, key, channel, locale, v, params, body) {
  return { _id: u(200 + n), template_key: key, category: key === 'order.paid.artisan' ?
    'sale_alert' : 'order_update', channel: channel, locale: locale, version: I(v),
    effective_from: at(-500 + n), approved_at: at(-500 + n), is_withdrawn: false,
    body: body, params: params,
    preview: { previewed_by: P(4), previewed_at: at(-501 + n), rendered_sha256: SHA },
    authored_by: P(3), approved_by: P(4), is_synthetic: false };
}
var ART_PARAMS = ['order', 'amount_minor'];
var HI = 'नया ऑर्डर {{order}} · ₹{{amount_minor}}';
var T_INAPP = tpl(1, 'order.paid.artisan', 'in_app', 'hi_IN', 1, ART_PARAMS, HI);
var T_WA = tpl(2, 'order.paid.artisan', 'whatsapp', 'hi_IN', 1, ART_PARAMS, HI);
var T_SMS = tpl(3, 'order.paid.artisan', 'sms', 'hi_IN', 1, ART_PARAMS, HI);
ok('M01', 'n', 'template_version', T_INAPP);
ok('M02', 'n', 'template_version', T_WA);
ok('M03', 'n', 'template_version', T_SMS);
var TB = tpl(9, 'order.update.buyer', 'email', 'en_IN', 1, ['order'], 'Order {{order}} has shipped');
no('M04', 'n', 'template_version', w(TB, { draft: true }), 'template_version_shape');
no('M05', 'n', 'template_version', w(TB, { _id: 't9' }), 'template_version_id_format');
no('M06', 'n', 'template_version', w(TB, { template_key: 'OrderUpdate' }), 'template_version_key_format');
no('M07', 'n', 'template_version', w(TB, { category: 'Order Update' }), 'template_version_category_format');
no('M08', 'n', 'template_version', w(TB, { channel: 'fax' }), 'template_version_channel_vocabulary');
no('M09', 'n', 'template_version', w(TB, { locale: 'fr_FR' }), 'template_version_locale_vocabulary');
no('M10', 'n', 'template_version', w(TB, { version: I(0) }), 'template_version_number_positive');
no('M11', 'n', 'template_version', w(TB, { effective_from: at(1) }), 'template_version_effective_at_approval');
no('M12', 'n', 'template_version', w(TB, { authored_by: P(4) }), 'template_version_approver_differs');
no('M13', 'n', 'template_version', w(TB, { authored_by: 'ops@kalakar' }), 'template_version_actor_format');
no('M14', 'n', 'template_version', w(TB, { preview: DEL }), 'template_version_live_has_text');
no('M15', 'n', 'template_version', w(TB, { is_withdrawn: true }), 'template_version_withdrawn_is_bare');
no('M16', 'n', 'template_version', w(TB, { body: '   ', params: [] }), 'template_version_body_not_blank');
no('M17', 'n', 'template_version', w(TB, { params: ['Order'], body: 'Order {{Order}}' }),
   'template_version_param_format');
no('M18', 'n', 'template_version', w(TB, { params: ['order', 'order'] }), 'template_version_params_distinct');
no('M19', 'n', 'template_version', w(TB, { params: ['order', 'ship_date'] }), 'template_version_params_in_body');
no('M20', 'n', 'template_version', w(TB, { 'preview.previewed_by': P(5) }),
   'template_version_preview_by_approver');
no('M21', 'n', 'template_version', w(TB, { 'preview.previewed_at': at(0) }),
   'template_version_preview_before_approval');
no('M22', 'n', 'template_version', w(TB, { 'preview.rendered_sha256': 'abc' }),
   'template_version_preview_digest');
ok('M23', 'n', 'template_version', TB);
// Retiring a template is a bare, withdrawn version — approved by two people.
ok('M24', 'n', 'template_version', w(tpl(10, 'order.update.buyer', 'email', 'en_IN', 2, [], 'x'),
   { is_withdrawn: true, body: DEL, params: DEL, preview: DEL }));
dup('M25', 'n', 'template_version', w(TB, { _id: u(299) , effective_from: at(77),
    approved_at: at(77), 'preview.previewed_at': at(70) }), 'template_version_one_per_number');
dup('M26', 'n', 'template_version', w(TB, { _id: u(298), version: I(3) }),
    'template_version_by_instant');
denied('M27', function () { return DBS.n.template_version.update({ _id: T_WA._id },
  { $set: { body: 'changed after it was read' } }); });
denied('M28', function () { return DBS.nm.template_version.update({ _id: T_WA._id },
  { $set: { body: 'changed after it was read' } }); });
denied('M29', function () { return DBS.n.template_version.remove({ _id: T_WA._id }); });

// ── R · channel_preference, consent_mirror ───────────────────────────────────
var ARTISAN = u(300), BUYER = u(301), BUYER2 = u(302);
var PREF = { _id: BUYER, recipient_kind: 'buyer', locale: 'en_IN', timezone: 'Asia/Kolkata',
  opted_out_categories: [], version: I(1), updated_at: at(0) };
ok('R01', 'n', 'channel_preference', PREF);
ok('R02', 'n', 'channel_preference', w(PREF, { _id: ARTISAN, recipient_kind: 'artisan',
  locale: 'hi_IN' }));
no('R03', 'n', 'channel_preference', w(PREF, { _id: BUYER2, mute: true }), 'channel_preference_shape');
no('R04', 'n', 'channel_preference', w(PREF, { _id: 'buyer-2' }), 'channel_preference_id_format');
no('R05', 'n', 'channel_preference', w(PREF, { _id: BUYER2, recipient_kind: 'guest' }),
   'channel_preference_kind_vocabulary');
no('R06', 'n', 'channel_preference', w(PREF, { _id: BUYER2, locale: 'ta_IN' }),
   'channel_preference_locale_vocabulary');
no('R07', 'n', 'channel_preference', w(PREF, { _id: BUYER2, timezone: '+05:30' }),
   'channel_preference_timezone_format');
no('R08', 'n', 'channel_preference', w(PREF, { _id: BUYER2, opted_out_categories: ['New Collections'] }),
   'channel_preference_opt_out_format');
no('R09', 'n', 'channel_preference', w(PREF, { _id: BUYER2,
   opted_out_categories: ['new_collections', 'new_collections'] }), 'channel_preference_opt_out_distinct');
no('R10', 'n', 'channel_preference', w(PREF, { _id: BUYER2, opted_out_categories:
   ['a_a', 'b_b', 'c_c', 'd_d', 'e_e', 'f_f', 'g_g'] }), 'channel_preference_opt_out_bounded');
no('R11', 'n', 'channel_preference', w(PREF, { _id: BUYER2, version: I(0) }),
   'channel_preference_version_positive');
okUpd('R12', 'n', 'channel_preference', { _id: BUYER, version: I(1) },
      { $set: { opted_out_categories: ['new_collections'], version: I(2), updated_at: at(1) } }, 1);
noUpd('R13', 'n', 'channel_preference', { _id: BUYER },
      { $set: { timezone: 'IST' } }, 'channel_preference_timezone_format');

function mirror(p, purpose, seq, decision, ev) {
  return { _id: p + '.' + purpose, principal_id: p, purpose: purpose, decision: decision,
    vault_consent_seq: I(seq), notice_version: I(1), source_event_id: u(ev), updated_at: at(seq) };
}
var MIR = mirror(BUYER, 'marketing', 2, 'granted', 950);
ok('R14', 'n', 'consent_mirror', MIR);
var MIR2 = mirror(BUYER2, 'marketing', 1, 'granted', 951);
no('R15', 'n', 'consent_mirror', w(MIR2, { channel: 'web' }), 'consent_mirror_shape');
no('R16', 'n', 'consent_mirror', w(MIR2, { source_event_id: 'evt' }), 'consent_mirror_id_format');
no('R17', 'n', 'consent_mirror', w(MIR2, { _id: BUYER2 }), 'consent_mirror_key_is_principal_purpose');
no('R18', 'n', 'consent_mirror', w(MIR2, { purpose: 'transactional', _id: BUYER2 + '.transactional' }),
   'consent_mirror_purpose_vocabulary');
no('R19', 'n', 'consent_mirror', w(MIR2, { decision: 'maybe' }), 'consent_mirror_decision_vocabulary');
no('R20', 'n', 'consent_mirror', w(MIR2, { vault_consent_seq: I(0) }), 'consent_mirror_numbers_positive');
// The consumer's upsert, filtered on the sequence: newer replaces, older is
// refused by the primary key — out-of-order delivery with no code path to forget.
function mirrorUpsert(m) {
  return DBS.n.consent_mirror.update({ _id: m._id, vault_consent_seq: { $lt: m.vault_consent_seq } },
    m, { upsert: true });
}
check('R21', codeOf(function () { return mirrorUpsert(mirror(BUYER, 'marketing', 3, 'withdrawn', 952)); }).code === 0 &&
  DBS.n.consent_mirror.findOne({ _id: BUYER + '.marketing' }).decision === 'withdrawn', 'newer applied');
(function () {
  var r = codeOf(function () { return mirrorUpsert(mirror(BUYER, 'marketing', 2, 'granted', 950)); });
  report('R22', r.code === 11000 && DBS.n.consent_mirror.findOne({ _id: BUYER + '.marketing' })
    .vault_consent_seq == 3, 'older event must be refused by the key, got ' + r.code);
})();
check('R23', codeOf(function () { return mirrorUpsert(mirror(BUYER, 'marketing', 4, 'granted', 953)); }).code === 0,
  're-grant applied');

// ── Q · suppression_entry ─────────────────────────────────────────────────────
var SUP = { _id: u(400), contact_kind: 'email', digest: SHA, pepper: 'suppression',
  reason_code: 'NOTIFY.PRINCIPAL_ERASED', dsar_ref: 'dsar_' + cr(1),
  recorded_by: 'system:notification.suppression_recorder', recorded_at: at(0) };
ok('Q01', 'n', 'suppression_entry', SUP);
ok('Q02', 'n', 'suppression_entry', w(SUP, { _id: u(401), contact_kind: 'phone' }));
var SUP3 = w(SUP, { _id: u(403), digest: 'cc' + SHA.slice(2) });
no('Q03', 'n', 'suppression_entry', w(SUP3, { principal_id: BUYER }), 'suppression_entry_shape');
no('Q04', 'n', 'suppression_entry', w(SUP3, { _id: 's3' }), 'suppression_entry_id_format');
no('Q05', 'n', 'suppression_entry', w(SUP3, { contact_kind: 'postal_address' }),
   'suppression_entry_kind_vocabulary');
no('Q06', 'n', 'suppression_entry', w(SUP3, { digest: 'not-a-digest' }), 'suppression_entry_digest_format');
no('Q07', 'n', 'suppression_entry', w(SUP3, { pepper: 'email_bidx_v1' }),
   'suppression_entry_pepper_is_suppression');
no('Q08', 'n', 'suppression_entry', w(SUP3, { reason_code: 'NOTIFY.UNSUBSCRIBED' }),
   'suppression_entry_reason_vocabulary');
no('Q09', 'n', 'suppression_entry', w(SUP3, { dsar_ref: DEL }), 'suppression_entry_erasure_cites_request');
no('Q10', 'n', 'suppression_entry', w(SUP3, { reason_code: 'NOTIFY.SPAM_COMPLAINT' }),
   'suppression_entry_complaint_cites_provider');
no('Q11', 'n', 'suppression_entry', w(SUP3, { dsar_ref: 'dsar_42' }), 'suppression_entry_dsar_format');
no('Q12', 'n', 'suppression_entry', w(SUP3, { reason_code: 'NOTIFY.SPAM_COMPLAINT', dsar_ref: DEL,
   provider_ref: '  ' }), 'suppression_entry_provider_not_blank');
no('Q13', 'n', 'suppression_entry', w(SUP3, { recorded_by: P(9) }), 'suppression_entry_recorder_format');
ok('Q14', 'n', 'suppression_entry', w(SUP3, { reason_code: 'NOTIFY.SPAM_COMPLAINT', dsar_ref: DEL,
   provider_ref: 'ses-complaint-7f3a' }));
dup('Q15', 'n', 'suppression_entry', w(SUP, { _id: u(404) }), 'suppression_entry_one_per_contact');
// Survives erasure: nothing in the database can lift an entry.
denied('Q16', function () { return DBS.n.suppression_entry.remove({ _id: SUP._id }); });
denied('Q17', function () { return DBS.nm.suppression_entry.remove({ _id: SUP._id }); });
denied('Q18', function () { return DBS.nm.suppression_entry.update({ _id: SUP._id },
  { $set: { reason_code: 'NOTIFY.SPAM_COMPLAINT' } }); });

// ── N · notification ──────────────────────────────────────────────────────────
var EV = u(900);
function nq(n, ev) {           // queued: an artisan's sale alert, chain whatsapp→sms
  ev = ev || u(900 + n);
  return { _id: u(500 + n), dedup_key: ev + '/' + ARTISAN + '/sale_alert', source_event_id: ev,
    source_event_type: 'OrderPaid', recipient_principal_id: ARTISAN, recipient_kind: 'artisan',
    category: 'sale_alert', purpose: 'transactional', is_urgent: true, rule_version: I(1),
    in_app: { template_key: 'order.paid.artisan', template_version: I(1), locale: 'hi_IN' },
    params: [{ name: 'order', value: 'order_' + cr(7) }, { name: 'amount_minor', value: '110500' }],
    state: 'queued', chain: ['whatsapp', 'sms'], version: I(1), created_at: at(10),
    updated_at: at(10), is_synthetic: false };
}
function started(d) { return w(d, { state: 'dispatching', chain_started_at: at(11),
  sms_due_at: at(21), ops_flag_due_at: at(71), version: I(2), updated_at: at(11) }); }
var NQ = nq(0), ND = started(nq(0));
var NV = w(ND, { state: 'delivered', delivered_channel: 'whatsapp', delivered_at: at(12) });
var NE = w(ND, { state: 'escalated', ops_flagged_at: at(71), reason_code: 'NOTIFY.CHAIN_EXHAUSTED' });
var NH = w(NQ, { state: 'held', hold: { reason: 'throttle', release_at: at(70) } });
var NM = w(NQ, { state: 'merged', chain: DEL, merged_into: u(777) });
var NI = w(NQ, { state: 'in_app_only', chain: DEL, reason_code: 'NOTIFY.OPTED_OUT' });
[['N01', NQ], ['N02', ND], ['N03', NV], ['N04', NE], ['N05', NH], ['N06', NM], ['N07', NI]]
  .forEach(function (x, i) {
    var ev = u(980 + i);
    ok(x[0], 'n', 'notification', w(x[1], { _id: u(560 + i), source_event_id: ev,
      dedup_key: ev + '/' + ARTISAN + '/sale_alert' }));
  });
no('N08', 'n', 'notification', w(NQ, { recipient_phone: tok(1) }), 'notification_shape');
no('N09', 'n', 'notification', w(NM, { merged_into: 'head' }), 'notification_id_format');
no('N10', 'n', 'notification', w(NQ, { dedup_key: EV }), 'notification_dedup_key_derived');
no('N11', 'n', 'notification', w(NQ, { source_event_type: 'order_paid' }), 'notification_event_type_format');
no('N12', 'n', 'notification', w(NQ, { recipient_kind: 'vendor' }), 'notification_kind_vocabulary');
no('N13', 'n', 'notification', w(NQ, { category: 'Sale', dedup_key: EV + '/' + ARTISAN + '/Sale' }),
   'notification_category_format');
no('N14', 'n', 'notification', w(NQ, { purpose: 'promotional' }), 'notification_purpose_vocabulary');
no('N15', 'n', 'notification', w(NQ, { state: 'sent' }), 'notification_state_vocabulary');
no('N16', 'n', 'notification', w(NQ, { 'in_app.template_key': 'OrderPaid' }),
   'notification_template_key_format');
no('N17', 'n', 'notification', w(NQ, { 'in_app.locale': 'hi' }), 'notification_locale_vocabulary');
no('N18', 'n', 'notification', w(NQ, { rule_version: I(0) }), 'notification_numbers_positive');
no('N19', 'n', 'notification', w(NQ, { purpose: 'marketing' }), 'notification_consent_when_refusable');
no('N20', 'n', 'notification', w(NQ, { consent: { vault_consent_seq: I(4) } }),
   'notification_transactional_has_no_consent');
no('N21', 'n', 'notification', w(NQ, { 'params.0.name': 'Order' }), 'notification_param_name_format');
no('N22', 'n', 'notification', w(NQ, { 'params.1.name': 'order', 'params.1.value': 'order_' + cr(8) }),
   'notification_param_names_distinct');
no('N23', 'n', 'notification', w(NQ, { 'params.0.value': 'Devi Sharma, Chamba' }),
   'notification_param_values_not_personal');
no('N24', 'n', 'notification', w(NQ, { 'params.1.name': 'contact' , 'params.1.value': '9876543210' }),
   'notification_amount_named_minor');
no('N25', 'n', 'notification', w(NQ, { 'params.1.name': 'born', 'params.1.value': '1984-03-11' }),
   'notification_date_named_date');
no('N26', 'n', 'notification', w(NQ, { chain: ['pigeon'] }), 'notification_chain_vocabulary');
no('N27', 'n', 'notification', w(NQ, { chain: ['sms', 'sms'] }), 'notification_chain_distinct');
no('N28', 'n', 'notification', w(NQ, { chain: ['whatsapp', 'email'] }), 'notification_whatsapp_falls_to_sms');
no('N29', 'n', 'notification', w(NQ, { chain: DEL }), 'notification_chain_when_sending');
no('N30', 'n', 'notification', w(NI, { chain: ['sms'] }), 'notification_no_chain_when_internal');
no('N31', 'n', 'notification', w(NQ, { state: 'held' }), 'notification_held_has_hold');
no('N32', 'n', 'notification', w(NQ, { hold: { reason: 'throttle', release_at: at(70) } }),
   'notification_hold_only_when_held');
no('N33', 'n', 'notification', w(NH, { 'hold.reason': 'maintenance' }), 'notification_hold_reason_vocabulary');
no('N34', 'n', 'notification', w(NH, { 'hold.reason': 'quiet_hours' }),
   'notification_urgent_ignores_quiet_hours');
ok('N35', 'n', 'notification', w(NH, { _id: u(570), is_urgent: false, 'hold.reason': 'quiet_hours',
   source_event_id: u(990), dedup_key: u(990) + '/' + ARTISAN + '/sale_alert' }));
no('N36', 'n', 'notification', w(ND, { chain_started_at: DEL }), 'notification_dispatch_started');
no('N37', 'n', 'notification', w(NQ, { ops_flag_due_at: at(71) }), 'notification_unstarted_is_bare');
no('N38', 'n', 'notification', w(ND, { ops_flag_due_at: at(70) }), 'notification_ops_flag_at_one_hour');
no('N39', 'n', 'notification', w(ND, { sms_due_at: at(31) }), 'notification_sms_at_ten_minutes');
no('N40', 'n', 'notification', w(ND, { sms_due_at: DEL }), 'notification_whatsapp_first_has_sms_due');
no('N41', 'n', 'notification', w(ND, { chain: ['sms'] }), 'notification_sms_due_only_when_whatsapp_first');
no('N42', 'n', 'notification', w(NV, { delivered_at: DEL }), 'notification_delivered_recorded');
no('N43', 'n', 'notification', w(ND, { delivered_channel: 'whatsapp' }),
   'notification_delivery_only_when_delivered');
no('N44', 'n', 'notification', w(NV, { delivered_channel: 'email' }), 'notification_delivered_channel_in_chain');
no('N45', 'n', 'notification', w(NV, { delivered_at: at(5) }), 'notification_delivered_after_start');
no('N46', 'n', 'notification', w(NE, { reason_code: 'NOTIFY.OPTED_OUT' }), 'notification_escalated_recorded');
no('N47', 'n', 'notification', w(NE, { ops_flagged_at: at(50) }), 'notification_ops_flag_not_early');
no('N48', 'n', 'notification', w(ND, { ops_flagged_at: at(80) }), 'notification_ops_flag_only_when_escalated');
no('N49', 'n', 'notification', w(NM, { merged_into: DEL }), 'notification_merged_names_head');
no('N50', 'n', 'notification', w(NQ, { merged_into: u(777) }), 'notification_merged_into_only_when_merged');
no('N51', 'n', 'notification', w(NM, { merged_into: NM._id }), 'notification_merged_not_self');
no('N52', 'n', 'notification', w(NI, { reason_code: 'NOTIFY.CHAIN_EXHAUSTED' }),
   'notification_in_app_only_reasoned');
no('N53', 'n', 'notification', w(NQ, { reason_code: 'NOTIFY.OPTED_OUT' }),
   'notification_reason_only_when_terminal');
no('N54', 'n', 'notification', w(NQ, { read_at: at(5) }), 'notification_read_after_creation');
no('N55', 'n', 'notification', w(NQ, { updated_at: at(5) }), 'notification_time_order');
// A buyer's marketing message, pinned to the consent the dispatcher checked.
ok('N56', 'n', 'notification', { _id: u(580), dedup_key: u(995) + '/' + BUYER + '/new_collections',
  source_event_id: u(995), source_event_type: 'CollectionChanged', recipient_principal_id: BUYER,
  recipient_kind: 'buyer', category: 'new_collections', purpose: 'marketing', is_urgent: false,
  rule_version: I(1), consent: { vault_consent_seq: I(4) },
  in_app: { template_key: 'order.update.buyer', template_version: I(1), locale: 'en_IN' },
  params: [{ name: 'order', value: 'coll_' + cr(3) }], state: 'in_app_only',
  reason_code: 'NOTIFY.SUPPRESSED', version: I(1), created_at: at(10), updated_at: at(10),
  is_synthetic: false });
// A QC failure tells the artisan why: a reason code is a fourth parameter shape.
ok('N61', 'n', 'notification', w(NQ, { _id: u(581), source_event_id: u(996), source_event_type: 'QCFailed',
   dedup_key: u(996) + '/' + ARTISAN + '/sale_alert',
   params: [{ name: 'piece', value: 'piece_' + cr(4) }, { name: 'reason', value: 'QC.MATERIAL_MISMATCH' }] }));
no('N62', 'n', 'notification', w(NQ, { 'params.0.value': 'QC.material mismatch' }),
   'notification_param_values_not_personal');
// One notification per event, recipient and category: a redelivered OrderPaid
// cannot message twice.
dup('N57', 'n', 'notification', w(NQ, { _id: u(599), source_event_id: u(980),
    dedup_key: u(980) + '/' + ARTISAN + '/sale_alert' }), 'notification_once_per_event');
// The update path is guarded exactly as the insert is.
noUpd('N58', 'n', 'notification', { _id: u(560) }, { $set: { state: 'dispatching' } },
      'notification_dispatch_started');
noUpd('N59', 'n', 'notification', { _id: u(560) }, { $set: { 'params.0.value': '+91 98765 43210' } },
      'notification_param_values_not_personal');
// The recipient marks it read, in any state.
okUpd('N60', 'n', 'notification', { _id: u(563) }, { $set: { read_at: at(90), updated_at: at(90) } }, 1);

// ── A · delivery_attempt ──────────────────────────────────────────────────────
function att(n, nid, channel, extra) {
  var d = { _id: u(600 + n), notification_id: nid, channel: channel, purpose: 'transactional',
    template_key: 'order.paid.artisan', template_version: I(1), locale: 'hi_IN',
    send_key: nid + '/' + channel + '/order.paid.artisan@1', state: 'sending', tries: I(1),
    suppression_checked: false, version: I(1), created_at: at(11), updated_at: at(11) };
  return w(d, extra || {});
}
var AS = att(0, u(500), 'whatsapp');
var AA = w(AS, { state: 'accepted', provider_message_id: 'wamid.HBgM', accepted_at: at(11),
  version: I(2) });
var AV = w(AA, { state: 'delivered', delivered_at: at(12), version: I(3) });
var AF = w(AS, { state: 'failed', failed_at: at(12), reason_code: 'NOTIFY.UNDELIVERABLE',
  version: I(2) });
[['A01', AS], ['A02', AA], ['A03', AV], ['A04', AF]].forEach(function (x, i) {
  var nid = u(510 + i);
  ok(x[0], 'n', 'delivery_attempt', w(x[1], { _id: u(610 + i), notification_id: nid,
    send_key: nid + '/whatsapp/order.paid.artisan@1' }));
});
no('A05', 'n', 'delivery_attempt', w(AS, { phone: tok(2) }), 'delivery_attempt_shape');
no('A06', 'n', 'delivery_attempt', w(AS, { _id: 'a0' }), 'delivery_attempt_id_format');
no('A07', 'n', 'delivery_attempt', w(AS, { channel: 'in_app',
   send_key: u(500) + '/in_app/order.paid.artisan@1' }), 'delivery_attempt_channel_vocabulary');
no('A08', 'n', 'delivery_attempt', w(AS, { purpose: 'promotional' }), 'delivery_attempt_purpose_vocabulary');
no('A09', 'n', 'delivery_attempt', w(AS, { template_key: 'OrderPaid',
   send_key: u(500) + '/whatsapp/OrderPaid@1' }), 'delivery_attempt_template_key_format');
no('A10', 'n', 'delivery_attempt', w(AS, { locale: 'hindi' }), 'delivery_attempt_locale_vocabulary');
no('A11', 'n', 'delivery_attempt', w(AS, { tries: I(0) }), 'delivery_attempt_numbers_positive');
no('A12', 'n', 'delivery_attempt', w(AS, { send_key: u(500) + '/whatsapp/order.paid.artisan@2' }),
   'delivery_attempt_send_key_derived');
no('A13', 'n', 'delivery_attempt', w(AS, { state: 'queued' }), 'delivery_attempt_state_vocabulary');
no('A14', 'n', 'delivery_attempt', w(AS, { purpose: 'marketing' }),
   'delivery_attempt_refusable_checked_suppression');
no('A15', 'n', 'delivery_attempt', w(AS, { accepted_at: at(11) }), 'delivery_attempt_sending_is_bare');
no('A16', 'n', 'delivery_attempt', w(AA, { next_try_at: at(13) }),
   'delivery_attempt_next_try_only_when_sending');
no('A17', 'n', 'delivery_attempt', w(AA, { provider_message_id: DEL }), 'delivery_attempt_accepted_recorded');
no('A18', 'n', 'delivery_attempt', w(AV, { delivered_at: DEL }), 'delivery_attempt_delivered_recorded');
no('A19', 'n', 'delivery_attempt', w(AA, { delivered_at: at(12) }),
   'delivery_attempt_delivery_only_when_delivered');
no('A20', 'n', 'delivery_attempt', w(AF, { reason_code: DEL }), 'delivery_attempt_failed_recorded');
no('A21', 'n', 'delivery_attempt', w(AA, { failed_at: at(12) }), 'delivery_attempt_failure_only_when_failed');
no('A22', 'n', 'delivery_attempt', w(AF, { reason_code: 'NOTIFY.FAILED' }), 'delivery_attempt_reason_vocabulary');
no('A23', 'n', 'delivery_attempt', w(AV, { delivered_at: at(10) }),
   'delivery_attempt_delivered_after_accepted');
no('A24', 'n', 'delivery_attempt', w(AA, { provider_message_id: ' ' }),
   'delivery_attempt_provider_ref_not_blank');
no('A25', 'n', 'delivery_attempt', w(AS, { updated_at: at(1) }), 'delivery_attempt_time_order');
ok('A26', 'n', 'delivery_attempt', w(AS, { _id: u(620), notification_id: u(520),
   send_key: u(520) + '/whatsapp/order.paid.artisan@1', purpose: 'marketing',
   suppression_checked: true }));
// The provider key is derived, so the same send twice is one document.
dup('A27', 'n', 'delivery_attempt', w(AS, { _id: u(621), notification_id: u(510),
    send_key: u(510) + '/whatsapp/order.paid.artisan@1' }), 'delivery_attempt_once_per_send');
// A transient failure retries the same document and the same key.
okUpd('A28', 'n', 'delivery_attempt', { _id: u(610), state: 'sending', version: I(1) },
      { $set: { tries: I(2), next_try_at: at(13), version: I(2), updated_at: at(12) } }, 1);

// ═══════════════════════════════════════════════════════════════════════════════
// kalakar_support
// ═══════════════════════════════════════════════════════════════════════════════
// ── S · sla_rule_version ──────────────────────────────────────────────────────
function slaV(v) {
  return { _id: u(1500 + v), rule_set: 'support.sla', version: I(v), effective_from: at(-900 + v),
    approved_at: at(-900 + v), requested_by: P(11), approved_by: P(12), is_synthetic: false,
    classes: { standard: { first_response_minutes: I(60), resolution_minutes: I(1440) },
               grievance: { first_response_minutes: I(120), resolution_minutes: I(2880) } } };
}
var SV = slaV(1);
ok('S01', 's', 'sla_rule_version', SV);
no('S02', 's', 'sla_rule_version', w(slaV(2), { 'classes.vip': { first_response_minutes: I(5),
   resolution_minutes: I(60) } }), 'sla_rule_version_shape');
no('S03', 's', 'sla_rule_version', w(slaV(2), { _id: 'sla-2' }), 'sla_rule_version_id_format');
no('S04', 's', 'sla_rule_version', w(slaV(2), { rule_set: 'notification.delivery' }),
   'sla_rule_version_rule_set_is_own');
no('S05', 's', 'sla_rule_version', w(slaV(2), { version: I(-1) }), 'sla_rule_version_number_positive');
no('S06', 's', 'sla_rule_version', w(slaV(2), { approved_at: at(3) }), 'sla_rule_version_effective_at_approval');
no('S07', 's', 'sla_rule_version', w(slaV(2), { requested_by: P(12) }), 'sla_rule_version_approver_differs');
no('S08', 's', 'sla_rule_version', w(slaV(2), { approved_by: 'grievance-officer' }),
   'sla_rule_version_actor_format');
no('S09', 's', 'sla_rule_version', w(slaV(2), { 'classes.standard.first_response_minutes': I(0) }),
   'sla_rule_version_minutes_positive');
no('S10', 's', 'sla_rule_version', w(slaV(2), { 'classes.grievance.first_response_minutes': I(3000) }),
   'sla_rule_version_response_within_resolution');
no('S11', 's', 'sla_rule_version', w(slaV(2), { 'classes.grievance': DEL }), 'sla_rule_version_shape');
dup('S12', 's', 'sla_rule_version', w(slaV(3), { version: I(1) }), 'sla_rule_version_one_per_number');
denied('S13', function () { return DBS.s.sla_rule_version.update({ _id: SV._id },
  { $set: { 'classes.grievance.resolution_minutes': I(99999) } }); });
denied('S14', function () { return DBS.sm.sla_rule_version.remove({ _id: SV._id }); });

// ── T · ticket ────────────────────────────────────────────────────────────────
var REQ = u(1401);
var TA = { _id: u(1000), sla_class: 'standard', channel: 'assistant', requester_principal_id: REQ,
  context: { order_id: u(1600) }, state: 'assistant', is_escalated: false, is_anonymised: false,
  version: I(1), created_at: at(0), updated_at: at(0), is_synthetic: false };
var SLA1 = { rule_version: I(1), first_response_minutes: I(60), resolution_minutes: I(1440),
  first_response_due_at: at(65), resolution_due_at: at(1445) };
var TO = w(TA, { state: 'open', opened_at: at(5), sla: SLA1, is_escalated: true,
  escalation: { reason_code: 'SUPPORT.CUSTOMER_REQUESTED', escalated_at: at(5) },
  version: I(2), updated_at: at(5) });
var TW = w(TO, { state: 'awaiting_customer', assignee_id: P(21), first_responded_at: at(20),
  version: I(3), updated_at: at(20) });
var TR = w(TW, { state: 'resolved', resolved_at: at(30), resolution_code: 'SUPPORT.ANSWERED',
  version: I(4), updated_at: at(30) });
var TC = w(TR, { state: 'closed', closed_at: at(40), close_reason_code: 'SUPPORT.RESOLVED',
  version: I(5), updated_at: at(40) });
var TSS = w(TA, { state: 'closed', closed_at: at(3), close_reason_code: 'SUPPORT.SELF_SERVED',
  version: I(2), updated_at: at(3) });
var LATER = new Date(at(40).getTime() + 1096 * 86400000);
var TX = w(TC, { is_anonymised: true, anonymised_at: LATER, requester_principal_id: DEL,
  assignee_id: DEL, updated_at: LATER, version: I(6) });
var TG = w(TA, { _id: u(1009), sla_class: 'grievance', channel: 'web', state: 'open',
  opened_at: at(5), context: { dsar_request_id: u(1700) }, version: I(1),
  sla: { rule_version: I(1), first_response_minutes: I(120), resolution_minutes: I(2880),
         first_response_due_at: at(125), resolution_due_at: at(2885) } });
var TOW = w(TO, { channel: 'web', is_escalated: false, escalation: DEL, sla: DEL });
[['T01', TA], ['T02', TO], ['T03', TW], ['T04', TR], ['T05', TC], ['T06', TSS], ['T07', TX],
 ['T08', TG], ['T09', TOW]].forEach(function (x, i) {
  ok(x[0], 's', 'ticket', w(x[1], { _id: u(1040 + i) }));
});
ok('T10', 's', 'ticket', w(TA, { _id: u(1050), requester_principal_id: DEL,
   requester_email_token: tok(31), channel: 'assistant' }));
no('T11', 's', 'ticket', w(TA, { requester_email: 'devi@example.in' }), 'ticket_shape');
no('T12', 's', 'ticket', w(TA, { 'context.order_id': 'order_' + cr(5) }), 'ticket_id_format');
no('T49', 's', 'ticket', w(TA, { 'context.payout_id': 'po_' + cr(5) }), 'ticket_id_format');
no('T13', 's', 'ticket', w(TA, { sla_class: 'priority' }), 'ticket_class_vocabulary');
no('T14', 's', 'ticket', w(TO, { channel: 'fax' }), 'ticket_channel_vocabulary');
no('T15', 's', 'ticket', w(TA, { state: 'new' }), 'ticket_state_vocabulary');
no('T16', 's', 'ticket', w(TA, { requester_principal_id: DEL }), 'ticket_requester_named');
no('T17', 's', 'ticket', w(TA, { requester_email_token: tok(31) }), 'ticket_requester_once');
no('T18', 's', 'ticket', w(TA, { requester_principal_id: DEL, requester_email_token: 'tok_devi' }),
   'ticket_token_format');
no('T19', 's', 'ticket', w(TA, { sla_class: 'grievance' }), 'ticket_grievance_never_assistant');
no('T20', 's', 'ticket', w(TA, { channel: 'web' }), 'ticket_assistant_channel');
no('T21', 's', 'ticket', w(TA, { assignee_id: P(21) }), 'ticket_assistant_is_bare');
no('T22', 's', 'ticket', w(TOW, { opened_at: DEL }), 'ticket_opened_recorded');
no('T23', 's', 'ticket', w(TSS, { sla: SLA1 }), 'ticket_sla_only_when_opened');
no('T24', 's', 'ticket', w(TO, { 'sla.first_response_minutes': I(0), 'sla.first_response_due_at': at(5) }),
   'ticket_sla_minutes_positive');
no('T25', 's', 'ticket', w(TO, { 'sla.resolution_due_at': at(1446) }), 'ticket_sla_due_from_pinned_minutes');
no('T26', 's', 'ticket', w(TSS, { first_responded_at: at(2) }), 'ticket_first_response_only_when_opened');
no('T27', 's', 'ticket', w(TW, { first_responded_at: at(4) }), 'ticket_first_response_after_open');
no('T28', 's', 'ticket', w(TO, { escalation: DEL }), 'ticket_escalation_recorded');
no('T29', 's', 'ticket', w(TOW, { escalation: { reason_code: 'SUPPORT.AGENT_ESCALATED',
   escalated_at: at(6) } }), 'ticket_escalation_only_when_escalated');
no('T30', 's', 'ticket', w(TO, { 'escalation.reason_code': 'SUPPORT.ANGRY' }),
   'ticket_escalation_reason_vocabulary');
no('T31', 's', 'ticket', w(TO, { sla_breached_at: at(64) }), 'ticket_breach_after_due');
no('T32', 's', 'ticket', w(TOW, { sla_breached_at: at(64) }), 'ticket_breach_after_due');
ok('T33', 's', 'ticket', w(TO, { _id: u(1051), sla_breached_at: at(66) }));
no('T34', 's', 'ticket', w(TR, { resolution_code: DEL }), 'ticket_resolved_recorded');
no('T35', 's', 'ticket', w(TW, { resolved_at: at(30) }), 'ticket_resolution_only_when_resolved');
no('T36', 's', 'ticket', w(TR, { resolution_code: 'SUPPORT.FIXED' }), 'ticket_resolution_vocabulary');
no('T37', 's', 'ticket', w(TC, { close_reason_code: DEL }), 'ticket_closed_recorded');
no('T38', 's', 'ticket', w(TR, { closed_at: at(40) }), 'ticket_close_only_when_closed');
no('T39', 's', 'ticket', w(TC, { close_reason_code: 'SUPPORT.SELF_SERVED' }), 'ticket_human_close_reason');
no('T40', 's', 'ticket', w(TSS, { close_reason_code: 'SUPPORT.RESOLVED' }), 'ticket_self_close_reason');
no('T41', 's', 'ticket', w(TR, { is_anonymised: true, anonymised_at: LATER,
   requester_principal_id: DEL, assignee_id: DEL }), 'ticket_anonymised_only_when_closed');
no('T42', 's', 'ticket', w(TX, { requester_principal_id: REQ }), 'ticket_anonymised_has_no_requester');
no('T43', 's', 'ticket', w(TX, { anonymised_at: DEL }), 'ticket_anonymised_recorded');
no('T44', 's', 'ticket', w(TC, { anonymised_at: LATER }), 'ticket_anonymised_at_only_when_anonymised');
no('T45', 's', 'ticket', w(TX, { anonymised_at: new Date(at(40).getTime() + 1095 * 86400000) }),
   'ticket_anonymised_not_before_three_years');
no('T46', 's', 'ticket', w(TW, { assignee_id: 'agent.meera' }), 'ticket_assignee_format');
no('T47', 's', 'ticket', w(TA, { version: I(0) }), 'ticket_version_positive');
no('T48', 's', 'ticket', w(TA, { updated_at: at(-1) }), 'ticket_time_order');

// ── K · ticket_message, and the assistant's boundary ──────────────────────────
var TID = u(1040);                 // the assistant-state ticket accepted at T01
var ASSIST = 'system:support.assistant';
var KC = { _id: u(1100), ticket_id: TID, seq: I(1), author_kind: 'customer', author_id: P(401),
  kind: 'message', body_token: tok(41), posted_at: at(1) };
var KA = { _id: u(1101), ticket_id: TID, seq: I(2), author_kind: 'assistant', author_id: ASSIST,
  kind: 'answer', body_token: tok(42), answer_topic: 'shipping',
  citation: { source_kind: 'help_article', source_id: u(1300), source_version: I(1) },
  offers_escalation: true, posted_at: at(2) };
var KR = { _id: u(1102), ticket_id: TID, seq: I(3), author_kind: 'assistant', author_id: ASSIST,
  kind: 'refusal', body_token: tok(43), refusal_intent: 'piece_authenticity',
  offers_escalation: true, posted_at: at(2) };
var KG = { _id: u(1103), ticket_id: TID, seq: I(4), author_kind: 'agent', author_id: P(21),
  kind: 'message', body_token: tok(44), posted_at: at(3) };
var KE = { _id: u(1104), ticket_id: TID, seq: I(5), author_kind: 'system',
  author_id: 'system:support.sla_sweeper', kind: 'event', system_code: 'SUPPORT.SLA_BREACHED',
  posted_at: at(3) };
var KO = w(KA, { answer_topic: 'order_status', citation: { source_kind: 'order', source_id: u(1600) } });
[KC, KA, KR, KG, KE].forEach(function (d, i) { ok('K0' + (i + 1), 's', 'ticket_message', d); });
ok('K06', 's', 'ticket_message', w(KO, { _id: u(1105), seq: I(6) }));
ok('K07', 's', 'ticket_message', w(KA, { _id: u(1106), seq: I(7), answer_topic: 'craft_education',
   citation: { source_kind: 'craft', source_id: u(1650) } }));
ok('K08', 's', 'ticket_message', w(KC, { _id: u(1107), seq: I(8), attachment_asset_id: u(1800) }));
var K9 = w(KC, { _id: u(1190), seq: I(90) });
no('K09', 's', 'ticket_message', w(K9, { body: 'my parcel arrived broken' }), 'ticket_message_shape');
no('K10', 's', 'ticket_message', w(K9, { attachment_asset_id: 'asset_' + cr(1) }), 'ticket_message_id_format');
no('K11', 's', 'ticket_message', w(K9, { seq: I(0) }), 'ticket_message_seq_positive');
no('K12', 's', 'ticket_message', w(K9, { author_kind: 'bot' }), 'ticket_message_author_vocabulary');
no('K13', 's', 'ticket_message', w(K9, { kind: 'note' }), 'ticket_message_kind_vocabulary');
no('K14', 's', 'ticket_message', w(K9, { author_kind: 'assistant', author_id: ASSIST }),
   'ticket_message_kind_fits_author');
no('K15', 's', 'ticket_message', w(K9, { author_kind: 'agent', author_id: 'guest' }),
   'ticket_message_author_fits_kind');
no('K16', 's', 'ticket_message', w(KA, { _id: u(1191), author_id: 'system:support.helper' }),
   'ticket_message_author_fits_kind');
no('K17', 's', 'ticket_message', w(K9, { body_token: DEL }), 'ticket_message_written_has_body');
no('K18', 's', 'ticket_message', w(KE, { _id: u(1192), system_code: DEL }), 'ticket_message_event_has_code');
no('K19', 's', 'ticket_message', w(KE, { _id: u(1192), body_token: tok(45) }), 'ticket_message_event_has_code');
no('K20', 's', 'ticket_message', w(K9, { system_code: 'SUPPORT.ESCALATED' }),
   'ticket_message_code_only_on_events');
no('K21', 's', 'ticket_message', w(K9, { body_token: 'my parcel arrived broken' }),
   'ticket_message_token_format');
no('K22', 's', 'ticket_message', w(KE, { _id: u(1192), system_code: 'SUPPORT.CUSTOMER_ANGRY' }),
   'ticket_message_system_code_vocabulary');
var KA9 = w(KA, { _id: u(1193), seq: I(91) });
no('K23', 's', 'ticket_message', w(KA9, { citation: DEL }), 'ticket_message_answer_cites');
no('K24', 's', 'ticket_message', w(KA9, { answer_topic: 'gift_ideas' }),
   'ticket_message_answer_topic_vocabulary');
no('K25', 's', 'ticket_message', w(KA9, { citation: { source_kind: 'blog', source_id: u(1300) } }),
   'ticket_message_source_vocabulary');
no('K26', 's', 'ticket_message', w(KA9, { answer_topic: 'order_status' }),
   'ticket_message_source_fits_topic');
no('K27', 's', 'ticket_message', w(KA9, { answer_topic: 'care',
   citation: { source_kind: 'craft', source_id: u(1650) } }), 'ticket_message_source_fits_topic');
no('K28', 's', 'ticket_message', w(KA9, { 'citation.source_version': DEL }),
   'ticket_message_article_cited_at_version');
no('K29', 's', 'ticket_message', w(KO, { _id: u(1193), 'citation.source_version': I(3) }),
   'ticket_message_version_only_for_articles');
no('K30', 's', 'ticket_message', w(KA9, { 'citation.source_version': I(0) }),
   'ticket_message_source_version_positive');
var KR9 = w(KR, { _id: u(1194), seq: I(92) });
no('K31', 's', 'ticket_message', w(KR9, { refusal_intent: DEL }), 'ticket_message_refusal_names_subject');
no('K32', 's', 'ticket_message', w(KR9, { refusal_intent: 'politics' }), 'ticket_message_refusal_vocabulary');
no('K33', 's', 'ticket_message', w(KR9, { offers_escalation: false }), 'ticket_message_refusal_offers_person');
no('K34', 's', 'ticket_message', w(KR9, { offers_escalation: DEL }), 'ticket_message_refusal_offers_person');
// A refusal that also answers is the confident wrong claim §10 is written against.
no('K35', 's', 'ticket_message', w(KR9, { citation: { source_kind: 'help_article',
   source_id: u(1300), source_version: I(1) } }), 'ticket_message_refusal_answers_nothing');
no('K36', 's', 'ticket_message', w(KA9, { refusal_intent: 'money_complaint' }),
   'ticket_message_answer_refuses_nothing');
no('K37', 's', 'ticket_message', w(K9, { offers_escalation: true }), 'ticket_message_human_is_plain');
no('K38', 's', 'ticket_message', w(KG, { _id: u(1195), attachment_asset_id: u(1800) }),
   'ticket_message_attachment_from_customer');
// Each forbidden subject is refused as an answer topic and accepted as a refusal.
['piece_authenticity', 'artisan_personal', 'price_negotiation', 'money_complaint'].forEach(function (r, i) {
  no('K' + (39 + i), 's', 'ticket_message', w(KA9, { answer_topic: r }),
     'ticket_message_answer_topic_vocabulary');
  ok('K' + (43 + i), 's', 'ticket_message', w(KR, { _id: u(1120 + i), seq: I(20 + i), refusal_intent: r }));
});
dup('K47', 's', 'ticket_message', w(KC, { _id: u(1196) }), 'ticket_message_one_per_seq');
// Permanent: a conversation is never edited, by anyone in the database.
denied('K48', function () { return DBS.s.ticket_message.update({ _id: KC._id },
  { $set: { body_token: tok(99) } }); });
denied('K49', function () { return DBS.sm.ticket_message.remove({ _id: KC._id }); });

// ── H · help_article_version ──────────────────────────────────────────────────
var HA = { _id: u(1310), article_id: u(1300), locale: 'en_IN', version: I(1),
  effective_from: at(-100), approved_at: at(-100), topic: 'shipping', is_withdrawn: false,
  title: 'How long does a village-held piece take?',
  body: 'A piece made in a village travels on its cluster\'s weekly batch…',
  authored_by: P(31), approved_by: P(32), is_synthetic: false };
ok('H01', 's', 'help_article_version', HA);
ok('H02', 's', 'help_article_version', w(HA, { _id: u(1311), locale: 'hi_IN',
   title: 'गाँव में बनी चीज़ कितने दिन में आती है?' }));
var H9 = w(HA, { _id: u(1319), version: I(9), effective_from: at(-90), approved_at: at(-90) });
no('H03', 's', 'help_article_version', w(H9, { tags: ['batch'] }), 'help_article_version_shape');
no('H04', 's', 'help_article_version', w(H9, { article_id: 'returns-policy' }), 'help_article_version_id_format');
no('H05', 's', 'help_article_version', w(H9, { locale: 'en_US' }), 'help_article_version_locale_vocabulary');
no('H06', 's', 'help_article_version', w(H9, { version: I(0) }), 'help_article_version_number_positive');
no('H07', 's', 'help_article_version', w(H9, { effective_from: at(1) }),
   'help_article_version_effective_at_approval');
no('H08', 's', 'help_article_version', w(H9, { authored_by: P(32) }), 'help_article_version_approver_differs');
no('H09', 's', 'help_article_version', w(H9, { approved_by: 'support-lead' }),
   'help_article_version_actor_format');
no('H10', 's', 'help_article_version', w(H9, { topic: 'authenticity' }),
   'help_article_version_topic_vocabulary');
no('H11', 's', 'help_article_version', w(H9, { body: DEL }), 'help_article_version_live_has_text');
no('H12', 's', 'help_article_version', w(H9, { is_withdrawn: true }), 'help_article_version_withdrawn_is_bare');
no('H13', 's', 'help_article_version', w(H9, { title: '  ' }), 'help_article_version_text_not_blank');
ok('H14', 's', 'help_article_version', w(HA, { _id: u(1312), version: I(2), effective_from: at(-50),
   approved_at: at(-50), is_withdrawn: true, title: DEL, body: DEL }));
dup('H15', 's', 'help_article_version', w(H9, { version: I(1) }), 'help_article_version_one_per_number');
dup('H16', 's', 'help_article_version', w(H9, { effective_from: at(-100), approved_at: at(-100) }),
    'help_article_version_by_instant');
denied('H17', function () { return DBS.s.help_article_version.update({ _id: HA._id },
  { $set: { body: 'edited after the assistant cited it' } }); });

// ── F · csat_response · X · canned_response ───────────────────────────────────
var CS = { _id: u(1400), ticket_id: u(1044), score: I(4), recorded_at: at(45) };
ok('F01', 's', 'csat_response', CS);
no('F02', 's', 'csat_response', w(CS, { _id: u(1402), comment: 'lovely' }), 'csat_response_shape');
no('F03', 's', 'csat_response', w(CS, { _id: 'c2' }), 'csat_response_id_format');
no('F04', 's', 'csat_response', w(CS, { _id: u(1402), score: I(6) }), 'csat_response_score_range');
no('F05', 's', 'csat_response', w(CS, { _id: u(1402), score: I(0) }), 'csat_response_score_range');
dup('F06', 's', 'csat_response', w(CS, { _id: u(1403), score: I(5) }), 'csat_response_one_per_ticket');
denied('F07', function () { return DBS.s.csat_response.update({ _id: CS._id }, { $set: { score: I(5) } }); });

var CR = { _id: u(1450), name: 'shipping_delay', locale: 'en_IN',
  body: 'Your piece is travelling on its cluster\'s next batch.', is_active: true,
  updated_by: P(21), updated_at: at(0), version: I(1) };
ok('X01', 's', 'canned_response', CR);
var CR9 = w(CR, { _id: u(1451), name: 'refund_status' });
no('X02', 's', 'canned_response', w(CR9, { shortcut: '/r' }), 'canned_response_shape');
no('X03', 's', 'canned_response', w(CR9, { _id: 'refund' }), 'canned_response_id_format');
no('X04', 's', 'canned_response', w(CR9, { name: 'Refund Status' }), 'canned_response_name_format');
no('X05', 's', 'canned_response', w(CR9, { locale: 'english' }), 'canned_response_locale_vocabulary');
no('X06', 's', 'canned_response', w(CR9, { body: '\n' }), 'canned_response_body_not_blank');
no('X07', 's', 'canned_response', w(CR9, { updated_by: 'meera' }), 'canned_response_actor_format');
no('X08', 's', 'canned_response', w(CR9, { version: I(0) }), 'canned_response_version_positive');
dup('X09', 's', 'canned_response', w(CR, { _id: u(1452) }), 'canned_response_one_per_name');
// Mutable: the one collection here whose removal is meaningful.
okUpd('X10', 's', 'canned_response', { _id: CR._id, version: I(1) },
      { $set: { is_active: false, version: I(2), updated_at: at(1) } }, 1);
check('X11', codeOf(function () { return DBS.s.canned_response.remove({ _id: CR._id }); }).code === 0 &&
  DBS.s.canned_response.count({ _id: CR._id }) === 0, 'app removes a canned response');

// ═══════════════════════════════════════════════════════════════════════════════
// W · the notification machine, walked: dedup, dispatch, fallback, escalation,
// throttle, opt-out. U · the ticket machine: assistant, escalation, SLA, closure,
// anonymisation. Walk documents live from u(3000) up; the fixtures above them are
// cleared before the invariants run (t5).
// ═══════════════════════════════════════════════════════════════════════════════
function envelope(id, type, aggType, aggId, ver, actor, payload) {
  payload.aggregate_version = I(ver);
  return { event_id: id, event_type: type, event_version: I(1), aggregate_type: aggType,
    aggregate_id: aggId, occurred_at: at(0), recorded_at: at(0), client_occurred_at: null,
    observation_confidence: 'confirmed', correlation_id: 'req_' + cr(9), causation_id: null,
    actor: actor, on_behalf_of: null, is_synthetic: false, schema_version: I(1),
    payload: payload };
}
function outboxRow(id, topic, type, aggType, aggId, ver, actor, payload) {
  return { _id: id, aggregate_type: aggType, aggregate_id: aggId, aggregate_version: I(ver),
    event_type: type, event_version: I(1), topic: topic,
    envelope: envelope(id, type, aggType, aggId, ver, actor, payload), status: 'unsent',
    attempt_count: I(0), created_at: at(0) };
}
var NTOPIC = 'kalakar.platform.notification.v1', STOPIC = 'kalakar.platform.support.v1';
var DISPATCHER = 'system:notification.dispatcher';

// ── W01–W09 · OrderPaid reaches an artisan: WhatsApp fails, SMS at ten minutes ──
var EVW = u(3900), NW = u(3000);
var NWD = w(nq(0, EVW), { _id: NW });
ok('W01', 'n', 'processed_event', { _id: u(3800), consumer_group: 'notification.order',
   event_id: EVW, topic: 'kalakar.demand.order.v1', processed_at: at(10) });
ok('W02', 'n', 'notification', NWD);
ok('W03', 'n', 'outbox', outboxRow(u(3700), NTOPIC, 'NotificationQueued', 'notification',
   'notif_' + cr(3000), 1, DISPATCHER, { category: 'sale_alert', recipient_kind: 'artisan' }));
// The same OrderPaid, redelivered: refused twice over, by the dedup row and the key.
dup('W04', 'n', 'processed_event', { _id: u(3801), consumer_group: 'notification.order',
    event_id: EVW, topic: 'kalakar.demand.order.v1', processed_at: at(11) }, 'processed_event_once');
dup('W05', 'n', 'notification', w(NWD, { _id: u(3001) }), 'notification_once_per_event');
var START = { state: 'dispatching', chain_started_at: at(11), sms_due_at: at(21),
  ops_flag_due_at: at(71), version: I(2), updated_at: at(11) };
okUpd('W06', 'n', 'notification', { _id: NW, state: 'queued', version: I(1) }, { $set: START }, 1);
okUpd('W07', 'n', 'notification', { _id: NW, state: 'queued', version: I(1) }, { $set: START }, 0);
ok('W08', 'n', 'delivery_attempt', att(3000 - 600 + 0, NW, 'whatsapp'));
okUpd('W09', 'n', 'delivery_attempt', { _id: u(3000), state: 'sending', version: I(1) },
      { $set: { state: 'failed', failed_at: at(12), reason_code: 'NOTIFY.UNDELIVERABLE',
                version: I(2), updated_at: at(12) } }, 1);
// The SMS leg, sent at sms_due_at, accepted, delivered.
ok('W10', 'n', 'delivery_attempt', w(att(3001 - 600, NW, 'sms'), { created_at: at(21),
   updated_at: at(21) }));
okUpd('W11', 'n', 'delivery_attempt', { _id: u(3001), state: 'sending', version: I(1) },
      { $set: { state: 'accepted', provider_message_id: 'sms-77812', accepted_at: at(21),
                version: I(2), updated_at: at(21) } }, 1);
okUpd('W12', 'n', 'delivery_attempt', { _id: u(3001), state: 'accepted', version: I(2) },
      { $set: { state: 'delivered', delivered_at: at(22), version: I(3), updated_at: at(22) } }, 1);
noUpd('W13', 'n', 'notification', { _id: NW }, { $set: { state: 'delivered',
      delivered_channel: 'email', delivered_at: at(22) } }, 'notification_delivered_channel_in_chain');
okUpd('W14', 'n', 'notification', { _id: NW, state: 'dispatching', version: I(2) },
      { $set: { state: 'delivered', delivered_channel: 'sms', delivered_at: at(22),
                version: I(3), updated_at: at(22) } }, 1);
ok('W15', 'n', 'outbox', outboxRow(u(3701), NTOPIC, 'NotificationSent', 'notification',
   'notif_' + cr(3000), 3, DISPATCHER, { category: 'sale_alert', channel: 'sms' }));

// ── W16–W22 · nothing delivers: an ops flag at one hour, never silently dropped ──
var NX = u(3010), EVX = u(3910);
ok('W16', 'n', 'notification', w(nq(0, EVX), { _id: NX }));
okUpd('W17', 'n', 'notification', { _id: NX, state: 'queued', version: I(1) }, { $set: START }, 1);
ok('W18', 'n', 'delivery_attempt', w(att(3010 - 600, NX, 'whatsapp'), { state: 'failed',
   failed_at: at(12), reason_code: 'NOTIFY.PROVIDER_REJECTED' }));
ok('W19', 'n', 'delivery_attempt', w(att(3011 - 600, NX, 'sms'), { state: 'failed',
   failed_at: at(22), reason_code: 'NOTIFY.CONTACT_WITHHELD', created_at: at(21), updated_at: at(22) }));
noUpd('W20', 'n', 'notification', { _id: NX }, { $set: { state: 'escalated', ops_flagged_at: at(60),
      reason_code: 'NOTIFY.CHAIN_EXHAUSTED' } }, 'notification_ops_flag_not_early');
okUpd('W21', 'n', 'notification', { _id: NX, state: 'dispatching', version: I(2) },
      { $set: { state: 'escalated', ops_flagged_at: at(71), reason_code: 'NOTIFY.CHAIN_EXHAUSTED',
                version: I(3), updated_at: at(71) } }, 1);
ok('W22', 'n', 'outbox', outboxRow(u(3702), NTOPIC, 'NotificationFailed', 'notification',
   'notif_' + cr(3010), 3, DISPATCHER, { category: 'sale_alert', channels: ['whatsapp', 'sms'] }));

// ── W23–W28 · four sales in an hour is one message ────────────────────────────
var NHD = u(3020);
ok('W23', 'n', 'notification', w(nq(0, u(3920)), { _id: NHD, state: 'held',
   hold: { reason: 'throttle', release_at: at(70) } }));
[1, 2, 3].forEach(function (k) {
  var ev = u(3920 + k);
  ok('W2' + (3 + k), 'n', 'notification', w(nq(0, ev), { _id: u(3020 + k), state: 'merged',
     chain: DEL, merged_into: NHD, created_at: at(10 + k * 10), updated_at: at(10 + k * 10) }));
});
// Every sale keeps its own in-app record; one external message goes.
check('W27', DBS.n.notification.find({ recipient_principal_id: ARTISAN, category: 'sale_alert',
  $or: [{ _id: NHD }, { merged_into: NHD }] }).count() === 4 &&
  DBS.n.notification.find({ merged_into: NHD, chain: { $exists: true } }).count() === 0,
  'four in-app records, one chain');
okUpd('W28', 'n', 'notification', { _id: NHD, state: 'held', version: I(1) },
      { $set: { state: 'dispatching', chain_started_at: at(70), sms_due_at: at(80),
                ops_flag_due_at: at(130), version: I(2), updated_at: at(70) },
        $unset: { hold: '' } }, 1);

// ── W29–W31 · a buyer who opted out, and a marketing message never queued ──────
ok('W29', 'n', 'notification', { _id: u(3030), dedup_key: u(3930) + '/' + BUYER + '/new_collections',
  source_event_id: u(3930), source_event_type: 'CollectionChanged', recipient_principal_id: BUYER,
  recipient_kind: 'buyer', category: 'new_collections', purpose: 'marketing', is_urgent: false,
  rule_version: I(2), consent: { vault_consent_seq: I(4) },
  in_app: { template_key: 'collection.new.buyer', template_version: I(1), locale: 'en_IN' },
  params: [{ name: 'collection', value: 'coll_' + cr(3) }], state: 'in_app_only',
  reason_code: 'NOTIFY.OPTED_OUT', version: I(1), created_at: at(30), updated_at: at(30),
  is_synthetic: false });
ok('W30', 'n', 'template_version', w(tpl(30, 'collection.new.buyer', 'in_app', 'en_IN', 1,
   ['collection'], 'New: {{collection}}'), { category: 'new_collections' }));
// The inbox reads newest first from its own index.
check('W31', DBS.n.notification.find({ recipient_principal_id: ARTISAN }).sort({ created_at: -1 })
  .hint('notification_inbox').limit(1).next().created_at.getTime() === at(40).getTime(),
  'inbox newest first');

// ── U · a conversation that reaches a person, and one that does not ───────────
var TU = u(3100), STOPIC_ACTOR = 'system:support.assistant';
ok('U01', 's', 'ticket', w(TA, { _id: TU }));
ok('U02', 's', 'ticket_message', w(KC, { _id: u(3200), ticket_id: TU }));
ok('U03', 's', 'ticket_message', w(KA, { _id: u(3201), ticket_id: TU }));
// "Is this pot really by Devi?" — authenticity of a specific piece: refused,
// and a person offered.
ok('U04', 's', 'ticket_message', w(KR, { _id: u(3202), ticket_id: TU, seq: I(3) }));
// The customer taps through. The SLA is pinned from the version in force now.
var OPEN = { state: 'open', opened_at: at(5), sla: SLA1, is_escalated: true,
  escalation: { reason_code: 'SUPPORT.ASSISTANT_OUT_OF_SCOPE', escalated_at: at(5) },
  version: I(2), updated_at: at(5) };
okUpd('U05', 's', 'ticket', { _id: TU, state: 'assistant', version: I(1) }, { $set: OPEN }, 1);
okUpd('U06', 's', 'ticket', { _id: TU, state: 'assistant', version: I(1) }, { $set: OPEN }, 0);
ok('U07', 's', 'ticket_message', w(KE, { _id: u(3203), ticket_id: TU, seq: I(4),
   author_id: 'system:support.router', system_code: 'SUPPORT.ESCALATED', posted_at: at(5) }));
ok('U08', 's', 'outbox', outboxRow(u(3750), STOPIC, 'TicketOpened', 'ticket', 'ticket_' + cr(3100), 2,
   'system:support.router', { sla_class: 'standard', channel: 'assistant' }));
ok('U09', 's', 'outbox', outboxRow(u(3751), STOPIC, 'TicketEscalated', 'ticket', 'ticket_' + cr(3100), 2,
   'system:support.router', { reason_code: 'SUPPORT.ASSISTANT_OUT_OF_SCOPE' }));
ok('U10', 's', 'ticket_message', w(KG, { _id: u(3204), ticket_id: TU, seq: I(5), posted_at: at(20) }));
noUpd('U11', 's', 'ticket', { _id: TU }, { $set: { first_responded_at: at(4) } },
      'ticket_first_response_after_open');
okUpd('U12', 's', 'ticket', { _id: TU, state: 'open', version: I(2) },
      { $set: { state: 'awaiting_customer', assignee_id: P(21), first_responded_at: at(20),
                version: I(3), updated_at: at(20) } }, 1);
okUpd('U13', 's', 'ticket', { _id: TU, state: 'awaiting_customer', version: I(3) },
      { $set: { state: 'resolved', resolved_at: at(30), resolution_code: 'SUPPORT.ANSWERED',
                version: I(4), updated_at: at(30) } }, 1);
okUpd('U14', 's', 'ticket', { _id: TU, state: 'resolved', version: I(4) },
      { $set: { state: 'closed', closed_at: at(40), close_reason_code: 'SUPPORT.RESOLVED',
                version: I(5), updated_at: at(40) } }, 1);
ok('U15', 's', 'csat_response', { _id: u(3300), ticket_id: TU, score: I(5), recorded_at: at(41) });
ok('U16', 's', 'outbox', outboxRow(u(3752), STOPIC, 'CsatRecorded', 'ticket', 'ticket_' + cr(3100), 5,
   'system:support.router', { score: I(5) }));
// Three years later, at the earliest: tokens dropped, the ticket kept.
var D1095 = new Date(at(40).getTime() + 1095 * 86400000), D1096 = new Date(at(40).getTime() + 1096 * 86400000);
noUpd('U17', 's', 'ticket', { _id: TU }, { $set: { is_anonymised: true, anonymised_at: D1095,
      updated_at: D1095 }, $unset: { requester_principal_id: '', assignee_id: '' } },
      'ticket_anonymised_not_before_three_years');
noUpd('U18', 's', 'ticket', { _id: TU }, { $set: { is_anonymised: true, anonymised_at: D1096,
      updated_at: D1096 }, $unset: { assignee_id: '' } }, 'ticket_anonymised_has_no_requester');
okUpd('U19', 's', 'ticket', { _id: TU, state: 'closed', version: I(5) },
      { $set: { is_anonymised: true, anonymised_at: D1096, version: I(6), updated_at: D1096 },
        $unset: { requester_principal_id: '', assignee_id: '' } }, 1);

// A conversation the assistant finished: closed as self-service, never a ticket.
var TS = u(3110);
ok('U20', 's', 'ticket', w(TA, { _id: TS }));
ok('U21', 's', 'ticket_message', w(KC, { _id: u(3210), ticket_id: TS }));
ok('U22', 's', 'ticket_message', w(KO, { _id: u(3211), ticket_id: TS }));
noUpd('U23', 's', 'ticket', { _id: TS }, { $set: { state: 'closed', closed_at: at(3),
      close_reason_code: 'SUPPORT.RESOLVED' } }, 'ticket_self_close_reason');
okUpd('U24', 's', 'ticket', { _id: TS, state: 'assistant', version: I(1) },
      { $set: { state: 'closed', closed_at: at(3), close_reason_code: 'SUPPORT.SELF_SERVED',
                version: I(2), updated_at: at(3) } }, 1);

// A grievance: straight to a person, on its own SLA class, and a breach.
var TGV = u(3120);
ok('U25', 's', 'ticket', w(TG, { _id: TGV }));
ok('U26', 's', 'ticket_message', w(KC, { _id: u(3220), ticket_id: TGV, posted_at: at(5) }));
noUpd('U27', 's', 'ticket', { _id: TGV }, { $set: { state: 'assistant', channel: 'assistant' },
      $unset: { opened_at: '', sla: '' } }, 'ticket_grievance_never_assistant');
noUpd('U28', 's', 'ticket', { _id: TGV }, { $set: { sla_breached_at: at(100) } }, 'ticket_breach_after_due');
okUpd('U29', 's', 'ticket', { _id: TGV, version: I(1) },
      { $set: { sla_breached_at: at(126), version: I(2), updated_at: at(126) } }, 1);
ok('U30', 's', 'ticket_message', w(KE, { _id: u(3221), ticket_id: TGV, seq: I(2), posted_at: at(126) }));
ok('U31', 's', 'outbox', outboxRow(u(3753), STOPIC, 'SlaBreached', 'ticket', 'ticket_' + cr(3120), 2,
   'system:support.sla_sweeper', { sla_class: 'grievance', due: 'first_response' }));
// The sweeper's query finds the grievance through its partial index.
check('U32', DBS.s.ticket.find({ state: 'open', 'sla.first_response_due_at': { $lte: at(130) },
  first_responded_at: { $exists: false } }).hint('ticket_first_response_due').count() >= 1,
  'first-response sweep');
// The knowledge base reaches Search on the support topic, keyed by article_.
ok('U33', 's', 'outbox', outboxRow(u(3754), STOPIC, 'HelpArticlePublished', 'help_article',
   'article_' + cr(1300), 1, 'user_' + cr(32), { locale: 'en_IN', version: I(1) }));
ok('U34', 's', 'outbox', outboxRow(u(3755), STOPIC, 'HelpArticleWithdrawn', 'help_article',
   'article_' + cr(1300), 2, 'user_' + cr(32), { locale: 'en_IN', version: I(2) }));

// ═══════════════════════════════════════════════════════════════════════════════
// O · the two outboxes · D · processed_event · E · invariant collections.
// Each primitive is instantiated twice, so each clause is proved in both databases.
// ═══════════════════════════════════════════════════════════════════════════════
function primitives(k, p, topic, aggType, aggPrefix, event, actor, otherTopic, person) {
  var base = outboxRow(u(4000), topic, event, aggType, aggPrefix + cr(4000), 1, actor, {});
  function ob(ch) { return w(base, ch); }
  var t = function (n) { return p + (n < 10 ? '0' : '') + n; };
  ok(t(1), k, 'outbox', base);
  no(t(2), k, 'outbox', ob({ partition: I(3) }), 'outbox_shape');
  no(t(3), k, 'outbox', ob({ _id: 'evt-1', 'envelope.event_id': 'evt-1' }), 'outbox_id_format');
  no(t(4), k, 'outbox', ob({ topic: otherTopic }), 'outbox_topic_is_own');
  no(t(5), k, 'outbox', ob({ event_type: 'SomethingHappened', 'envelope.event_type': 'SomethingHappened' }),
     'outbox_event_vocabulary');
  no(t(6), k, 'outbox', ob({ aggregate_type: 'asset', 'envelope.aggregate_type': 'asset' }),
     'outbox_aggregate_vocabulary');
  no(t(7), k, 'outbox', ob({ aggregate_id: 'order_' + cr(4000), 'envelope.aggregate_id': 'order_' + cr(4000) }),
     'outbox_aggregate_prefix');
  no(t(8), k, 'outbox', ob({ status: 'lost' }), 'outbox_status_vocabulary');
  no(t(9), k, 'outbox', ob({ status: 'sent' }), 'outbox_sent_recorded');
  no(t(10), k, 'outbox', ob({ sent_at: at(1) }), 'outbox_unsent_is_bare');
  no(t(11), k, 'outbox', ob({ attempt_count: I(-1) }), 'outbox_attempts_non_negative');
  no(t(12), k, 'outbox', ob({ aggregate_version: I(0), 'envelope.payload.aggregate_version': I(0) }),
     'outbox_version_positive');
  no(t(13), k, 'outbox', ob({ 'envelope.aggregate_id': aggPrefix + cr(4001) }), 'outbox_envelope_agrees');
  no(t(14), k, 'outbox', ob({ 'envelope.observation_confidence': 'reported' }), 'outbox_confirmed_only');
  no(t(15), k, 'outbox', ob({ 'envelope.client_occurred_at': at(0) }), 'outbox_confirmed_only');
  var pp = {}; pp['envelope.payload.' + person] = u(301);
  no(t(16), k, 'outbox', ob(pp), 'outbox_payload_names_no_person');
  no(t(17), k, 'outbox', ob({ 'envelope.actor': 'system:media.intake_pipeline' }), 'outbox_actor_format');
  dup(t(18), k, 'outbox', ob({ _id: u(4001), 'envelope.event_id': u(4001) }), 'outbox_one_event_per_version');
  // The relay marks a row sent; the TTL index purges it, so nobody needs remove.
  okUpd(t(19), k, 'outbox', { _id: u(4000), status: 'unsent' },
        { $set: { status: 'sent', sent_at: at(2), attempt_count: I(1) } }, 1);
  denied(t(20), function () { return DBS[k].outbox.remove({ _id: u(4000) }); });
  // processed_event: the consumer's same-transaction dedup row.
  var pe = { _id: u(4100), consumer_group: (k === 'n' ? 'notification' : 'support') + '.privacy',
    event_id: u(4900), topic: 'kalakar.platform.privacy.v1', processed_at: at(0) };
  var d = function (n) { return 'D' + (k === 'n' ? '' : '1') + n; };
  ok(d(1), k, 'processed_event', pe);
  no(d(2), k, 'processed_event', w(pe, { _id: u(4101), offset: I(4) }), 'processed_event_shape');
  no(d(3), k, 'processed_event', w(pe, { _id: u(4101), event_id: 'evt' }), 'processed_event_id_format');
  no(d(4), k, 'processed_event', w(pe, { _id: u(4101), event_id: u(4901),
     consumer_group: 'media.privacy' }), 'processed_event_group_is_own');
  no(d(5), k, 'processed_event', w(pe, { _id: u(4101), event_id: u(4901), topic: 'privacy' }),
     'processed_event_topic_format');
  dup(d(6), k, 'processed_event', w(pe, { _id: u(4102) }), 'processed_event_once');
  // Another consumer group handles the same event independently.
  ok(d(7), k, 'processed_event', w(pe, { _id: u(4103), consumer_group: pe.consumer_group + '_audit' }));
  denied(d(8), function () { return DBS[k].processed_event.update({ _id: u(4100) },
    { $set: { processed_at: at(9) } }); });
  // The invariant collection: the rules the service is judged by, which it cannot
  // rewrite. Proved through the migrator, the only writer.
  var m = k + 'm', e = function (n) { return 'E' + (k === 'n' ? '' : '1') + n; };
  var iv = { _id: 'inv_example_rule', collection: 'outbox', description: 'x',
             pipeline_json: '[{"$match":{"status":"parked"}}]' };
  no(e(1), m, 'invariant', w(iv, { severity: 'P2' }), 'invariant_shape');
  no(e(2), m, 'invariant', w(iv, { _id: 'ExampleRule' }), 'invariant_name_format');
  no(e(3), m, 'invariant', w(iv, { pipeline_json: '{"$match":{}}' }), 'invariant_pipeline_is_array');
  no(e(4), m, 'invariant', w(iv, { collection: 'asset' }), 'invariant_collection_vocabulary');
  denied(e(5), function () { return DBS[k].invariant.insert(iv); });
  denied(e(6), function () { return DBS[k].invariant.update({}, { $set: { description: 'relaxed' } }); });
}
primitives('n', 'O', NTOPIC, 'notification', 'notif_', 'NotificationQueued', DISPATCHER,
  STOPIC, 'recipient_principal_id');
primitives('s', 'P', STOPIC, 'ticket', 'ticket_', 'TicketOpened', 'system:support.router',
  NTOPIC, 'requester_email_token');
// Only the support outbox has two aggregates, so only it can mis-key an event.
no('P21', 's', 'outbox', outboxRow(u(4002), STOPIC, 'TicketOpened', 'help_article',
   'article_' + cr(4002), 1, 'system:support.router', {}), 'outbox_event_fits_aggregate');
no('P22', 's', 'outbox', outboxRow(u(4002), STOPIC, 'TicketOpened', 'ticket',
   'ticket_' + cr(4002), 1, 'system:support.router', { body_token: tok(1) }),
   'outbox_payload_names_no_person');

// ═══════════════════════════════════════════════════════════════════════════════
// I · invariants. The single-collection fixtures above u(3000) were refusal
// material, not a world; the walks are. Clear the first, keep the second.
// ═══════════════════════════════════════════════════════════════════════════════
['notification', 'delivery_attempt'].forEach(function (c) { DBS.nr[c].remove({ _id: { $lt: u(3000) } }); });
['ticket', 'ticket_message', 'csat_response'].forEach(function (c) { DBS.sr[c].remove({ _id: { $lt: u(3000) } }); });
allInv('I01', 'n');
allInv('I02', 's');

// Each plant is accepted by every validator and refused only by its rule. A plant
// is written as the platform administrator and removed the same way.
function plant(id, k, coll, doc, name, expectIds) {
  var r = codeOf(function () { return rootOf(k)[coll].insert(doc); });
  if (r.code !== 0) return report(id, false, 'plant refused ' + r.code + ': ' + tojson(audit(k, coll, doc)));
  inv(id, k, name, expectIds);
  rootOf(k)[coll].remove({ _id: doc._id });
}
// notification
plant('I03', 'n', 'delivery_rule_version', w(ruleV(5), { effective_from: at(-500), approved_at: at(-500) }),
      'inv_rule_versions_in_order', [u(105)]);
plant('I04', 'n', 'template_version', w(T_INAPP, { _id: u(240), version: I(3),
      effective_from: at(-300), approved_at: at(-300), 'preview.previewed_at': at(-301) }),
      'inv_template_versions_in_order', [u(240)]);
plant('I05', 'n', 'notification', w(nq(0, u(3940)), { _id: u(3040), is_urgent: false }),
      'inv_notification_pins_its_category', [u(3040)]);
plant('I06', 'n', 'notification', w(nq(0, u(3941)), { _id: u(3041), chain: ['sms'] }),
      'inv_notification_pins_its_category', [u(3041)]);
plant('I07', 'n', 'notification', w(nq(0, u(3942)), { _id: u(3042), 'in_app.template_version': I(7) }),
      'inv_notification_in_app_template', [u(3042)]);
plant('I08', 'n', 'notification', w(nq(0, u(3943)), { _id: u(3043),
      params: [{ name: 'order', value: 'order_' + cr(7) }] }),
      'inv_notification_in_app_template', [u(3043)]);
plant('I09', 'n', 'delivery_attempt', w(att(3050 - 600, NW, 'sms'), { template_version: I(9),
      send_key: NW + '/sms/order.paid.artisan@9' }), 'inv_attempt_cites_live_template', [u(3050)]);
plant('I10', 'n', 'delivery_attempt', w(att(3051 - 600, NW, 'email'), {
      send_key: NW + '/email/order.paid.artisan@1', template_key: 'order.paid.artisan' }),
      'inv_attempt_belongs_to_chain', [u(3051)]);
plant('I11', 'n', 'notification', w(nq(0, u(3944)), { _id: u(3044), state: 'merged', chain: DEL,
      merged_into: u(3999) }), 'inv_merged_head_agrees', [u(3044)]);
plant('I12', 'n', 'notification', { _id: u(3045), dedup_key: u(3945) + '/' + BUYER2 + '/new_collections',
      source_event_id: u(3945), source_event_type: 'CollectionChanged', recipient_principal_id: BUYER2,
      recipient_kind: 'buyer', category: 'new_collections', purpose: 'marketing', is_urgent: false,
      rule_version: I(2), consent: { vault_consent_seq: I(1) },
      in_app: { template_key: 'collection.new.buyer', template_version: I(1), locale: 'en_IN' },
      params: [{ name: 'collection', value: 'coll_' + cr(3) }], state: 'queued', chain: ['email'],
      version: I(1), created_at: at(30), updated_at: at(30), is_synthetic: false },
      'inv_pending_still_consented', [u(3045)]);
plant('I13', 'n', 'notification', w(started(nq(0, u(3946))), { _id: u(3046), state: 'delivered',
      delivered_channel: 'whatsapp', delivered_at: at(12) }), 'inv_delivered_has_delivered_attempt', [u(3046)]);
plant('I14', 'n', 'delivery_attempt', w(att(3052 - 600, NX, 'sms'), { state: 'delivered',
      provider_message_id: 'sms-1', accepted_at: at(22), delivered_at: at(23), created_at: at(21),
      updated_at: at(23), template_version: I(2), send_key: NX + '/sms/order.paid.artisan@2', _id: u(3052) }),
      'inv_escalated_was_not_delivered', [NX]);
plant('I15', 'n', 'channel_preference', w(PREF, { _id: BUYER2, opted_out_categories: ['order_update'] }),
      'inv_opt_outs_are_refusable', [BUYER2]);
// support
plant('I16', 's', 'sla_rule_version', w(slaV(3), {}), 'inv_sla_versions_in_order', [u(1503)]);
plant('I17', 's', 'help_article_version', w(HA, { _id: u(1314), version: I(4), effective_from: at(-10),
      approved_at: at(-10) }), 'inv_help_versions_in_order', [u(1314)]);
plant('I18', 's', 'ticket', w(TOW, { _id: u(3130), sla: { rule_version: I(1), first_response_minutes: I(30),
      resolution_minutes: I(1440), first_response_due_at: at(35), resolution_due_at: at(1445) } }),
      'inv_ticket_pins_its_sla', [u(3130)]);
plant('I19', 's', 'ticket', w(TOW, { _id: u(3131) }), 'inv_ticket_pins_its_sla', [u(3131)]);
plant('I20', 's', 'ticket_message', w(KC, { _id: u(3230), ticket_id: TGV, seq: I(4), posted_at: at(130) }),
      'inv_messages_gapless', [TGV]);
plant('I21', 's', 'ticket_message', w(KC, { _id: u(3231), ticket_id: u(3199) }),
      'inv_message_has_ticket', [u(3231)]);
plant('I22', 's', 'ticket_message', w(KA, { _id: u(3232), ticket_id: TGV, seq: I(3), posted_at: at(127),
      'citation.source_version': I(2) }), 'inv_citation_resolves', [u(3232)]);
plant('I23', 's', 'ticket_message', w(KA, { _id: u(3233), ticket_id: TGV, seq: I(3), posted_at: at(127),
      answer_topic: 'returns' }), 'inv_citation_resolves', [u(3233)]);
plant('I24', 's', 'ticket', w(TW, { _id: u(3132) }), 'inv_first_response_is_an_agent_message', [u(3132)]);
plant('I25', 's', 'csat_response', { _id: u(3301), ticket_id: TGV, score: I(2), recorded_at: at(130) },
      'inv_csat_after_resolution', [u(3301)]);
plant('I26', 's', 'ticket_message', w(KC, { _id: u(3234), ticket_id: TS, seq: I(3), posted_at: at(60) }),
      'inv_closed_ticket_is_quiet', [u(3234)]);
allInv('I27', 'n');
allInv('I28', 's');
// Invariants detect and cannot prevent; the application cannot rewrite them.
check('I29', DBS.nr.invariant.count() === 11 && DBS.sr.invariant.count() === 9, 'twenty invariants seeded');

// ═══════════════════════════════════════════════════════════════════════════════
// G · gates G1–G9 against the live server, both databases; each content gate is
// shown a planted defect and must name it.
// ═══════════════════════════════════════════════════════════════════════════════
var T_CLASSES = {
  notification: { delivery_rule_version: 'permanent', template_version: 'permanent',
    channel_preference: 'retained', consent_mirror: 'retained', suppression_entry: 'permanent',
    notification: 'retained', delivery_attempt: 'retained', invariant: 'reference',
    outbox: 'outbox', processed_event: 'processed_event' },
  support: { sla_rule_version: 'permanent', ticket: 'retained', ticket_message: 'permanent',
    help_article_version: 'permanent', csat_response: 'permanent', canned_response: 'mutable',
    invariant: 'reference', outbox: 'outbox', processed_event: 'processed_event',
    kill_switch: 'switch' } };
var T_APP = { mutable: 'find,insert,remove,update', retained: 'find,insert,update',
  permanent: 'find,insert', reference: 'find', outbox: 'find,insert,update',
  processed_event: 'find,insert', switch: 'find,update' };
var ADMIN = ROOT.getSiblingDB('admin');
function privs(role) { return ADMIN.getRole(role, { showPrivileges: true }).privileges; }
function shapeOf(svc, coll) {
  var k = svc.charAt(0);
  return clauses(k, coll).filter(function (c) { return c.$comment === coll + '_shape'; })[0].$jsonSchema;
}
// Every property name in a schema, with its path.
function props(s, path, out) {
  out = out || [];
  if (!s || typeof s !== 'object') return out;
  if (s.properties) Object.keys(s.properties).forEach(function (p) {
    var q = path ? path + '.' + p : p; out.push(q); props(s.properties[p], q, out); });
  if (s.items) props(s.items, path, out);
  return out;
}
function openObjects(s, path, out) {
  out = out || [];
  if (!s || typeof s !== 'object') return out;
  if (s.bsonType === 'object' && s.additionalProperties !== false && path !== 'envelope.payload')
    out.push(path || '(root)');
  if (s.properties) Object.keys(s.properties).forEach(function (p) {
    openObjects(s.properties[p], path ? path + '.' + p : p, out); });
  if (s.items) openObjects(s.items, path, out);
  return out;
}
var COUNT_RE = /(^|_)(count|counts|qty|quantity|available|availability|stock|price|prices)(_|$)/;
var CONTACT_RE = /(^|_)(phone|email|mobile|msisdn|address|bidx|whatsapp_number)(_|$)/;
function g5(svc, shapes) { var o = [];
  Object.keys(shapes).forEach(function (c) { openObjects(shapes[c], '').forEach(function (p) {
    o.push(c + '.' + p); }); }); return o; }
function g6(svc, shapes) { var o = [];
  Object.keys(shapes).forEach(function (c) { props(shapes[c], '').forEach(function (p) {
    var leaf = p.split('.').pop();
    if (COUNT_RE.test(leaf) && c + '.' + p !== 'outbox.attempt_count') o.push(c + '.' + p); }); });
  return o; }
// G9 · DM-16's own: no property is named like a contact point or a blind index
// (a token is allowed), and a digest exists only in suppression_entry.
function g9(svc, shapes) { var o = [];
  Object.keys(shapes).forEach(function (c) { props(shapes[c], '').forEach(function (p) {
    var leaf = p.split('.').pop();
    if (CONTACT_RE.test(leaf) && !/_token$/.test(leaf)) o.push(c + '.' + p);
    if (/(^|_)digest$/.test(leaf) && c + '.' + p !== 'suppression_entry.digest') o.push(c + '.' + p);
  }); }); return o; }

['notification', 'support'].forEach(function (svc, si) {
  var dbn = 'kalakar_' + svc, k = svc.charAt(0), g = function (n) { return 'G' + (si * 10 + n); };
  var R = rootOf(k), classes = T_CLASSES[svc];
  // G1 · the application's privileges are exactly its classes' actions.
  var got = {}, wide = [];
  privs(dbn + '_app').forEach(function (p) {
    if (p.resource.collection === '') wide.push(p.actions.join());
    got[p.resource.collection] = p.actions.slice().sort().join(); });
  var bad = Object.keys(classes).filter(function (c) { return got[c] !== T_APP[classes[c]]; });
  check(g(1), bad.length === 0 && wide.length === 0 && Object.keys(got).length === Object.keys(classes).length,
        'G1 ' + svc + ': ' + tojson(bad) + tojson(wide));
  // G2 · nothing that makes a validator advisory, drops a store or manages roles.
  var FORBID = ['bypassDocumentValidation', 'dropCollection', 'dropDatabase', 'createUser', 'dropUser',
                'createRole', 'dropRole', 'grantRole', 'revokeRole', 'changePassword'];
  var held = [];
  [dbn + '_owner', dbn + '_app'].forEach(function (r) { privs(r).forEach(function (p) {
    p.actions.forEach(function (a) { if (FORBID.indexOf(a) >= 0) held.push(r + ':' + a); }); }); });
  var users = ADMIN.getUser(dbn + '_migrator').roles.map(function (r) { return r.role; }).join() + '|' +
              ADMIN.getUser(dbn + '_app').roles.map(function (r) { return r.role; }).join();
  check(g(2), held.length === 0 && users === dbn + '_owner|' + dbn + '_app', 'G2 ' + svc + ': ' + held + users);
  // G3 · no update or remove on a permanent collection, by name or database-wide.
  var perm = Object.keys(classes).filter(function (c) { return classes[c] === 'permanent'; }), g3 = [];
  [dbn + '_owner', dbn + '_app'].forEach(function (r) { privs(r).forEach(function (p) {
    if ((p.resource.collection === '' || perm.indexOf(p.resource.collection) >= 0) &&
        (p.actions.indexOf('update') >= 0 || p.actions.indexOf('remove') >= 0))
      g3.push(r + ':' + p.resource.collection); }); });
  check(g(3), g3.length === 0, 'G3 ' + svc + ': ' + g3);
  // G4 · every collection strict and error.
  var infos = R.getCollectionInfos().filter(function (i) { return i.name.indexOf('system.') !== 0; });
  var lax = infos.filter(function (i) { return i.options.validationLevel !== 'strict' ||
    i.options.validationAction !== 'error'; }).map(function (i) { return i.name; });
  check(g(4), lax.length === 0 && infos.length === Object.keys(classes).length, 'G4 ' + svc + ': ' + lax);
  var shapes = {}; Object.keys(classes).forEach(function (c) { shapes[c] = shapeOf(svc, c); });
  check(g(5), g5(svc, shapes).length === 0, 'G5 ' + svc + ': ' + g5(svc, shapes));
  check(g(6), g6(svc, shapes).length === 0, 'G6 ' + svc + ': ' + g6(svc, shapes));
  // G7 · every index named for its collection, none generated.
  var g7 = [];
  Object.keys(classes).forEach(function (c) { R[c].getIndexes().forEach(function (ix) {
    if (ix.name !== '_id_' && ix.name.indexOf(c + '_') !== 0) g7.push(ix.name); }); });
  check(g(7), g7.length === 0, 'G7 ' + svc + ': ' + g7);
  // G8 · every clause named, collection-prefixed, unique in the database.
  var seen = {}, g8 = [], total = 0;
  Object.keys(classes).forEach(function (c) { clauses(k, c).forEach(function (cl) {
    total++;
    if (!cl.$comment || cl.$comment.indexOf(c + '_') !== 0 || seen[cl.$comment]) g8.push(c + ':' + cl.$comment);
    seen[cl.$comment] = 1; }); });
  check(g(8), g8.length === 0, 'G8 ' + svc + ': ' + g8);
  print('CLAUSES ' + svc + ' ' + total);
  check(g(9), g9(svc, shapes).length === 0, 'G9 ' + svc + ': ' + g9(svc, shapes));
});
// Planted defects: each gate must name the plant, and only the plant.
var NSH = {}; Object.keys(T_CLASSES.notification).forEach(function (c) { NSH[c] = shapeOf('notification', c); });
function planted(id, gate, coll, mutate, expect) {
  var s = clone(NSH); mutate(s[coll]);
  var got = gate('notification', s);
  report(id, tojson(got) === tojson(expect), 'expected ' + tojson(expect) + ' got ' + tojson(got));
}
planted('G21', g5, 'notification', function (s) { s.properties.in_app.additionalProperties = true; },
        ['notification.in_app']);
planted('G22', g6, 'notification', function (s) {
  s.properties.params.items.properties.available_count = { bsonType: 'int' }; },
  ['notification.params.available_count']);
planted('G23', g9, 'notification', function (s) { s.properties.recipient_phone = { bsonType: 'string' }; },
        ['notification.recipient_phone']);
planted('G24', g9, 'notification', function (s) { s.properties.suppression_digest = { bsonType: 'string' }; },
        ['notification.suppression_digest']);
planted('G25', g9, 'delivery_attempt', function (s) { s.properties.contact_email = { bsonType: 'string' }; },
        ['delivery_attempt.contact_email']);
// And the honest case passes: a token named for what it tokenises is not a contact point.
check('G26', g9('support', { ticket: shapeOf('support', 'ticket') }).length === 0 &&
  props(shapeOf('support', 'ticket'), '').indexOf('requester_email_token') >= 0, 'token allowed');

// ═══════════════════════════════════════════════════════════════════════════════
// Z · the harness proved able to fail. A suite whose checker cannot fail proves
// nothing: each wrong expectation below must be reported as a failure.
// ═══════════════════════════════════════════════════════════════════════════════
function mustFail(id, fn) {
  var real = report, seen = [], named = JSON.stringify(NAMED);
  report = function (i, ok) { seen.push(ok); };
  try { fn(); } finally { report = real; NAMED = JSON.parse(named); }
  report(id, seen.length === 1 && seen[0] === false, 'harness accepted a wrong expectation');
}
// Refused by notification_chain_vocabulary, claimed for another clause.
mustFail('Z01', function () { no('z', 'n', 'notification', w(NQ, { chain: ['pigeon'] }), 'notification_shape'); });
// Refused by two clauses at once: the audit must not accept either name.
mustFail('Z02', function () { no('z', 'n', 'notification', w(NQ, { chain: ['pigeon'], recipient_kind: 'vendor' }),
  'notification_chain_vocabulary'); });
// A refused document claimed as accepted.
mustFail('Z03', function () { ok('z', 'n', 'notification', w(NQ, { state: 'sent' })); });
// The right refusal, the wrong index.
mustFail('Z04', function () { dup('z', 'n', 'processed_event', { _id: u(3802), consumer_group: 'notification.order',
  event_id: EVW, topic: 'kalakar.demand.order.v1', processed_at: at(12) }, 'outbox_one_event_per_version'); });
// An allowed action claimed as denied.
mustFail('Z05', function () { denied('z', function () { return DBS.n.notification.findOne(); }); });
// An invariant claimed to name a document it does not.
mustFail('Z06', function () { inv('z', 'n', 'inv_merged_head_agrees', [u(3021)]); });
// DM-10's trap, reproduced: a JSON round trip turns NumberInt into a double, and
// the copy is refused by the shape rather than by the clause a test would name.
check('Z07', clone({ v: I(1) }).v instanceof NumberInt &&
  !(JSON.parse(JSON.stringify({ v: I(1) })).v instanceof NumberInt), 'clone keeps int32');
(function () {
  var d = JSON.parse(JSON.stringify(w(NQ, { _id: u(3060) })));
  d.created_at = at(10); d.updated_at = at(10);
  var f = audit('n', 'notification', d);
  report('Z08', f.indexOf('notification_shape') >= 0, 'a double version is a shape refusal: ' + tojson(f));
})();

// ═══════════════════════════════════════════════════════════════════════════════
// B · revision 1.1: the audit exception in both outboxes, display IDs 0-7,
// TicketClosed, and the topics each service consumes.
// ═══════════════════════════════════════════════════════════════════════════════
var AUD = 'kalakar.platform.audit.v1';
function eight(id) { var i = id.lastIndexOf('_') + 1; return id.slice(0, i) + '8' + id.slice(i + 1); }
function errata(k, b, topic, aggType, prefix, event, actor, group, notConsumed) {
  var id = function (n) { return 'B' + b + n; }, o = 4500 + b * 10;
  var audit = function (n) { return outboxRow(u(o + n), AUD, 'AuditRecorded', 'audit_record',
    'audit_' + cr(o + n), 1, actor, {}); };
  var own = function (n) { return outboxRow(u(o + n), topic, event, aggType,
    prefix + cr(o + n), 1, actor, {}); };
  var rekey = function (d, key) { return w(d, { aggregate_id: key, 'envelope.aggregate_id': key }); };
  ok(id(1), k, 'outbox', audit(1));
  no(id(2), k, 'outbox', w(own(2), { topic: AUD }), 'outbox_topic_is_own');
  no(id(3), k, 'outbox', w(audit(3), { topic: topic }), 'outbox_event_vocabulary');
  no(id(4), k, 'outbox', rekey(audit(4), eight(audit(4).aggregate_id)), 'outbox_topic_is_own');
  no(id(5), k, 'outbox', w(own(5), { topic: AUD, event_type: 'AuditRecorded',
     'envelope.event_type': 'AuditRecorded' }), 'outbox_topic_is_own');
  no(id(6), k, 'outbox', rekey(own(6), eight(own(6).aggregate_id)), 'outbox_aggregate_prefix');
  no(id(7), k, 'outbox', w(rekey(own(7), 'audit_' + cr(o + 7)), { aggregate_type: 'audit_record',
     'envelope.aggregate_type': 'audit_record' }), 'outbox_aggregate_vocabulary');
  no(id(8), k, 'processed_event', { _id: u(o + 8), consumer_group: group, event_id: u(o + 9),
     topic: notConsumed, processed_at: at(0) }, 'processed_event_topic_consumed');
}
errata('n', 0, NTOPIC, 'notification', 'notif_', 'NotificationQueued', DISPATCHER,
       'notification.order', 'kalakar.supply.piece.v1');
errata('s', 1, STOPIC, 'ticket', 'ticket_', 'TicketOpened', 'system:support.router',
       'support.privacy', 'kalakar.demand.order.v1');
// SVC-15 consumes five commission events (DM-18 §12): the topic is one it names.
ok('B09', 'n', 'processed_event', { _id: u(4590), consumer_group: 'notification.commission',
   event_id: u(4591), topic: 'kalakar.demand.commission.v1', processed_at: at(0) });
// Amendment 37: the support topic carries TicketClosed, keyed by the ticket.
ok('B19', 's', 'outbox', outboxRow(u(4592), STOPIC, 'TicketClosed', 'ticket',
   'ticket_' + cr(1000), 5, 'system:support.router', { close_reason_code: 'SUPPORT.RESOLVED' }));
no('B20', 's', 'outbox', outboxRow(u(4593), STOPIC, 'TicketClosed', 'help_article',
   'article_' + cr(1000), 5, 'system:support.router', {}), 'outbox_event_fits_aggregate');
// A person's display ID decodes to a UUID: its first symbol is 0-7 (DM-00 2.2 §06).
no('B21', 's', 'ticket', w(TW, { _id: u(4594), assignee_id: eight(P(21)) }),
   'ticket_assignee_format');

// ═══════════════════════════════════════════════════════════════════════════════
// C · revision 1.2: blueprint §21's support_assistant kill-switch, DM-00 2.5 §19's
// primitive in §23's form. Runs before section Y, so its clauses are named.
// ═══════════════════════════════════════════════════════════════════════════════
var SW = { _id: 'support_assistant' };
var SEED_REASON = 'offline evaluation suite not yet passed';
function swNow() { return DBS.sr.kill_switch.findOne(SW); }
// How SVC-17 reads it before entering the assistant state: no document is engaged.
function switchEngaged(key) {
  var d = DBS.s.kill_switch.findOne({ _id: key });
  return !d || d.is_engaged === true;
}
// A person's change, as the service writes it: the instant it read in the filter,
// a new one in the update.
function change(set, unset) {
  var u = { $set: set }; if (unset) u.$unset = unset; return u;
}
(function () {
  var d = swNow();
  check('C01', d && d.is_engaged === true && d.engaged_reason === SEED_REASON &&
    d.changed_by === 'seed:DM-16' && d.changed_at instanceof Date,
    'the seed: ' + tojson(d));
})();
check('C02', switchEngaged('support_assistant'), 'the assistant reads off at launch');
check('C03', switchEngaged('support_bot'), 'a switch with no document reads engaged');
noUpd('C04', 's', 'kill_switch', SW, change({ is_engaged: false, changed_at: new Date() },
  { engaged_reason: '' }), 'kill_switch_change_is_a_persons');
noUpd('C05', 's', 'kill_switch', SW, change({ changed_by: P(5), changed_at: new Date() },
  { engaged_reason: '' }), 'kill_switch_engaged_reason_present');
noUpd('C06', 's', 'kill_switch', SW, change({ engaged_reason: '   ', changed_by: P(6),
  changed_at: new Date() }), 'kill_switch_engaged_says_why');
noUpd('C07', 's', 'kill_switch', SW, change({ is_engaged: false, changed_by: P(7),
  changed_at: new Date() }), 'kill_switch_disengaged_is_silent');
noUpd('C08', 's', 'kill_switch', SW, change({ changed_by: 'user_ops',
  changed_at: new Date() }), 'kill_switch_changer_format');
noUpd('C09', 's', 'kill_switch', SW, change({ changed_by: 'ops@kalakar',
  changed_at: new Date() }), 'kill_switch_changer_format');
noUpd('C10', 's', 'kill_switch', SW, change({ note: 'tested', changed_by: P(10),
  changed_at: new Date() }), 'kill_switch_shape');
no('C11', 'sm', 'kill_switch', { _id: 'support_bot', is_engaged: true,
  engaged_reason: SEED_REASON, changed_by: 'seed:DM-16', changed_at: at(0) },
  'kill_switch_known');
(function () {
  var r = codeOf(function () { return DBS.s.kill_switch.update(SW,
    { $set: { _id: 'assistant', changed_by: P(12), changed_at: new Date() } }); });
  report('C12', r.code === 66, 'a rename is refused as an immutable _id, got ' + r.code);
})();
denied('C13', function () { return DBS.s.kill_switch.insert({ _id: 'support_assistant_2',
  is_engaged: false, changed_by: 'seed:DM-16', changed_at: at(0) }); });
denied('C14', function () { return DBS.s.kill_switch.remove(SW); });
denied('C15', function () { return DBS.sm.kill_switch.remove(SW); });
// A person opens the assistant: the filter carries the instant read.
(function () {
  var before = swNow().changed_at;
  okUpd('C16', 's', 'kill_switch', { _id: SW._id, changed_at: before },
    change({ is_engaged: false, changed_by: P(16), changed_at: new Date() },
      { engaged_reason: '' }), 1);
  // The same change again, from the instant read before it: it modifies nothing.
  okUpd('C17', 's', 'kill_switch', { _id: SW._id, changed_at: before },
    change({ is_engaged: true, engaged_reason: 'stale write', changed_by: P(17),
      changed_at: new Date() }), 0);
})();
check('C18', !switchEngaged('support_assistant'), 'the service reads the assistant on');
// A seed re-run does not undo a person: insert-if-absent, as the schema seeds it.
(function () {
  var r = DBS.sm.kill_switch.update(SW, { $setOnInsert: { is_engaged: true,
    engaged_reason: SEED_REASON, changed_by: 'seed:DM-16', changed_at: new Date() } },
    { upsert: true });
  var d = swNow();
  check('C19', !r.hasWriteError() && d.is_engaged === false && d.changed_by === P(16),
    'the seed re-run undid a person: ' + tojson(d));
})();

// ═══════════════════════════════════════════════════════════════════════════════
// Y · clause coverage: every live clause is the expected answer of at least one
// refusal (DM-15's lesson — a green suite had twenty-nine clauses nobody named).
// ═══════════════════════════════════════════════════════════════════════════════
['notification', 'support'].forEach(function (svc, i) {
  var k = svc.charAt(0), missing = [], n = 0;
  rootOf(k).getCollectionInfos().forEach(function (ci) {
    if (!ci.options.validator) return;
    ci.options.validator.$and.forEach(function (c) {
      n++; if (!NAMED[svc][c.$comment]) missing.push(c.$comment); });
    print('COLL ' + svc + ' ' + ci.name + ' ' + ci.options.validator.$and.length);
  });
  report('Y0' + (i + 1), missing.length === 0, svc + ': ' + missing.length + ' of ' + n +
         ' clauses never named: ' + missing.join(', '));
});

// ═══ Summary ═══
var s = Object.keys(SERIES).sort().map(function (k) { return k + ' ' + SERIES[k]; }).join(' · ');
print('Series: ' + s);
print('PASSED ' + PASS + ' of ' + (PASS + FAILS.length) + (FAILS.length ? ' — ' + FAILS.length + ' FAILED' : ''));
