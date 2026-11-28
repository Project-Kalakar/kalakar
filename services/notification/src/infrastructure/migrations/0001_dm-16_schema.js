// ═══════════════════════════════════════════════════════════════════════════════
// DM-16 Notification & Support · SVC-15 kalakar_notification · SVC-17 kalakar_support
// MongoDB 3.6 subset. Run as the platform administrator:
//   mongo --port 27018 -u root -p … --authenticationDatabase admin DM-16_schema.js
// 0000_bootstrap runs as the administrator; every migration after it opens a second
// connection and authenticates as that service's migrator (DM-00 §23).
// Revision 1.1: each outbox admits its service's AuditRecorded on the audit topic
// (DM-00 2.2 §15); a display ID's first symbol is 0-7; Support publishes
// TicketClosed (amendment 37); each dedup row names a topic its service consumes,
// Notification's among them the commission topic (DM-18 §12).
// Revision 1.2: blueprint §21's support_assistant kill-switch, DM-00 2.5 §19's
// primitive as a §23 validator, seeded engaged until the assistant's evaluation
// passes (open item 7). Conventions: DM-00 2.5.
// ═══════════════════════════════════════════════════════════════════════════════
var HOST = '127.0.0.1:27018';
var PW = { notification_migrator: 'dm16-n-migrator', notification_app: 'dm16-n-app',
           support_migrator: 'dm16-s-migrator', support_app: 'dm16-s-app' };

// ── Shared vocabulary of shapes (DM-00 §23) ─────────────────────────────────────
var S = { str: { bsonType: 'string' }, int: { bsonType: 'int' },
          date: { bsonType: 'date' }, bool: { bsonType: 'bool' } };
var UUID7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
// 26 symbols carry 130 bits and a UUID 128, so the first is 0-7 (DM-00 2.2 §06).
var CROCK = '[0-7][0-9A-HJKMNP-TV-Z]{25}';
var PERSON = '^user_' + CROCK + '$';
var TOKEN = '^tok_' + CROCK + '$';                   // DM-01 surrogate, DM-00 §06
var SHA256 = '^[0-9a-f]{64}$';
var LOCALES = ['en_IN', 'hi_IN'];                     // DM-10's two launch locales
var CAT_NAME = '^[a-z][a-z_]{1,39}$';

function obj(req, props) {
  var o = { bsonType: 'object', additionalProperties: false, properties: props };
  if (req.length) o.required = req;
  return o;
}
function shape(name, req, props) {
  var p = { _id: S.str };
  for (var k in props) p[k] = props[k];
  return { $comment: name, $jsonSchema: { bsonType: 'object', required: req,
           additionalProperties: false, properties: p } };
}
function js(name, s) { return { $comment: name, $jsonSchema: s }; }
function ex(name, e) { return { $comment: name, $expr: e }; }
function fmt(name, fields, pat) {
  var p = {};
  fields.forEach(function (f) { p[f] = { pattern: pat }; });
  return js(name, { properties: p });
}
function is(f, vals) { var p = {}; p[f] = { enum: vals }; return { required: [f],
  properties: p }; }
function present(fs) { return { required: fs }; }
function absent(fs) {
  return { not: { anyOf: fs.map(function (f) { return { required: [f] }; }) } };
}
function implies(name, cond, then) { return js(name, { anyOf: [{ not: cond },
  then] }); }
function MISSING(f) { return { $eq: [{ $type: '$' + f }, 'missing'] }; }
function ARR(f) { return { $cond: [{ $isArray: '$' + f }, '$' + f, []] }; }
function ARRV(v) { return { $cond: [{ $isArray: v }, v, []] }; }
function TYPED(fields, t, e) {          // decline unless every input has the type
  return { $cond: [{ $and: fields.map(function (f) {
    return { $eq: [{ $type: '$' + f }, t] }; }) }, e, true] };
}
function DISTINCT(v) {
  return { $eq: [{ $size: { $setUnion: [ARRV(v), []] } }, { $size: ARRV(v) }] };
}
function create(db, name, clauses) {
  var r = db.runCommand({ create: name, validator: { $and: clauses },
                          validationLevel: 'strict', validationAction: 'error' });
  if (!r.ok) throw new Error('create ' + name + ': ' + tojson(r));
}
function indexes(db, name, specs) {
  var r = db.runCommand({ createIndexes: name, indexes: specs });
  if (!r.ok) throw new Error('indexes ' + name + ': ' + tojson(r));
}

// ── 0000_bootstrap · the class decides the application's actions ───────────────
var CLASSES = {
  notification: {
    delivery_rule_version: 'permanent', template_version: 'permanent',
    channel_preference: 'retained', consent_mirror: 'retained',
    suppression_entry: 'permanent', notification: 'retained',
    delivery_attempt: 'retained', invariant: 'reference',
    outbox: 'outbox', processed_event: 'processed_event' },
  support: {
    sla_rule_version: 'permanent', ticket: 'retained', ticket_message: 'permanent',
    help_article_version: 'permanent', csat_response: 'permanent',
    canned_response: 'mutable', invariant: 'reference',
    outbox: 'outbox', processed_event: 'processed_event',
    kill_switch: 'switch' }                  // revision 1.2 (DM-00 2.5 §19)
};
var APP_ACTIONS = {
  mutable:         ['find', 'insert', 'update', 'remove'],
  retained:        ['find', 'insert', 'update'],
  permanent:       ['find', 'insert'],
  reference:       ['find'],
  outbox:          ['find', 'insert', 'update'],
  processed_event: ['find', 'insert'],
  switch:          ['find', 'update']    // flipped, never created or removed
};
var OWNER_ROW_ACTIONS = {
  mutable: ['update', 'remove'], retained: ['update', 'remove'],
  reference: ['update', 'remove'], outbox: ['update', 'remove'],
  processed_event: ['update', 'remove'], permanent: [], switch: ['update']
};
var OWNER_DB_ACTIONS = ['createCollection', 'collMod', 'createIndex', 'dropIndex',
                        'listCollections', 'listIndexes', 'find', 'insert'];

function bootstrap(svc) {
  var dbname = 'kalakar_' + svc, admin = db.getSiblingDB('admin');
  var owner = [{ resource: { db: dbname, collection: '' },
    actions: OWNER_DB_ACTIONS }];
  var app = [];
  Object.keys(CLASSES[svc]).forEach(function (c) {
    var k = CLASSES[svc][c];
    app.push({ resource: { db: dbname, collection: c }, actions: APP_ACTIONS[k] });
    if (OWNER_ROW_ACTIONS[k].length)
      owner.push({ resource: { db: dbname, collection: c },
        actions: OWNER_ROW_ACTIONS[k] });
  });
  admin.createRole({ role: dbname + '_owner', privileges: owner, roles: [] });
  admin.createRole({ role: dbname + '_app', privileges: app, roles: [] });
  admin.createUser({ user: dbname + '_migrator', pwd: PW[svc + '_migrator'],
                     roles: [{ role: dbname + '_owner', db: 'admin' }] });
  admin.createUser({ user: dbname + '_app', pwd: PW[svc + '_app'],
                     roles: [{ role: dbname + '_app', db: 'admin' }] });
}
bootstrap('notification');
bootstrap('support');

function asMigrator(svc) {
  var c = new Mongo(HOST);
  if (!c.getDB('admin').auth('kalakar_' + svc + '_migrator', PW[svc + '_migrator']))
    throw new Error('migrator auth failed: ' + svc);
  return c.getDB('kalakar_' + svc);
}
var ndb = asMigrator('notification');
var sdb = asMigrator('support');

// ── The outbox and dedup primitives, instantiated per service (DM-00 §23) ──────
// Revision 1.1. Every service writes its own AuditRecorded onto the audit topic
// (blueprint §09, DM-17 §03): the one other topic an outbox may carry, for that
// one event, aggregate type and key (DM-00 2.2 §15).
var AUDIT_TOPIC = 'kalakar.platform.audit.v1';
function outboxFor(d, svc, topic, events, prefix, personFields, consumed) {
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
  var aggs = Object.keys(prefix);
  // An event is keyed by its own aggregate. Only an outbox with two aggregates can
  // break that, and a clause no input can fail is a dead message: added only there.
  var fits = aggs.length < 2 ? [] : [js('outbox_event_fits_aggregate', { anyOf: [
      { not: { required: ['event_type', 'aggregate_type'], properties: {
        event_type: { enum: Object.keys(events) },
          aggregate_type: { enum: aggs } } } }
    ].concat(Object.keys(events).map(function (e) {
      return { properties: { event_type: { enum: [e] },
                             aggregate_type: { enum: [events[e]] } } }; })) })];
  create(d, 'outbox', [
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
      { properties: { topic: { enum: [topic] } } },
      { required: ['topic', 'event_type', 'aggregate_type', 'aggregate_id'],
        properties: { topic: { enum: [AUDIT_TOPIC] },
          event_type: { enum: ['AuditRecorded'] },
          aggregate_type: { enum: ['audit_record'] },
          aggregate_id: { pattern: '^audit_' + CROCK + '$' } } }] }),
    // The service's events, on its own topic; the audit topic is the topic
    // clause's question, so this one declines it.
    js('outbox_event_vocabulary', { anyOf: [
      { properties: { topic: { not: { enum: [topic] } } } },
      { properties: { event_type: { enum: Object.keys(events) } } }] }),
    // An audit record is the topic clause's question too.
    js('outbox_aggregate_vocabulary', { anyOf: [
      { required: ['event_type'],
        properties: { event_type: { enum: ['AuditRecorded'] } } },
      { properties: { aggregate_type: { enum: aggs } } }] })
  ].concat(fits).concat([
    js('outbox_aggregate_prefix', { anyOf: [
      { properties: { aggregate_type: { not: { enum: aggs } } } }
    ].concat(aggs.map(function (a) {
      return { properties: { aggregate_type: { enum: [a] },
        aggregate_id: { pattern: '^' + prefix[a] + CROCK + '$' } } }; })) }),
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
    js('outbox_confirmed_only', { properties: { envelope: { properties: {
      observation_confidence: { enum: ['confirmed'] },
      client_occurred_at: { bsonType: 'null' } } } } }),
    // DM-01 §13's rule, applied to everything this service holds about a person.
    js('outbox_payload_names_no_person', { properties: { envelope: { properties: {
      payload: absent(personFields) } } } }),
    js('outbox_actor_format', { properties: { envelope: { properties: {
      actor: { pattern: '^(user_' + CROCK + '|system:' + svc +
                        '\\.[a-z_]+)$' } } } } })
  ]));
  // DM-00 §23's primitive, verbatim: sweep by status, never by a high-water mark.
  indexes(d, 'outbox', [
    { key: { aggregate_id: 1, aggregate_version: 1, created_at: 1 },
      name: 'outbox_sweep', partialFilterExpression: { status: 'unsent' } },
    { key: { aggregate_id: 1, aggregate_version: 1, event_type: 1 },
      name: 'outbox_one_event_per_version', unique: true },
    { key: { sent_at: 1 }, name: 'outbox_purge_sent_after_seven_days',
      expireAfterSeconds: 604800, partialFilterExpression: { status: 'sent' } }
  ]);
  create(d, 'processed_event', [
    shape('processed_event_shape',
      ['_id', 'consumer_group', 'event_id', 'topic', 'processed_at'],
      { consumer_group: S.str, event_id: S.str, topic: S.str, processed_at: S.date }),
    fmt('processed_event_id_format', ['_id', 'event_id'], UUID7),
    fmt('processed_event_group_is_own', ['consumer_group'],
      '^' + svc + '\\.[a-z_]+$'),
    fmt('processed_event_topic_format', ['topic'],
      '^kalakar\\.[a-z]+\\.[a-z_]+\\.v[0-9]+$'),
    // Revision 1.1: the topics this service consumes, so a subscription to a topic
    // nobody writes is refused at its first event (DM-07 1.1). A malformed name is
    // the format clause's question, so this one declines it.
    js('processed_event_topic_consumed', { anyOf: [
      { properties: { topic: { not: {
          pattern: '^kalakar\\.[a-z]+\\.[a-z_]+\\.v[0-9]+$' } } } },
      { properties: { topic: { enum: consumed } } }] })
  ]);
  indexes(d, 'processed_event', [
    { key: { consumer_group: 1, event_id: 1 }, name: 'processed_event_once',
      unique: true },
    { key: { processed_at: 1 }, name: 'processed_event_expiry',
      expireAfterSeconds: 2592000 }
  ]);
}

