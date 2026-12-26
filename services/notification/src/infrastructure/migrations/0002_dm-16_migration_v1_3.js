// DM-16 1.3 · additive SVC-15 upgrade after 1.2, with writers stopped.
// The migrator changes the catalogue. Only the platform administrator grants roles.
// No role or existing record of SVC-17 is changed. No rule or template is installed.
(function () {
  var admin = db.getSiblingDB('admin'), conn = new Mongo(db.getMongo().host);
  if (!conn.getDB('admin').auth('kalakar_notification_migrator', MIGRATOR_PW))
    throw Error('notification migrator login');
  var n = conn.getDB('kalakar_notification');
  function ok(r, label) {
    if (!r.ok || r.writeErrors || r.writeConcernError) throw Error(label);
  }
  var uuid = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  var person = '^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$', sha = '^[a-f0-9]{64}$';
  var text = { bsonType: 'string' }, int = { bsonType: 'int' }, flag = { bsonType: 'bool' };
  var date = { bsonType: 'date' }, positive = { minimum: 1 };
  function field(key, prop) { var o = {}; o[key] = prop; return { properties: o }; }
  function shape(fields, extra) {
    var required = Object.keys(fields);
    Object.keys(extra || {}).forEach(function (k) { fields[k] = extra[k]; });
    return { bsonType: 'object', properties: fields, required: required, additionalProperties: false };
  }
  function eq(a,b) { return { $eq: [a,b] }; }
  function miss(a) { return eq({ $type: a }, 'missing'); }
  function spec(name) {
    var clauses = [];
    function add(suffix, v) {
      v.$comment = name + '_' + suffix;
      clauses.push(v);
    }
    function js(suffix, schema) { add(suffix, { $jsonSchema: schema }); }
    return {
      js: js,
      ex: function (suffix, expression) { add(suffix, { $expr: expression }); },
      matches: function (key, pattern) { js((key === '_id' ? 'id' : key) + '_format', field(key, { pattern: pattern })); },
      validator: { $and: clauses }
    };
  }

  // The Identity request ID is the draft ID. The digest binds the proposed content,
  // target version, rule, scope and writer. No recipient or sample value is retained.
  var d = spec('template_draft');
  d.js('shape',shape({
    _id:text,template_key:text,category:text,channel:text,locale:text,version:int,
    rule_version:int,is_withdrawn:flag,authored_by:text,requested_at:date,expires_at:date,
    proposal_sha256:text,is_synthetic:flag
  },{body:text,params:{bsonType:'array',items:text}}));
  d.matches('_id',uuid);
  d.matches('authored_by',person);
  d.matches('proposal_sha256',sha);
  d.matches('template_key','^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$');
  d.matches('category','^[a-z][a-z_]{1,39}$');
  d.js('channel_vocabulary',field('channel',{enum:['whatsapp','sms','email','in_app']}));
  d.js('locale_vocabulary',field('locale',{enum:['en_IN','hi_IN']}));
  d.js('version_positive',field('version',positive));
  d.js('rule_positive',field('rule_version',positive));
  d.ex('window',{ $lt:['$requested_at','$expires_at'] });
  d.ex('withdrawal_has_predecessor',{ $or:[eq('$is_withdrawn',false),{$gt:['$version',1]}] });
  d.ex('live_words',{ $or:[eq('$is_withdrawn',true),
    { $and:[{$not:[miss('$body')]},{$not:[miss('$params')]}] }] });
  d.ex('withdrawn_bare',{ $or:[eq('$is_withdrawn',false),
    { $and:[miss('$body'),miss('$params')] }] });
  d.matches('body','\\S');
  d.js('param_format',field('params',{items:{pattern:'^[a-z][a-z0-9_]{0,39}$'}}));
  var params = {$cond:[{$isArray:'$params'},'$params',[]]};
  d.ex('params_distinct',eq({$size:params},{$size:{$setUnion:[params,[]]}}));
  d.ex('params_used',{$allElementsTrue:[{$map:{input:params,as:'p',in:{
    $cond:[{$and:[eq({$type:'$body'},'string'),eq({$type:'$$p'},'string')]},
      {$gte:[{$indexOfCP:['$body',{$concat:['{{','$$p','}}']}]},0]},true]
  }}}]});

  // A read is bound to one request and reviewer. Its time can only be recorded
  // once. Approval time and single-use authority come from Identity at publication.
  var r = spec('template_review');
  r.js('shape',shape({
    _id:text,request_id:text,proposal_sha256:text,rendered_sha256:text,
    authored_by:text,previewed_by:text,previewed_at:date,expires_at:date,is_synthetic:flag
  }));
  r.matches('_id',uuid);
  r.matches('request_id',uuid);
  r.matches('proposal_sha256',sha);
  r.matches('rendered_sha256',sha);
  r.matches('authored_by',person);
  r.matches('previewed_by',person);
  r.ex('other_reader',{$ne:['$authored_by','$previewed_by']});
  r.ex('before_expiry',{$lt:['$previewed_at','$expires_at']});

  // A retry recognises only the exact original or upgraded validator.
  var before = {}, changes = {};
  var known = { invariant:'55f13d2425bf6cb5219fe6255b1803f7', processed_event:'af1e2da6e7b9b1fcbd0b5d348816bee9' };
  var upgraded = { invariant:'89045fceb1edc7b1e66fca69a2447e3a', processed_event:'4deeb44426442b550ddaddddf7465dcf' };
  function digest(obj) { return hex_md5(JSON.stringify(obj)); }
  n.getCollectionInfos().forEach(function (ci) {
    if (!ci.options.validator || ci.options.validationLevel !== 'strict' ||
        ci.options.validationAction !== 'error') throw Error('unexpected collection ' + ci.name);
    before[ci.name] = ci.options.validator;
  });
  ['delivery_rule_version','template_version','channel_preference','consent_mirror',
   'suppression_entry','notification','delivery_attempt','invariant','outbox','processed_event']
    .forEach(function (name) { if (!before[name]) throw Error('missing '+name); });
  function extend(name, clause, member, additions) {
    var value = before[name];
    if (digest(value) === upgraded[name]) return;
    if (digest(value) !== known[name]) throw Error('unknown validator '+name);
    var list = value.$and.filter(function (x) { return x.$comment === name+'_'+clause; });
    if (list.length !== 1) throw Error(clause);
    var schema = list[0].$jsonSchema;
    var target = (schema.anyOf ? schema.anyOf[1] : schema).properties[member].enum;
    additions.forEach(function (k) { target.push(k); });
    if (digest(value) !== upgraded[name]) throw Error('unexpected upgrade '+name);
    changes[name] = value;
  }
  extend('invariant','collection_vocabulary','collection',['template_draft','template_review']);
  extend('processed_event','topic_consumed','topic',['kalakar.money.payment.v1']);
  var fresh = {template_draft:d.validator,template_review:r.validator};
  Object.keys(fresh).forEach(function (k) {
    if (!before[k]) changes[k] = fresh[k];
    else if (digest(before[k]) !== digest(fresh[k])) throw Error('different '+k);
  });
  function invalid(expr) { return {$match:{$expr:{$not:[expr]}}}; }
  var invariants = [];
  function invariant(name, collection, description, pipeline) {
    pipeline.push({$project:{_id:1}});
    var row = {_id:'inv_'+name, collection:collection,description:description,pipeline_json:JSON.stringify(pipeline)};
    var found = n.invariant.findOne({_id:row._id});
    if (found && (found.collection !== collection || found.description !== description ||
        found.pipeline_json !== row.pipeline_json)) throw Error('invariant conflict '+name);
    if (!found) invariants.push(row);
  }
  invariant('draft_rule','template_draft','The category belongs to the pinned rule at request time.',[
    {$lookup:{from:'delivery_rule_version',localField:'rule_version',foreignField:'version',as:'r'}},
    {$unwind:{path:'$r',preserveNullAndEmptyArrays:true}},
    invalid({$and:[eq('$r.rule_set','notification.delivery'),
      {$lte:['$r.effective_from','$requested_at']},{$or:['$is_synthetic',eq('$r.is_synthetic',false)]},
      {$in:['$category',{$ifNull:['$r.categories.name',[]]}]}]})
  ]);
  // TTL sweeps are independent. Only compare a pair when both still exist.
  // Neither document alone can authorise publication, even before expiry.
  invariant('review_matches_draft','template_review','A retained pair agrees on scope, author, term and text.',[
    {$lookup:{from:'template_draft',localField:'request_id',foreignField:'_id',as:'d'}},
    {$unwind:'$d'},
    invalid({$and:[eq('$is_synthetic','$d.is_synthetic'),eq('$proposal_sha256','$d.proposal_sha256'),
      eq('$authored_by','$d.authored_by'),eq('$expires_at','$d.expires_at'),
      {$gte:['$previewed_at','$d.requested_at']}]})
  ]);
  Object.keys(before).forEach(function (name) {
    if (n[name].find({$nor:[changes[name] || before[name]]}).limit(1).hasNext())
      throw Error('incompatible record '+name);
  });
  Object.keys(changes).forEach(function (name) {
    var cmd = before[name]?{collMod:name}:{create:name};
    cmd.validator=changes[name];cmd.validationLevel='strict';cmd.validationAction='error';
    ok(n.runCommand(cmd),'validator '+name);
  });
  ['template_draft','template_review'].forEach(function (name) {
    var indexes=[{key:{expires_at:1},name:name+'_expiry',expireAfterSeconds:0}];
    if(name==='template_review') indexes.push({
      key:{request_id:1,previewed_by:1},name:'template_review_once_per_reader',unique:true
    });
    ok(n.runCommand({createIndexes:name,indexes:indexes}),'indexes '+name);
  });
  invariants.forEach(function (row) {
    ok(n.runCommand({insert:'invariant',documents:[row]}),row._id);
  });
  if (typeof KLK_ATLAS_SKIPPED === 'undefined') {
    ['app','owner'].forEach(function (role) {
      ok(admin.runCommand({grantPrivilegesToRole:'kalakar_notification_'+role,
        privileges:Object.keys(fresh).map(function (collection) {
          return {resource:{db:'kalakar_notification',collection:collection},
            actions:role==='app'?['find','insert']:['update','remove']};
        })}),'notification '+role+' privileges');
    });
  }
  print('DM-16 1.3 notification upgrade complete');
})();
