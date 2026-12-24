// DM-15 1.2 · independent checks on a disposable replica set only.
// Run the original suite first. All people, limits, files and evidence here are synthetic.
(function () {
  if (typeof DM15_TEST !== 'string' || db.getMongo().host.indexOf(':27018') < 0)
    throw Error('only the disposable suite runner can seed fixtures');
  var root = db.getSiblingDB('kalakar_media');
  function login(who, password) {
    var c = new Mongo(db.getMongo().host);
    if (!c.getDB('admin').auth('kalakar_media_' + who, password)) throw Error(who);
    return c.getDB('kalakar_media');
  }
  var app = login('app', APP_PW), owner = login('migrator', MIGRATOR_PW);
  function uuid(n) { return '0190b000-0000-7000-8000-' + ('000000000000' + n).slice(-12); }
  function time(n) { return new Date(Date.UTC(2030, 0, 1, 0, n)); }
  var i = NumberInt, actor = 'user_00000000000000000000000011', reviewer = 'user_00000000000000000000000012';
  var rule = root.intake_rule_version.findOne({ version: 1 });
  function clone(v) {
    // Both legacy shells decode BSON int32 as JS numbers. Rebuild only integral fixture fields.
    if (typeof v === 'number' && Math.floor(v) === v) return i(v);
    if (!v || typeof v !== 'object' || v instanceof Date || v instanceof NumberInt) return v;
    if (Array.isArray(v)) return v.map(clone);
    var x = {};
    Object.keys(v).forEach(function (k) { x[k] = clone(v[k]); });
    return x;
  }
  function withFields(base, delta) {
    var result = clone(base);
    Object.keys(delta).forEach(function (path) {
      var parts = path.split('.'), key = parts.pop(), target = result;
      parts.forEach(function (p) { target = target[p]; });
      if (delta[path] === undefined) delete target[key];
      else target[key] = delta[path];
    });
    return result;
  }
  // The delivered walk leaves seven asset states and two session states behind.
  // Add the two transient states before collMod. Require all eleven on the other side.
  if (DM15_TEST === 'prepare') {
    var session = clone(root.upload_session.findOne({ usage: 'piece_primary', state: 'received' }));
    var a = { _id: uuid(1), upload_session_id: uuid(2), state: 'received', version: i(1),
      created_at: session.received_at, updated_at: session.received_at, is_synthetic: true };
    ['usage', 'media_kind', 'subject_kind', 'subject_id', 'depicts_person',
      'uploaded_by', 'rule_version', 'received_at'].forEach(function (k) { a[k] = session[k]; });
    assert.writeOK(app.upload_session.insert(withFields(session, {
      _id: uuid(2), asset_id: uuid(1), is_synthetic: true })));
    assert.writeOK(app.asset.insert(a));
    assert.writeOK(app.upload_session.insert(withFields(session, {
      _id: uuid(3), asset_id: uuid(4), state: 'open', version: i(1), received_at: undefined, is_synthetic: true })));
    return;
  }
  if (DM15_TEST !== 'verify') throw Error('unknown mode');
  var passed = 0, failed = 0, covered = {};
  var scratch = db.getSiblingDB('kalakar_media_audit').v12;
  function check(name, condition, detail) {
    if (condition) passed++;
    else { failed++; print('FAIL ' + name + ' ' + (detail || '')); }
  }
  function writeResult(fn) {
    try {
      var r = fn();
      if (r.hasWriteError && r.hasWriteError()) return r.getWriteError();
      if (r.ok === 0 || r.code) return r;
      return { code: 0, matched: r.nMatched };
    } catch (e) { return { code: e.code || -1 }; }
  }
  function put(collection, doc, replace) {
    return writeResult(function () {
      return replace ? app[collection].update({ _id: doc._id }, doc) : app[collection].insert(doc);
    });
  }
  function accept(name, collection, doc, replace) {
    var result = put(collection, doc, replace);
    check(name, result.code === 0 && (!replace || result.matched === 1), result.code);
  }
  function clauses(name) { return root.getCollectionInfos({ name: name })[0].options.validator.$and; }
  function audited(coll, doc, expected, code) {
    if (code !== 121) return false;
    scratch.remove({});
    assert.writeOK(scratch.insert(doc));
    var hits = clauses(coll).filter(function (clause) {
      return !scratch.find(clause).hasNext();
    }).map(function (clause) { return clause.$comment; });
    return hits.length === 1 && hits[0] === expected ? true : hits.join(',');
  }
  function refuse(coll, base, fields, suffix) {
    var doc = withFields(base, fields), name = coll + '_' + suffix;
    var r = put(coll, doc, !!root[coll].findOne({ _id: doc._id }));
    var ok = audited(coll, doc, name, r.code);
    check(name + ' ' + Object.keys(fields).join('/'), ok === true, 'code=' + r.code + ' clauses=' + ok);
    if (ok === true) covered[name] = true;
  }
  function hits(name) {
    var row = app.invariant.findOne({ _id: 'inv_' + name });
    return app[row.collection].aggregate(JSON.parse(row.pipeline_json)).toArray().map(function (d) { return d._id; });
  }
  function cleanDatabase(label) {
    var bad = app.invariant.find().toArray().filter(function (row) { return hits(row._id.slice(4)).length; });
    check(label, app.invariant.count() === 18 && !bad.length, bad.map(function (d) { return d._id; }));
  }
  function defect(name, coll, base, delta, expected) {
    var altered = withFields(base, delta);
    var result = put(coll, altered, true);
    var found = hits(name);
    check(name, result.code === 0 && result.matched === 1 && found.length === 1 &&
          found[0] === (expected || base._id), 'code=' + result.code + ' found=' + found.length);
    assert.writeOK(app[coll].update({ _id: base._id }, base));
  }
  check('all old states', root.asset.distinct('state').sort().join() ===
    'approved,awaiting_review,erased,filed,received,rejected,sanitised,withdrawn' &&
    root.upload_session.distinct('state').sort().join() === 'expired,open,received');
  check('no seed or backfill', root.intake_rule_version.count() === 2 && !rule.video &&
        root.asset.findOne({ _id: uuid(1) }).version == 1);
  cleanDatabase('after populated upgrade');
  function closed(shape, path) {
    if (!shape || typeof shape !== 'object') return true;
    if (shape.bsonType === 'object' && shape.additionalProperties !== false)
      return path === 'outbox.$jsonSchema.properties.envelope.properties.payload';
    return Object.keys(shape).every(function (k) { return closed(shape[k], path + '.' + k); });
  }
  var collections = root.getCollectionInfos(), seen = {};
  check('catalogue', collections.length === 9 && collections.every(function (c) {
    var opt = c.options, name = c.name;
    return opt.validationLevel === 'strict' && opt.validationAction === 'error' &&
      !root[name].find({ $nor: [opt.validator] }).hasNext() &&
      opt.validator.$and.every(function (clause) {
        var key = clause.$comment;
        if (!key || key.indexOf(name + '_') !== 0 || seen[key]) return false;
        seen[key] = true;
        return closed(clause, name);
      }) && root[name].getIndexes().every(function (idx) {
        return idx.name === '_id_' || idx.name.indexOf(name + '_') === 0;
      });
  }));
  check('open object self-test', !closed({ nested: { bsonType: 'object' } }));
  check('original and new indexes', root.asset.getIndexes().length === 6 &&
    root.purge_plan.getIndexes().length === 3 && root.purge_plan.getIndexes().some(function (idx) {
      return idx.name === 'purge_plan_one_per_asset' && idx.unique && idx.key.asset_id === 1;
    }));
  var limits = { min_short_edge_px: i(720), max_duration_ms: i(8000), max_bytes: i(9000),
                 detector_version: 'synthetic-probe' };
  var videoRule = withFields(rule, { _id: uuid(5), version: i(3), video: limits,
    effective_from: time(0), approved_at: time(0), is_synthetic: true });
  accept('video policy', 'intake_rule_version', videoRule);
  var candidate = withFields(videoRule, { _id: uuid(6), version: i(4), effective_from: time(1), approved_at: time(1) });
  ['max_bytes', 'max_duration_ms', 'min_short_edge_px'].forEach(function (key) {
    [undefined, i(0), i(-1), 1.5, '9', NumberLong('2147483648')].forEach(function (value) {
      var change = {}; change['video.' + key] = value;
      refuse('intake_rule_version', candidate, change, 'shape');
    });
  });
  refuse('intake_rule_version', candidate, { 'video.detector_version': ' ' }, 'shape');
  refuse('intake_rule_version', candidate, { approved_by: candidate.requested_by }, 'approver_differs');
  var invalid = withFields(candidate, { 'video.max_bytes': i(0) });
  check('audit self-test', audited('intake_rule_version', invalid, 'other', 121) !== true &&
    audited('intake_rule_version', candidate, 'intake_rule_version_shape', 0) !== true &&
    audited('intake_rule_version', withFields(invalid, { version: i(0) }), 'intake_rule_version_shape', 121) !== true);

  function upload(n, usage, person) {
    var s = { _id: uuid(n), asset_id: uuid(n + 100), media_kind: 'video',
      subject_id: uuid(n + 200), subject_kind: usage === 'artisan_at_work' ? 'artisan' : 'piece',
      usage: usage, depicts_person: person, uploaded_by: actor, declared_content_type: 'video/mp4',
      declared_bytes: i(9000), rule_version: i(3), video: limits, max_bytes: i(9000),
      lifetime_seconds: i(900), state: 'received', opened_at: time(1), expires_at: time(16),
      received_at: time(2), version: i(2), is_synthetic: true };
    if (person) s.likeness_principal_id = uuid(n + 300);
    return s;
  }
  var clean = { container_metadata: false, stream_metadata: false, location: false, chapters: false,
    attachments: false, timed_metadata: false, extra_tracks: false, rotation: i(0) };
  var codec = { clean: clean, duration_ms: i(8000), video_codec: 'h264', audio_codec: 'aac' };
  function asset(s) {
    var d = { _id: s.asset_id, upload_session_id: s._id, state: 'awaiting_review', version: i(3),
      created_at: time(2), updated_at: time(4), quarantine_purged_at: time(3),
      master: { key: 'master/' + s.asset_id, sha256: Array(65).join('a'), bytes: i(7800),
                width_px: i(1280), height_px: i(720), content_type: 'video/mp4' },
      sanitisation: { stripper_version: 'synthetic', arrived_with_location: true, verified_at: time(3) },
      video: { limits: limits, source_bytes: i(9000), stream_had_location: true,
               container_had_location: false, master: clone(codec) },
      gate_results: [], outputs: {} };
    ['usage', 'media_kind', 'subject_kind', 'subject_id', 'depicts_person', 'uploaded_by', 'rule_version',
     'is_synthetic', 'received_at', 'likeness_principal_id'].forEach(function (key) {
      if (s[key] !== undefined) d[key] = s[key];
    });
    ['resolution', 'duration', 'size'].forEach(function (gate, ix) {
      var v = i([720, 8000, 9000][ix]);
      d.gate_results.push({ gate: gate, measured: v, threshold: v, outcome: 'passed',
                            detector_version: limits.detector_version });
    });
    ['hd', 'sd', 'poster'].forEach(function (key, ix) {
      d.outputs[key] = withFields(ix === 2 ? { clean: clean } : codec, {
        key: 'variant/' + d._id + '/' + ['720p.mp4', '480p.mp4', 'poster.jpeg'][ix],
        is_watermarked: s.usage === 'work_in_progress', bytes: i(1000),
        width_px: i(ix === 1 ? 854 : 1280), height_px: i(ix === 1 ? 480 : 720) });
    });
    return d;
  }

  var person = withFields(upload(10, 'artisan_at_work', true), { declared_content_type: 'video/quicktime' });
  var piece = upload(11, 'piece_video', false), work = upload(12, 'work_in_progress', false);
  var probe = upload(13, 'artisan_at_work', true), example = asset(probe);
  var required = { depicts_person: false, likeness_principal_id: undefined };
  ['upload_session', 'asset'].forEach(function (c) {
    var d = c === 'asset' ? withFields(example, { outputs: undefined, gate_results: undefined, state: 'sanitised' }) : probe;
    refuse(c, d, required, 'portrait_depicts_person');
    refuse(c, d, { likeness_principal_id: undefined }, 'person_names_principal');
    refuse(c, d, { subject_kind: 'piece' }, 'usage_subject');
    refuse(c, d, { usage: 'piece_primary', subject_kind: 'piece' }, 'usage_kind');
    refuse(c, d, { usage: 'piece_video' }, 'usage_subject');
  });
  refuse('upload_session', probe, { declared_content_type: 'image/jpeg' }, 'content_type_fits_kind');
  refuse('upload_session', probe, { declared_bytes: i(9001) }, 'within_pinned_max');
  refuse('upload_session', probe, { video: undefined }, 'video_pin');
  refuse('upload_session', probe, { 'video.max_bytes': i(9001) }, 'video_limit');
  refuse('upload_session', probe, { purge_record_id: uuid(20) }, 'disposed');
  refuse('upload_session', upload(13, 'piece_video', false), { fence_id: uuid(30) }, 'fence_subject');
  var initial = withFields(example, { state: 'sanitised', outputs: undefined, gate_results: undefined });
  refuse('asset', initial, { video: undefined }, 'video_master');
  refuse('asset', example, { 'master.content_type': 'video/quicktime' }, 'master_type_fits_kind');
  refuse('asset', initial, { 'master.width_px': undefined }, 'video_dimensions');
  refuse('asset', example, { 'video.stream_had_location': false }, 'location_evidence');
  refuse('asset', example, { 'video.master.video_codec': 'hevc' }, 'shape');
  refuse('asset', initial, { 'video.master.audio_codec': 'opus' }, 'shape');
  refuse('asset', initial, { 'video.master.duration_ms': undefined }, 'shape');
  refuse('asset', example, { 'video.master.clean.location_coordinate': 'private' }, 'shape');
  ['video.master', 'outputs.hd', 'outputs.sd', 'outputs.poster'].forEach(function (slot) {
    Object.keys(clean).forEach(function (key) {
      var change = {}; change[slot + '.clean.' + key] = key === 'rotation' ? i(90) : true;
      refuse('asset', example, change, 'shape');
    });
  });
  refuse('asset', example, { outputs: undefined }, 'video_outputs');
  refuse('asset', example, { variants: root.asset.findOne({ state: 'approved', media_kind: 'image' }).variants.map(clone).map(function (v) {
    v.key = 'variant/' + example._id + '/' + v.profile + '.' + v.format; return v;
  }) }, 'video_not_stills');
  ['hd', 'sd', 'poster'].forEach(function (k) {
    var change = {}; change['outputs.' + k] = undefined;
    refuse('asset', example, change, 'shape');
    change = {}; change['outputs.' + k + '.key'] = 'variant/' + uuid(950) + '/poster.jpeg';
    refuse('asset', example, change, 'output_keys');
    change = {}; change['outputs.' + k + '.is_watermarked'] = false;
    refuse('asset', asset(upload(13, 'work_in_progress', false)), change, 'output_watermarks');
  });
  refuse('asset', example, { 'outputs.hd.key': example.outputs.sd.key }, 'output_keys');
  refuse('asset', example, { 'outputs.sd.height_px': i(479) }, 'renditions');
  refuse('asset', example, { 'outputs.hd.height_px': i(719) }, 'renditions');
  refuse('asset', example, { 'outputs.poster.width_px': i(1400) }, 'renditions');
  refuse('asset', example, { 'outputs.sd.audio_codec': 'none' }, 'renditions');
  refuse('asset', example, { 'outputs.sd.duration_ms': i(7999) }, 'renditions');
  refuse('asset', example, { gate_results: undefined }, 'video_gates');
  refuse('asset', example, { gate_results: example.gate_results.slice(1) }, 'video_gates');
  refuse('asset', example, { 'gate_results.0.measured': i(721) }, 'video_measured');
  refuse('asset', example, { 'gate_results.1.threshold': i(8001) }, 'video_measured');
  refuse('asset', example, { 'gate_results.2.detector_version': 'wrong' }, 'video_measured');
  function approved(a) {
    var d = withFields(a, { state: 'approved', review: { decided_by: reviewer, decided_at: time(6) },
      published_at: time(6), updated_at: time(6), audio_reviewed: true, cdn_prefix: 'pub/' + a._id + '/' });
    if (a.depicts_person) d.likeness_consent = { vault_consent_seq: i(1), notice_version: i(2), checked_at: time(5) };
    return d;
  }
  var live = approved(example);
  refuse('asset', live, { 'review.decided_by': actor }, 'reviewer_differs');
  refuse('asset', live, { likeness_consent: undefined }, 'approved_person_consented');
  refuse('asset', live, { audio_reviewed: undefined }, 'video_review');
  refuse('asset', live, { fence_id: uuid(9) }, 'fence');
  refuse('asset', live, { 'likeness_consent.second_person': uuid(123) }, 'shape');
  var legacy = clone(root.asset.findOne({ 'rejection.stage': 'review' }));
  refuse('asset', legacy, { 'rejection.reason_codes': ['MEDIA.AUDIBLE_NAME'] }, 'video_reasons');

  var mirror = { _id: person.likeness_principal_id, decision: 'granted', vault_consent_seq: i(1),
                 notice_version: i(2), updated_at: time(4), source_event_id: uuid(410) };
  accept('likeness', 'likeness_consent', mirror);
  [person, piece, work].forEach(function (s) {
    accept('session ' + s.usage, 'upload_session', s);
    accept('inclusive boundaries ' + s.usage, 'asset', approved(asset(s)));
  });
  defect('video_consent', 'likeness_consent', mirror, { decision: 'withdrawn' }, person.asset_id);
  defect('video_consent', 'likeness_consent', mirror, { notice_version: i(3) }, person.asset_id);
  defect('video_consent', 'likeness_consent', mirror, { vault_consent_seq: i(2) }, person.asset_id);
  defect('video_consent', 'likeness_consent', mirror, { updated_at: time(6) }, person.asset_id);
  defect('session_pins_its_rule', 'upload_session', person, { rule_version: i(1) });
  defect('session_pins_its_rule', 'upload_session', person, { 'video.max_duration_ms': i(8100) });
  defect('session_pins_its_rule', 'upload_session', person, { 'video.min_short_edge_px': i(719) });
  defect('session_pins_its_rule', 'upload_session', person, { is_synthetic: false });
  defect('video_current_rule', 'upload_session', person, { rule_version: i(2) });
  defect('video_measurements', 'upload_session', person, { 'video.detector_version': 'wrong' }, person.asset_id);
  var failures = ['MEDIA.RESOLUTION_BELOW_FLOOR', 'MEDIA.DURATION_EXCEEDED', 'MEDIA.SIZE_EXCEEDED'];
  function rejected(s, index) {
    var a = asset(s), value = i([719, 8001, 9001][index]);
    if (index === 0) a.master.height_px = value;
    if (index === 1) a.video.master.duration_ms = value;
    if (index === 2) a.video.source_bytes = value;
    a.gate_results[index].measured = value;
    a.gate_results[index].outcome = 'failed';
    a.gate_results[index].reason_code = failures[index];
    a.state = 'rejected';
    a.rejection = { stage: 'gate', reason_codes: [failures[index]], decided_at: time(5),
                    decided_by: 'system:media.quality_gate' };
    delete a.outputs;
    return a;
  }
  failures.forEach(function (code, index) {
    var s = upload(20 + index, 'piece_video', true), d = rejected(s, index);
    accept('bad measurement session', 'upload_session', s);
    accept('failed by one ' + code, 'asset', d);
    var change = {};
    change['gate_results.' + index + '.measured'] = d.gate_results[index].measured;
    change['gate_results.' + index + '.outcome'] = 'passed';
    change['gate_results.' + index + '.reason_code'] = undefined;
    if (index === 0) change['master.height_px'] = i(719);
    if (index === 1) change['video.master.duration_ms'] = i(8001);
    if (index === 2) change['video.source_bytes'] = i(9001);
    var lie = withFields(asset(s), change);
    // Adjust the unrelated output dimensions and times to isolate the verdict.
    if (index === 0) lie.outputs.poster.height_px = i(719);
    if (index === 1) lie.outputs.hd.duration_ms = lie.outputs.sd.duration_ms = i(8001);
    refuse('asset', lie, {}, 'gate_verdict_agrees');
    if (index) {
      var wrong = { 'rejection.reason_codes': [failures[0]] };
      wrong['gate_results.' + index + '.reason_code'] = failures[0];
      refuse('asset', d, wrong, 'video_failure');
    }
  });
  ['MEDIA.AUDIBLE_NAME', 'MEDIA.AUDIBLE_LOCATION', 'MEDIA.UNCONSENTED_VOICE'].forEach(function (code, index) {
    var s = upload(24 + index, 'piece_video', false);
    accept('review session', 'upload_session', s);
    accept(code, 'asset', withFields(asset(s), { state: 'rejected',
      rejection: { stage: 'review', reason_codes: [code], decided_at: time(6), decided_by: reviewer } }));
  });
  cleanDatabase('after review');

  // Work and completion are different permanent facts. One immutable snapshot can
  // be read after any subset of version deletes, including a late replica marker.
  var trigger = uuid(501);
  function plan(s, disposition) {
    var versions = [];
    if (disposition === 'stored') {
      ['ap-south-1', 'ap-south-2'].forEach(function (region) {
        ['master/' + s.asset_id, 'variant/' + s.asset_id + '/720p.mp4'].forEach(function (key) {
          ['old', 'new', 'marker'].forEach(function (version) {
            versions.push({ key: key, region: region, version_id: version + region, marker: version === 'marker' });
          });
        });
      });
    }
    return { _id: uuid(600 + Number(s._id.slice(-2))), session_id: s._id, asset_id: s.asset_id,
      session_version: s.version, trigger_event_id: trigger, is_synthetic: true, disposition: disposition,
      multipart_closed_at: time(17), quarantine_empty_at: time(18), replication_drained_at: time(19),
      sealed_at: time(20), primary_bucket: 'synthetic-a', replica_bucket: 'synthetic-b', objects: versions };
  }
  function record(p) {
    return { _id: uuid(700 + Number(p._id.slice(-2))), asset_id: p.asset_id,
      trigger_event_id: trigger, objects: p.objects, reason_code: 'MEDIA.PRINCIPAL_ERASED',
      cdn_invalidation_id: 'synthetic-complete', executed_by: 'system:media.erasure_executor',
      executed_at: time(25), completion: { disposition: p.disposition, plan_id: p._id,
        primary_empty_at: time(21), replica_empty_at: time(22), invalidated_at: time(24) } };
  }
  var p = plan(probe, 'stored'), r = record(p);
  refuse('purge_plan', p, { likeness_principal_id: uuid(234) }, 'shape');
  refuse('purge_plan', p, { 'objects.0.version_id': 'null' }, 'shape');
  refuse('purge_plan', p, { 'objects.1.version_id': ' ' }, 'shape');
  refuse('purge_plan', p, { 'objects.0.region': 'elsewhere' }, 'shape');
  refuse('purge_plan', p, { quarantine_empty_at: undefined }, 'shape');
  refuse('purge_plan', p, { multipart_closed_at: time(19) }, 'order');
  refuse('purge_plan', p, { sealed_at: time(18) }, 'order');
  refuse('purge_plan', p, { replica_bucket: p.primary_bucket }, 'distinct_buckets');
  refuse('purge_plan', p, { disposition: 'no_master' }, 'disposition');
  refuse('purge_plan', p, { objects: [] }, 'disposition');
  refuse('purge_plan', p, { objects: p.objects.slice(0, 6) }, 'binary_in_each_region');
  refuse('purge_plan', p, { 'objects.0.marker': true, 'objects.1.marker': true }, 'binary_in_each_region');
  refuse('purge_plan', p, { 'objects.2.version_id': p.objects[0].version_id }, 'unique_versions');
  ['variant/' + uuid(123) + '/poster.jpeg', 'pub/' + p.asset_id + '/../poster.jpeg',
   'variant/' + p.asset_id + '/720p.jpeg'].forEach(function (key) {
    refuse('purge_plan', p, { 'objects.3.key': key, 'objects.9.key': key }, 'own_keys');
  });
  refuse('purge_record', r, { 'completion.invalidated_at': time(20) }, 'completion');
  refuse('purge_record', r, { 'completion.replica_empty_at': time(26) }, 'completion');
  refuse('purge_record', r, { 'completion.primary_empty_at': undefined }, 'shape');
  refuse('purge_record', r, { 'objects.0.marker': undefined }, 'completion');
  refuse('purge_record', r, { executed_by: 'system:media.quality_gate' }, 'completion');
  refuse('purge_record', r, { cdn_invalidation_id: '' }, 'invalidation');
  refuse('purge_record', r, { completion: undefined }, 'legacy_objects');
  refuse('purge_record', r, { 'completion.disposition': 'no_master' }, 'master_included');
  var denied = [app, owner].every(function (user) {
    return ['update', 'remove'].every(function (operation) {
      return writeResult(function () {
        return operation === 'update' ? user.purge_plan.update({ _id: uuid(555) }, { $set: { objects: [] } })
          : user.purge_plan.remove({ _id: uuid(555) });
      }).code === 13;
    });
  });
  check('plan is permanent for both roles', denied);
  var role = db.getSiblingDB('admin').getRole('kalakar_media_app', { showPrivileges: true });
  check('exact new privilege', role.privileges.filter(function (entry) {
    return entry.resource.collection === 'purge_plan' && entry.actions.sort().join() === 'find,insert';
  }).length === 1);
  var late = withFields(upload(30, 'artisan_at_work', true), { state: 'open', version: i(1), received_at: undefined });
  accept('waiting for multipart', 'upload_session', late);
  function fence(s) { return withFields(s, { fence_id: trigger, version: i(Number(s.version) + 1) }); }
  var locked = fence(late);
  accept('pending fenced', 'upload_session', locked, true);
  check('late completion cannot claim a fenced upload', app.upload_session.update({
    _id: late._id, state: 'open', fence_id: { $exists: false }, version: locked.version
  }, { $set: { state: 'received', received_at: time(2) } }).nMatched === 0);
  var expired = withFields(locked, { state: 'expired', version: i(3), expired_at: time(16),
                                     reason_code: 'MEDIA.SESSION_EXPIRED' });
  accept('signed window closed', 'upload_session', expired, true);
  var raw = upload(31, 'artisan_at_work', true);
  accept('interrupted processing', 'upload_session', raw);
  var noMaster = withFields(asset(raw), { state: 'rejected', outputs: undefined, master: undefined,
    video: undefined, sanitisation: undefined, gate_results: undefined,
    rejection: { stage: 'intake', reason_codes: ['MEDIA.METADATA_NOT_REMOVABLE'],
      decided_at: time(4), decided_by: 'system:media.intake_pipeline' } });
  accept('no master', 'asset', noMaster);
  function finish(s, d, kind) {
    if (d) {
      s = fence(s); d = fence(d);
      accept('lock session', 'upload_session', s, true);
      accept('lock asset', 'asset', d, true);
      defect('fenced_asset', 'asset', d, { fence_id: uuid(503) });
    }
    var p = plan(s, kind), r = record(p);
    accept('sealed ' + kind, 'purge_plan', p);
    if (kind === 'stored') {
      var duplicate = put('purge_plan', withFields(p, { _id: uuid(821) }));
      check('one plan', duplicate.code === 11000 && /purge_plan_one_per_asset/.test(duplicate.errmsg));
      var remaining = clone(p.objects), resumed = true;
      for (var j = 0; j <= p.objects.length; j++) {
        var saved = app.purge_plan.findOne({ asset_id: s.asset_id });
        resumed = resumed && tojson(saved.objects) === tojson(p.objects) &&
          !app.purge_record.findOne({ asset_id: s.asset_id }) && remaining.length === saved.objects.length - j;
        remaining.shift();
      }
      check('restart after each version and marker', resumed);
    }
    defect('plan_fenced', 'upload_session', s, { version: i(99) }, p._id);
    cleanDatabase('durable before completion ' + kind);
    // In production the final writes and outbox are one transaction (2.51).
    accept('completion ' + kind, 'purge_record', r);
    var disposed = withFields(s, { purge_record_id: r._id, likeness_principal_id: undefined,
                                   version: i(Number(s.version) + 1) });
    accept('clear upload principal', 'upload_session', disposed, true);
    if (d) {
      var erased = withFields(d, { state: 'erased', updated_at: time(25), version: i(5),
        master: undefined, video: undefined, sanitisation: undefined, likeness_principal_id: undefined,
        erasure: { purge_record_id: r._id, trigger_event_id: trigger,
                   erased_at: time(25), reason_code: 'MEDIA.PRINCIPAL_ERASED' } });
      accept('preserve rejection ' + kind, 'asset', erased, true);
      refuse('asset', erased, { fence_id: uuid(512) }, 'fence_matches');
      refuse('asset', erased, { fence_id: undefined }, 'erased_rejection');
      refuse('asset', erased, { likeness_principal_id: uuid(513) }, 'erased_is_bare');
      defect('purge_names_erased_asset', 'asset', erased, { 'erasure.purge_record_id': uuid(514) }, r._id);
    }
    defect('purge_plan_completed', 'upload_session', disposed, { purge_record_id: uuid(515) }, r._id);
    defect('disposed_session', 'upload_session', disposed, { purge_record_id: uuid(516) });
    cleanDatabase('finished ' + kind);
  }
  finish(expired, null, 'unreceived');
  finish(raw, noMaster, 'no_master');
  finish(upload(21, 'piece_video', true), rejected(upload(21, 'piece_video', true), 1), 'stored');
  check('new clauses have refusal witnesses', [
    'asset_video_master','asset_video_dimensions','asset_location_evidence','asset_video_review',
    'asset_fence','asset_fence_matches','asset_video_outputs','asset_video_not_stills',
    'asset_output_keys','asset_output_watermarks','asset_renditions','asset_video_reasons',
    'asset_erased_rejection','asset_video_gates','asset_video_measured','asset_video_failure',
    'upload_session_video_pin','upload_session_video_limit','upload_session_fence_subject','upload_session_disposed',
    'purge_record_legacy_objects','purge_record_completion','purge_record_invalidation'
  ].concat(clauses('purge_plan').map(function (c) { return c.$comment; })).every(function (k) { return covered[k]; }));
  print('DM-15 1.2: ' + passed + ' passed, ' + failed + ' failed, ' + (passed + failed) + ' assertions');
  if (failed) quit(1);
})();
