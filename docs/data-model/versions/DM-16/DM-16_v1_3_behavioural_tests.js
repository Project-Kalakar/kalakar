// DM-16 1.3 · run only on the disposable replica set after the 575 original assertions.
// Synthetic proposal, language, category and actors. No recipient, provider or real account.
(function () {
  if (typeof DM16_TEST !== 'string' || db.getMongo().host.indexOf(':27018') < 0 ||
      db.getSiblingDB('admin').runCommand({replSetGetStatus:1}).set !== 'rs0')
    throw Error('disposable runner only');
  var root=db.getSiblingDB('kalakar_notification'), support=db.getSiblingDB('kalakar_support');
  var temporary=db.getSiblingDB('kalakar_notification_audit'), scratch=temporary.v13;
  function saved() {
    return {
      templates: root.template_version.find().sort({_id:1}).toArray(),
      policies: root.delivery_rule_version.find().sort({_id:1}).toArray(),
      support: support.kill_switch.find().sort({_id:1}).toArray()
    };
  }
  if (DM16_TEST==='prepare') {
    if(root.invariant.count()!==11 || !root.template_version.count() || !root.delivery_rule_version.count())
      throw Error('expected the populated 1.2 walk');
    assert.writeOK(temporary.snapshot.insert({_id:'before', prior:JSON.stringify(saved())}));
    return;
  }
  if (DM16_TEST!=='verify') throw Error('unknown phase');
  function login(role,password) {
    var conn=new Mongo(db.getMongo().host);
    if(!conn.getDB('admin').auth('kalakar_notification_'+role,password)) throw Error('login '+role);
    return conn.getDB('kalakar_notification');
  }
  var application=login('app',APP_PW), migrator=login('migrator',MIGRATOR_PW);
  var passed=0, failed=0, named={};
  function check(label,condition,detail) {
    if(condition) passed++;
    else {failed++;print('FAIL 1.3 '+label+' '+(detail||''));}
  }
  function id(number) { return '0190a100-0000-7000-8000-'+('000000000000'+number).slice(-12); }
  function person(number) {return 'user_'+('00000000000000000000000000'+number).slice(-26);}
  function instant(m) { return new Date(Date.UTC(2099,0,1,0,m)); }
  function change(doc,fields) {
    var out={};
    Object.keys(doc).forEach(function(k){out[k]=doc[k];});
    Object.keys(fields).forEach(function(k){
      if(fields[k]===undefined)delete out[k];else out[k]=fields[k];
    });
    return out;
  }
  function run(fn) {
    try {
      var result=fn();
      if(result.hasWriteError && result.hasWriteError())return result.getWriteError();
      if(result.ok===0 || result.code)return result;
      return {code:0};
    } catch(e){return {code:e.code||-1};}
  }
  function put(c,doc){return run(function(){return application[c].insert(doc);});}
  function clauses(c){return root.getCollectionInfos({name:c})[0].options.validator.$and;}
  function audit(c,doc,code,want){
    if(code!==121)return false;
    assert.writeOK(scratch.remove({}));
    assert.writeOK(scratch.insert(doc));
    var hits=clauses(c).filter(function(cl){return !scratch.find(cl).hasNext();});
    return hits.length===1 && hits[0].$comment===want;
  }
  function no(c,base,fields,why){
    var bad=change(base,fields),want=c+'_'+why,result=put(c,bad);
    var refused=audit(c,bad,result.code,want);
    check(want,refused,'code '+result.code);
    if(refused)named[want]=true;
  }
  function accept(c,doc,label) {
    var result=put(c,doc);
    check(label,result.code===0 && !!application[c].findOne({_id:doc._id}),result.code);
  }
  function hits(name){
    var row=application.invariant.findOne({_id:'inv_'+name});
    return application[row.collection].aggregate(JSON.parse(row.pipeline_json)).toArray()
      .map(function(x){return x._id;});
  }
  function clean(label){
    var bad=application.invariant.find().toArray().filter(function(inv){return hits(inv._id.slice(4)).length;});
    check(label,application.invariant.count()===13&&!bad.length,bad.map(function(x){return x._id;}));
  }
  var draft='template_draft', review='template_review', i=NumberInt;
  check('upgrade preserves policies, templates and Support', temporary.snapshot.findOne({_id:'before'}).prior===JSON.stringify(saved()));
  check('empty drafts',!root[draft].count()&&!root[review].count());
  clean('before issuing requests');

  var seen={};
  function closed(v,path){
    if(!v || typeof v!=='object')return true;
    if(v.bsonType==='object' && v.additionalProperties!==false)
      return path==='outbox.$jsonSchema.properties.envelope.properties.payload';
    return Object.keys(v).every(function(k){return closed(v[k],path+'.'+k);});
  }
  function safe(v){
    if(!v || typeof v!=='object')return true;
    return Object.keys(v).every(function(k){
      return !/(^|_)(count|availability|price|email|phone|address|contact|blind_index|digest)($|_)/.test(k) && safe(v[k]);
    });
  }
  var infos=root.getCollectionInfos();
  check('collection gates',infos.length===12&&infos.every(function(c){
    var opts=c.options;
    return opts.validationLevel==='strict' && opts.validationAction==='error' &&
      !root[c.name].find({$nor:[opts.validator]}).hasNext() &&
      opts.validator.$and.every(function(v){
        var key=v.$comment;
        if(!key || key.indexOf(c.name+'_')!==0 || seen[key])return false;
        seen[key]=true;
        return closed(v,c.name);
      }) && root[c.name].getIndexes().every(function(index){
        return index.name==='_id_' || index.name.indexOf(c.name+'_')===0;
      });
  }));
  [draft,review].forEach(function(c){
    check(c+' safe shapes',safe(clauses(c)));
    var idx=root[c].getIndexes().filter(function(ix){return ix.name===c+'_expiry';});
    check(c+' exact ticket expiry',idx.length===1 && idx[0].expireAfterSeconds==0 && idx[0].key.expires_at===1);
    ['app','owner'].forEach(function(role){
      var found=db.getSiblingDB('admin').runCommand({rolesInfo:'kalakar_notification_'+role,showPrivileges:true});
      var rights=found.roles[0].privileges.filter(function(p){return p.resource.db==='kalakar_notification' && p.resource.collection===c;});
      check(role+' '+c+' exact rights',rights.length===1 && rights[0].actions.sort().join(',')===(role==='app'?'find,insert':'remove,update'));
    });
  });
  check('checker detects open object',!closed({properties:{sample:{bsonType:'object'}}},'probe'));
  check('checker detects nested count',!safe({x:{item_count:{}}}));
  check('checker detects address',!safe({properties:{phone:{}}}));
  var a=new Array(65).join('a'),b=new Array(65).join('b');
  var proposal={
    _id:id(1),template_key:'sample.paid',category:'sale_alert',channel:'in_app',locale:'hi_IN',
    version:i(1),rule_version:i(1),is_withdrawn:false,authored_by:person(1),requested_at:instant(1),
    expires_at:instant(60),is_synthetic:true,proposal_sha256:a,
    body:'नमूना {{piece}} · {{amount_minor}}',params:['piece','amount_minor']
  };
  var reading={_id:id(2),request_id:id(1),proposal_sha256:a,rendered_sha256:b,
    authored_by:person(1),previewed_by:person(2),previewed_at:instant(2),expires_at:instant(60),is_synthetic:true};
  var withdrawn=change(proposal,{_id:id(3),version:i(2),is_withdrawn:true,body:undefined,params:undefined});
  function reject(fields,why){no(draft,proposal,fields,why);}
  reject({unknown:true},'shape');
  reject({_id:'wrong'},'id_format');
  reject({authored_by:'system:notification.dispatcher'},'authored_by_format');
  reject({proposal_sha256:'short'},'proposal_sha256_format');
  reject({template_key:'sample'},'template_key_format');
  reject({category:'bad.category'},'category_format');
  reject({channel:'other'},'channel_vocabulary');
  reject({locale:'hi'},'locale_vocabulary');
  reject({version:i(0)},'version_positive');
  reject({rule_version:i(0)},'rule_positive');
  reject({expires_at:instant(1)},'window');
  no(draft,withdrawn,{version:i(1)},'withdrawal_has_predecessor');
  reject({body:undefined},'live_words');
  reject({params:undefined},'live_words');
  no(draft,withdrawn,{body:'sample'},'withdrawn_bare');
  no(draft,withdrawn,{params:[]},'withdrawn_bare');
  reject({body:'  ',params:[]},'body_format');
  reject({params:['Some'],body:'{{Some}}'},'param_format');
  reject({params:['piece','piece']},'params_distinct');
  reject({params:['user']},'params_used');
  function rejectRead(fields,why){no(review,reading,fields,why);}
  rejectRead({body:'sample'},'shape');
  rejectRead({_id:'bad'},'id_format');
  rejectRead({request_id:'bad'},'request_id_format');
  rejectRead({proposal_sha256:a+'a'},'proposal_sha256_format');
  rejectRead({rendered_sha256:'wrong'},'rendered_sha256_format');
  rejectRead({authored_by:'not-a-user'},'authored_by_format');
  rejectRead({previewed_by:'not-a-user'},'previewed_by_format');
  rejectRead({previewed_by:person(1)},'other_reader');
  rejectRead({previewed_at:instant(60)},'before_expiry');
  check('checker catches wrong answers',!audit(draft,change(proposal,{version:i(0)}),121,draft+'_shape') &&
    !audit(draft,change(proposal,{version:i(0)}),13,draft+'_version_positive') &&
    !audit(draft,change(proposal,{version:i(0),rule_version:i(0)}),121,draft+'_version_positive'));
  check('every new clause audited',[draft,review].every(function(c){
    return clauses(c).every(function(cl){return named[cl.$comment];});
  }));
  accept(draft,proposal,'request');
  accept(draft,withdrawn,'bare withdrawal');
  accept(review,reading,'reader');
  accept(review,change(reading,{_id:id(4),previewed_by:person(3)}),'different reader');
  var duplicate=put(review,change(reading,{_id:id(5),previewed_at:instant(3)}));
  check('first reading retained',duplicate.code===11000 && String(duplicate.errmsg).indexOf('template_review_once_per_reader')>=0);
  [draft,review].forEach(function(c){
    var key=c===draft?id(1):id(2);
    var locked=run(function(){return application[c].update({_id:key},{$set:{proposal_sha256:b}});});
    var kept=run(function(){return application[c].remove({_id:key});});
    check(c+' uneditable',locked.code===13);
    check(c+' undeletable',kept.code===13);
  });
  clean('two readings');
  function plant(c,name,doc){
    var result=put(c,doc), bad=hits(name);
    check(name+' '+doc._id,result.code===0 && bad.length===1 && bad[0]===doc._id,'code '+result.code);
    assert.writeOK(migrator[c].remove({_id:doc._id}));
  }
  plant(draft,'draft_rule',change(proposal,{_id:id(6),rule_version:i(99)}));
  plant(draft,'draft_rule',change(proposal,{_id:id(7),category:'unknown'}));
  plant(draft,'draft_rule',change(proposal,{_id:id(8),requested_at:new Date(0)}));
  [{proposal_sha256:b},{authored_by:person(45)},{expires_at:instant(59)},
    {is_synthetic:false},{previewed_at:instant(0)}].forEach(function(fields,k){
    plant(review,'review_matches_draft',change(reading,change(fields,{_id:id(20+k),previewed_by:person(20+k)})));
  });
  var processed={_id:id(10),consumer_group:'notification.payment',event_id:id(11),
    topic:'kalakar.money.payment.v1',processed_at:instant(2)};
  accept('processed_event',processed,'payment topic');
  no('processed_event',processed,{_id:id(12),event_id:id(13),topic:'kalakar.money.other.v1'},'topic_consumed');
  clean('after recovery');
  print('DM-16 1.3: '+passed+' passed, '+failed+' failed, '+(passed+failed)+' assertions');
  if(failed)quit(1);
})();
