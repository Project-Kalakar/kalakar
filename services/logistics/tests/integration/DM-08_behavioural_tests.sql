-- ===========================================================================
-- KALAKAR · DM-08 Batch & Logistics · behavioural assertions
-- Revision 1.2: the 1.1 suite unchanged, then §S (S01–S15) before the report.
-- Every assertion proves a constraint REFUSES something it should refuse, or
-- proves the application role can still do its job. Run after DM-08_schema.sql
-- against kalakar_logistics. Zero failures expected.
-- ===========================================================================
\set ON_ERROR_STOP off
SET client_min_messages = warning;

CREATE TEMP TABLE result (
  n serial, name text, expect text, got text, pass boolean, constraint_hit text
);
-- The app-role assertions write here too (v1.1 harness fix).
GRANT ALL ON result TO PUBLIC;
GRANT USAGE ON SEQUENCE result_n_seq TO PUBLIC;

CREATE OR REPLACE FUNCTION pg_temp.refuses(p_name text, p_sql text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE c text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    INSERT INTO result (name, expect, got, pass, constraint_hit)
    VALUES (p_name, 'refusal', 'accepted', false, NULL);
  EXCEPTION WHEN OTHERS THEN
    c := COALESCE(NULLIF(CURRENT_SETTING('x.na', true), ''), SQLERRM);
    INSERT INTO result (name, expect, got, pass, constraint_hit)
    VALUES (p_name, 'refusal', 'refused', true, left(SQLERRM, 200));
  END;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.accepts(p_name text, p_sql text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
    INSERT INTO result (name, expect, got, pass, constraint_hit)
    VALUES (p_name, 'acceptance', 'accepted', true, NULL);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO result (name, expect, got, pass, constraint_hit)
    VALUES (p_name, 'acceptance', 'refused', false, left(SQLERRM, 200));
  END;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.refuses_by(p_name text, p_rule text,
                                              p_sql text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
    INSERT INTO result (name, expect, got, pass, constraint_hit)
    VALUES (p_name, 'refusal', 'accepted', false, NULL);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO result (name, expect, got, pass, constraint_hit)
    VALUES (p_name, 'refusal', 'refused', strpos(SQLERRM, p_rule) > 0,
            left(SQLERRM, 200));
  END;
END $$;

-- ---------------------------------------------------------------------------
-- Fixtures. Explicit column lists in every INSERT (DM-00 §18 trap 5).
-- ---------------------------------------------------------------------------
INSERT INTO app.courier (courier_id, courier_code, display_name,
                         is_active, supports_ground)
VALUES ('01920000-0000-7000-8000-000000000001','BLUEDART','Blue Dart', true, true),
       ('01920000-0000-7000-8000-000000000002','DELHIVERY','Delhivery', true, true);

INSERT INTO app.cluster_closure (cluster_closure_id, cluster_id, closed_from,
        closed_to, reason_code, note, recorded_by)
VALUES ('01920000-0000-7000-8000-0000000000c1',
        '01920000-0000-7000-8000-0000000000a1',
        '2027-01-04','2027-02-15','CAL.WINTER_ROAD_CLOSURE',
        'Rohtang and the Kullu-Manali road; no reliable bus parcel service.',
        'user_01JQ0000000000000000000001');

-- Kullu leaves on Tuesday. 2026-08-18, 2026-08-25 and 2026-09-01 are Tuesdays.
INSERT INTO app.batch_departure (batch_departure_id, cluster_id, departure_date,
        generated_from_weekday, status)
VALUES ('01920000-0000-7000-8000-0000000000d1',
        '01920000-0000-7000-8000-0000000000a1','2026-08-18', 2, 'planned'),
       ('01920000-0000-7000-8000-0000000000d2',
        '01920000-0000-7000-8000-0000000000a1','2026-08-25', 2, 'planned'),
       ('01920000-0000-7000-8000-0000000000d3',
        '01920000-0000-7000-8000-0000000000a1','2026-09-01', 2, 'planned');

-- Chamba leaves on Friday. 2026-08-21 is a Friday.
INSERT INTO app.batch_departure (batch_departure_id, cluster_id, departure_date,
        generated_from_weekday, status)
VALUES ('01920000-0000-7000-8000-000000000adb',
        '01920000-0000-7000-8000-0000000000a2','2026-08-21', 5, 'planned');

INSERT INTO app.batch_departure (batch_departure_id, cluster_id, departure_date,
        generated_from_weekday, status, suppressed_by_closure_id,
        suppression_reason)
VALUES ('01920000-0000-7000-8000-0000000000d9',
        '01920000-0000-7000-8000-0000000000a1','2027-01-05', 2, 'suppressed',
        '01920000-0000-7000-8000-0000000000c1','CAL.WINTER_ROAD_CLOSURE');

INSERT INTO app.serviceability_sync (serviceability_sync_id, source_system,
        pincodes_seen, pincodes_changed, pincodes_withdrawn, couriers_covered,
        started_at, completed_at)
VALUES ('01920000-0000-7000-8000-000000000a91','aggregator_v2',
        19301, 44, 6, 2, '2026-08-13 01:00:00+05:30','2026-08-13 01:07:14+05:30');

INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode,
        courier_id, is_serviceable, is_oda, transit_days_min, transit_days_max,
        zone_code, sourced_from_sync_id, last_confirmed_at)
VALUES ('01920000-0000-7000-8000-0000000000e1','110001',
        '01920000-0000-7000-8000-000000000001', true, false, 2, 4, 'NCR',
        '01920000-0000-7000-8000-000000000a91','2026-08-13 01:07:14+05:30'),
       ('01920000-0000-7000-8000-0000000000e2','175101',
        '01920000-0000-7000-8000-000000000001', true, true, 4, 7, 'HP',
        '01920000-0000-7000-8000-000000000a91','2026-08-13 01:07:14+05:30');

INSERT INTO app.rate_card_version (rule_version_id, rule_set, version_no,
        effective_from, effective_to, body, status, created_by, approved_by)
VALUES ('01920000-0000-7000-8000-000000000a81','logistics.rate_card.bluedart',
        1,'2026-07-01 00:00:00+05:30','2026-09-01 00:00:00+05:30',
        '{"volumetric_divisor":5000,"base_slab_g":500}'::jsonb,'superseded',
        'user_01JQ0000000000000000000001','user_01JQ0000000000000000000002'),
       ('01920000-0000-7000-8000-000000000a82','logistics.rate_card.bluedart',
        2,'2026-09-01 00:00:00+05:30',NULL,
        '{"volumetric_divisor":4500,"base_slab_g":500}'::jsonb,'active',
        'user_01JQ0000000000000000000001','user_01JQ0000000000000000000002'),
       ('01920000-0000-7000-8000-000000000a83','logistics.serviceability',
        1,'2026-07-01 00:00:00+05:30',NULL,
        '{"staleness_ceiling_hours":30,"on_stale":"live_reconfirm"}'::jsonb,
        'active','user_01JQ0000000000000000000001',
        'user_01JQ0000000000000000000002');

INSERT INTO app.tracking_status_map (tracking_status_map_id, courier_id,
        carrier_status_raw, normalised_status, implied_granularity, is_terminal)
VALUES ('01920000-0000-7000-8000-000000000a41',
        '01920000-0000-7000-8000-000000000001','IN TRANSIT','in_transit','city', false),
       ('01920000-0000-7000-8000-000000000a42',
        '01920000-0000-7000-8000-000000000001','DELIVERED','delivered','city', true);

INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
        state, transport_mode, carrier_note)
VALUES ('01920000-0000-7000-8000-0000000000b1',
        'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0W',
        '01920000-0000-7000-8000-0000000000a1',
        '01920000-0000-7000-8000-0000000000d1','open','bus_parcel',
        'HRTC parcel service, Kullu depot 07:10, Delhi ISBT 21:40.');

INSERT INTO app.manifest_line (manifest_line_id, batch_id, piece_id, piece_ref,
        line_kind, artisan_id, order_id, declared_weight_g, receipt_ref)
VALUES ('01920000-0000-7000-8000-0000000000f1',
        '01920000-0000-7000-8000-0000000000b1',
        '01920000-0000-7000-8000-000000000a61',
        'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01','sold_piece',
        '01920000-0000-7000-8000-0000000000a9',
        '01920000-0000-7000-8000-000000000a51', 1240,'RCPT-KLU-2026-0812-011'),
       ('01920000-0000-7000-8000-0000000000f2',
        '01920000-0000-7000-8000-0000000000b1',
        '01920000-0000-7000-8000-000000000a62',
        'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V02','new_stock',
        '01920000-0000-7000-8000-0000000000a9', NULL, 860,'RCPT-KLU-2026-0812-012');

-- ===========================================================================
-- §A · Cluster calendars and D-27
-- ===========================================================================
SELECT pg_temp.refuses('A01 a closure window cannot end before it starts', $q$
  INSERT INTO app.cluster_closure (cluster_closure_id, cluster_id, closed_from,
    closed_to, reason_code, note, recorded_by)
  VALUES ('01920000-0000-7000-8000-0000000000c2',
    '01920000-0000-7000-8000-0000000000a2','2027-02-01','2027-01-01',
    'CAL.WINTER_ROAD_CLOSURE','x','user_01JQ0000000000000000000001')$q$);

SELECT pg_temp.refuses('A02 one cluster cannot be closed twice over the same day', $q$
  INSERT INTO app.cluster_closure (cluster_closure_id, cluster_id, closed_from,
    closed_to, reason_code, note, recorded_by)
  VALUES ('01920000-0000-7000-8000-0000000000c3',
    '01920000-0000-7000-8000-0000000000a1','2027-02-01','2027-03-01',
    'CAL.FESTIVAL_NO_RUN','x','user_01JQ0000000000000000000001')$q$);

SELECT pg_temp.accepts('A03 a different cluster may be closed over the same days', $q$
  INSERT INTO app.cluster_closure (cluster_closure_id, cluster_id, closed_from,
    closed_to, reason_code, note, recorded_by)
  VALUES ('01920000-0000-7000-8000-0000000000c4',
    '01920000-0000-7000-8000-0000000000a2','2027-01-04','2027-02-15',
    'CAL.WINTER_ROAD_CLOSURE','Chamba side.','user_01JQ0000000000000000000001')$q$);

SELECT pg_temp.accepts('A04 an abutting window is not an overlap', $q$
  INSERT INTO app.cluster_closure (cluster_closure_id, cluster_id, closed_from,
    closed_to, reason_code, note, recorded_by)
  VALUES ('01920000-0000-7000-8000-0000000000c5',
    '01920000-0000-7000-8000-0000000000a1','2027-02-15','2027-02-20',
    'CAL.FESTIVAL_NO_RUN','Losar.','user_01JQ0000000000000000000001')$q$);

SELECT pg_temp.refuses('A05 a closure reason must be a registered CAL code', $q$
  INSERT INTO app.cluster_closure (cluster_closure_id, cluster_id, closed_from,
    closed_to, reason_code, note, recorded_by)
  VALUES ('01920000-0000-7000-8000-0000000000c6',
    '01920000-0000-7000-8000-0000000000a3','2027-04-01','2027-04-05',
    'snow','x','user_01JQ0000000000000000000001')$q$);

-- ===========================================================================
-- §B · The calendar, and the weekday it must not contradict
-- ===========================================================================
SELECT pg_temp.refuses('B01 a departure dated on the wrong weekday is refused', $q$
  INSERT INTO app.batch_departure (batch_departure_id, cluster_id,
    departure_date, generated_from_weekday, status)
  VALUES ('01920000-0000-7000-8000-0000000000d4',
    '01920000-0000-7000-8000-0000000000a1','2026-08-19', 2,'planned')$q$);

SELECT pg_temp.refuses('B02 weekday 8 does not exist', $q$
  INSERT INTO app.batch_departure (batch_departure_id, cluster_id,
    departure_date, generated_from_weekday, status)
  VALUES ('01920000-0000-7000-8000-0000000000d5',
    '01920000-0000-7000-8000-0000000000a1','2026-08-19', 8,'planned')$q$);

SELECT pg_temp.refuses('B03 one cluster cannot have two slots on one date', $q$
  INSERT INTO app.batch_departure (batch_departure_id, cluster_id,
    departure_date, generated_from_weekday, status)
  VALUES ('01920000-0000-7000-8000-0000000000d6',
    '01920000-0000-7000-8000-0000000000a1','2026-08-18', 2,'planned')$q$);

SELECT pg_temp.refuses('B04 a suppressed slot must name the closure that suppressed it', $q$
  INSERT INTO app.batch_departure (batch_departure_id, cluster_id,
    departure_date, generated_from_weekday, status)
  VALUES ('01920000-0000-7000-8000-0000000000d7',
    '01920000-0000-7000-8000-0000000000a1','2027-01-12', 2,'suppressed')$q$);

SELECT pg_temp.refuses('B05 a planned slot cannot carry a suppression reason', $q$
  INSERT INTO app.batch_departure (batch_departure_id, cluster_id,
    departure_date, generated_from_weekday, status, suppressed_by_closure_id,
    suppression_reason)
  VALUES ('01920000-0000-7000-8000-0000000000d8',
    '01920000-0000-7000-8000-0000000000a1','2027-01-19', 2,'planned',
    '01920000-0000-7000-8000-0000000000c1','CAL.WINTER_ROAD_CLOSURE')$q$);

SELECT pg_temp.refuses('B06 a suppression must reference a closure that exists', $q$
  INSERT INTO app.batch_departure (batch_departure_id, cluster_id,
    departure_date, generated_from_weekday, status, suppressed_by_closure_id,
    suppression_reason)
  VALUES ('01920000-0000-7000-8000-0000000000da',
    '01920000-0000-7000-8000-0000000000a1','2027-01-19', 2,'suppressed',
    '01920000-0000-7000-8000-0000000000cf','CAL.WINTER_ROAD_CLOSURE')$q$);

-- ===========================================================================
-- §C · The batch, its display ID and its state machine
-- ===========================================================================
SELECT pg_temp.refuses('C01 a batch ref outside Crockford base32 is refused', $q$
  INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
    state, transport_mode, carrier_note)
  VALUES ('01920000-0000-7000-8000-0000000000b2',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9VOW','01920000-0000-7000-8000-0000000000a1',
    '01920000-0000-7000-8000-0000000000d2','draft','bus_parcel','x')$q$);