// The rule-version form of DM-00 §23 (revision 2.0): permanent, effective at
// approval, two people. Shared by every rule set this document instantiates.
function ruleVersionClauses(c, ruleSet, extraReq, extraProps, approverField) {
  var req = ['_id', 'rule_set', 'version', 'effective_from', approverField,
    'approved_by',
             'approved_at', 'is_synthetic'].concat(extraReq);
  var props = { rule_set: S.str, version: S.int, effective_from: S.date,
                approved_by: S.str, approved_at: S.date, is_synthetic: S.bool };
  props[approverField] = S.str;
  for (var k in extraProps) props[k] = extraProps[k];
  return [
    shape(c + '_shape', req, props),
    fmt(c + '_id_format', ['_id'], UUID7),
    js(c + '_rule_set_is_own', { properties: { rule_set: { enum: [ruleSet] } } }),
    js(c + '_number_positive', { properties: { version: { minimum: 1 } } }),
    ex(c + '_effective_at_approval', { $eq: ['$effective_from', '$approved_at'] }),
    ex(c + '_approver_differs', { $ne: ['$approved_by', '$' + approverField] }),
    fmt(c + '_actor_format', [approverField, 'approved_by'], PERSON)
  ];
}
function ruleVersionIndexes(d, c) {
  indexes(d, c, [
    { key: { rule_set: 1, version: 1 }, name: c + '_one_per_number', unique: true },
    { key: { rule_set: 1, effective_from: 1 }, name: c + '_by_instant', unique: true }
  ]);
}

// ═══════════════════════════════════════════════════════════════════════════════
// SVC-15 · kalakar_notification
// ═══════════════════════════════════════════════════════════════════════════════
var CHANNELS = ['whatsapp', 'sms', 'email', 'in_app'];
var EXTERNAL = ['whatsapp', 'sms', 'email'];
var RECIPIENTS = ['buyer', 'artisan', 'staff', 'corporate_contact'];
var PURPOSES = ['transactional', 'lifecycle', 'marketing'];       // blueprint §17
var REFUSABLE = ['lifecycle', 'marketing'];
var TKEY = '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$';
var PARAM_NAME = '^[a-z][a-z0-9_]{0,39}$';
// A parameter is a display ID, an amount in minor units, an IST calendar date or a
// reason code (DM-00 §04) — never free text, which is where a name, a phone number
// or an address would go.
var PARAM_VALUE = '^(?:[a-z]+_' + CROCK + '|[0-9]{1,15}|[0-9]{4}-[0-9]{2}-[0-9]{2}' +
                  '|[A-Z]+\\.[A-Z_]+)$';
var SYSTEM_N = '^system:notification\\.[a-z_]+$';
var SMS_AFTER_MS = 600000;      // blueprint §10: "SMS after ten minutes"
var OPS_FLAG_AFTER_MS = 3600000; // blueprint §10: "ops flag after an hour"
var N_STATES = ['held', 'queued', 'dispatching', 'delivered', 'escalated', 'merged',
                'in_app_only'];
var CHAINED = ['held', 'queued', 'dispatching', 'delivered', 'escalated'];
var STARTED = ['dispatching', 'delivered', 'escalated'];
var IN_APP_ONLY_CODES = ['NOTIFY.OPTED_OUT', 'NOTIFY.SUPPRESSED',
  'NOTIFY.NO_EXTERNAL_CHANNEL'];
var ATTEMPT_CODES = ['NOTIFY.PROVIDER_REJECTED', 'NOTIFY.UNDELIVERABLE',
                     'NOTIFY.CONTACT_WITHHELD', 'NOTIFY.SUPPRESSED',
                       'NOTIFY.WINDOW_CLOSED'];

// Each chain is an ordered list of external channels; "whatsapp, then SMS".
function whatsappThenSms(chainExpr) {
  var C = ARRV(chainExpr);
  return { $allElementsTrue: [{ $map: { input: { $range: [0, { $size: C }] }, as: 'i',
    in: { $or: [{ $ne: [{ $arrayElemAt: [C, '$$i'] }, 'whatsapp'] },
                { $eq: [{ $arrayElemAt: [C, { $add: ['$$i', 1] }] },
                  'sms'] }] } } }] };
}

// ── 0001_delivery_rule_version · the six categories, as data ───────────────────
// Blueprint §10 says "six categories with their own channel matrices and opt-out
// rules" and names none of them. They are not invented here: a category is a row
// in a two-person rule version. Ships with no version, so nothing sends until one
// is approved — a launch prerequisite (DM-16 §15 open item 1).
var CHAIN = { bsonType: 'array', items: S.str };
var CATEGORY = obj(['name', 'purpose', 'is_urgent', 'allows_opt_out', 'chains'],
  { name: S.str, purpose: S.str, is_urgent: S.bool, allows_opt_out: S.bool,
    throttle_window_seconds: S.int,
    chains: obj([], { buyer: CHAIN, artisan: CHAIN, staff: CHAIN,
                      corporate_contact: CHAIN }) });
function catItems(s) { return { properties: { categories: { items: s } } }; }
create(ndb, 'delivery_rule_version', ruleVersionClauses('delivery_rule_version',
  'notification.delivery', ['categories'],
  { categories: { bsonType: 'array', minItems: 1, items: CATEGORY },
    quiet_hours: obj(['start_minute', 'end_minute'],
                     { start_minute: S.int, end_minute: S.int }) },
  'requested_by').concat([
  // "Six categories" (blueprint §10) — the one number this vocabulary has.
  js('delivery_rule_version_at_most_six',
    { properties: { categories: { maxItems: 6 } } }),
  js('delivery_rule_version_category_name_format',
     catItems({ properties: { name: { pattern: CAT_NAME } } })),
  ex('delivery_rule_version_category_names_distinct',
     DISTINCT({ $map: { input: ARR('categories'), as: 'c', in: '$$c.name' } })),
  js('delivery_rule_version_purpose_vocabulary',
     catItems({ properties: { purpose: { enum: PURPOSES } } })),
  // DM-01 §08: transactional is not consent-based and is never offered as a choice;
  // marketing is opt-in and refusable. Each clause declines the other purposes.
  js('delivery_rule_version_transactional_not_refusable', catItems({ anyOf: [
    { not: is('purpose', ['transactional']) },
    { properties: { allows_opt_out: { enum: [false] } } }] })),
  js('delivery_rule_version_marketing_refusable', catItems({ anyOf: [
    { not: is('purpose', ['marketing']) },
    { properties: { allows_opt_out: { enum: [true] } } }] })),
  js('delivery_rule_version_marketing_never_urgent', catItems({ anyOf: [
    { not: is('purpose', ['marketing']) },
    { properties: { is_urgent: { enum: [false] } } }] })),
  js('delivery_rule_version_chain_vocabulary', catItems({ properties: { chains: {
    properties: { buyer: { items: { enum: EXTERNAL } },
      artisan: { items: { enum: EXTERNAL } },
      staff: { items: { enum: EXTERNAL } },
        corporate_contact: { items: { enum: EXTERNAL } } }
  } } })),
  ex('delivery_rule_version_chains_distinct', { $allElementsTrue: [{ $map: {
    input: ARR('categories'), as: 'c', in: { $and: RECIPIENTS.map(function (k) {
      return DISTINCT('$$c.chains.' + k); }) } } }] }),
  // Blueprint §10: "WhatsApp outbound to artisans (D-14), email to buyers".
  js('delivery_rule_version_whatsapp_for_artisans', catItems({ properties: { chains: {
    properties: { buyer: { items: { not: { enum: ['whatsapp'] } } },
      staff: { items: { not: { enum: ['whatsapp'] } } },
      corporate_contact: { items: { not: { enum: ['whatsapp'] } } } } } } })),
  // "WhatsApp fails, SMS after ten minutes": the fallback is part of the chain.
  ex('delivery_rule_version_whatsapp_falls_to_sms', { $allElementsTrue: [{ $map: {
    input: ARR('categories'), as: 'c',
      in: whatsappThenSms('$$c.chains.artisan') } }] }),
  js('delivery_rule_version_throttle_positive',
     catItems({ properties: { throttle_window_seconds: { minimum: 1 } } })),
  js('delivery_rule_version_quiet_hours_range',
    { properties: { quiet_hours: { properties: {
    start_minute: { minimum: 0, maximum: 1439 }, end_minute: { minimum: 0,
      maximum: 1439 } } } } }),
  ex('delivery_rule_version_quiet_hours_not_empty', { $or: [MISSING('quiet_hours'),
    { $ne: ['$quiet_hours.start_minute', '$quiet_hours.end_minute'] }] })
]));
ruleVersionIndexes(ndb, 'delivery_rule_version');

