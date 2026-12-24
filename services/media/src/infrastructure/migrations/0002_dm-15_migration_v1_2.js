// DM-15 1.2 · run on 1.1 with writers stopped, using the 4.4 shell.
// A restart may see some of the new validators. Refuse any other starting point.
// No replacement of collections, policy values, objects or application records.
(function () {
  var admin = db.getSiblingDB('admin'), conn = new Mongo(db.getMongo().host);
  if (!conn.getDB('admin').auth('kalakar_media_migrator', MIGRATOR_PW)) throw Error('migrator login');
  var m = conn.getDB('kalakar_media');
  function requireOk(result, name) {
    if (!result.ok || result.writeErrors || result.writeConcernError) throw Error(name);
  }
  var old = {
    asset: 'fc588323178705cf2065e8fb1bde0e22',
    intake_rule_version: '398c807e7fc1c4b6bc8c11818dd53a61',
    upload_session: '2e60790a7a17f8522646d6fb32fc1b7c',
    invariant: '72ee6bb53fa9d64701ae7281dd67f131',
    purge_record: '60cb4872a59d9af3a887cf671a086e94',
    likeness_consent: '1b87d6847fb645e43cdaf81953e34bf8',
    outbox: '7399b95aed183d87d543a0738785ccda',
    processed_event: '8d5a38ec3b7934c29953b23f5c20a894'
  };
  var upgraded = {
    asset: '35503ad0e8fe7c83d3afe501834fae87', upload_session: 'cfe85c746e54a3518580eb562c408f0f',
    intake_rule_version: '05411adafca1a5ad745ab623c928db01',
    invariant: '6b45774b4c230ee5c7a4f23efb8b05c3',
    purge_plan: '558d9e4b509220031f81f5ce958c0742', purge_record: '042f664573e2ab009d38b7df9b03da14'
  };
  var before = {}, changes = {};
  function digest(v) { return hex_md5(JSON.stringify(v)); }
  m.getCollectionInfos().forEach(function (c) {
    var opts = c.options;
    if (opts.validationLevel !== 'strict' || opts.validationAction !== 'error' ||
        !opts.validator || (digest(opts.validator) !== old[c.name] &&
        digest(opts.validator) !== upgraded[c.name])) throw Error('unexpected validator: ' + c.name);
    before[c.name] = opts.validator;
  });
  Object.keys(old).forEach(function (name) {
    if (!before[name]) throw Error('missing collection: ' + name);
  });
  function revise(name, edit) {
    if (before[name] && digest(before[name]) === upgraded[name]) return;
    var clauses = before[name] ? before[name].$and : [];
    function get(suffix) {
      var found = clauses.filter(function (x) { return x.$comment === name + '_' + suffix; });
      if (found.length !== 1) throw Error(name + '_' + suffix);
      return found[0];
    }
    function add(suffix, expression) {
      clauses.push({ $comment: name + '_' + suffix, $expr: expression });
    }
    edit(get, add, clauses);
    changes[name] = { $and: clauses };
  }
  var id = { bsonType: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' };
  var positive = { bsonType: 'int', minimum: 1 };
  var date = { bsonType: 'date' }, bool = { bsonType: 'bool' };
  var text = { bsonType: 'string', pattern: '\\S' };
  function closed(props) {
    return { bsonType: 'object', additionalProperties: false, required: Object.keys(props), properties: props };
  }
  function missing(f) { return { $eq: [{ $type: f }, 'missing'] }; }
  function exists(f) { return { $not: [missing(f)] }; }
  function implies(cond, fact) { return { $or: [{ $not: [cond] }, fact] }; }
  function eq(a, b) { return { $eq: [a, b] }; }
  function both(a, b) { return { $and: [a, b] }; }
  function literal(v) { return { enum: [v] }; }
  function one(f, vs) { return { $in: [f, vs] }; }
  function all(array, name, predicate) {
    return { $allElementsTrue: [{ $map: { input: { $cond: [{ $isArray: array }, array, []] },
      as: name, in: predicate } }] };
  }
  var isVideo = eq('$media_kind', 'video'), isWip = eq('$usage', 'work_in_progress');

  var limits = closed({ min_short_edge_px: positive, max_duration_ms: positive,
                        max_bytes: positive, detector_version: text });
  revise('intake_rule_version', function (get) {
    get('shape').$jsonSchema.properties.video = limits;
  });
  function common(get, add) {
    get('kind_vocabulary').$jsonSchema.properties.media_kind.enum.push('video');
    var names = ['artisan_at_work', 'piece_video'];
    get('usage_vocabulary').$jsonSchema.properties.usage.enum.push(names[0], names[1]);
    ['subject_kind', 'media_kind'].forEach(function (field) {
      var kind = field === 'media_kind';
      var choices = get(kind ? 'usage_kind' : 'usage_subject').$jsonSchema.anyOf;
      choices[0].not.properties.usage.enum.push(names[0], names[1]);
      if (kind) choices[1].not.properties.media_kind.enum.push('video');
      choices.forEach(function (c) {
        if (kind && c.properties && c.properties.usage.enum[0] === 'work_in_progress')
          c.properties.media_kind.enum.push('video');
      });
      names.forEach(function (usage, i) {
        var p = { usage: literal(usage) };
        p[field] = literal(kind ? 'video' : ['artisan', 'piece'][i]);
        choices.push({ properties: p });
      });
    });
    get('portrait_depicts_person').$jsonSchema.anyOf[0].not.properties.usage.enum.push('artisan_at_work');
  }
  revise('upload_session', function (get, add) {
    common(get, add);
    var p = get('shape').$jsonSchema.properties;
    p.video = limits;
    p.fence_id = id; // ErasureCompleted event. Writers compare version and absence of this field.
    p.purge_record_id = id;
    var types = get('content_type_fits_kind').$jsonSchema.anyOf;
    types[0].not.properties.media_kind.enum.push('video');
    types.push({ properties: { media_kind: literal('video'),
      declared_content_type: { enum: ['video/mp4', 'video/quicktime'] } } });
    add('video_pin', eq(isVideo, exists('$video')));
    add('video_limit', implies(exists('$video'), eq('$max_bytes', '$video.max_bytes')));
    // A fenced open upload can only expire. A receipt already recorded has an asset to purge.
    get('person_names_principal').$jsonSchema.anyOf.push({ required: ['purge_record_id'] });
    add('fence_subject', implies(exists('$fence_id'), eq('$depicts_person', true)));
    add('disposed', implies(exists('$purge_record_id'), { $and: [exists('$fence_id'),
      missing('$likeness_principal_id'), one('$state', ['received', 'expired'])] }));
  });

  // Normalised, rotation-corrected dimensions. Never retain raw probe output.
  var clean = closed({ container_metadata: literal(false), stream_metadata: literal(false),
    location: literal(false), chapters: literal(false), attachments: literal(false),
    timed_metadata: literal(false), extra_tracks: literal(false), rotation: literal(0) });
  var playback = { video_codec: literal('h264'), audio_codec: { enum: ['aac', 'none'] },
    duration_ms: positive, clean: clean };
  var files = ['720p.mp4', '480p.mp4', 'poster.jpeg'];
  function output(mp4) {
    var p = { key: text, width_px: positive, height_px: positive, bytes: positive,
              is_watermarked: bool, clean: clean };
    if (mp4) Object.keys(playback).forEach(function (k) { p[k] = playback[k]; });
    return closed(p);
  }
  var slots = ['hd', 'sd', 'poster'];
  var gateCodes = ['MEDIA.RESOLUTION_BELOW_FLOOR', 'MEDIA.DURATION_EXCEEDED', 'MEDIA.SIZE_EXCEEDED'];
  revise('asset', function (get, add) {
    common(get, add);
    var p = get('shape').$jsonSchema.properties;
    p.video = closed({ limits: limits, source_bytes: positive, stream_had_location: bool,
                       container_had_location: bool, master: closed(playback) });
    p.outputs = closed({ hd: output(true), sd: output(true), poster: output(false) });
    p.fence_id = id;
    p.audio_reviewed = literal(true);
    var types = get('master_type_fits_kind').$jsonSchema.anyOf;
    types[0].not.properties.media_kind.enum.push('video');
    types.push({ properties: { media_kind: literal('video'),
      master: { properties: { content_type: literal('video/mp4') } } } });
    add('video_master', eq(exists('$video'), both(isVideo, exists('$master'))));
    add('video_dimensions', implies(exists('$video'), both(exists('$master.width_px'), exists('$master.height_px'))));
    add('location_evidence', implies(exists('$video'), eq('$sanitisation.arrived_with_location',
        { $or: ['$video.stream_had_location', '$video.container_had_location'] })));
    add('video_review', eq(exists('$audio_reviewed'), both(isVideo, exists('$review'))));
    add('fence', implies(exists('$fence_id'), both(eq('$depicts_person', true),
        { $ne: ['$state', 'approved'] })));
    add('fence_matches', implies(both(exists('$fence_id'), exists('$erasure')),
        eq('$fence_id', '$erasure.trigger_event_id')));
    get('public_never_filed').$jsonSchema.anyOf[0].not.properties.usage.enum.push('artisan_at_work', 'piece_video');
    add('video_outputs', eq(exists('$outputs'), both(isVideo, { $or: [
      one('$state', ['awaiting_review', 'approved', 'withdrawn']), both(eq('$state', 'rejected'), eq('$rejection.stage', 'review'))] })));
    add('video_not_stills', implies(isVideo, missing('$variants')));
    function perSlot(test) {
      return implies(exists('$outputs'), { $and: slots.map(function (s, i) {
        return implies(exists('$outputs.' + s), test('$outputs.' + s + '.', i));
      }) });
    }
    add('output_keys', perSlot(function (root, i) {
      return eq(root + 'key', { $concat: ['variant/', '$_id', '/', files[i]] });
    }));
    add('output_watermarks', perSlot(function (root) { return eq(root + 'is_watermarked', isWip); }));
    add('renditions', perSlot(function (root, i) {
      if (i === 2) return both({ $lte: [root + 'width_px', '$master.width_px'] },
                               { $lte: [root + 'height_px', '$master.height_px'] });
      return { $and: [eq({ $min: [root + 'width_px', root + 'height_px'] }, i ? 480 : 720),
        eq(root + 'duration_ms', '$video.master.duration_ms'),
        eq(root + 'audio_codec', '$video.master.audio_codec')] };
    }));

    // Reuse the original numeric verdict and gate rejection checks. Only video has a
    // different set of measurements. An erased file keeps its verdict without raw media.
    var gates = ['resolution', 'duration', 'size'];
    var gv = get('gate_vocabulary').$jsonSchema.properties.gate_results.items.properties.gate.enum;
    gv.push('duration', 'size');
    var set = get('gate_set_is_usages');
    set.$expr = { $cond: [isVideo, true, both(set.$expr,
      all('$gate_results', 'g', { $not: [one('$$g.gate', ['duration', 'size'])] }))] };
    get('gates_only_when_public').$jsonSchema.anyOf[1].properties.usage.enum.push('artisan_at_work', 'piece_video');
    var verdict = get('gate_verdict_agrees');
    function extend(item) {
      if (Array.isArray(item) && item.join(',') === 'colour_cast,aspect') item.push('duration', 'size');
      else if (Array.isArray(item) && item.join(',') === 'resolution,blur,background,colour_cast,aspect')
        item.push('duration', 'size');
      else if (item && typeof item === 'object') Object.keys(item).forEach(function (k) { extend(item[k]); });
    }
    extend(verdict.$expr);
    var reasons = get('rejection_codes_fit_stage').$jsonSchema.properties.rejection.anyOf;
    reasons[2].properties.reason_codes.items.enum.push(gateCodes[1], gateCodes[2]);
    var review = ['MEDIA.AUDIBLE_NAME', 'MEDIA.AUDIBLE_LOCATION', 'MEDIA.UNCONSENTED_VOICE'];
    reasons[3].properties.reason_codes.items.enum.push.apply(reasons[3].properties.reason_codes.items.enum, review);
    add('video_reasons', implies({ $not: [isVideo] }, both(
      implies(eq('$rejection.stage', 'gate'), { $not: [one('MEDIA.SIZE_EXCEEDED', '$rejection.reason_codes')] }),
      all('$rejection.reason_codes', 'c', { $not: [one('$$c', review.concat([gateCodes[1]]))] }))));
    var agree = get('gate_rejection_agrees').$expr;
    agree.$or[2].$not[0].$setIsSubset[1].push(gateCodes[1], gateCodes[2]);
    get('no_failed_gate_unless_rejected').$expr.$or.push(both(eq('$state', 'erased'), eq('$rejection.stage', 'gate')));
    get('rejection_only_when_rejected').$jsonSchema.anyOf[1].properties.state.enum.push('erased');
    get('later_rejection_has_master').$jsonSchema.anyOf.push({
      required: ['gate_results'], properties: { state: literal('erased') } });
    add('erased_rejection', implies(both(eq('$state', 'erased'), exists('$rejection')),
       both(exists('$fence_id'), missing('$review'))));
    add('video_gates', implies(isVideo, { $cond: [{ $isArray: '$gate_results' },
      both(eq({ $size: '$gate_results' }, 3), { $setEquals: ['$gate_results.gate', gates] }),
      { $not: [one('$state', ['awaiting_review', 'approved', 'withdrawn'])] }] }));
    add('video_measured', implies(isVideo, all('$gate_results', 'g', both(
      one('$$g.outcome', ['passed', 'failed']), implies(exists('$video'), { $and: [
        eq('$$g.detector_version', '$video.limits.detector_version'),
        eq('$$g.threshold', { $arrayElemAt: [['$video.limits.min_short_edge_px',
          '$video.limits.max_duration_ms', '$video.limits.max_bytes'], { $indexOfArray: [gates, '$$g.gate'] }] }),
        eq('$$g.measured', { $arrayElemAt: [[{ $min: ['$master.width_px', '$master.height_px'] },
          '$video.master.duration_ms', '$video.source_bytes'], { $indexOfArray: [gates, '$$g.gate'] }] })
      ] })))));
    add('video_failure', implies(isVideo, all('$gate_results', 'g',
      implies(both(eq('$$g.outcome', 'failed'), one('$$g.gate', ['duration', 'size'])),
        eq('$$g.reason_code', { $cond: [eq('$$g.gate', 'duration'), gateCodes[1], gateCodes[2]] })))));
  });

  // One immutable inventory per asset. The executor re-lists after interruptions and
  // resumes this plan. Any unexplained version stops the run before completion.
  var regions = ['ap-south-1', 'ap-south-2'];
  var dispositions = ['stored', 'no_master', 'unreceived'];
  var objects = { bsonType: 'array', uniqueItems: true, items: closed({
    key: text, version_id: { bsonType: 'string', pattern: '^(?!null$)\\S+$' },
    region: { enum: regions }, marker: bool
  }) };
  var masterKey = { $concat: ['master/', '$asset_id'] };
  var masterIncluded = one(masterKey, '$objects.key');
  revise('purge_plan', function (get, add, clauses) {
    clauses.push({ $comment: 'purge_plan_shape', $jsonSchema: closed({
      _id: id, asset_id: id, session_id: id, trigger_event_id: id, is_synthetic: bool,
      disposition: { enum: dispositions }, session_version: positive, objects: objects,
      quarantine_empty_at: date, multipart_closed_at: date, replication_drained_at: date,
      sealed_at: date, primary_bucket: text, replica_bucket: text
    }) });
    add('order', { $or: [missing('$multipart_closed_at'), missing('$quarantine_empty_at'),
      missing('$replication_drained_at'), missing('$sealed_at'), { $and: [
      { $lte: ['$multipart_closed_at', '$quarantine_empty_at'] },
      { $lte: ['$quarantine_empty_at', '$replication_drained_at'] },
      { $lte: ['$replication_drained_at', '$sealed_at'] }] }] });
    add('distinct_buckets', { $ne: ['$primary_bucket', '$replica_bucket'] });
    add('disposition', { $cond: [eq('$disposition', 'stored'), masterIncluded, eq('$objects', [])] });
    var suffixes = files.slice();
    ['tiny', 'thumb', 'card', 'detail', 'zoom', 'wide'].forEach(function (profile) {
      ['jpeg', 'webp', 'avif'].forEach(function (fmt) { suffixes.push(profile + '.' + fmt); });
    });
    var keys = [masterKey];
    ['variant/', 'pub/'].forEach(function (prefix) {
      suffixes.forEach(function (file) { keys.push({ $concat: [prefix, '$asset_id', '/' + file] }); });
    });
    add('own_keys', all('$objects', 'o', one('$$o.key', keys)));
    add('binary_in_each_region', all('$objects', 'o', { $setIsSubset: [regions,
      { $map: { input: { $filter: { input: '$objects', as: 'p', cond: both(
        eq('$$p.key', '$$o.key'), eq('$$p.marker', false)) } }, as: 'p', in: '$$p.region' } }] }));
    add('unique_versions', eq({ $size: '$objects' }, { $size: { $setUnion: [[], {
      $map: { input: '$objects', as: 'o', in: ['$$o.region', '$$o.key', '$$o.version_id'] }
    }] } }));
  });
  revise('purge_record', function (get, add) {
    // A legacy record still proves a master in both regions. A new completion
    // must cite the exact plan, including its delete markers, via an invariant.
    var p = get('shape').$jsonSchema.properties;
    p.completion = closed({ plan_id: id, disposition: { enum: dispositions },
      primary_empty_at: date, replica_empty_at: date, invalidated_at: date });
    delete p.objects.minItems;
    p.objects.items.properties.marker = bool;
    add('legacy_objects', implies(missing('$completion'), both(
      { $gte: [{ $size: '$objects' }, 2] }, all('$objects', 'o', missing('$$o.marker')))));
    get('master_included').$expr = { $cond: [one('$completion.disposition', ['no_master', 'unreceived']),
        eq('$objects', []), masterIncluded] };
    add('completion', implies(exists('$completion'), { $and: [
      eq('$executed_by', 'system:media.erasure_executor'),
      { $lte: ['$completion.primary_empty_at', '$completion.invalidated_at'] },
      { $lte: ['$completion.replica_empty_at', '$completion.invalidated_at'] },
      { $lte: ['$completion.invalidated_at', '$executed_at'] },
      all('$objects', 'o', exists('$$o.marker'))] }));
    add('invalidation', implies(exists('$completion'), { $ne: ['$cdn_invalidation_id', ''] }));
  });
  revise('invariant', function (get) {
    get('collection_vocabulary').$jsonSchema.properties.collection.enum.push('purge_plan');
  });

  var pending = [];
  function invariant(name, collection, meaning, pipeline) {
    pending.push({ _id: name, collection: collection, meaning: meaning,
      pipeline_json: JSON.stringify(pipeline.concat([{ $project: { _id: 1 } }])) });
  }
  function original(name, fingerprint) {
    var row = m.invariant.findOne({ _id: name });
    if (!row) throw Error('missing ' + name);
    if (hex_md5(row.pipeline_json) === fingerprint) return JSON.parse(row.pipeline_json);
    throw Error('unexpected ' + name);
  }
  function join(target, local, key) {
    return { $lookup: { from: target, localField: local, foreignField: '_id', as: key } };
  }
  function expand(k) { return { $unwind: { path: '$' + k, preserveNullAndEmptyArrays: true } }; }
  function rejectUnless(test) { return { $match: { $expr: { $not: [test] } } }; }
  var rule = { $lookup: { from: 'intake_rule_version', localField: 'rule_version',
                          foreignField: 'version', as: 'r' } };
  function sameLimits(a, b) {
    return { $and: Object.keys(limits.properties).map(function (k) { return eq(a + '.' + k, b + '.' + k); }) };
  }
  invariant('inv_session_pins_its_rule', 'upload_session', 'The exact policy at upload, including video limits.',
    [rule, expand('r'), rejectUnless({ $and: [
      exists('$r'), eq('$lifetime_seconds', '$r.upload.session_lifetime_seconds'),
      eq('$max_bytes', { $switch: { branches: [
        { case: isVideo, then: '$r.video.max_bytes' },
        { case: eq('$media_kind', 'image'), then: '$r.upload.max_image_bytes' }
      ], default: '$r.upload.max_document_bytes' } }),
      implies(isVideo, { $and: [sameLimits('$video', '$r.video'), eq('$is_synthetic', '$r.is_synthetic'),
        { $lte: ['$r.effective_from', '$opened_at'] }] })
    ] })]);
  invariant('inv_video_current_rule', 'upload_session', 'No later version had already taken effect.',
    [{ $match: { media_kind: 'video' } }, { $lookup: { from: 'intake_rule_version', as: 'later',
      let: { t: '$opened_at', v: '$rule_version' }, pipeline: [
        { $match: { $expr: both({ $gt: ['$version', '$$v'] }, { $lte: ['$effective_from', '$$t'] }) } }
      ] } }, { $match: { later: { $ne: [] } } }]);
  var expectedPipelines = {
    inv_session_pins_its_rule: ['cc1cfc744ad7aa99b723d7658bd94e86', 'b15cbef01c21152462a27cec4f1e47a3'],
    inv_purge_names_erased_asset: ['e99fa69a1d293f1768da3811a40b5d3b', '2ee4b19a4203bbe7921d661352ba0554']
  };
  Object.keys(expectedPipelines).forEach(function (name) {
    var row = m.invariant.findOne({ _id: name });
    if (!row || expectedPipelines[name].indexOf(hex_md5(row.pipeline_json)) < 0)
      throw Error('unexpected ' + name);
  });
  var gateName = 'inv_gate_results_cite_their_rule';
  var gateRow = m.invariant.findOne({ _id: gateName });
  if (!gateRow) throw Error('missing gate invariant');
  if (hex_md5(gateRow.pipeline_json) !== '7ef158e744fc5fea5952d1d920d16aff') {
    var gatePipeline = original(gateName, '69b2a9f012230747a89a7a8899c90c28');
    gatePipeline[0].$match.media_kind = 'image';
    invariant(gateName, 'asset', 'Each image gate cites its pinned policy.', gatePipeline.slice(0, -1));
  }
  invariant('inv_video_measurements', 'asset', 'Video facts agree with the session, even after erasure.',
    [{ $match: { media_kind: 'video' } }, join('upload_session', 'upload_session_id', 's'), expand('s'),
      rejectUnless({ $and: [eq('$is_synthetic', '$s.is_synthetic'),
        implies(exists('$video'), sameLimits('$video.limits', '$s.video')),
        all('$gate_results', 'g', both(eq('$$g.detector_version', '$s.video.detector_version'),
          eq('$$g.threshold', { $switch: { branches: [
            { case: eq('$$g.gate', 'resolution'), then: '$s.video.min_short_edge_px' },
            { case: eq('$$g.gate', 'duration'), then: '$s.video.max_duration_ms' }
          ], default: '$s.video.max_bytes' } }))) ] })]);
  invariant('inv_video_consent', 'asset', 'The current grant, sequence and notice agree at publication.',
    [{ $match: { media_kind: 'video', state: 'approved', depicts_person: true } },
      join('likeness_consent', 'likeness_principal_id', 'c'), expand('c'), rejectUnless({ $and: [
        eq('$c.decision', 'granted'), eq('$c.vault_consent_seq', '$likeness_consent.vault_consent_seq'),
        eq('$c.notice_version', '$likeness_consent.notice_version'),
        { $lte: ['$c.updated_at', '$likeness_consent.checked_at'] },
        { $lte: ['$likeness_consent.checked_at', '$published_at'] }] })]);
  invariant('inv_fenced_asset', 'asset', 'An upload and its asset share the fence and completion.',
    [join('upload_session', 'upload_session_id', 's'), expand('s'),
     rejectUnless(both(eq('$fence_id', '$s.fence_id'), implies(exists('$fence_id'),
       eq('$erasure.purge_record_id', '$s.purge_record_id'))))]);
  function planned(prefix, file) {
    return one({ $concat: [prefix, '$asset_id', '/', file] }, '$objects.key');
  }
  var coversCopies = both(
    all('$a.variants', 'item', both(one('$$item.key', '$objects.key'),
      implies(exists('$a.published_at'), planned('pub/', { $concat: ['$$item.profile', '.', '$$item.format'] })))),
    implies(exists('$a.outputs'), { $and: files.map(function (file) {
      return both(planned('variant/', file), implies(exists('$a.published_at'), planned('pub/', file)));
    }) }));
  invariant('inv_plan_fenced', 'purge_plan', 'Only fenced, drained uploads with matching evidence can be planned.',
    [join('upload_session', 'session_id', 's'), expand('s'), join('asset', 'asset_id', 'a'), expand('a'),
      rejectUnless({ $and: [eq('$asset_id', '$s.asset_id'), eq('$trigger_event_id', '$s.fence_id'),
        eq('$is_synthetic', '$s.is_synthetic'), coversCopies, { $lte: ['$s.expires_at', '$multipart_closed_at'] },
        eq('$s.version', { $add: ['$session_version', { $cond: [exists('$s.purge_record_id'), 1, 0] }] }),
        { $cond: [eq('$disposition', 'unreceived'), both(eq('$s.state', 'expired'), missing('$a')),
          { $and: [eq('$s.state', 'received'), eq('$a.fence_id', '$trigger_event_id'),
            { $lte: ['$a.quarantine_purged_at', '$quarantine_empty_at'] },
            { $cond: [eq('$disposition', 'no_master'), eq('$a.rejection.stage', 'intake'),
              { $or: [exists('$a.master'), both(eq('$a.state', 'erased'),
                { $ne: ['$a.rejection.stage', 'intake'] })] }] }] }] }
      ] })]);
  invariant('inv_purge_plan_completed', 'purge_record', 'Completion covers the sealed versions and follows both checks.',
    [{ $match: { completion: { $exists: true } } }, join('purge_plan', 'completion.plan_id', 'p'), expand('p'),
      join('upload_session', 'p.session_id', 's'), expand('s'), rejectUnless({ $and: [
        eq('$trigger_event_id', '$p.trigger_event_id'), eq('$asset_id', '$p.asset_id'),
        eq('$completion.disposition', '$p.disposition'), eq('$objects', '$p.objects'),
        eq('$_id', '$s.purge_record_id'), { $lte: ['$p.sealed_at', '$completion.primary_empty_at'] },
        { $lte: ['$p.sealed_at', '$completion.replica_empty_at'] }] })]);
  invariant('inv_disposed_session', 'upload_session', 'A disposed session has permanent proof for this trigger.',
    [{ $match: { purge_record_id: { $exists: true } } }, join('purge_record', 'purge_record_id', 'p'),
      expand('p'), rejectUnless({ $and: [exists('$p.completion'), eq('$asset_id', '$p.asset_id'),
        eq('$fence_id', '$p.trigger_event_id')] })]);
  invariant('inv_purge_names_erased_asset', 'purge_record', 'Only unreceived uploads can finish without an asset.',
    [join('asset', 'asset_id', 'a'), expand('a'),
      rejectUnless({ $cond: [eq('$completion.disposition', 'unreceived'), missing('$a'),
        { $and: [eq('$a.state', 'erased'), eq('$_id', '$a.erasure.purge_record_id'),
                 eq('$trigger_event_id', '$a.erasure.trigger_event_id')] }] })]);

  var retained = {
    inv_received_session_has_asset: '345377037b77c425bdc7f61d9105af41',
    inv_expired_session_has_no_asset: '6125f32a45e92afce7d005f532b9b5e0',
    inv_asset_has_received_session: '1ce390fc17184563d6de1cc3f5a4468d',
    inv_asset_agrees_with_session: '8e7a9fb1f1668b58829d022233b669cf',
    inv_rule_versions_in_order: 'abb99dd9df537c883c32b7fb513b1887',
    inv_variants_follow_their_rule: '4d0b40186832e9f68c0a0e8b55766da1',
    inv_published_person_still_consents: 'b92112760b5c4cb7fe4e8fac22fca86b',
    inv_erased_asset_has_purge: 'edd306dbde4316600a79c6862dc10eff'
  };
  Object.keys(retained).forEach(function (k) { original(k, retained[k]); });
  // A collMod does not validate pre-existing documents. Check every candidate first.
  Object.keys(changes).forEach(function (name) {
    if (before[name] && m[name].find({ $nor: [changes[name]] }).limit(1).hasNext())
      throw Error('incompatible document: ' + name);
  });
  Object.keys(changes).forEach(function (name) {
    var command = before[name] ? { collMod: name } : { create: name };
    command.validator = changes[name];
    command.validationLevel = 'strict';
    command.validationAction = 'error';
    requireOk(m.runCommand(command), 'validator ' + name);
  });
  requireOk(m.runCommand({ createIndexes: 'purge_plan', indexes: [
    { key: { asset_id: 1 }, name: 'purge_plan_one_per_asset', unique: true },
    { key: { trigger_event_id: 1 }, name: 'purge_plan_by_trigger' }
  ] }), 'plan indexes');
  // Only the platform administrator grants the application its permanent class.
  // Atlas users are provisioned separately, as in 0095.
  if (typeof KLK_ATLAS_SKIPPED === 'undefined') {
    requireOk(admin.runCommand({ grantPrivilegesToRole: 'kalakar_media_app', privileges: [
      { resource: { db: 'kalakar_media', collection: 'purge_plan' }, actions: ['find', 'insert'] }
    ] }), 'plan grants');
  }
  pending.forEach(function (row) {
    requireOk(m.runCommand({ update: 'invariant', updates: [
      { q: { _id: row._id }, u: row, upsert: true }
    ] }), row._id);
  });
  m.invariant.find().forEach(function (row) {
    if (m[row.collection].aggregate(JSON.parse(row.pipeline_json)).hasNext())
      throw Error('invariant failed: ' + row._id);
  });
  print('DM-15 1.2 installed');
})();