SELECT pg_temp.refuses('C02 a batch ref of the wrong length is refused', $q$
  INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
    state, transport_mode, carrier_note)
  VALUES ('01920000-0000-7000-8000-0000000000b3',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V','01920000-0000-7000-8000-0000000000a1',
    '01920000-0000-7000-8000-0000000000d2','draft','bus_parcel','x')$q$);

SELECT pg_temp.refuses('C03 two batches cannot claim one departure slot', $q$
  INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
    state, transport_mode, carrier_note)
  VALUES ('01920000-0000-7000-8000-0000000000b4',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0X','01920000-0000-7000-8000-0000000000a1',
    '01920000-0000-7000-8000-0000000000d1','draft','bus_parcel','x')$q$);

SELECT pg_temp.refuses('C04 D-27 · a batch cannot depart on a suppressed slot', $q$
  INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
    state, transport_mode, carrier_note)
  VALUES ('01920000-0000-7000-8000-0000000000b5',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0Y','01920000-0000-7000-8000-0000000000a1',
    '01920000-0000-7000-8000-0000000000d9','draft','bus_parcel','x')$q$);

SELECT pg_temp.refuses('C05 a batch cannot take another cluster''s slot', $q$
  INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
    state, transport_mode, carrier_note)
  VALUES ('01920000-0000-7000-8000-0000000000b6',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0Z','01920000-0000-7000-8000-0000000000a7',
    '01920000-0000-7000-8000-0000000000d2','draft','bus_parcel','x')$q$);

SELECT pg_temp.refuses('C06 D-27 · air freight is not a transport mode here', $q$
  INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
    state, transport_mode, carrier_note)
  VALUES ('01920000-0000-7000-8000-0000000000b7',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V10','01920000-0000-7000-8000-0000000000a1',
    '01920000-0000-7000-8000-0000000000d2','draft','air_cargo','x')$q$);

SELECT pg_temp.refuses('C07 an unsealed batch cannot carry a seal time', $q$
  INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
    state, transport_mode, carrier_note, sealed_at)
  VALUES ('01920000-0000-7000-8000-0000000000b8',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V11','01920000-0000-7000-8000-0000000000a1',
    '01920000-0000-7000-8000-0000000000d2','open','bus_parcel','x',
    '2026-08-18 09:00:00+05:30')$q$);

SELECT pg_temp.refuses('C08 open cannot jump straight to dispatched', $q$
  UPDATE app.batch SET state='dispatched',
    dispatched_at='2026-08-18 08:00:00+05:30',
    sealed_at='2026-08-18 07:00:00+05:30'
   WHERE batch_id='01920000-0000-7000-8000-0000000000b1'$q$);

INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
        state, transport_mode, carrier_note)
VALUES ('01920000-0000-7000-8000-0000000000b9',
        'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V12','01920000-0000-7000-8000-0000000000a1',
        '01920000-0000-7000-8000-0000000000d2','open','bus_parcel',
        'Empty, and it will stay that way.');

SELECT pg_temp.refuses('C09 a batch cannot be sealed with an empty manifest', $q$
  UPDATE app.batch SET state='sealed', sealed_at=clock_timestamp()
   WHERE batch_id='01920000-0000-7000-8000-0000000000b9'$q$);

SELECT pg_temp.refuses('C10 a cancelled batch must give a reason code', $q$
  UPDATE app.batch SET state='cancelled'
   WHERE batch_id='01920000-0000-7000-8000-0000000000b9'$q$);

SELECT pg_temp.refuses('C11 a terminal reason outside the BATCH namespace is refused', $q$
  UPDATE app.batch SET state='cancelled', terminal_reason='no_items'
   WHERE batch_id='01920000-0000-7000-8000-0000000000b9'$q$);

SELECT pg_temp.accepts('C12 a cancelled batch with a registered reason is accepted', $q$
  UPDATE app.batch SET state='cancelled', terminal_reason='BATCH.NO_ITEMS'
   WHERE batch_id='01920000-0000-7000-8000-0000000000b9'$q$);

SELECT pg_temp.refuses('C13 a cancelled batch cannot be reopened', $q$
  UPDATE app.batch SET state='open', terminal_reason=NULL
   WHERE batch_id='01920000-0000-7000-8000-0000000000b9'$q$);

-- ===========================================================================
-- §D · The manifest, D-05 and the freeze at seal
-- ===========================================================================
SELECT pg_temp.refuses('D01 D-05 · one piece cannot appear twice on one manifest', $q$
  INSERT INTO app.manifest_line (manifest_line_id, batch_id, piece_id,
    piece_ref, line_kind, artisan_id, order_id, declared_weight_g, receipt_ref)
  VALUES ('01920000-0000-7000-8000-0000000000f3',
    '01920000-0000-7000-8000-0000000000b1',
    '01920000-0000-7000-8000-000000000a61',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01','new_stock',
    '01920000-0000-7000-8000-0000000000a9', NULL, 1240,'RCPT-X')$q$);

SELECT pg_temp.refuses('D02 a sold line with no order is refused', $q$
  INSERT INTO app.manifest_line (manifest_line_id, batch_id, piece_id,
    piece_ref, line_kind, artisan_id, order_id, declared_weight_g, receipt_ref)
  VALUES ('01920000-0000-7000-8000-0000000000f4',
    '01920000-0000-7000-8000-0000000000b1',
    '01920000-0000-7000-8000-000000000a63',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V03','sold_piece',
    '01920000-0000-7000-8000-0000000000a9', NULL, 500,'RCPT-Y')$q$);

SELECT pg_temp.refuses('D03 new stock carrying an order id is refused', $q$
  INSERT INTO app.manifest_line (manifest_line_id, batch_id, piece_id,
    piece_ref, line_kind, artisan_id, order_id, declared_weight_g, receipt_ref)
  VALUES ('01920000-0000-7000-8000-0000000000f5',
    '01920000-0000-7000-8000-0000000000b1',
    '01920000-0000-7000-8000-000000000a64',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V04','new_stock',
    '01920000-0000-7000-8000-0000000000a9',
    '01920000-0000-7000-8000-000000000a52', 500,'RCPT-Z')$q$);