// ── 0002_template_version · read before it reaches fifteen artisans ───────────
// The same document-store form, keyed by (template, channel, locale). Approval is
// a permanent document; the approver must be the person who read the rendered
// preview, before approving it. Retiring a template is a bare withdrawn version.
create(ndb, 'template_version', [
  shape('template_version_shape',
    ['_id', 'template_key', 'category', 'channel', 'locale', 'version',
      'effective_from',
     'is_withdrawn', 'authored_by', 'approved_by', 'approved_at', 'is_synthetic'],
    { template_key: S.str, category: S.str, channel: S.str, locale: S.str,
      version: S.int, effective_from: S.date, is_withdrawn: S.bool, body: S.str,
      params: { bsonType: 'array', items: S.str },
      preview: obj(['previewed_by', 'previewed_at', 'rendered_sha256'],
        { previewed_by: S.str, previewed_at: S.date, rendered_sha256: S.str }),
      authored_by: S.str, approved_by: S.str, approved_at: S.date,
      is_synthetic: S.bool }),
  fmt('template_version_id_format', ['_id'], UUID7),
  fmt('template_version_key_format', ['template_key'], TKEY),
  fmt('template_version_category_format', ['category'], CAT_NAME),
  js('template_version_channel_vocabulary',
    { properties: { channel: { enum: CHANNELS } } }),
  js('template_version_locale_vocabulary',
    { properties: { locale: { enum: LOCALES } } }),
  js('template_version_number_positive', { properties: { version: { minimum: 1 } } }),
  ex('template_version_effective_at_approval', { $eq: ['$effective_from',
    '$approved_at'] }),
  ex('template_version_approver_differs', { $ne: ['$approved_by', '$authored_by'] }),
  fmt('template_version_actor_format', ['authored_by', 'approved_by'], PERSON),
  implies('template_version_live_has_text', is('is_withdrawn', [false]),
          present(['body', 'params', 'preview'])),
  implies('template_version_withdrawn_is_bare', is('is_withdrawn', [true]),
          absent(['body', 'params', 'preview'])),
  js('template_version_body_not_blank', { properties: { body: { pattern: '\\S' } } }),
  js('template_version_param_format',
     { properties: { params: { items: { pattern: PARAM_NAME } } } }),
  ex('template_version_params_distinct', DISTINCT('$params')),
  // The verdict agrees with its evidence: every declared parameter is used.
  ex('template_version_params_in_body', { $or: [MISSING('body'),
    { $ne: [{ $type: '$body' }, 'string'] },
    { $allElementsTrue: [{ $map: { input: ARR('params'), as: 'p', in: { $cond: [
      { $eq: [{ $type: '$$p' }, 'string'] },
      { $gte: [{ $indexOfCP: ['$body', { $concat: ['{{', '$$p', '}}'] }] }, 0] },
      true] } } }] }] }),
  // "Template preview so the Hindi message is read before it reaches fifteen
  // artisans" (blueprint §10): the approver read this version, and read it first.
  ex('template_version_preview_by_approver', { $or: [MISSING('preview'),
    { $eq: ['$preview.previewed_by', '$approved_by'] }] }),
  ex('template_version_preview_before_approval', { $or: [MISSING('preview'),
    { $lte: ['$preview.previewed_at', '$approved_at'] }] }),
  js('template_version_preview_digest', { properties: { preview: { properties: {
    rendered_sha256: { pattern: SHA256 } } } } })
]);
indexes(ndb, 'template_version', [
  { key: { template_key: 1, channel: 1, locale: 1, version: 1 },
    name: 'template_version_one_per_number', unique: true },
  { key: { template_key: 1, channel: 1, locale: 1, effective_from: 1 },
    name: 'template_version_by_instant', unique: true }
]);

// ── 0003_channel_preference · one per principal ───────────────────────────────
// Keyed by the principal's UUID: one set of choices per person, read by person.
create(ndb, 'channel_preference', [
  shape('channel_preference_shape',
    ['_id', 'recipient_kind', 'locale', 'timezone', 'opted_out_categories', 'version',
     'updated_at'],
    { recipient_kind: S.str, locale: S.str, timezone: S.str,
      opted_out_categories: { bsonType: 'array', items: S.str }, version: S.int,
      updated_at: S.date }),
  fmt('channel_preference_id_format', ['_id'], UUID7),
  js('channel_preference_kind_vocabulary',
     { properties: { recipient_kind: { enum: RECIPIENTS } } }),
  js('channel_preference_locale_vocabulary',
    { properties: { locale: { enum: LOCALES } } }),
  // "Quiet hours per timezone" (blueprint §10): an IANA zone name, never an offset.
  fmt('channel_preference_timezone_format', ['timezone'],
      '^(UTC|[A-Z][A-Za-z_]+(/[A-Z][A-Za-z0-9_+-]+)+)$'),
  js('channel_preference_opt_out_format',
     { properties: { opted_out_categories: { items: { pattern: CAT_NAME } } } }),
  js('channel_preference_opt_out_distinct',
     { properties: { opted_out_categories: { uniqueItems: true } } }),
  js('channel_preference_opt_out_bounded',
     { properties: { opted_out_categories: { maxItems: 6 } } }),
  js('channel_preference_version_positive',
    { properties: { version: { minimum: 1 } } })
]);

// ── 0004_consent_mirror · DM-01's refusable purposes, per principal ───────────
// One document per (principal, purpose); the key is the argument. An older event
// arriving late matches nothing in the consumer's seq-filtered upsert and is
// refused by the primary key (DM-15 §09's pattern).
create(ndb, 'consent_mirror', [
  shape('consent_mirror_shape',
    ['_id', 'principal_id', 'purpose', 'decision', 'vault_consent_seq',
      'notice_version',
     'source_event_id', 'updated_at'],
    { principal_id: S.str, purpose: S.str, decision: S.str, vault_consent_seq: S.int,
      notice_version: S.int, source_event_id: S.str, updated_at: S.date }),
  fmt('consent_mirror_id_format', ['principal_id', 'source_event_id'], UUID7),
  ex('consent_mirror_key_is_principal_purpose', TYPED(['principal_id', 'purpose',
    '_id'],
    'string', { $eq: ['$_id', { $concat: ['$principal_id', '.', '$purpose'] }] })),
  js('consent_mirror_purpose_vocabulary',
    { properties: { purpose: { enum: REFUSABLE } } }),
  js('consent_mirror_decision_vocabulary',
     { properties: { decision: { enum: ['granted', 'withdrawn'] } } }),
  js('consent_mirror_numbers_positive', { properties: {
    vault_consent_seq: { minimum: 1 }, notice_version: { minimum: 1 } } })
]);

// ── 0005_suppression_entry · the one record kept so a person is never contacted
// again (blueprint §17). Not a blind index: a digest under DM-01's non-rotating
// `suppression` pepper, set membership only, beside no principal and no token.
create(ndb, 'suppression_entry', [
  shape('suppression_entry_shape',
    ['_id', 'contact_kind', 'digest', 'pepper', 'reason_code', 'recorded_by',
      'recorded_at'],
    { contact_kind: S.str, digest: S.str, pepper: S.str, reason_code: S.str,
      dsar_ref: S.str, provider_ref: S.str, recorded_by: S.str,
        recorded_at: S.date }),
  fmt('suppression_entry_id_format', ['_id'], UUID7),
  js('suppression_entry_kind_vocabulary',
     { properties: { contact_kind: { enum: ['phone', 'email'] } } }),
  fmt('suppression_entry_digest_format', ['digest'], SHA256),
  js('suppression_entry_pepper_is_suppression',
     { properties: { pepper: { enum: ['suppression'] } } }),
  js('suppression_entry_reason_vocabulary', { properties: { reason_code: {
    enum: ['NOTIFY.PRINCIPAL_ERASED', 'NOTIFY.SPAM_COMPLAINT'] } } }),
  implies('suppression_entry_erasure_cites_request',
          is('reason_code', ['NOTIFY.PRINCIPAL_ERASED']), present(['dsar_ref'])),
  implies('suppression_entry_complaint_cites_provider',
          is('reason_code', ['NOTIFY.SPAM_COMPLAINT']), present(['provider_ref'])),
  fmt('suppression_entry_dsar_format', ['dsar_ref'], '^dsar_' + CROCK + '$'),
  fmt('suppression_entry_provider_not_blank', ['provider_ref'], '\\S'),
  fmt('suppression_entry_recorder_format', ['recorded_by'], SYSTEM_N)
]);
indexes(ndb, 'suppression_entry', [
  { key: { contact_kind: 1, digest: 1 }, name: 'suppression_entry_one_per_contact',
    unique: true }
]);