SELECT pg_temp.refuses('D04 a zero-weight line is refused', $q$
  INSERT INTO app.manifest_line (manifest_line_id, batch_id, piece_id,
    piece_ref, line_kind, artisan_id, order_id, declared_weight_g, receipt_ref)
  VALUES ('01920000-0000-7000-8000-0000000000f6',
    '01920000-0000-7000-8000-0000000000b1',
    '01920000-0000-7000-8000-000000000a65',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V05','new_stock',
    '01920000-0000-7000-8000-0000000000a9', NULL, 0,'RCPT-W')$q$);

SELECT pg_temp.refuses('D05 freight cannot be amortised before arrival', $q$
  UPDATE app.manifest_line SET freight_share_minor = 4200
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f1'$q$);

-- Seal the batch, which is what makes the freeze observable.
SELECT pg_temp.accepts('D06 a batch with lines seals', $q$
  UPDATE app.batch SET state='sealed', sealed_at='2026-08-18 07:00:00+05:30'
   WHERE batch_id='01920000-0000-7000-8000-0000000000b1'$q$);

SELECT pg_temp.refuses('D07 nothing can be added to a sealed manifest', $q$
  INSERT INTO app.manifest_line (manifest_line_id, batch_id, piece_id,
    piece_ref, line_kind, artisan_id, order_id, declared_weight_g, receipt_ref)
  VALUES ('01920000-0000-7000-8000-0000000000f7',
    '01920000-0000-7000-8000-0000000000b1',
    '01920000-0000-7000-8000-000000000a66',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V06','new_stock',
    '01920000-0000-7000-8000-0000000000a9', NULL, 700,'RCPT-V')$q$);

SELECT pg_temp.refuses('D08 nothing can be removed from a sealed manifest', $q$
  DELETE FROM app.manifest_line
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f2'$q$);

SELECT pg_temp.refuses('D09 a declared weight cannot be edited after seal', $q$
  UPDATE app.manifest_line SET declared_weight_g = 1300
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f1'$q$);

SELECT pg_temp.refuses('D10 a piece cannot be swapped on a sealed line', $q$
  UPDATE app.manifest_line
     SET piece_id='01920000-0000-7000-8000-000000000a6f',
         piece_ref='piece_01JQ8Z9K2M3N4P5Q6R7S8T9V0F'
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f1'$q$);

-- Advance to reconciling so arrival outcomes may be written.
UPDATE app.batch SET state='dispatched', dispatched_at='2026-08-18 08:10:00+05:30'
 WHERE batch_id='01920000-0000-7000-8000-0000000000b1';
UPDATE app.batch SET state='in_transit'
 WHERE batch_id='01920000-0000-7000-8000-0000000000b1';
UPDATE app.batch SET state='arrived', arrived_at='2026-08-19 11:20:00+05:30'
 WHERE batch_id='01920000-0000-7000-8000-0000000000b1';
UPDATE app.batch SET state='reconciling'
 WHERE batch_id='01920000-0000-7000-8000-0000000000b1';

SELECT pg_temp.accepts('D11 an arrival outcome may be written after seal', $q$
  UPDATE app.manifest_line
     SET arrival_outcome='matched', arrived_at='2026-08-19 11:40:00+05:30'
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f1'$q$);

SELECT pg_temp.refuses('D12 an arrival outcome is set once', $q$
  UPDATE app.manifest_line SET arrival_outcome='damaged'
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f1'$q$);

SELECT pg_temp.refuses('D13 an outcome without an arrival time is refused', $q$
  UPDATE app.manifest_line SET arrival_outcome='matched'
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f2'$q$);

SELECT pg_temp.refuses('D14 a non-matched outcome must say what was wrong', $q$
  UPDATE app.manifest_line
     SET arrival_outcome='damaged', arrived_at='2026-08-19 11:41:00+05:30'
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f2'$q$);

SELECT pg_temp.refuses('D15 an outcome outside the five-word vocabulary is refused', $q$
  UPDATE app.manifest_line
     SET arrival_outcome='probably_fine', arrived_at='2026-08-19 11:41:00+05:30',
         arrival_note='looked ok'
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f2'$q$);

SELECT pg_temp.accepts('D16 a damaged arrival with a note is accepted', $q$
  UPDATE app.manifest_line
     SET arrival_outcome='damaged', arrived_at='2026-08-19 11:41:00+05:30',
         arrival_note='Rim chipped, 12mm, on the lower left. Photographed.'
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f2'$q$);

-- ===========================================================================
-- §E · Discrepancies, and the batch that cannot close over them
-- ===========================================================================
SELECT pg_temp.accepts('E01 a damaged line raises a discrepancy', $q$
  INSERT INTO app.discrepancy (discrepancy_id, batch_id, manifest_line_id, kind,
    raised_reason, owner_principal, sla_due_at, status)
  VALUES ('01920000-0000-7000-8000-000000000a01',
    '01920000-0000-7000-8000-0000000000b1',
    '01920000-0000-7000-8000-0000000000f2','damaged','DISC.TRANSIT_DAMAGE',
    'user_01JQ0000000000000000000003','2026-08-21 18:00:00+05:30','open')$q$);

SELECT pg_temp.refuses('E02 the blueprint''s rule · a batch cannot reconcile with an open discrepancy', $q$
  UPDATE app.batch SET state='reconciled', reconciled_at=clock_timestamp()
   WHERE batch_id='01920000-0000-7000-8000-0000000000b1'$q$);

SELECT pg_temp.refuses('E03 a missing-piece discrepancy must name the line it contradicts', $q$
  INSERT INTO app.discrepancy (discrepancy_id, batch_id, manifest_line_id, kind,
    raised_reason, owner_principal, sla_due_at, status)
  VALUES ('01920000-0000-7000-8000-000000000a02',
    '01920000-0000-7000-8000-0000000000b1', NULL,'missing','DISC.NOT_IN_CARTON',
    'user_01JQ0000000000000000000003','2026-08-21 18:00:00+05:30','open')$q$);

SELECT pg_temp.refuses('E04 an unexpected arrival cannot name a manifest line', $q$
  INSERT INTO app.discrepancy (discrepancy_id, batch_id, manifest_line_id, kind,
    unexpected_piece_ref, raised_reason, owner_principal, sla_due_at, status)
  VALUES ('01920000-0000-7000-8000-000000000a03',
    '01920000-0000-7000-8000-0000000000b1',
    '01920000-0000-7000-8000-0000000000f1','unexpected',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V09','DISC.NOT_ON_MANIFEST',
    'user_01JQ0000000000000000000003','2026-08-21 18:00:00+05:30','open')$q$);

SELECT pg_temp.accepts('E05 an unexpected arrival is recorded with no line at all', $q$
  INSERT INTO app.discrepancy (discrepancy_id, batch_id, manifest_line_id, kind,
    unexpected_piece_ref, raised_reason, owner_principal, sla_due_at, status)
  VALUES ('01920000-0000-7000-8000-000000000a04',
    '01920000-0000-7000-8000-0000000000b1', NULL,'unexpected',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V09','DISC.NOT_ON_MANIFEST',
    'user_01JQ0000000000000000000003','2026-08-21 18:00:00+05:30','open')$q$);

SELECT pg_temp.refuses('E06 the raiser cannot resolve their own discrepancy', $q$
  UPDATE app.discrepancy
     SET status='resolved', resolution_reason='DISC.FOUND_IN_SECOND_CARTON',
         resolved_by='user_01JQ0000000000000000000003',
         resolved_at=clock_timestamp()
   WHERE discrepancy_id='01920000-0000-7000-8000-000000000a04'$q$);

SELECT pg_temp.refuses('E07 a resolved discrepancy with no reason is refused', $q$
  UPDATE app.discrepancy
     SET status='resolved', resolved_by='user_01JQ0000000000000000000004',
         resolved_at=clock_timestamp()
   WHERE discrepancy_id='01920000-0000-7000-8000-000000000a04'$q$);

SELECT pg_temp.refuses('E08 a write-off must name the money it wrote off', $q$
  UPDATE app.discrepancy
     SET status='written_off', resolution_reason='DISC.LOST_IN_TRANSIT',
         resolved_by='user_01JQ0000000000000000000004',
         resolved_at=clock_timestamp()
   WHERE discrepancy_id='01920000-0000-7000-8000-000000000a04'$q$);

SELECT pg_temp.accepts('E09 a second pair of eyes resolves it', $q$
  UPDATE app.discrepancy
     SET status='resolved', resolution_reason='DISC.FOUND_IN_SECOND_CARTON',
         resolved_by='user_01JQ0000000000000000000004',
         resolved_at=clock_timestamp()
   WHERE discrepancy_id='01920000-0000-7000-8000-000000000a04'$q$);

SELECT pg_temp.accepts('E10 a write-off naming the loss is accepted', $q$
  UPDATE app.discrepancy
     SET status='written_off', resolution_reason='DISC.TRANSIT_DAMAGE_SETTLED',
         resolved_by='user_01JQ0000000000000000000004',
         resolved_at=clock_timestamp(), loss_minor=186000
   WHERE discrepancy_id='01920000-0000-7000-8000-000000000a01'$q$);

SELECT pg_temp.accepts('E11 with both closed the counter has returned to zero', $q$
  DO $$ DECLARE c integer; BEGIN
    SELECT open_discrepancy_count INTO c FROM app.batch
     WHERE batch_id='01920000-0000-7000-8000-0000000000b1';
    IF c <> 0 THEN RAISE EXCEPTION 'counter is % not 0', c; END IF;
  END $$$q$);

SELECT pg_temp.accepts('E12 the batch now reconciles', $q$
  UPDATE app.batch SET state='reconciled', reconciled_at=clock_timestamp()
   WHERE batch_id='01920000-0000-7000-8000-0000000000b1'$q$);

-- ===========================================================================
-- §F · Inbound freight, and the verdict that must agree with its own numbers
-- ===========================================================================
SELECT pg_temp.accepts('F01 freight is recorded against the batch', $q$
  INSERT INTO app.inbound_freight (inbound_freight_id, batch_id, cost_kind,
    amount_minor, vendor_note, document_ref, recorded_by)
  VALUES ('01920000-0000-7000-8000-000000000a11',
    '01920000-0000-7000-8000-0000000000b1','line_haul', 84000,
    'HRTC parcel, Kullu-Delhi.','HRTC/2026/08/9912',
    'user_01JQ0000000000000000000003'),
   ('01920000-0000-7000-8000-000000000a12',
    '01920000-0000-7000-8000-0000000000b1','porterage', 12000,
    'Loading at Kullu depot.','CASH/2026/08/0041',
    'user_01JQ0000000000000000000003')$q$);

SELECT pg_temp.refuses('F02 a zero-rupee freight row is refused', $q$
  INSERT INTO app.inbound_freight (inbound_freight_id, batch_id, cost_kind,
    amount_minor, vendor_note, document_ref, recorded_by)
  VALUES ('01920000-0000-7000-8000-000000000a13',
    '01920000-0000-7000-8000-0000000000b1','other', 0,'x','DOC/1',
    'user_01JQ0000000000000000000003')$q$);

SELECT pg_temp.refuses('F03 the same document cannot be claimed twice', $q$
  INSERT INTO app.inbound_freight (inbound_freight_id, batch_id, cost_kind,
    amount_minor, vendor_note, document_ref, recorded_by)
  VALUES ('01920000-0000-7000-8000-000000000a14',
    '01920000-0000-7000-8000-0000000000b1','line_haul', 84000,
    'x','HRTC/2026/08/9912','user_01JQ0000000000000000000003')$q$);

SELECT pg_temp.refuses('F04 a batch cannot close with freight unallocated', $q$
  UPDATE app.batch SET state='closed', closed_at=clock_timestamp(),
    terminal_reason='BATCH.RECONCILED_CLEAN'
   WHERE batch_id='01920000-0000-7000-8000-0000000000b1'$q$);

SELECT pg_temp.refuses('F05 a partial allocation still refuses the close', $q$
  DO $$ BEGIN
    UPDATE app.manifest_line SET freight_share_minor = 48000
     WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f1';
    UPDATE app.batch SET state='closed', closed_at=clock_timestamp(),
      terminal_reason='BATCH.RECONCILED_CLEAN'
     WHERE batch_id='01920000-0000-7000-8000-0000000000b1';
  END $$$q$);

SELECT pg_temp.accepts('F06 an allocation summing to the whole lets it close', $q$
  DO $$ BEGIN
    UPDATE app.manifest_line SET freight_share_minor = 48000
     WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f1';
    UPDATE app.manifest_line SET freight_share_minor = 48000
     WHERE manifest_line_id='01920000-0000-7000-8000-0000000000f2';
    UPDATE app.batch SET state='closed', closed_at=clock_timestamp(),
      terminal_reason='BATCH.RECONCILED_CLEAN'
     WHERE batch_id='01920000-0000-7000-8000-0000000000b1';
  END $$$q$);

SELECT pg_temp.refuses('F07 a closed batch cannot be reopened to reconciling', $q$
  UPDATE app.batch SET state='reconciling', closed_at=NULL, terminal_reason=NULL
   WHERE batch_id='01920000-0000-7000-8000-0000000000b1'$q$);

-- ===========================================================================
-- §G · Rate cards, DM-00 §19's exclusion constraint
-- ===========================================================================
SELECT pg_temp.refuses('G01 two active rate cards cannot overlap in time', $q$
  INSERT INTO app.rate_card_version (rule_version_id, rule_set, version_no,
    effective_from, effective_to, body, status, created_by, approved_by)
  VALUES ('01920000-0000-7000-8000-000000000a84','logistics.rate_card.bluedart',
    3,'2026-10-01 00:00:00+05:30',NULL,'{}'::jsonb,'active',
    'user_01JQ0000000000000000000001','user_01JQ0000000000000000000002')$q$);

SELECT pg_temp.accepts('G02 several drafts may be prepared side by side', $q$
  INSERT INTO app.rate_card_version (rule_version_id, rule_set, version_no,
    effective_from, effective_to, body, status, created_by)
  VALUES ('01920000-0000-7000-8000-000000000a85','logistics.rate_card.bluedart',
    4,'2026-10-01 00:00:00+05:30',NULL,'{}'::jsonb,'draft',
    'user_01JQ0000000000000000000001'),
   ('01920000-0000-7000-8000-000000000a86','logistics.rate_card.bluedart',
    5,'2026-10-01 00:00:00+05:30',NULL,'{}'::jsonb,'draft',
    'user_01JQ0000000000000000000001')$q$);

SELECT pg_temp.refuses('G03 a rate card cannot activate without an approver', $q$
  UPDATE app.rate_card_version SET status='active'
   WHERE rule_version_id='01920000-0000-7000-8000-000000000a85'$q$);

SELECT pg_temp.refuses('G04 a rule set outside the logistics namespace is refused', $q$
  INSERT INTO app.rate_card_version (rule_version_id, rule_set, version_no,
    effective_from, effective_to, body, status, created_by)
  VALUES ('01920000-0000-7000-8000-000000000a87','qc.checklist.kangra',
    1,'2026-10-01 00:00:00+05:30',NULL,'{}'::jsonb,'draft',
    'user_01JQ0000000000000000000001')$q$);

SELECT pg_temp.refuses('G05 a window that ends before it opens is refused', $q$
  INSERT INTO app.rate_card_version (rule_version_id, rule_set, version_no,
    effective_from, effective_to, body, status, created_by)
  VALUES ('01920000-0000-7000-8000-000000000a88','logistics.rate_card.delhivery',
    1,'2026-10-01 00:00:00+05:30','2026-09-01 00:00:00+05:30','{}'::jsonb,
    'draft','user_01JQ0000000000000000000001')$q$);

-- ===========================================================================
-- §H · Serviceability, and the sync whose absence is the alert
-- ===========================================================================
SELECT pg_temp.refuses('H01 a sync cannot claim to have changed more than it saw', $q$
  INSERT INTO app.serviceability_sync (serviceability_sync_id, source_system,
    pincodes_seen, pincodes_changed, pincodes_withdrawn, couriers_covered,
    started_at, completed_at)
  VALUES ('01920000-0000-7000-8000-000000000a92','aggregator_v2',
    100, 200, 0, 2,'2026-08-14 01:00:00+05:30','2026-08-14 01:05:00+05:30')$q$);

SELECT pg_temp.refuses('H02 a sync cannot finish before it started', $q$
  INSERT INTO app.serviceability_sync (serviceability_sync_id, source_system,
    pincodes_seen, pincodes_changed, pincodes_withdrawn, couriers_covered,
    started_at, completed_at)
  VALUES ('01920000-0000-7000-8000-000000000a93','aggregator_v2',
    100, 4, 0, 2,'2026-08-14 01:05:00+05:30','2026-08-14 01:00:00+05:30')$q$);

SELECT pg_temp.refuses('H03 a sync row cannot be updated', $q$
  UPDATE app.serviceability_sync SET pincodes_changed = 0
   WHERE serviceability_sync_id='01920000-0000-7000-8000-000000000a91'$q$);

SELECT pg_temp.refuses('H04 a sync row cannot be deleted', $q$
  DELETE FROM app.serviceability_sync
   WHERE serviceability_sync_id='01920000-0000-7000-8000-000000000a91'$q$);

SELECT pg_temp.refuses('H05 a five-digit pincode is refused', $q$
  INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode,
    courier_id, is_serviceable, is_oda, transit_days_min, transit_days_max,
    zone_code, sourced_from_sync_id, last_confirmed_at)
  VALUES ('01920000-0000-7000-8000-0000000000e3','11000',
    '01920000-0000-7000-8000-000000000001', true, false, 2, 4,'NCR',
    '01920000-0000-7000-8000-000000000a91','2026-08-13 01:07:14+05:30')$q$);

SELECT pg_temp.refuses('H06 a pincode beginning with zero is refused', $q$
  INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode,
    courier_id, is_serviceable, is_oda, transit_days_min, transit_days_max,
    zone_code, sourced_from_sync_id, last_confirmed_at)
  VALUES ('01920000-0000-7000-8000-0000000000e4','011000',
    '01920000-0000-7000-8000-000000000001', true, false, 2, 4,'NCR',
    '01920000-0000-7000-8000-000000000a91','2026-08-13 01:07:14+05:30')$q$);

SELECT pg_temp.refuses('H07 an unserviceable pincode cannot carry a transit estimate', $q$
  INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode,
    courier_id, is_serviceable, is_oda, transit_days_min, transit_days_max,
    zone_code, sourced_from_sync_id, last_confirmed_at)
  VALUES ('01920000-0000-7000-8000-0000000000e5','796001',
    '01920000-0000-7000-8000-000000000001', false, false, 6, 9,'NE',
    '01920000-0000-7000-8000-000000000a91','2026-08-13 01:07:14+05:30')$q$);

SELECT pg_temp.accepts('H08 an unserviceable pincode with no estimate is accepted', $q$
  INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode,
    courier_id, is_serviceable, is_oda, transit_days_min, transit_days_max,
    zone_code, sourced_from_sync_id, last_confirmed_at)
  VALUES ('01920000-0000-7000-8000-0000000000e6','796001',
    '01920000-0000-7000-8000-000000000001', false, false, 0, 0,'NE',
    '01920000-0000-7000-8000-000000000a91','2026-08-13 01:07:14+05:30')$q$);

SELECT pg_temp.refuses('H09 transit_max below transit_min is refused', $q$
  INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode,
    courier_id, is_serviceable, is_oda, transit_days_min, transit_days_max,
    zone_code, sourced_from_sync_id, last_confirmed_at)
  VALUES ('01920000-0000-7000-8000-0000000000e7','560001',
    '01920000-0000-7000-8000-000000000001', true, false, 5, 3,'SOU',
    '01920000-0000-7000-8000-000000000a91','2026-08-13 01:07:14+05:30')$q$);

SELECT pg_temp.refuses('H10 a serviceability row cannot cite a sync that never ran', $q$
  INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode,
    courier_id, is_serviceable, is_oda, transit_days_min, transit_days_max,
    zone_code, sourced_from_sync_id, last_confirmed_at)
  VALUES ('01920000-0000-7000-8000-0000000000e8','560001',
    '01920000-0000-7000-8000-000000000001', true, false, 3, 5,'SOU',
    '01920000-0000-7000-8000-000000000a9f','2026-08-13 01:07:14+05:30')$q$);

SELECT pg_temp.refuses('H11 one pincode cannot have two rows for one courier', $q$
  INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode,
    courier_id, is_serviceable, is_oda, transit_days_min, transit_days_max,
    zone_code, sourced_from_sync_id, last_confirmed_at)
  VALUES ('01920000-0000-7000-8000-0000000000e9','110001',
    '01920000-0000-7000-8000-000000000001', true, false, 2, 4,'NCR',
    '01920000-0000-7000-8000-000000000a91','2026-08-13 01:07:14+05:30')$q$);

-- ===========================================================================
-- §J · Consignments, volumetric weight and the pinned rate card
-- ===========================================================================
SELECT pg_temp.accepts('J01 a consignment with a correctly computed volumetric weight', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a31',
    '01920000-0000-7000-8000-000000000a71',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-000000000001','BD1234567890','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 21000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('J02 a volumetric weight that disagrees with the box is refused', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a32',
    '01920000-0000-7000-8000-000000000a72',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V02',
    '01920000-0000-7000-8000-000000000001','BD1234567891','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    900, 1240, 21000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('J03 chargeable weight must be the greater of the two', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a33',
    '01920000-0000-7000-8000-000000000a73',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V03',
    '01920000-0000-7000-8000-000000000001','BD1234567892','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1240, 21000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.accepts('J04 a large light object charges on volume, not mass', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a34',
    '01920000-0000-7000-8000-000000000a74',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V04',
    '01920000-0000-7000-8000-000000000001','BD1234567893','175101',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 700, 500, 400, 2100, 5000,
    28000, 28000, 96000,'label_generated','2026-08-20 15:05:00+05:30')$q$);

SELECT pg_temp.refuses('J05 two consignments cannot share one AWB with one courier', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a35',
    '01920000-0000-7000-8000-000000000a75',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V05',
    '01920000-0000-7000-8000-000000000001','BD1234567890','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 21000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.accepts('J06 the other courier may reuse that AWB string', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a36',
    '01920000-0000-7000-8000-000000000a76',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V06',
    '01920000-0000-7000-8000-000000000002','BD1234567890','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 19000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('J07 one SVC-09 shipment cannot have two consignments', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a37',
    '01920000-0000-7000-8000-000000000a71',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V07',
    '01920000-0000-7000-8000-000000000002','BD9999999999','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 19000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('J08 a consignment cannot pin a rate card that does not exist', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a38',
    '01920000-0000-7000-8000-000000000a78',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V08',
    '01920000-0000-7000-8000-000000000002','BD8888888888','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a8f', 300, 200, 150, 1240, 5000,
    1800, 1800, 19000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('J09 a label-generated consignment cannot already be handed over', $q$
  UPDATE app.consignment SET handed_over_at='2026-08-20 16:00:00+05:30'
   WHERE consignment_id='01920000-0000-7000-8000-000000000a31'$q$);

SELECT pg_temp.refuses('J10 a lost consignment must give a reason code', $q$
  UPDATE app.consignment SET status='lost',
    handed_over_at='2026-08-20 16:00:00+05:30'
   WHERE consignment_id='01920000-0000-7000-8000-000000000a31'$q$);

SELECT pg_temp.accepts('J11 a lost consignment with a SHIP reason is accepted', $q$
  UPDATE app.consignment SET status='lost',
    handed_over_at='2026-08-20 16:00:00+05:30',
    terminal_reason='SHIP.CARRIER_LOSS_CONFIRMED'
   WHERE consignment_id='01920000-0000-7000-8000-000000000a31'$q$);

SELECT pg_temp.refuses('J12 a zero-length box is refused', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a39',
    '01920000-0000-7000-8000-000000000a79',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V09',
    '01920000-0000-7000-8000-000000000002','BD7777777777','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 0, 200, 150, 1240, 5000,
    1, 1240, 19000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('J13 a check mode outside the two paths is refused', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000a3a',
    '01920000-0000-7000-8000-000000000a7a',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V0A',
    '01920000-0000-7000-8000-000000000002','BD6666666666','110001',
    '01920000-0000-7000-8000-000000000a91','assumed',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 19000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

-- ===========================================================================
-- §K · Tracking, and the precision nobody has
-- ===========================================================================
SELECT pg_temp.accepts('K01 a carrier feed event is recorded', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01920000-0000-7000-8000-000000000aa1','2026-08-20 18:00:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2026-08-20 17:40:00+05:30','BD-EVT-11')$q$);

SELECT pg_temp.accepts('K02 the village leg is recorded with cluster precision', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id,
    observation_confidence)
  VALUES ('01920000-0000-7000-8000-000000000aa2','2026-08-18 08:20:00+05:30',
    NULL,'01920000-0000-7000-8000-0000000000b1','platform_batch', NULL,
    'left_cluster','cluster_departure','Kullu','2026-08-18 08:10:00+05:30',
    NULL,'reported')$q$);

SELECT pg_temp.refuses('K03 F-02 · the village leg cannot claim city precision', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at)
  VALUES ('01920000-0000-7000-8000-000000000aa3','2026-08-18 09:20:00+05:30',
    NULL,'01920000-0000-7000-8000-0000000000b1','platform_batch', NULL,
    'in_transit','city','Mandi','2026-08-18 09:10:00+05:30')$q$);

SELECT pg_temp.refuses('K04 F-02 · a courier leg cannot claim a cluster departure', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at)
  VALUES ('01920000-0000-7000-8000-000000000aa4','2026-08-20 19:00:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','cluster_departure','Kullu','2026-08-20 18:40:00+05:30')$q$);

SELECT pg_temp.refuses('K05 a location label with no granularity is refused', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at)
  VALUES ('01920000-0000-7000-8000-000000000aa5','2026-08-20 19:10:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','none','somewhere near Ambala','2026-08-20 18:50:00+05:30')$q$);

SELECT pg_temp.refuses('K06 a granularity with no label is refused', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at)
  VALUES ('01920000-0000-7000-8000-000000000aa6','2026-08-20 19:20:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','facility', NULL,'2026-08-20 19:00:00+05:30')$q$);

SELECT pg_temp.refuses('K07 a platform event cannot carry a carrier status string', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at)
  VALUES ('01920000-0000-7000-8000-000000000aa7','2026-08-18 10:00:00+05:30',
    NULL,'01920000-0000-7000-8000-0000000000b1','platform_batch','IN TRANSIT',
    'left_cluster','cluster_departure','Kullu','2026-08-18 09:50:00+05:30')$q$);

SELECT pg_temp.refuses('K08 a carrier feed event with no carrier string is refused', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at)
  VALUES ('01920000-0000-7000-8000-000000000aa8','2026-08-20 19:30:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed', NULL,
    'in_transit','city','Ambala','2026-08-20 19:10:00+05:30')$q$);

SELECT pg_temp.refuses('K09 an event on both legs at once is refused', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at)
  VALUES ('01920000-0000-7000-8000-000000000aa9','2026-08-20 19:40:00+05:30',
    '01920000-0000-7000-8000-000000000a34',
    '01920000-0000-7000-8000-0000000000b1','carrier_feed','IN TRANSIT',
    'in_transit','city','Ambala','2026-08-20 19:20:00+05:30')$q$);

SELECT pg_temp.refuses('K10 an event on neither leg is refused', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at)
  VALUES ('01920000-0000-7000-8000-000000000aaa','2026-08-20 19:50:00+05:30',
    NULL, NULL,'ops_manual', NULL,'in_transit','city','Ambala',
    '2026-08-20 19:30:00+05:30')$q$);

SELECT pg_temp.refuses('K11 a status outside the normalised vocabulary is refused', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at)
  VALUES ('01920000-0000-7000-8000-000000000aab','2026-08-20 20:00:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','SOMETHING',
    'probably_moving','city','Ambala','2026-08-20 19:40:00+05:30')$q$);

SELECT pg_temp.refuses('K12 a duplicate carrier callback appends nothing', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01920000-0000-7000-8000-000000000aac','2026-08-20 18:00:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2026-08-20 17:40:00+05:30','BD-EVT-11')$q$);

SELECT pg_temp.refuses('K13 a tracking event cannot be updated', $q$
  UPDATE app.tracking_event SET normalised_status='delivered'
   WHERE tracking_event_id='01920000-0000-7000-8000-000000000aa1'$q$);

SELECT pg_temp.refuses('K14 a tracking event cannot be deleted', $q$
  DELETE FROM app.tracking_event
   WHERE tracking_event_id='01920000-0000-7000-8000-000000000aa1'$q$);

SELECT pg_temp.refuses('K15 a tracking event cannot be updated through its partition', $q$
  UPDATE app.tracking_event_2026_08 SET normalised_status='delivered'
   WHERE tracking_event_id='01920000-0000-7000-8000-000000000aa1'$q$);

SELECT pg_temp.refuses('K16 a tracking event cannot be deleted through its partition', $q$
  DELETE FROM app.tracking_event_2026_08
   WHERE tracking_event_id='01920000-0000-7000-8000-000000000aa1'$q$);

SELECT pg_temp.refuses('K17 an unmapped carrier status has no normalisation to take', $q$
  DO $$ DECLARE n text; BEGIN
    SELECT normalised_status INTO STRICT n FROM app.tracking_status_map
     WHERE courier_id='01920000-0000-7000-8000-000000000001'
       AND carrier_status_raw='SHIPMENT HELD AT ORIGIN HUB';
  END $$$q$);

SELECT pg_temp.refuses('K18 the status map cannot claim delivered is non-terminal', $q$
  INSERT INTO app.tracking_status_map (tracking_status_map_id, courier_id,
    carrier_status_raw, normalised_status, implied_granularity, is_terminal)
  VALUES ('01920000-0000-7000-8000-000000000a43',
    '01920000-0000-7000-8000-000000000001','DLVD','delivered','city', false)$q$);

-- ===========================================================================
-- §L · Field-observed dispatch and the ±72h skew window (DM-00 §07)
-- ===========================================================================
SELECT pg_temp.accepts('L01 a batch is prepared for the dispatch tests', $q$
  DO $$ BEGIN
    INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
      state, transport_mode, carrier_note)
    VALUES ('01920000-0000-7000-8000-0000000000c9',
      'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V20','01920000-0000-7000-8000-0000000000a1',
      '01920000-0000-7000-8000-0000000000d3','open','shared_tempo','Tempo.');
    INSERT INTO app.manifest_line (manifest_line_id, batch_id, piece_id,
      piece_ref, line_kind, artisan_id, order_id, declared_weight_g, receipt_ref)
    VALUES ('01920000-0000-7000-8000-0000000000fa',
      '01920000-0000-7000-8000-0000000000c9',
      '01920000-0000-7000-8000-000000000a6a',
      'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V0B','new_stock',
      '01920000-0000-7000-8000-0000000000a9', NULL, 400,'RCPT-KLU-2026-0901-1');
    UPDATE app.batch SET state='sealed', sealed_at=clock_timestamp()
     WHERE batch_id='01920000-0000-7000-8000-0000000000c9';
  END $$$q$);