// ── 0006_notification · the in-app record, and the fallback chain ─────────────
// Every notification exists in the in-app centre (D-14: "a failed WhatsApp
// message still exists in the in-app notification centre"); its external chain is
// a state machine whose two timings are blueprint §10's own figures.
var NSTR = ['_id', 'source_event_id', 'recipient_principal_id', 'category'];
create(ndb, 'notification', [
  shape('notification_shape',
    ['_id', 'dedup_key', 'source_event_id', 'source_event_type',
     'recipient_principal_id', 'recipient_kind', 'category', 'purpose', 'is_urgent',
     'rule_version', 'in_app', 'params', 'state', 'version', 'created_at',
     'updated_at', 'is_synthetic'],
    { dedup_key: S.str, source_event_id: S.str, source_event_type: S.str,
      recipient_principal_id: S.str, recipient_kind: S.str, category: S.str,
      purpose: S.str, is_urgent: S.bool, rule_version: S.int,
      consent: obj(['vault_consent_seq'], { vault_consent_seq: S.int }),
      in_app: obj(['template_key', 'template_version', 'locale'],
        { template_key: S.str, template_version: S.int, locale: S.str }),
      params: { bsonType: 'array', items: obj(['name', 'value'],
        { name: S.str, value: S.str }) },
      state: S.str,
      hold: obj(['reason', 'release_at'], { reason: S.str, release_at: S.date }),
      chain: { bsonType: 'array', minItems: 1, items: S.str },
      chain_started_at: S.date, sms_due_at: S.date, ops_flag_due_at: S.date,
      delivered_channel: S.str, delivered_at: S.date, ops_flagged_at: S.date,
      merged_into: S.str, reason_code: S.str, read_at: S.date,
      version: S.int, created_at: S.date, updated_at: S.date, is_synthetic: S.bool }),
  fmt('notification_id_format',
      ['_id', 'source_event_id', 'recipient_principal_id', 'merged_into'], UUID7),
  // Derived idempotency key (DM-00 §21): one notification per event, recipient and
  // category, recomputed here so it cannot be filled with anything else.
  ex('notification_dedup_key_derived',
    TYPED(NSTR.slice(1).concat(['dedup_key']), 'string',
      { $eq: ['$dedup_key', { $concat: ['$source_event_id', '/',
        '$recipient_principal_id', '/', '$category'] }] })),
  fmt('notification_event_type_format', ['source_event_type'], '^[A-Z][A-Za-z0-9]+$'),
  js('notification_kind_vocabulary',
    { properties: { recipient_kind: { enum: RECIPIENTS } } }),
  fmt('notification_category_format', ['category'], CAT_NAME),
  js('notification_purpose_vocabulary',
    { properties: { purpose: { enum: PURPOSES } } }),
  js('notification_state_vocabulary', { properties: { state: { enum: N_STATES } } }),
  js('notification_template_key_format',
     { properties: { in_app: { properties: { template_key: { pattern: TKEY } } } } }),
  js('notification_locale_vocabulary',
     { properties: { in_app: { properties: { locale: { enum: LOCALES } } } } }),
  js('notification_numbers_positive', { properties: { rule_version: { minimum: 1 },
    version: { minimum: 1 },
    in_app: { properties: { template_version: { minimum: 1 } } },
    consent: { properties: { vault_consent_seq: { minimum: 1 } } } } }),
  // Lifecycle and marketing go only under a consent the dispatcher checked.
  implies('notification_consent_when_refusable', is('purpose', REFUSABLE),
          present(['consent'])),
  implies('notification_transactional_has_no_consent',
          is('purpose', ['transactional']), absent(['consent'])),
  js('notification_param_name_format',
     { properties: { params: { items: { properties: {
       name: { pattern: PARAM_NAME } } } } } }),
  ex('notification_param_names_distinct',
     DISTINCT({ $map: { input: ARR('params'), as: 'p', in: '$$p.name' } })),
  js('notification_param_values_not_personal',
     { properties: { params: { items: { properties: {
       value: { pattern: PARAM_VALUE } } } } } }),
  // A ten-digit number is a valid amount and a valid phone number. An amount must
  // say so in its name, and so must a date — so a value cannot pass as one by shape.
  js('notification_amount_named_minor', { properties: { params: { items: { anyOf: [
    { properties: { value: { not: { pattern: '^[0-9]+$' } } } },
    { properties: { name: { pattern: '_minor$' } } }] } } } }),
  js('notification_date_named_date', { properties: { params: { items: { anyOf: [
    { properties: { value: { not: { pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' } } } },
    { properties: { name: { pattern: '_date$' } } }] } } } }),
  js('notification_chain_vocabulary',
    { properties: { chain: { items: { enum: EXTERNAL } } } }),
  ex('notification_chain_distinct', DISTINCT('$chain')),
  ex('notification_whatsapp_falls_to_sms', whatsappThenSms('$chain')),
  implies('notification_chain_when_sending', is('state', CHAINED),
          present(['chain'])),
  implies('notification_no_chain_when_internal',
          is('state', ['merged', 'in_app_only']), absent(['chain'])),
  implies('notification_held_has_hold', is('state', ['held']), present(['hold'])),
  implies('notification_hold_only_when_held', present(['hold']),
          is('state', ['held'])),
  js('notification_hold_reason_vocabulary', { properties: { hold: { properties: {
    reason: { enum: ['quiet_hours', 'throttle'] } } } } }),
  // "Quiet hours per timezone with urgent-category override" (blueprint §10).
  implies('notification_urgent_ignores_quiet_hours', is('is_urgent', [true]),
          { properties: { hold: { properties: {
            reason: { not: { enum: ['quiet_hours'] } } } } } }),
  implies('notification_dispatch_started', is('state', STARTED),
          present(['chain_started_at', 'ops_flag_due_at'])),
  implies('notification_unstarted_is_bare',
          is('state', ['held', 'queued', 'merged', 'in_app_only']),
          absent(['chain_started_at', 'ops_flag_due_at', 'sms_due_at'])),
  ex('notification_ops_flag_at_one_hour', { $or: [MISSING('ops_flag_due_at'),
    MISSING('chain_started_at'),
    { $eq: ['$ops_flag_due_at', { $add: ['$chain_started_at',
      OPS_FLAG_AFTER_MS] }] }] }),
  ex('notification_sms_at_ten_minutes', { $or: [MISSING('sms_due_at'),
    MISSING('chain_started_at'),
    { $eq: ['$sms_due_at', { $add: ['$chain_started_at', SMS_AFTER_MS] }] }] }),
  implies('notification_whatsapp_first_has_sms_due',
          { required: ['chain_started_at', 'chain'],
            properties: { chain: { items: [{ enum: ['whatsapp'] }] } } },
          present(['sms_due_at'])),
  implies('notification_sms_due_only_when_whatsapp_first', present(['sms_due_at']),
          { required: ['chain'],
            properties: { chain: { items: [{ enum: ['whatsapp'] }] } } }),
  implies('notification_delivered_recorded', is('state', ['delivered']),
          present(['delivered_channel', 'delivered_at'])),
  implies('notification_delivery_only_when_delivered',
          { anyOf: [present(['delivered_channel']), present(['delivered_at'])] },
          is('state', ['delivered'])),
  ex('notification_delivered_channel_in_chain', { $or: [MISSING('delivered_channel'),
    MISSING('chain'), { $in: ['$delivered_channel', ARR('chain')] }] }),
  ex('notification_delivered_after_start', { $or: [MISSING('delivered_at'),
    MISSING('chain_started_at'), { $gte: ['$delivered_at', '$chain_started_at'] }] }),
  // "Never silently dropped": an hour without a delivery is an ops flag.
  implies('notification_escalated_recorded', is('state', ['escalated']),
          { required: ['ops_flagged_at', 'reason_code'],
            properties: { reason_code: { enum: ['NOTIFY.CHAIN_EXHAUSTED'] } } }),
  ex('notification_ops_flag_not_early', { $or: [MISSING('ops_flagged_at'),
    MISSING('ops_flag_due_at'), { $gte: ['$ops_flagged_at', '$ops_flag_due_at'] }] }),
  implies('notification_ops_flag_only_when_escalated', present(['ops_flagged_at']),
          is('state', ['escalated'])),
  // "Four sales in an hour is one message" (blueprint §10): the others are merged
  // into the head, which sends once. Each keeps its own in-app record.
  implies('notification_merged_names_head', is('state', ['merged']),
          present(['merged_into'])),
  implies('notification_merged_into_only_when_merged', present(['merged_into']),
          is('state', ['merged'])),
  ex('notification_merged_not_self', { $or: [MISSING('merged_into'),
    { $ne: ['$merged_into', '$_id'] }] }),
  implies('notification_in_app_only_reasoned', is('state', ['in_app_only']),
          { required: ['reason_code'],
            properties: { reason_code: { enum: IN_APP_ONLY_CODES } } }),
  implies('notification_reason_only_when_terminal', present(['reason_code']),
          is('state', ['escalated', 'in_app_only'])),
  ex('notification_read_after_creation', { $or: [MISSING('read_at'),
    { $gte: ['$read_at', '$created_at'] }] }),
  ex('notification_time_order', { $gte: ['$updated_at', '$created_at'] })
]);
indexes(ndb, 'notification', [
  { key: { dedup_key: 1 }, name: 'notification_once_per_event', unique: true },
  // The in-app centre: a person's notifications, newest first.
  { key: { recipient_principal_id: 1, created_at: -1 }, name: 'notification_inbox' },
  // The dispatcher's three clocks, each a partial index on its own state.
  { key: { state: 1, 'hold.release_at': 1 }, name: 'notification_release_due',
    partialFilterExpression: { state: 'held' } },
  { key: { state: 1, sms_due_at: 1 }, name: 'notification_sms_due',
    partialFilterExpression: { state: 'dispatching',
      sms_due_at: { $exists: true } } },
  { key: { state: 1, ops_flag_due_at: 1 }, name: 'notification_ops_flag_due',
    partialFilterExpression: { state: 'dispatching' } },
  // The throttle's question: is there an open head for this person and category?
  { key: { recipient_principal_id: 1, category: 1, state: 1 },
    name: 'notification_throttle_head', partialFilterExpression: { state: 'held' } }
]);

// ── 0007_delivery_attempt · one per notification, channel and template version ─
create(ndb, 'delivery_attempt', [
  shape('delivery_attempt_shape',
    ['_id', 'notification_id', 'channel', 'purpose', 'template_key',
      'template_version',
     'locale', 'send_key', 'state', 'tries', 'suppression_checked', 'version',
     'created_at', 'updated_at'],
    { notification_id: S.str, channel: S.str, purpose: S.str, template_key: S.str,
      template_version: S.int, locale: S.str, send_key: S.str, state: S.str,
      tries: S.int, suppression_checked: S.bool, next_try_at: S.date,
      provider_message_id: S.str, accepted_at: S.date, delivered_at: S.date,
      failed_at: S.date, reason_code: S.str, version: S.int, created_at: S.date,
      updated_at: S.date }),
  fmt('delivery_attempt_id_format', ['_id', 'notification_id'], UUID7),
  js('delivery_attempt_channel_vocabulary',
    { properties: { channel: { enum: EXTERNAL } } }),
  js('delivery_attempt_purpose_vocabulary',
    { properties: { purpose: { enum: PURPOSES } } }),
  fmt('delivery_attempt_template_key_format', ['template_key'], TKEY),
  js('delivery_attempt_locale_vocabulary',
    { properties: { locale: { enum: LOCALES } } }),
  js('delivery_attempt_numbers_positive',
    { properties: { template_version: { minimum: 1 },
    tries: { minimum: 1 }, version: { minimum: 1 } } }),
  // The provider idempotency key, derived: a redelivered event, a retried call or
  // a restarted worker sends the same key, and the provider sends once.
  ex('delivery_attempt_send_key_derived', { $cond: [{ $and: [
    { $eq: [{ $type: '$notification_id' }, 'string'] },
      { $eq: [{ $type: '$channel' }, 'string'] },
    { $eq: [{ $type: '$template_key' }, 'string'] }, { $eq: [{ $type: '$send_key' },
      'string'] },
    { $eq: [{ $type: '$template_version' }, 'int'] }] },
    { $eq: ['$send_key', { $concat: ['$notification_id', '/', '$channel', '/',
      '$template_key', '@', { $substr: ['$template_version', 0, -1] }] }] }, true] }),
  js('delivery_attempt_state_vocabulary', { properties: { state: {
    enum: ['sending', 'accepted', 'delivered', 'failed'] } } }),
  // The pinned purpose beside the check it requires (DM-08's pattern).
  implies('delivery_attempt_refusable_checked_suppression', is('purpose', REFUSABLE),
          { properties: { suppression_checked: { enum: [true] } } }),
  implies('delivery_attempt_sending_is_bare', is('state', ['sending']),
          absent(['accepted_at', 'delivered_at', 'failed_at', 'reason_code'])),
  implies('delivery_attempt_next_try_only_when_sending', present(['next_try_at']),
          is('state', ['sending'])),
  implies('delivery_attempt_accepted_recorded', is('state', ['accepted',
    'delivered']),
          present(['provider_message_id', 'accepted_at'])),
  implies('delivery_attempt_delivered_recorded', is('state', ['delivered']),
          present(['delivered_at'])),
  implies('delivery_attempt_delivery_only_when_delivered', present(['delivered_at']),
          is('state', ['delivered'])),
  implies('delivery_attempt_failed_recorded', is('state', ['failed']),
          present(['failed_at', 'reason_code'])),
  implies('delivery_attempt_failure_only_when_failed',
          { anyOf: [present(['failed_at']), present(['reason_code'])] }, is('state',
            ['failed'])),
  js('delivery_attempt_reason_vocabulary',
     { properties: { reason_code: { enum: ATTEMPT_CODES } } }),
  ex('delivery_attempt_delivered_after_accepted', { $or: [MISSING('delivered_at'),
    MISSING('accepted_at'), { $gte: ['$delivered_at', '$accepted_at'] }] }),
  fmt('delivery_attempt_provider_ref_not_blank', ['provider_message_id'], '\\S'),
  ex('delivery_attempt_time_order', { $gte: ['$updated_at', '$created_at'] })
]);
indexes(ndb, 'delivery_attempt', [
  { key: { send_key: 1 }, name: 'delivery_attempt_once_per_send', unique: true },
  { key: { notification_id: 1, created_at: 1 },
    name: 'delivery_attempt_by_notification' },
  { key: { provider_message_id: 1 }, name: 'delivery_attempt_by_provider_ref',
    partialFilterExpression: { provider_message_id: { $exists: true } } },
  { key: { state: 1, next_try_at: 1 }, name: 'delivery_attempt_retry_due',
    partialFilterExpression: { state: 'sending' } }
]);

// ── 0008_invariant · reference ───────────────────────────────────────────────
function invariantCollection(d, colls) {
  create(d, 'invariant', [
    // A stored document may not carry a $-prefixed key, so the pipeline is kept as
    // its JSON text: CI and the night job parse the same string.
    shape('invariant_shape', ['_id', 'collection', 'description', 'pipeline_json'],
      { collection: S.str, description: S.str, pipeline_json: S.str }),
    fmt('invariant_name_format', ['_id'], '^inv_[a-z_]+$'),
    fmt('invariant_pipeline_is_array', ['pipeline_json'], '^\\[\\{.*\\}\\]$'),
    js('invariant_collection_vocabulary',
      { properties: { collection: { enum: colls } } })
  ]);
}
invariantCollection(ndb, Object.keys(CLASSES.notification));

// ── 0009_outbox, 0010_processed_event ─────────────────────────────────────────
outboxFor(ndb, 'notification', 'kalakar.platform.notification.v1',
  { NotificationQueued: 'notification', NotificationSent: 'notification',
    NotificationFailed: 'notification' },
  { notification: 'notif_' },
  ['recipient_principal_id', 'params', 'contact', 'body'],
  // §08's triggers by topic; the commission topic is revision 1.1's (DM-18 §12).
  ['kalakar.platform.privacy.v1', 'kalakar.identity.user.v1',
   'kalakar.supply.artisan.v1', 'kalakar.supply.batch.v1', 'kalakar.supply.hub.v1',
   'kalakar.supply.stock.v1', 'kalakar.demand.order.v1',
   'kalakar.demand.corporate.v1', 'kalakar.money.payout.v1',
   'kalakar.demand.commission.v1']);

// ═══════════════════════════════════════════════════════════════════════════════
// SVC-17 · kalakar_support
// ═══════════════════════════════════════════════════════════════════════════════
var SLA_CLASSES = ['standard',
  'grievance'];          // blueprint §17: "its own SLA class"
var T_STATES = ['assistant', 'open', 'awaiting_customer', 'resolved', 'closed'];
var HUMAN = ['open', 'awaiting_customer', 'resolved'];
var T_CHANNELS = ['assistant', 'web', 'email', 'ops_console'];
// Blueprint §10: the assistant "answers order status, shipping, returns, care and
// craft education" and "never answers authenticity of a specific piece, artisan
// personal circumstances, pricing negotiation, or complaint resolution involving
// money". Five topics and four refusals, closed.
var ANSWER_TOPICS = ['order_status', 'shipping', 'returns', 'care',
  'craft_education'];
var REFUSALS = ['piece_authenticity', 'artisan_personal', 'price_negotiation',
                'money_complaint'];
var SOURCES = { order_status: ['order'], shipping: ['help_article'],
                returns: ['help_article'], care: ['help_article'],
                craft_education: ['craft', 'help_article'] };
var ARTICLE_TOPICS = ['shipping', 'returns', 'care', 'craft_education', 'policy'];
var ASSISTANT = 'system:support.assistant';
var SYSTEM_S = '^system:support\\.[a-z_]+$';
var THREE_YEARS_MS = 1096 * 86400000;   // the longest three years can be: never early
var ESCALATION_CODES = ['SUPPORT.CUSTOMER_REQUESTED',
  'SUPPORT.ASSISTANT_OUT_OF_SCOPE',
                        'SUPPORT.AGENT_ESCALATED', 'SUPPORT.SLA_AT_RISK'];
var RESOLUTION_CODES = ['SUPPORT.ANSWERED', 'SUPPORT.ROUTED_TO_RETURN',
                        'SUPPORT.ROUTED_TO_PRIVACY', 'SUPPORT.DUPLICATE'];
var HUMAN_CLOSE = ['SUPPORT.RESOLVED', 'SUPPORT.NO_RESPONSE', 'SUPPORT.DUPLICATE'];
var SELF_CLOSE = ['SUPPORT.SELF_SERVED', 'SUPPORT.ABANDONED'];
var SYSTEM_CODES = ['SUPPORT.ESCALATED', 'SUPPORT.SLA_BREACHED',
  'SUPPORT.EXPORT_READY',
                    'SUPPORT.RETURN_LINKED'];

// ── 0001_sla_rule_version · support.sla, ships with no version ─────────────────
var SLA_PAIR = obj(['first_response_minutes', 'resolution_minutes'],
  { first_response_minutes: S.int, resolution_minutes: S.int });
create(sdb, 'sla_rule_version', ruleVersionClauses('sla_rule_version', 'support.sla',
  ['classes'], { classes: obj(SLA_CLASSES, { standard: SLA_PAIR,
    grievance: SLA_PAIR }) },
  'requested_by').concat([
  js('sla_rule_version_minutes_positive', { properties: { classes: { properties: {
    standard: { properties: { first_response_minutes: { minimum: 1 },
                              resolution_minutes: { minimum: 1 } } },
    grievance: { properties: { first_response_minutes: { minimum: 1 },
                               resolution_minutes: { minimum: 1 } } } } } } }),
  ex('sla_rule_version_response_within_resolution',
    { $and: SLA_CLASSES.map(function (c) {
    return { $lte: ['$classes.' + c + '.first_response_minutes',
                    '$classes.' + c + '.resolution_minutes'] }; }) })
]));
ruleVersionIndexes(sdb, 'sla_rule_version');

// ── 0002_ticket · ticket_ ────────────────────────────────────────────────────────
// Order, piece, return, corporate order, rights request and payout are cross-service
// references only (DM-00 §09): the agent's screen composes them live (DM-00 §12)
// and nothing here copies them.
var CONTEXT = obj([], { order_id: S.str, piece_id: S.str, return_request_id: S.str,
  corporate_order_id: S.str, dsar_request_id: S.str, payout_id: S.str });
create(sdb, 'ticket', [
  shape('ticket_shape',
    ['_id', 'sla_class', 'channel', 'state', 'is_escalated', 'is_anonymised',
     'version', 'created_at', 'updated_at', 'is_synthetic'],
    { sla_class: S.str, channel: S.str, requester_principal_id: S.str,
      requester_email_token: S.str, context: CONTEXT, state: S.str, opened_at: S.date,
      sla: obj(['rule_version', 'first_response_minutes', 'resolution_minutes',
                'first_response_due_at', 'resolution_due_at'],
        { rule_version: S.int, first_response_minutes: S.int,
          resolution_minutes: S.int,
          first_response_due_at: S.date, resolution_due_at: S.date }),
      assignee_id: S.str, first_responded_at: S.date, is_escalated: S.bool,
      escalation: obj(['reason_code', 'escalated_at'],
        { reason_code: S.str, escalated_at: S.date }),
      sla_breached_at: S.date, resolved_at: S.date, resolution_code: S.str,
      closed_at: S.date, close_reason_code: S.str, is_anonymised: S.bool,
      anonymised_at: S.date, version: S.int, created_at: S.date, updated_at: S.date,
      is_synthetic: S.bool }),
  js('ticket_id_format', { properties: { _id: { pattern: UUID7 },
    requester_principal_id: { pattern: UUID7 },
    context: { properties: { order_id: { pattern: UUID7 },
      piece_id: { pattern: UUID7 },
      return_request_id: { pattern: UUID7 }, corporate_order_id: { pattern: UUID7 },
      dsar_request_id: { pattern: UUID7 }, payout_id: { pattern: UUID7 } } } } }),
  js('ticket_class_vocabulary', { properties: { sla_class: { enum: SLA_CLASSES } } }),
  js('ticket_channel_vocabulary', { properties: { channel: { enum: T_CHANNELS } } }),
  js('ticket_state_vocabulary', { properties: { state: { enum: T_STATES } } }),
  // DM-00 §23: a requester is a principal or an e-mail token, never an address.
  implies('ticket_requester_named', is('is_anonymised', [false]),
          { anyOf: [present(['requester_principal_id']),
            present(['requester_email_token'])] }),
  js('ticket_requester_once', { not: present(['requester_principal_id',
                                               'requester_email_token']) }),
  fmt('ticket_token_format', ['requester_email_token'], TOKEN),
  // A grievance (blueprint §17) goes to a person: never the assistant.
  implies('ticket_grievance_never_assistant', is('sla_class', ['grievance']),
          { not: is('state', ['assistant']) }),
  implies('ticket_assistant_channel', is('state', ['assistant']),
          is('channel', ['assistant'])),
  implies('ticket_assistant_is_bare', is('state', ['assistant']),
          absent(['opened_at', 'sla', 'assignee_id', 'first_responded_at',
                  'escalation', 'sla_breached_at', 'resolved_at',
                  'resolution_code'])),
  implies('ticket_opened_recorded', is('state', HUMAN), present(['opened_at'])),
  implies('ticket_sla_only_when_opened', present(['sla']), present(['opened_at'])),
  js('ticket_sla_minutes_positive', { properties: { sla: { properties: {
    rule_version: { minimum: 1 }, first_response_minutes: { minimum: 1 },
    resolution_minutes: { minimum: 1 } } } } }),
  // The pinned minutes beside the dues computed from them (DM-08's pattern).
  ex('ticket_sla_due_from_pinned_minutes', { $or: [MISSING('sla'),
    MISSING('opened_at'),
    { $and: [
      { $eq: ['$sla.first_response_due_at', { $add: ['$opened_at',
        { $multiply: ['$sla.first_response_minutes', 60000] }] }] },
      { $eq: ['$sla.resolution_due_at', { $add: ['$opened_at',
        { $multiply: ['$sla.resolution_minutes', 60000] }] }] }] }] }),
  implies('ticket_first_response_only_when_opened', present(['first_responded_at']),
          present(['opened_at'])),
  ex('ticket_first_response_after_open', { $or: [MISSING('first_responded_at'),
    MISSING('opened_at'), { $gte: ['$first_responded_at', '$opened_at'] }] }),
  implies('ticket_escalation_recorded', is('is_escalated', [true]),
          present(['escalation'])),
  implies('ticket_escalation_only_when_escalated', present(['escalation']),
          is('is_escalated', [true])),
  js('ticket_escalation_reason_vocabulary',
    { properties: { escalation: { properties: {
    reason_code: { enum: ESCALATION_CODES } } } } }),
  // A breach is a fact about a due time that passed: no due, no breach.
  ex('ticket_breach_after_due', { $or: [MISSING('sla_breached_at'),
    { $and: [{ $ne: [{ $type: '$sla.first_response_due_at' }, 'missing'] },
             { $gte: ['$sla_breached_at', '$sla.first_response_due_at'] }] }] }),
  implies('ticket_resolved_recorded', is('state', ['resolved']),
          present(['resolved_at', 'resolution_code'])),
  implies('ticket_resolution_only_when_resolved',
          { anyOf: [present(['resolved_at']), present(['resolution_code'])] },
          is('state', ['resolved', 'closed'])),
  js('ticket_resolution_vocabulary',
     { properties: { resolution_code: { enum: RESOLUTION_CODES } } }),
  implies('ticket_closed_recorded', is('state', ['closed']),
          present(['closed_at', 'close_reason_code'])),
  implies('ticket_close_only_when_closed',
          { anyOf: [present(['closed_at']), present(['close_reason_code'])] },
          is('state', ['closed'])),
  // A conversation that reached a person closes as a ticket; one that never did
  // closes as self-service. Neither borrows the other's reason.
  implies('ticket_human_close_reason',
          { required: ['opened_at', 'close_reason_code'] },
          { properties: { close_reason_code: { enum: HUMAN_CLOSE } } }),
  implies('ticket_self_close_reason', { required: ['close_reason_code'],
                                        not: present(['opened_at']) },
          { properties: { close_reason_code: { enum: SELF_CLOSE } } }),
  // Blueprint §17: "Orders and support tickets · 3 years after closure ·
  // Anonymised: tokens shredded, aggregates kept."
  implies('ticket_anonymised_only_when_closed', is('is_anonymised', [true]),
          is('state', ['closed'])),
  implies('ticket_anonymised_has_no_requester', is('is_anonymised', [true]),
          absent(['requester_principal_id', 'requester_email_token', 'assignee_id'])),
  implies('ticket_anonymised_recorded', is('is_anonymised', [true]),
          present(['anonymised_at'])),
  implies('ticket_anonymised_at_only_when_anonymised', present(['anonymised_at']),
          is('is_anonymised', [true])),
  ex('ticket_anonymised_not_before_three_years', { $or: [MISSING('anonymised_at'),
    MISSING('closed_at'), { $gte: [{ $subtract: ['$anonymised_at', '$closed_at'] },
                                   THREE_YEARS_MS] }] }),
  fmt('ticket_assignee_format', ['assignee_id'], PERSON),
  js('ticket_version_positive', { properties: { version: { minimum: 1 } } }),
  ex('ticket_time_order', { $gte: ['$updated_at', '$created_at'] })
]);
indexes(sdb, 'ticket', [
  { key: { requester_principal_id: 1, created_at: -1 }, name: 'ticket_by_requester',
    partialFilterExpression: { requester_principal_id: { $exists: true } } },
  { key: { 'context.order_id': 1 }, name: 'ticket_by_order',
    partialFilterExpression: { 'context.order_id': { $exists: true } } },
  // The agent queue and the SLA sweeper's two clocks.
  { key: { state: 1, sla_class: 1, opened_at: 1 }, name: 'ticket_agent_queue',
    partialFilterExpression: { state: 'open' } },
  // MongoDB 3.6 refuses $exists: false in a partial filter, so the sweeper also
  // skips tickets already answered; the index holds every open ticket's due time.
  { key: { state: 1, 'sla.first_response_due_at': 1 },
    name: 'ticket_first_response_due',
    partialFilterExpression: { state: 'open' } },
  { key: { state: 1, 'sla.resolution_due_at': 1 }, name: 'ticket_resolution_due',
    partialFilterExpression: { state: 'awaiting_customer' } },
  // The retention job's only question.
  { key: { closed_at: 1 }, name: 'ticket_anonymisation_due',
    partialFilterExpression: { state: 'closed', is_anonymised: false } }
]);

// ── 0003_ticket_message · permanent, keyed by ticket (DM-00 §23) ───────────────
// Every body is a vault token (operational class, shredded with the ticket).
var CITATION = obj(['source_kind', 'source_id'],
  { source_kind: S.str, source_id: S.str, source_version: S.int });
function kindIs(k) { return is('kind', k); }
create(sdb, 'ticket_message', [
  shape('ticket_message_shape',
    ['_id', 'ticket_id', 'seq', 'author_kind', 'author_id', 'kind', 'posted_at'],
    { ticket_id: S.str, seq: S.int, author_kind: S.str, author_id: S.str, kind: S.str,
      body_token: S.str, system_code: S.str, answer_topic: S.str, citation: CITATION,
      refusal_intent: S.str, offers_escalation: S.bool, attachment_asset_id: S.str,
      posted_at: S.date }),
  js('ticket_message_id_format', { properties: { _id: { pattern: UUID7 },
    ticket_id: { pattern: UUID7 }, attachment_asset_id: { pattern: UUID7 },
    citation: { properties: { source_id: { pattern: UUID7 } } } } }),
  js('ticket_message_seq_positive', { properties: { seq: { minimum: 1 } } }),
  js('ticket_message_author_vocabulary', { properties: { author_kind: {
    enum: ['customer', 'agent', 'assistant', 'system'] } } }),
  js('ticket_message_kind_vocabulary', { properties: { kind: {
    enum: ['message', 'answer', 'refusal', 'event'] } } }),
  js('ticket_message_kind_fits_author', { anyOf: [
    { not: { required: ['author_kind', 'kind'], properties: {
      author_kind: { enum: ['customer', 'agent', 'assistant', 'system'] },
      kind: { enum: ['message', 'answer', 'refusal', 'event'] } } } },
    { properties: { author_kind: { enum: ['customer', 'agent'] },
      kind: { enum: ['message'] } } },
    { properties: { author_kind: { enum: ['assistant'] },
      kind: { enum: ['answer', 'refusal'] } } },
    { properties: { author_kind: { enum: ['system'] },
      kind: { enum: ['event'] } } }] }),
  js('ticket_message_author_fits_kind', { anyOf: [
    { not: { required: ['author_kind'], properties: { author_kind: {
      enum: ['customer', 'agent', 'assistant', 'system'] } } } },
    { properties: { author_kind: { enum: ['customer'] },
                    author_id: { pattern: '^(guest|user_' + CROCK + ')$' } } },
    { properties: { author_kind: { enum: ['agent'] },
      author_id: { pattern: PERSON } } },
    { properties: { author_kind: { enum: ['assistant'] },
      author_id: { enum: [ASSISTANT] } } },
    { properties: { author_kind: { enum: ['system'] },
      author_id: { pattern: SYSTEM_S } } }] }),
  implies('ticket_message_written_has_body', kindIs(['message', 'answer', 'refusal']),
          present(['body_token'])),
  implies('ticket_message_event_has_code', kindIs(['event']),
          { required: ['system_code'], not: present(['body_token']) }),
  implies('ticket_message_code_only_on_events', present(['system_code']),
          kindIs(['event'])),
  fmt('ticket_message_token_format', ['body_token'], TOKEN),
  js('ticket_message_system_code_vocabulary',
     { properties: { system_code: { enum: SYSTEM_CODES } } }),
  // The assistant's boundary as a shape: an answer names an allowed topic and
  // cites one source; a refusal names one of four subjects and offers a person.
  implies('ticket_message_answer_cites', kindIs(['answer']),
          present(['answer_topic', 'citation'])),
  js('ticket_message_answer_topic_vocabulary',
     { properties: { answer_topic: { enum: ANSWER_TOPICS } } }),
  js('ticket_message_source_vocabulary', { properties: { citation: { properties: {
    source_kind: { enum: ['order', 'help_article', 'craft'] } } } } }),
  js('ticket_message_source_fits_topic', { anyOf: [
    { not: { required: ['answer_topic', 'citation'],
             properties: { answer_topic: { enum: ANSWER_TOPICS },
                           citation: { required: ['source_kind'], properties: {
                             source_kind: { enum: ['order', 'help_article',
                               'craft'] } } } } } }
  ].concat(ANSWER_TOPICS.map(function (t) {
    return { properties: { answer_topic: { enum: [t] },
             citation: { properties: {
               source_kind: { enum: SOURCES[t] } } } } }; })) }),
  // A help article is cited at a version, so the answer can be read as it was.
  implies('ticket_message_article_cited_at_version',
          { required: ['citation'], properties: { citation: is('source_kind',
            ['help_article']) } },
          { properties: { citation: { required: ['source_version'] } } }),
  implies('ticket_message_version_only_for_articles',
          { required: ['citation'],
            properties: { citation: present(['source_version']) } },
          { properties: { citation: is('source_kind', ['help_article']) } }),
  js('ticket_message_source_version_positive',
     { properties: { citation: { properties: {
       source_version: { minimum: 1 } } } } }),
  implies('ticket_message_refusal_names_subject', kindIs(['refusal']),
          present(['refusal_intent'])),
  js('ticket_message_refusal_vocabulary',
     { properties: { refusal_intent: { enum: REFUSALS } } }),
  implies('ticket_message_refusal_offers_person', kindIs(['refusal']),
          { required: ['offers_escalation'],
            properties: { offers_escalation: { enum: [true] } } }),
  implies('ticket_message_refusal_answers_nothing', kindIs(['refusal']),
          absent(['answer_topic', 'citation'])),
  implies('ticket_message_answer_refuses_nothing', kindIs(['answer']),
          absent(['refusal_intent'])),
  implies('ticket_message_human_is_plain', kindIs(['message', 'event']),
          absent(['answer_topic', 'citation', 'refusal_intent',
            'offers_escalation'])),
  // A photograph of a damaged parcel is an SVC-07 asset (DM-15), from the customer.
  implies('ticket_message_attachment_from_customer', present(['attachment_asset_id']),
          is('author_kind', ['customer']))
]);
indexes(sdb, 'ticket_message', [
  { key: { ticket_id: 1, seq: 1 }, name: 'ticket_message_one_per_seq', unique: true }
]);

// ── 0004_help_article_version · the assistant's corpus, permanent ──────────────
create(sdb, 'help_article_version', [
  shape('help_article_version_shape',
    ['_id', 'article_id', 'locale', 'version', 'effective_from', 'topic',
      'is_withdrawn',
     'authored_by', 'approved_by', 'approved_at', 'is_synthetic'],
    { article_id: S.str, locale: S.str, version: S.int, effective_from: S.date,
      topic: S.str, is_withdrawn: S.bool, title: S.str, body: S.str,
        authored_by: S.str,
      approved_by: S.str, approved_at: S.date, is_synthetic: S.bool }),
  fmt('help_article_version_id_format', ['_id', 'article_id'], UUID7),
  js('help_article_version_locale_vocabulary',
    { properties: { locale: { enum: LOCALES } } }),
  js('help_article_version_number_positive',
    { properties: { version: { minimum: 1 } } }),
  ex('help_article_version_effective_at_approval',
     { $eq: ['$effective_from', '$approved_at'] }),
  ex('help_article_version_approver_differs', { $ne: ['$approved_by',
    '$authored_by'] }),
  fmt('help_article_version_actor_format', ['authored_by', 'approved_by'], PERSON),
  js('help_article_version_topic_vocabulary',
    { properties: { topic: { enum: ARTICLE_TOPICS } } }),
  implies('help_article_version_live_has_text', is('is_withdrawn', [false]),
          present(['title', 'body'])),
  implies('help_article_version_withdrawn_is_bare', is('is_withdrawn', [true]),
          absent(['title', 'body'])),
  fmt('help_article_version_text_not_blank', ['title', 'body'], '\\S')
]);
indexes(sdb, 'help_article_version', [
  { key: { article_id: 1, locale: 1, version: 1 },
    name: 'help_article_version_one_per_number', unique: true },
  { key: { article_id: 1, locale: 1, effective_from: 1 },
    name: 'help_article_version_by_instant', unique: true }
]);

// ── 0005_csat_response · one score per ticket, permanent ───────────────────────
// The customer satisfaction score is, by its definition, a five-point answer.
create(sdb, 'csat_response', [
  shape('csat_response_shape', ['_id', 'ticket_id', 'score', 'recorded_at'],
    { ticket_id: S.str, score: S.int, recorded_at: S.date }),
  fmt('csat_response_id_format', ['_id', 'ticket_id'], UUID7),
  js('csat_response_score_range', { properties: { score: { minimum: 1,
    maximum: 5 } } })
]);
indexes(sdb, 'csat_response', [
  { key: { ticket_id: 1 }, name: 'csat_response_one_per_ticket', unique: true }
]);

// ── 0006_canned_response · the only mutable collection in either database ─────
create(sdb, 'canned_response', [
  shape('canned_response_shape',
    ['_id', 'name', 'locale', 'body', 'is_active', 'updated_by', 'updated_at',
      'version'],
    { name: S.str, locale: S.str, body: S.str, is_active: S.bool, updated_by: S.str,
      updated_at: S.date, version: S.int }),
  fmt('canned_response_id_format', ['_id'], UUID7),
  fmt('canned_response_name_format', ['name'], CAT_NAME),
  js('canned_response_locale_vocabulary',
    { properties: { locale: { enum: LOCALES } } }),
  fmt('canned_response_body_not_blank', ['body'], '\\S'),
  fmt('canned_response_actor_format', ['updated_by'], PERSON),
  js('canned_response_version_positive', { properties: { version: { minimum: 1 } } })
]);
indexes(sdb, 'canned_response', [
  { key: { name: 1, locale: 1 }, name: 'canned_response_one_per_name', unique: true }
]);

// ── 0007_kill_switch · blueprint §21's support_assistant (DM-00 2.5 §19) ────────
// The primitive's five fields and rules as named clauses, the key the switch's
// name. MongoDB has no row trigger, so the guard is three things: _id is
// immutable, so a switch is never renamed; kill_switch_change_is_a_persons
// refuses any document the seed's changer signs that is not the seed's own
// state, so every change names a person; and the service writes a change with
// the changed_at it read in the filter and a new one in the update, so a change
// that does not move the clock, or races another, modifies nothing.
var SWITCHES = ['support_assistant'];
var SWITCH_SEED = { is_engaged: true,
  engaged_reason: 'offline evaluation suite not yet passed',
  changed_by: 'seed:DM-16' };
create(sdb, 'kill_switch', [
  shape('kill_switch_shape', ['_id', 'is_engaged', 'changed_by', 'changed_at'],
    { is_engaged: S.bool, engaged_reason: S.str, changed_by: S.str,
      changed_at: S.date }),
  // The service's own switches, by name; a new one is a migration.
  js('kill_switch_known', { properties: { _id: { enum: SWITCHES } } }),
  implies('kill_switch_engaged_reason_present', is('is_engaged', [true]),
    present(['engaged_reason'])),
  fmt('kill_switch_engaged_says_why', ['engaged_reason'], '\\S'),
  implies('kill_switch_disengaged_is_silent', is('is_engaged', [false]),
    absent(['engaged_reason'])),
  // A person (flags.edit, step-up) or the migration that seeded it.
  fmt('kill_switch_changer_format', ['changed_by'],
    '^(user_' + CROCK + '|seed:DM-[0-9]{2})$'),
  implies('kill_switch_change_is_a_persons', is('changed_by', ['seed:DM-16']),
    { properties: { is_engaged: { enum: [SWITCH_SEED.is_engaged] },
      engaged_reason: { enum: [SWITCH_SEED.engaged_reason] } } })
]);
// Insert-if-absent: a re-run never undoes a person's change.
(function () {
  var r = sdb.kill_switch.update({ _id: 'support_assistant' }, { $setOnInsert: {
    is_engaged: SWITCH_SEED.is_engaged, engaged_reason: SWITCH_SEED.engaged_reason,
    changed_by: SWITCH_SEED.changed_by, changed_at: new Date() } }, { upsert: true });
  if (r.hasWriteError())
    throw new Error('seed kill_switch: ' + tojson(r.getWriteError()));
})();

invariantCollection(sdb, Object.keys(CLASSES.support));
outboxFor(sdb, 'support', 'kalakar.platform.support.v1',
  { TicketOpened: 'ticket', TicketEscalated: 'ticket', SlaBreached: 'ticket',
    CsatRecorded: 'ticket', HelpArticlePublished: 'help_article',
    HelpArticleWithdrawn: 'help_article',
    TicketClosed: 'ticket' },               // revision 1.1: amendment 37
  { ticket: 'ticket_', help_article: 'article_' },
  ['requester_principal_id', 'requester_email_token', 'body_token', 'assignee_id'],
  ['kalakar.platform.privacy.v1', 'kalakar.money.payout.v1']);

// ═══════════════════════════════════════════════════════════════════════════════
// 0011_seed · invariants as data (DM-10's pattern). Insert-if-absent; no rule
// version, no template, no category and no SLA is seeded: no source gives one.
// ═══════════════════════════════════════════════════════════════════════════════
var ID_ONLY = { $project: { _id: 1 } };
function inOrder(coll, keys) {           // version n has n − 1 before it, in time
  var vars = { v: '$version', t: '$effective_from' }, conds = [
    { $eq: ['$version', { $subtract: ['$$v', 1] }] }, { $lt: ['$effective_from',
      '$$t'] }];
  keys.forEach(function (k, i) {
    vars['k' + i] = '$' + k; conds.push({ $eq: ['$' + k, '$$k' + i] }); });
  return [{ $match: { version: { $gt: 1 } } },
    { $lookup: { from: coll, let: vars,
      pipeline: [{ $match: { $expr: { $and: conds } } }], as: 'prev' } },
    { $match: { prev: { $size: 0 } } }, ID_ONLY];
}
var LIVE_TEMPLATE = function (keyVar, chanVar, locVar, verVar) {
  return { $match: { $expr: { $and: [{ $eq: ['$template_key', keyVar] },
    { $eq: ['$channel', chanVar] }, { $eq: ['$locale', locVar] },
    { $eq: ['$version', verVar] }, { $eq: ['$is_withdrawn', false] }] } } };
};

var N_INVARIANTS = [
  ['inv_rule_versions_in_order', 'delivery_rule_version',
   'Each notification.delivery version follows the one before it, in number\n' +
   'and time.',
   inOrder('delivery_rule_version', ['rule_set'])],
  ['inv_template_versions_in_order', 'template_version',
   'Each template version follows the one before it, per template, channel and\n' +
   'locale.',
   inOrder('template_version', ['template_key', 'channel', 'locale'])],
  ['inv_notification_pins_its_category', 'notification',
   'Purpose, urgency and chain are what the pinned rule version says for the\n' +
   'category and recipient kind.',
   [{ $lookup: { from: 'delivery_rule_version', let: { v: '$rule_version' },
     pipeline: [
      { $match: { $expr: { $and: [{ $eq: ['$rule_set', 'notification.delivery'] },
                                  { $eq: ['$version', '$$v'] }] } } }], as: 'r' } },
    { $project: { kind: '$recipient_kind', purpose: 1, is_urgent: 1, chain: 1,
      cat: { $arrayElemAt: [{ $filter: { input: { $ifNull: [
        { $arrayElemAt: ['$r.categories', 0] }, []] }, as: 'c',
        cond: { $eq: ['$$c.name', '$category'] } } }, 0] } } },
    { $match: { $expr: { $or: [{ $eq: [{ $type: '$cat' }, 'missing'] },
      { $ne: ['$purpose', '$cat.purpose'] }, { $ne: ['$is_urgent',
        '$cat.is_urgent'] },
      { $and: [{ $ne: [{ $type: '$chain' }, 'missing'] },
        { $ne: ['$chain', { $arrayElemAt: [{ $map: { input: { $filter: {
          input: { $objectToArray: { $ifNull: ['$cat.chains', {}] } }, as: 'kv',
          cond: { $eq: ['$$kv.k', '$kind'] } } }, as: 'kv', in: '$$kv.v' } },
            0] }] }] }] } } },
    ID_ONLY]],
  ['inv_notification_in_app_template', 'notification',
   'The in-app template exists at that version, is live, is in-app, is the\n' +
   'category\'s, and declares exactly the parameters the notification carries.',
   [{ $lookup: { from: 'template_version', let: { k: '$in_app.template_key',
      l: '$in_app.locale', v: '$in_app.template_version' },
      pipeline: [LIVE_TEMPLATE('$$k', 'in_app', '$$l', '$$v')], as: 't' } },
    { $project: { category: 1, names: { $map: { input: '$params', as: 'p',
      in: '$$p.name' } },
                  t: { $arrayElemAt: ['$t', 0] } } },
    { $match: { $expr: { $or: [{ $eq: [{ $type: '$t' }, 'missing'] },
      { $ne: ['$t.category', '$category'] },
      { $not: [{ $setEquals: ['$names', { $ifNull: ['$t.params', []] }] }] }] } } },
        ID_ONLY]],
  ['inv_attempt_cites_live_template', 'delivery_attempt',
   'An attempt sends a live template version for its own channel and locale.',
   [{ $lookup: { from: 'template_version', let: { k: '$template_key', c: '$channel',
      l: '$locale', v: '$template_version' },
      pipeline: [LIVE_TEMPLATE('$$k', '$$c', '$$l', '$$v')], as: 't' } },
    { $match: { t: { $size: 0 } } }, ID_ONLY]],
  ['inv_attempt_belongs_to_chain', 'delivery_attempt',
   'An attempt is on a channel of its notification\'s chain, with its purpose,\n' +
   'and only once the chain has started.',
   [{ $lookup: { from: 'notification', localField: 'notification_id',
     foreignField: '_id',
      as: 'n' } },
    { $project: { channel: 1, purpose: 1, n: { $arrayElemAt: ['$n', 0] } } },
    { $match: { $expr: { $or: [{ $eq: [{ $type: '$n' }, 'missing'] },
      { $not: [{ $in: ['$channel', { $ifNull: ['$n.chain', []] }] }] },
      { $ne: ['$purpose', '$n.purpose'] },
      { $not: [{ $in: ['$n.state', ['dispatching', 'delivered',
        'escalated']] }] }] } } },
    ID_ONLY]],
  ['inv_merged_head_agrees', 'notification',
   'A merged notification names a head for the same person and category that\n' +
   'was not itself merged.',
   [{ $match: { state: 'merged' } },
    { $lookup: { from: 'notification', localField: 'merged_into', foreignField: '_id',
      as: 'h' } },
    { $project: { recipient_principal_id: 1, category: 1, h: { $arrayElemAt: ['$h',
      0] } } },
    { $match: { $expr: { $or: [{ $eq: [{ $type: '$h' }, 'missing'] },
      { $ne: ['$h.recipient_principal_id', '$recipient_principal_id'] },
      { $ne: ['$h.category', '$category'] }, { $eq: ['$h.state', 'merged'] }] } } },
    ID_ONLY]],
  ['inv_pending_still_consented', 'notification',
   'No lifecycle or marketing message is still waiting to go to someone whose\n' +
   'consent is not granted at or after the sequence it was queued under.',
   [{ $match: { purpose: { $in: ['lifecycle', 'marketing'] },
                state: { $in: ['held', 'queued', 'dispatching'] } } },
    { $lookup: { from: 'consent_mirror',
      let: { k: { $concat: ['$recipient_principal_id',
      '.', '$purpose'] } }, pipeline: [{ $match: { $expr: { $eq: ['$_id',
        '$$k'] } } }],
      as: 'm' } },
    { $project: { seq: '$consent.vault_consent_seq', m: { $arrayElemAt: ['$m',
      0] } } },
    { $match: { $expr: { $or: [{ $eq: [{ $type: '$m' }, 'missing'] },
      { $ne: ['$m.decision', 'granted'] }, { $lt: ['$m.vault_consent_seq',
        '$seq'] }] } } },
    ID_ONLY]],
  ['inv_delivered_has_delivered_attempt', 'notification',
   'A delivered notification has a delivered attempt on the channel it names.',
   [{ $match: { state: 'delivered' } },
    { $lookup: { from: 'delivery_attempt', let: { id: '$_id',
      ch: '$delivered_channel' },
      pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$notification_id', '$$id'] },
        { $eq: ['$channel', '$$ch'] }, { $eq: ['$state', 'delivered'] }] } } }],
          as: 'a' } },
    { $match: { a: { $size: 0 } } }, ID_ONLY]],
  ['inv_escalated_was_not_delivered', 'notification',
   'An escalated notification has no delivered attempt: the ops flag was true.',
   [{ $match: { state: 'escalated' } },
    { $lookup: { from: 'delivery_attempt', let: { id: '$_id' }, pipeline: [{ $match: {
      $expr: { $and: [{ $eq: ['$notification_id', '$$id'] },
                      { $eq: ['$state', 'delivered'] }] } } }], as: 'a' } },
    { $match: { a: { $ne: [] } } }, ID_ONLY]],
  ['inv_opt_outs_are_refusable', 'channel_preference',
   'Every category a person opted out of exists in the newest rule version and\n' +
   'allows opting out.',
   [{ $match: { 'opted_out_categories.0': { $exists: true } } },
    { $lookup: { from: 'delivery_rule_version', pipeline: [
      { $match: { rule_set: 'notification.delivery' } }, { $sort: { version: -1 } },
      { $limit: 1 }], as: 'r' } },
    { $project: { o: '$opted_out_categories', ok: { $map: { input: { $filter: {
      input: { $ifNull: [{ $arrayElemAt: ['$r.categories', 0] }, []] }, as: 'c',
      cond: '$$c.allows_opt_out' } }, as: 'c', in: '$$c.name' } } } },
    { $match: { $expr: { $not: [{ $setIsSubset: ['$o', '$ok'] }] } } }, ID_ONLY]]
];