SELECT pg_temp.refuses('L02 a device claim without a clock offset is refused', $q$
  UPDATE app.batch SET state='dispatched', dispatched_at=clock_timestamp(),
    dispatch_client_occurred_at=clock_timestamp(),
    observation_confidence='reported'
   WHERE batch_id='01920000-0000-7000-8000-0000000000c9'$q$);

SELECT pg_temp.refuses('L03 a device claim recorded as confirmed is refused', $q$
  UPDATE app.batch SET state='dispatched', dispatched_at=clock_timestamp(),
    dispatch_client_occurred_at=clock_timestamp(),
    dispatch_clock_offset_ms=400, observation_confidence='confirmed'
   WHERE batch_id='01920000-0000-7000-8000-0000000000c9'$q$);

SELECT pg_temp.refuses('L04 TIME.SKEW_EXCEEDED · a device eight days out is refused', $q$
  UPDATE app.batch SET state='dispatched', dispatched_at=clock_timestamp(),
    dispatch_client_occurred_at=clock_timestamp() - interval '8 days',
    dispatch_clock_offset_ms=691200000, observation_confidence='reported'
   WHERE batch_id='01920000-0000-7000-8000-0000000000c9'$q$);

SELECT pg_temp.accepts('L05 a device forty minutes out is inside the window', $q$
  UPDATE app.batch SET state='dispatched', dispatched_at=clock_timestamp(),
    dispatch_client_occurred_at=clock_timestamp() - interval '40 minutes',
    dispatch_clock_offset_ms=2400000, observation_confidence='reported'
   WHERE batch_id='01920000-0000-7000-8000-0000000000c9'$q$);