var S_INVARIANTS = [
  ['inv_sla_versions_in_order', 'sla_rule_version',
   'Each support.sla version follows the one before it, in number and time.',
   inOrder('sla_rule_version', ['rule_set'])],
  ['inv_help_versions_in_order', 'help_article_version',
   'Each article version follows the one before it, per article and locale.',
   inOrder('help_article_version', ['article_id', 'locale'])],
  ['inv_ticket_pins_its_sla', 'ticket',
   'Pinned minutes are the cited version\'s for the class; a ticket opened with\n' +
   'no SLA was opened when no version was in force.',
   [{ $match: { opened_at: { $exists: true } } },
    { $lookup: { from: 'sla_rule_version', let: { t: '$opened_at' }, pipeline: [
      { $match: { $expr: { $and: [{ $eq: ['$rule_set', 'support.sla'] },
                                  { $lte: ['$effective_from', '$$t'] }] } } },
      { $sort: { version: -1 } }, { $limit: 1 }], as: 'r' } },
    { $project: { sla: 1, c: { $arrayElemAt: [{ $map: { input: { $filter: {
      input: { $objectToArray: { $ifNull: [{ $arrayElemAt: ['$r.classes', 0] },
        {}] } },
      as: 'kv', cond: { $eq: ['$$kv.k', '$sla_class'] } } }, as: 'kv',
        in: '$$kv.v' } }, 0] },
      v: { $arrayElemAt: ['$r.version', 0] } } },
    { $match: { $expr: { $cond: [{ $eq: [{ $type: '$sla' }, 'missing'] },
      { $ne: [{ $type: '$v' }, 'missing'] },
      { $or: [{ $ne: ['$sla.rule_version', '$v'] },
        { $ne: ['$sla.first_response_minutes', '$c.first_response_minutes'] },
        { $ne: ['$sla.resolution_minutes', '$c.resolution_minutes'] }] }] } } },
          ID_ONLY]],
  ['inv_messages_gapless', 'ticket_message',
   'Each ticket\'s messages are numbered 1…n without a gap.',
   [{ $group: { _id: '$ticket_id', n: { $sum: 1 }, mx: { $max: '$seq' } } },
    { $match: { $expr: { $ne: ['$n', '$mx'] } } }, ID_ONLY]],
  ['inv_message_has_ticket', 'ticket_message',
   'A message belongs to a ticket that existed when it was posted.',
   [{ $lookup: { from: 'ticket', localField: 'ticket_id', foreignField: '_id',
     as: 't' } },
    { $project: { posted_at: 1, t: { $arrayElemAt: ['$t', 0] } } },
    { $match: { $expr: { $or: [{ $eq: [{ $type: '$t' }, 'missing'] },
      { $lt: ['$posted_at', '$t.created_at'] }] } } }, ID_ONLY]],
  ['inv_citation_resolves', 'ticket_message',
   'An answer citing a help article cites a live version that was in force when\n' +
   'it answered, on a topic the answer is allowed to draw from.',
   [{ $match: { 'citation.source_kind': 'help_article' } },
    { $lookup: { from: 'help_article_version', let: { a: '$citation.source_id',
      v: '$citation.source_version' }, pipeline: [{ $match: { $expr: { $and: [
        { $eq: ['$article_id', '$$a'] }, { $eq: ['$version', '$$v'] },
        { $eq: ['$is_withdrawn', false] }] } } }], as: 'h' } },
    { $project: { posted_at: 1, answer_topic: 1, h: { $arrayElemAt: ['$h', 0] } } },
    { $match: { $expr: { $or: [{ $eq: [{ $type: '$h' }, 'missing'] },
      { $lt: ['$posted_at', '$h.effective_from'] },
      { $not: [{ $in: ['$h.topic', ['policy', '$answer_topic']] }] }] } } },
        ID_ONLY]],
  ['inv_first_response_is_an_agent_message', 'ticket',
   'The recorded first response is the first agent message on the ticket.',
   [{ $match: { opened_at: { $exists: true } } },
    { $lookup: { from: 'ticket_message', let: { id: '$_id' }, pipeline: [
      { $match: { $expr: { $and: [{ $eq: ['$ticket_id', '$$id'] },
                                  { $eq: ['$author_kind', 'agent'] }] } } },
      { $sort: { seq: 1 } }, { $limit: 1 }], as: 'm' } },
    { $project: { f: '$first_responded_at', m: { $arrayElemAt: ['$m.posted_at',
      0] } } },
    { $match: { $expr: { $ne: ['$f', '$m'] } } }, ID_ONLY]],
  ['inv_csat_after_resolution', 'csat_response',
   'A satisfaction score is recorded for a resolved or closed ticket, after it\n' +
   'was resolved.',
   [{ $lookup: { from: 'ticket', localField: 'ticket_id', foreignField: '_id',
     as: 't' } },
    { $project: { recorded_at: 1, t: { $arrayElemAt: ['$t', 0] } } },
    { $match: { $expr: { $or: [{ $eq: [{ $type: '$t' }, 'missing'] },
      { $not: [{ $in: ['$t.state', ['resolved', 'closed']] }] },
      { $eq: [{ $type: '$t.resolved_at' }, 'missing'] },
      { $lt: ['$recorded_at', '$t.resolved_at'] }] } } }, ID_ONLY]],
  ['inv_closed_ticket_is_quiet', 'ticket_message',
   'Nothing is posted to a ticket after it closed.',
   [{ $lookup: { from: 'ticket', localField: 'ticket_id', foreignField: '_id',
     as: 't' } },
    { $project: { posted_at: 1, t: { $arrayElemAt: ['$t', 0] } } },
    { $match: { $expr: { $and: [{ $ne: [{ $type: '$t.closed_at' }, 'missing'] },
      { $gt: ['$posted_at', '$t.closed_at'] }] } } }, ID_ONLY]]
];

function seedInvariants(d, list) {
  list.forEach(function (i) {
    var r = d.invariant.update({ _id: i[0] }, { $setOnInsert: { collection: i[1],
      description: i[2], pipeline_json: JSON.stringify(i[3]) } }, { upsert: true });
    if (r.hasWriteError())
      throw new Error('seed ' + i[0] + ': ' + tojson(r.getWriteError()));
  });
}
seedInvariants(ndb, N_INVARIANTS);
seedInvariants(sdb, S_INVARIANTS);
print('DM-16 schema applied: ' + ndb.getCollectionNames().length + ' + ' +
      sdb.getCollectionNames().length + ' collections, ' + ndb.invariant.count() +
      ' + ' +
      sdb.invariant.count() + ' invariants');