-- ===========================================================================
-- §M · The grant matrix, and that the app role can still do its job
-- ===========================================================================
SET SESSION AUTHORIZATION kalakar_logistics_app;

SELECT pg_temp.refuses('M01 the app role cannot update an append-only sync row', $q$
  UPDATE app.serviceability_sync SET pincodes_seen = 1
   WHERE serviceability_sync_id='01920000-0000-7000-8000-000000000a91'$q$);

SELECT pg_temp.refuses('M02 the app role cannot delete a tracking event', $q$
  DELETE FROM app.tracking_event$q$);

SELECT pg_temp.refuses('M03 the app role cannot widen the status vocabulary', $q$
  INSERT INTO app.tracking_status_map (tracking_status_map_id, courier_id,
    carrier_status_raw, normalised_status, implied_granularity, is_terminal)
  VALUES ('01920000-0000-7000-8000-000000000a44',
    '01920000-0000-7000-8000-000000000001','HELD','in_transit','city', false)$q$);

SELECT pg_temp.refuses('M04 the app role cannot add a courier', $q$
  INSERT INTO app.courier (courier_id, courier_code, display_name,
    is_active, supports_ground)
  VALUES ('01920000-0000-7000-8000-000000000003','XPRESS','X', true, true)$q$);

SELECT pg_temp.refuses('M05 the app role cannot write a rate card', $q$
  INSERT INTO app.rate_card_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by)
  VALUES ('01920000-0000-7000-8000-000000000a8b','logistics.rate_card.x',
    1,'2027-01-01 00:00:00+05:30','{}'::jsonb,'draft','user_x')$q$);

SELECT pg_temp.refuses('M06 the app role cannot truncate the tracking table', $q$
  TRUNCATE app.tracking_event$q$);

SELECT pg_temp.accepts('M07 the app role reads the rate card it must pin', $q$
  DO $$ DECLARE b jsonb; BEGIN
    SELECT body INTO STRICT b FROM app.rate_card_version
     WHERE rule_set='logistics.rate_card.bluedart' AND status='active'
       AND effective_from <= '2026-09-15 00:00:00+05:30'
       AND (effective_to IS NULL OR effective_to > '2026-09-15 00:00:00+05:30');
  END $$$q$);

SELECT pg_temp.accepts('M08 the app role opens a batch and adds a line', $q$
  DO $$ BEGIN
    INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
      state, transport_mode, carrier_note)
    VALUES ('01920000-0000-7000-8000-0000000000ca',
      'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V21','01920000-0000-7000-8000-0000000000a2',
      '01920000-0000-7000-8000-000000000adb','open','bus_parcel','Chamba bus.');
  END $$$q$);

SELECT pg_temp.accepts('M09 the app role appends a tracking event', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01920000-0000-7000-8000-000000000aad','2026-08-21 09:00:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','DELIVERED',
    'delivered','city','Manali','2026-08-21 08:40:00+05:30','BD-EVT-12')$q$);

SELECT pg_temp.accepts('M10 the app role appends a serviceability sync', $q$
  INSERT INTO app.serviceability_sync (serviceability_sync_id, source_system,
    pincodes_seen, pincodes_changed, pincodes_withdrawn, couriers_covered,
    started_at, completed_at)
  VALUES ('01920000-0000-7000-8000-000000000a94','aggregator_v2',
    19301, 12, 1, 2,'2026-08-14 01:00:00+05:30','2026-08-14 01:06:02+05:30')$q$);

SELECT pg_temp.accepts('M11 the app role sweeps and marks the outbox', $q$
  DO $$ BEGIN
    INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
      topic, envelope)
    VALUES ('01920000-0000-7000-8000-000000000ab1','batch',
      'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0W','BatchSealed',
      'kalakar.supply.batch.v1','{"schema_version":1}'::jsonb);
    UPDATE app.outbox SET status='sent', sent_at=clock_timestamp()
     WHERE event_id='01920000-0000-7000-8000-000000000ab1';
    DELETE FROM app.outbox WHERE status='sent'
       AND created_at < clock_timestamp() - interval '7 days';
  END $$$q$);

SELECT pg_temp.accepts('M12 the app role dedups a consumed event', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('logistics.piece_projection',
      '01a15792-c940-7000-8000-000000000ac1','kalakar.supply.piece.v1')
    ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('logistics.piece_projection',
      '01a15792-c940-7000-8000-000000000ac1','kalakar.supply.piece.v1')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'duplicate was not suppressed'; END IF;
  END $$$q$);

SELECT pg_temp.refuses('M13 the app role cannot update a dedup row', $q$
  UPDATE app.processed_event SET topic='x'$q$);

RESET SESSION AUTHORIZATION;

-- ===========================================================================
-- §N · Gates 1-3 from DM-00 §11, as assertions
-- ===========================================================================
SELECT pg_temp.accepts('N01 Gate 1 · no login role holds a mutating privilege', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n
      FROM information_schema.role_table_grants g
      LEFT JOIN pg_roles r ON r.rolname = g.grantee
     WHERE g.table_schema='app'
       AND g.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
       AND g.table_name IN ('serviceability_sync','tracking_event',
         'tracking_event_2026_07','tracking_event_2026_08',
         'tracking_event_2026_09','tracking_event_2026_10')
       AND (g.grantee='PUBLIC' OR r.rolcanlogin);
    IF n > 0 THEN RAISE EXCEPTION 'Gate 1: % grants', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N02 Gate 2 · no append-only table is owned by a login role', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n
      FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
      JOIN pg_namespace ns ON ns.oid=c.relnamespace
     WHERE ns.nspname='app'
       AND c.relname IN ('serviceability_sync','tracking_event',
         'tracking_event_2026_07','tracking_event_2026_08',
         'tracking_event_2026_09','tracking_event_2026_10')
       AND r.rolcanlogin;
    IF n > 0 THEN RAISE EXCEPTION 'Gate 2: % tables', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N03 Gate 3 · parent and every partition carry an ALWAYS guard', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM (
      SELECT c.oid FROM pg_class c
       WHERE c.oid='app.tracking_event'::regclass
          OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i
                        WHERE i.inhparent='app.tracking_event'::regclass)
    ) f
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid=f.oid AND NOT t.tgisinternal AND t.tgenabled='A');
    IF n > 0 THEN RAISE EXCEPTION 'Gate 3: % relations unguarded', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N04 the transition guard is ENABLE ALWAYS', $q$
  DO $$ DECLARE e char; BEGIN
    SELECT tgenabled INTO STRICT e FROM pg_trigger
     WHERE tgrelid='app.batch'::regclass AND tgname='batch_transition_t';
    IF e <> 'A' THEN RAISE EXCEPTION 'guard is % not A', e; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N05 the manifest freeze is ENABLE ALWAYS', $q$
  DO $$ DECLARE e char; BEGIN
    SELECT tgenabled INTO STRICT e FROM pg_trigger
     WHERE tgrelid='app.manifest_line'::regclass AND tgname='manifest_line_freeze_t';
    IF e <> 'A' THEN RAISE EXCEPTION 'freeze is % not A', e; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N06 there is no latitude or longitude column in this service', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM information_schema.columns
     WHERE table_schema='app'
       AND (column_name ILIKE '%latitude%' OR column_name ILIKE '%longitude%'
            OR column_name ILIKE 'lat' OR column_name ILIKE 'lng'
            OR column_name ILIKE 'geo%');
    IF n > 0 THEN RAISE EXCEPTION '% coordinate columns exist', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N07 D-05 · no quantity column exists on a manifest line', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM information_schema.columns
     WHERE table_schema='app' AND table_name='manifest_line'
       AND (column_name ILIKE '%quantity%' OR column_name ILIKE 'qty%');
    IF n > 0 THEN RAISE EXCEPTION '% quantity columns exist', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N08 no column in this service is floating point', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM information_schema.columns
     WHERE table_schema='app'
       AND data_type IN ('real','double precision');
    IF n > 0 THEN RAISE EXCEPTION '% float columns', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N09 no column in this service is varchar(n)', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM information_schema.columns
     WHERE table_schema='app' AND data_type='character varying';
    IF n > 0 THEN RAISE EXCEPTION '% varchar columns', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N10 no timestamp-without-zone column exists', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM information_schema.columns
     WHERE table_schema='app'
       AND data_type='timestamp without time zone';
    IF n > 0 THEN RAISE EXCEPTION '% naive timestamps', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N11 no constraint in this service carries a generated name', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM pg_constraint c
      JOIN pg_class t ON t.oid=c.conrelid
      JOIN pg_namespace ns ON ns.oid=t.relnamespace
     WHERE ns.nspname='app' AND c.contype IN ('c','u','p','f','x')
       AND (c.conname ~ '_check$' OR c.conname ~ '_key$'
            OR c.conname ~ '_pkey$' OR c.conname ~ '_fkey$');
    IF n > 0 THEN RAISE EXCEPTION '% generated constraint names', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N12 no index in this service carries a generated name', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM pg_class i
      JOIN pg_namespace ns ON ns.oid=i.relnamespace
     WHERE ns.nspname='app' AND i.relkind IN ('i','I')
       AND (i.relname ~ '_idx$' OR i.relname ~ '_pkey$' OR i.relname ~ '_key$');
    IF n > 0 THEN RAISE EXCEPTION '% generated index names', n; END IF;
  END $$$q$);

-- ===========================================================================
-- §P · The layering. A BEFORE ROW trigger fires before every CHECK on its
-- table, so a validating trigger can shadow the CHECKs beside it completely.
-- These prove the CHECK layer is observable in the one state in which its
-- intent can be seen — the trigger disabled — which is a real DDL statement a
-- migration can contain.
-- ===========================================================================
ALTER TABLE app.batch DISABLE TRIGGER batch_transition_t;

SELECT pg_temp.refuses('P01 with the transition guard off, the discrepancy CHECK still fires', $q$
  DO $$ BEGIN
    INSERT INTO app.discrepancy (discrepancy_id, batch_id, manifest_line_id,
      kind, unexpected_piece_ref, raised_reason, owner_principal, sla_due_at,
      status)
    VALUES ('01920000-0000-7000-8000-000000000a05',
      '01920000-0000-7000-8000-0000000000c9', NULL,'unexpected',
      'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V0C',
      'DISC.NOT_ON_MANIFEST','user_01JQ0000000000000000000003',
      '2026-09-05 18:00:00+05:30','open');
    UPDATE app.batch SET state='reconciled', arrived_at=clock_timestamp(),
      reconciled_at=clock_timestamp()
     WHERE batch_id='01920000-0000-7000-8000-0000000000c9';
  END $$$q$);

ALTER TABLE app.batch ENABLE ALWAYS TRIGGER batch_transition_t;

SELECT pg_temp.accepts('P02 the transition guard is ENABLE ALWAYS again', $q$
  DO $$ DECLARE e char; BEGIN
    SELECT tgenabled INTO STRICT e FROM pg_trigger
     WHERE tgrelid='app.batch'::regclass AND tgname='batch_transition_t';
    IF e <> 'A' THEN RAISE EXCEPTION 'guard is % not A', e; END IF;
  END $$$q$);

ALTER TABLE app.manifest_line DISABLE TRIGGER manifest_line_freeze_t;

SELECT pg_temp.refuses('P03 with the freeze off, the outcome vocabulary CHECK still fires', $q$
  UPDATE app.manifest_line
     SET arrival_outcome='probably_fine', arrived_at=clock_timestamp(),
         arrival_note='x'
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000fa'$q$);

SELECT pg_temp.refuses('P04 with the freeze off, the arrival-pair CHECK still fires', $q$
  UPDATE app.manifest_line SET arrival_outcome='matched'
   WHERE manifest_line_id='01920000-0000-7000-8000-0000000000fa'$q$);

ALTER TABLE app.manifest_line ENABLE ALWAYS TRIGGER manifest_line_freeze_t;

SELECT pg_temp.accepts('P05 the manifest freeze is ENABLE ALWAYS again', $q$
  DO $$ DECLARE e char; BEGIN
    SELECT tgenabled INTO STRICT e FROM pg_trigger
     WHERE tgrelid='app.manifest_line'::regclass
       AND tgname='manifest_line_freeze_t';
    IF e <> 'A' THEN RAISE EXCEPTION 'freeze is % not A', e; END IF;
  END $$$q$);

SELECT pg_temp.refuses('P06 a counter update matching zero rows raises rather than passing', $q$
  DO $$ BEGIN
    ALTER TABLE app.manifest_line DISABLE TRIGGER manifest_line_freeze_t;
    UPDATE app.manifest_line SET batch_id='01920000-0000-7000-8000-0000000000ff'
     WHERE manifest_line_id='01920000-0000-7000-8000-0000000000fa';
  END $$$q$);

ALTER TABLE app.manifest_line ENABLE ALWAYS TRIGGER manifest_line_freeze_t;

-- ===========================================================================
-- §R · Revision 1.1. Each erratum has an assertion that fails on the 1.0
-- files and passes on these; a refusal names the rule that must refuse.
-- ===========================================================================
SELECT pg_temp.accepts('R01 a redelivery with no processed_at is suppressed', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('logistics.piece_ready','01a15792-c940-7000-8000-0000000ee101',
      'kalakar.supply.piece.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('logistics.piece_ready','01a15792-c940-7000-8000-0000000ee101',
      'kalakar.supply.piece.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$$q$);

SELECT pg_temp.accepts('R02 a redelivery stamped later still conflicts', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic,
      processed_at)
    VALUES ('logistics.piece_ready','01a15792-c940-7000-8000-0000000ee102',
      'kalakar.supply.piece.v1','2026-10-20 10:00:00+05:30')
    ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic,
      processed_at)
    VALUES ('logistics.piece_ready','01a15792-c940-7000-8000-0000000ee102',
      'kalakar.supply.piece.v1','2026-10-20 10:00:07+05:30')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$$q$);

SELECT pg_temp.refuses_by('R03 an event id that is not UUIDv7 is refused',
  'processed_event_uuidv7', $q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
  VALUES ('logistics.piece_ready','01a15792-c940-4000-8000-0000000ee103',
    'kalakar.supply.piece.v1')$q$);

SELECT pg_temp.refuses_by('R04 the outbox refuses another service''s topic',
  'outbox_topic', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd01','piece',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01','PieceStateChanged',
    'kalakar.supply.piece.v1','{}'::jsonb)$q$);

SELECT pg_temp.accepts('R05 the outbox admits this service''s AuditRecorded', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd02','audit_record',
    'audit_01JQ8Z9K2M3N4P5Q6R7S8T9V01','AuditRecorded',
    'kalakar.platform.audit.v1','{}'::jsonb)$q$);

SELECT pg_temp.refuses_by('R06 a batch event on the audit topic is refused',
  'outbox_topic', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd03','batch',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0W','BatchSealed',
    'kalakar.platform.audit.v1','{}'::jsonb)$q$);

SELECT pg_temp.refuses_by('R07 a batch event keyed by anything but its batch is refused',
  'outbox_event_keyed', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd04','batch',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01','BatchSealed',
    'kalakar.supply.batch.v1','{}'::jsonb)$q$);

SELECT pg_temp.accepts('R08 ConsignmentStatusChanged keyed by its shipment', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd05','shipment',
    'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V01','ConsignmentStatusChanged',
    'kalakar.supply.batch.v1','{}'::jsonb)$q$);

SELECT pg_temp.accepts('R09 ConsignmentStatusChanged keyed by its corporate order', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd06','corporate_order',
    'corpord_01JQ8Z9K2M3N4P5Q6R7S8T9V01','ConsignmentStatusChanged',
    'kalakar.supply.batch.v1','{}'::jsonb)$q$);

SELECT pg_temp.refuses_by('R10 an event the topic does not carry is refused',
  'outbox_event_keyed', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd07','batch',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0W','BatchLost',
    'kalakar.supply.batch.v1','{}'::jsonb)$q$);

SELECT pg_temp.accepts('R11 a corporate delivery owns a courier consignment', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    corporate_delivery_id, corporate_order_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000c01', NULL, NULL, '01920000-0000-7000-8000-000000000d01', 'corpord_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-000000000001','CORP0000001','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 21000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses_by('R12 one corporate delivery, one consignment',
  'consignment_corporate_delivery_uq', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    corporate_delivery_id, corporate_order_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000c02', NULL, NULL, '01920000-0000-7000-8000-000000000d01', 'corpord_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-000000000001','CORP0000002','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 21000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses_by('R13 a consignment with no owner is refused',
  'consignment_one_owner', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    corporate_delivery_id, corporate_order_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000c03', NULL, NULL, NULL, NULL,
    '01920000-0000-7000-8000-000000000001','CORP0000003','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 21000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses_by('R14 a consignment with two owners is refused',
  'consignment_one_owner', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    corporate_delivery_id, corporate_order_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000c04', '01920000-0000-7000-8000-000000000a79', 'shipment_01JQ8Z9K2M3N4P5Q6R7S8T9V79', '01920000-0000-7000-8000-000000000d04', 'corpord_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-000000000001','CORP0000004','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 21000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses_by('R15 a corporate owner named by anything but corpord_',
  'consignment_corporate_ref_shape', $q$
  INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
    corporate_delivery_id, corporate_order_ref,
    courier_id, awb, destination_pincode, serviceability_checked_sync_id,
    serviceability_check_mode, rate_card_version_id, length_mm, width_mm,
    height_mm, actual_weight_g, volumetric_divisor, volumetric_weight_g,
    chargeable_weight_g, quoted_freight_minor, status, label_generated_at)
  VALUES ('01920000-0000-7000-8000-000000000c05', NULL, NULL, '01920000-0000-7000-8000-000000000d05', 'corp_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-000000000001','CORP0000005','110001',
    '01920000-0000-7000-8000-000000000a91','local_master',
    '01920000-0000-7000-8000-000000000a81', 300, 200, 150, 1240, 5000,
    1800, 1800, 21000,'label_generated','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.accepts('R16 Gate 4 · no generated name, numbered clones included', $q$
  DO $$ DECLARE bad text; BEGIN
    SELECT string_agg(n, ', ') INTO bad FROM (
      SELECT c.conname AS n FROM pg_constraint c
        JOIN pg_class t ON t.oid=c.conrelid
        JOIN pg_namespace ns ON ns.oid=t.relnamespace
       WHERE ns.nspname='app' AND c.contype IN ('c','u','p','f','x')
         AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
      UNION ALL
      SELECT i.relname FROM pg_class i
        JOIN pg_namespace ns ON ns.oid=i.relnamespace
       WHERE ns.nspname='app' AND i.relkind IN ('i','I')
         AND i.relname ~ '(_idx|_key|_pkey)[0-9]*$') g;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'generated: %', bad; END IF;
  END $$$q$);

SELECT pg_temp.accepts('R17 seventeen monthly dedup partitions, each granted', $q$
  DO $$ DECLARE n integer; g integer; BEGIN
    SELECT count(*) INTO n FROM pg_inherits
     WHERE inhparent='app.processed_event'::regclass;
    SELECT count(*) INTO g FROM pg_inherits i JOIN pg_class c ON c.oid=i.inhrelid
     WHERE i.inhparent='app.processed_event'::regclass
       AND has_table_privilege('kalakar_logistics_app', c.oid, 'INSERT');
    IF n <> 17 OR g <> 17 THEN RAISE EXCEPTION '% partitions, % granted', n, g;
    END IF;
  END $$$q$);

SET SESSION AUTHORIZATION kalakar_logistics_app;
SELECT pg_temp.accepts('R18 the app role dedups a redelivered PieceReadyReported', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('logistics.piece_ready','01a15792-c940-7000-8000-0000000ee201',
      'kalakar.supply.piece.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('logistics.piece_ready','01a15792-c940-7000-8000-0000000ee201',
      'kalakar.supply.piece.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$$q$);
RESET SESSION AUTHORIZATION;


-- ===========================================================================
-- §S · Revision 1.2 — the log's months, and a callback deduplicated by a
-- table that can see a redelivery
-- ===========================================================================
SELECT pg_temp.accepts('S01 a courier scan arriving today is recorded', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01a1f211-9140-7000-8000-0000000005a1','2026-11-19 10:00:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2026-11-19 09:55:00+05:30','BD-EVT-S1')$q$);
SELECT pg_temp.refuses_by('S02 the same callback redelivered three seconds later is refused',
  'tracking_event_once_pk', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01a1f211-9140-7000-8000-0000000005a2','2026-11-19 10:00:03+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2026-11-19 09:55:00+05:30','BD-EVT-S1')$q$);
SELECT pg_temp.refuses_by('S03 and redelivered next month, across a partition boundary',
  'tracking_event_once_pk', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01a1f211-9140-7000-8000-0000000005a3','2026-12-02 10:00:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2026-11-19 09:55:00+05:30','BD-EVT-S1')$q$);
SELECT pg_temp.refuses_by('S16 K01''s August callback redelivered three seconds later is refused',
  'tracking_event_once_pk', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01920000-0000-7000-8000-0000000005b6','2026-08-20 18:00:03+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2026-08-20 17:40:00+05:30','BD-EVT-11')$q$);
SELECT pg_temp.accepts('S04 December 2027, the factory''s last month, records a scan', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01a1f211-9140-7000-8000-0000000005a4','2027-12-31 23:59:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2027-12-31 23:50:00+05:30','BD-EVT-S4')$q$);
SELECT pg_temp.accepts('S05 one carrier event is recorded once, in the dedup table too', $q$
  DO $$ BEGIN
    IF (SELECT count(*) FROM app.tracking_event WHERE source_event_id = 'BD-EVT-S1') <> 1
    OR (SELECT count(*) FROM app.tracking_event_once WHERE source_event_id = 'BD-EVT-S1') <> 1
    THEN RAISE EXCEPTION 'not exactly once'; END IF;
  END $$$q$);
SELECT pg_temp.refuses_by('S06 January 2028 does not exist until the scheduled job makes it',
  'no partition of relation "tracking_event" found for row', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01a1f211-9140-7000-8000-0000000005a6','2028-01-05 10:00:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2028-01-05 09:50:00+05:30','BD-EVT-S6')$q$);
SELECT pg_temp.refuses_by('S07 the job is given a month, never a day', 'KLK.PARTITION_NOT_A_MONTH',
  $q$ SELECT app.add_tracking_event_month('2028-01-15') $q$);
SET SESSION AUTHORIZATION kalakar_logistics_app;
SELECT pg_temp.refuses_by('S08 the application cannot add a month',
  'permission denied for function add_tracking_event_month',
  $q$ SELECT app.add_tracking_event_month('2028-01-01') $q$);
SELECT pg_temp.refuses_by('S09 the dedup table is append-only to the application',
  'permission denied for table tracking_event_once',
  $q$ DELETE FROM app.tracking_event_once $q$);
RESET SESSION AUTHORIZATION;
SELECT pg_temp.accepts('S10 the job, run as the superuser, adds January 2028',
  $q$ SELECT app.add_tracking_event_month('2028-01-01') $q$);
SET SESSION AUTHORIZATION kalakar_logistics_app;
SELECT pg_temp.accepts('S11 the application records a scan in the job''s month', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01a1f211-9140-7000-8000-0000000005a6','2028-01-05 10:00:00+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2028-01-05 09:50:00+05:30','BD-EVT-S6')$q$);
SELECT pg_temp.refuses_by('S12 and its redelivery is refused there too: the trigger came with the month',
  'tracking_event_once_pk', $q$
  INSERT INTO app.tracking_event (tracking_event_id, recorded_at,
    consignment_id, batch_id, source, carrier_status_raw, normalised_status,
    location_granularity, location_label, occurred_at, source_event_id)
  VALUES ('01a1f211-9140-7000-8000-0000000005a7','2028-01-05 10:00:09+05:30',
    '01920000-0000-7000-8000-000000000a34', NULL,'carrier_feed','IN TRANSIT',
    'in_transit','city','Chandigarh','2028-01-05 09:50:00+05:30','BD-EVT-S6')$q$);
RESET SESSION AUTHORIZATION;
SELECT pg_temp.refuses_by('S13 its owner cannot delete from it: the guard came with the month',
  'KLK.APPEND_ONLY_VIOLATION',
  $q$ SET LOCAL ROLE kalakar_logistics_owner; DELETE FROM app.tracking_event_2028_01 $q$);
SELECT pg_temp.accepts('S14 nineteen contiguous months, each owned, guarded, granted and deduplicating', $q$
  DO $$ DECLARE n integer; gaps integer; bad integer; BEGIN
    WITH b AS (
      SELECT c.oid, (regexp_match(pg_get_expr(c.relpartbound, c.oid),
               'FROM \(''([^'']+)''\) TO \(''([^'']+)''\)')) r
        FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
       WHERE i.inhparent = 'app.tracking_event'::regclass),
    o AS (SELECT oid, r[1]::timestamptz lo, r[2]::timestamptz hi,
                 lead(r[1]::timestamptz) OVER (ORDER BY r[1]::timestamptz) nxt FROM b)
    SELECT count(*), count(*) FILTER (WHERE nxt IS NOT NULL AND nxt <> hi),
      count(*) FILTER (WHERE (SELECT relowner::regrole::text FROM pg_class WHERE pg_class.oid = o.oid)
                              <> 'kalakar_logistics_owner'
        OR NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = o.oid
                        AND t.tgname LIKE '%\_ao' AND t.tgenabled = 'A')
        OR NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = o.oid
                        AND t.tgname = 'tracking_event_once_t' AND t.tgenabled = 'A')
        OR NOT has_table_privilege('kalakar_logistics_app', o.oid, 'INSERT')
        OR has_table_privilege('kalakar_logistics_app', o.oid, 'DELETE'))
      INTO n, gaps, bad FROM o;
    IF n <> 19 OR gaps <> 0 OR bad <> 0 THEN
      RAISE EXCEPTION '% months, % gaps, % wrongly kept', n, gaps, bad; END IF;
  END $$$q$);
SELECT pg_temp.accepts('S15 Gate 4 over the whole schema: no name PostgreSQL chose', $q$
  DO $$ DECLARE bad text; BEGIN
    SELECT string_agg(nm, ', ') INTO bad FROM (
      SELECT conname nm FROM pg_constraint WHERE connamespace = 'app'::regnamespace
      UNION SELECT relname FROM pg_class WHERE relkind IN ('i','I')
         AND relnamespace = 'app'::regnamespace) x
     WHERE nm ~ '(_check|_key|_pkey|_fkey|_idx)[0-9]*$';
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'generated: %', bad; END IF;
  END $$$q$);
-- ===========================================================================
-- Report
-- ===========================================================================
\echo ''
SELECT n, name, CASE WHEN pass THEN 'PASS' ELSE 'FAIL' END AS r
  FROM result WHERE NOT pass ORDER BY n;

SELECT count(*) FILTER (WHERE pass) AS passed,
       count(*) FILTER (WHERE NOT pass) AS failed,
       count(*) AS total
  FROM result;

-- The refusal audit (DM-00 §4 step 4): every refusal, with the constraint that
-- actually fired. A test can pass for the wrong reason.
\echo ''
\echo 'REFUSAL AUDIT'
SELECT n, name, constraint_hit FROM result
 WHERE expect='refusal' AND pass ORDER BY n;
