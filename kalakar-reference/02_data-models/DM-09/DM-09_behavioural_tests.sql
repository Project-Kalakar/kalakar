-- ===========================================================================
-- KALAKAR · DM-09 Hub Operations & Stock · behavioural assertions
-- Every assertion proves a constraint REFUSES something it should refuse, or
-- proves the application role can still do its job. Run after DM-09_schema.sql
-- against a freshly created kalakar_hub. Zero failures expected.
-- Revision 1.1: the harness grant (the M-series was unrecorded in 1.0), four
-- fixture corrections the amendment record names (D10, D11, M11, M14), and
-- §R, the assertions for the 1.1 errata.
-- Revision 1.2: two departures, each named in the amendment record — every
-- stock_movement fixture ID re-minted as the UUIDv7 of its own row's instant
-- (the last twelve digits kept, so each fixture is still recognisable), and
-- N07's partition list as a pattern — and §S, the assertions for the 1.2
-- errata, before the report.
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
BEGIN
  BEGIN
    EXECUTE p_sql;
    INSERT INTO result (name, expect, got, pass, constraint_hit)
    VALUES (p_name, 'refusal', 'accepted', false, NULL);
  EXCEPTION WHEN OTHERS THEN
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
-- Fixtures. Explicit column lists everywhere (DM-00 §18 trap 5).
-- ---------------------------------------------------------------------------
INSERT INTO app.hub (hub_id, hub_code, display_name, city, pincode, is_active)
VALUES ('01920000-0000-7000-8000-00000000a001','DEL_MAIN','Delhi Hub',
        'New Delhi','110020', true);

INSERT INTO app.bin (bin_id, hub_id, bin_code, zone, bin_kind, capacity)
VALUES ('01920000-0000-7000-8000-00000000b001',
        '01920000-0000-7000-8000-00000000a001','IN-01-01','intake','shelf', 40),
       ('01920000-0000-7000-8000-00000000b002',
        '01920000-0000-7000-8000-00000000a001','QC-01-01','qc','shelf', 20),
       ('01920000-0000-7000-8000-00000000b003',
        '01920000-0000-7000-8000-00000000a001','QR-01-01','quarantine','cage', 15),
       ('01920000-0000-7000-8000-00000000b004',
        '01920000-0000-7000-8000-00000000a001','SP-01-01','supply','pallet', 500);

INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
        effective_from, effective_to, body, status, created_by, approved_by)
VALUES ('01920000-0000-7000-8000-00000000c001','qc.checklist.kangra_miniature',
        1,'2026-01-01 00:00:00+05:30','2026-08-01 00:00:00+05:30',
        '{"items":["pigment_bleed","brushwork","mount_square"]}'::jsonb,
        'superseded','user_01JQ0000000000000000000001',
        'user_01JQ0000000000000000000002'),
       ('01920000-0000-7000-8000-00000000c002','qc.checklist.kangra_miniature',
        2,'2026-08-01 00:00:00+05:30', NULL,
        '{"items":["pigment_bleed","brushwork","mount_square","varnish"]}'::jsonb,
        'active','user_01JQ0000000000000000000001',
        'user_01JQ0000000000000000000002'),
       ('01920000-0000-7000-8000-00000000c003','packing.spec',
        1,'2026-01-01 00:00:00+05:30', NULL,
        '{"very_fragile":{"layers":3,"corner_blocks":true}}'::jsonb,
        'active','user_01JQ0000000000000000000001',
        'user_01JQ0000000000000000000002');

INSERT INTO app.qc_finding_code (qc_finding_code_id, code, craft_id, severity,
        display_label, is_active)
VALUES ('01920000-0000-7000-8000-00000000d001','QC.PIGMENT_BLEED',
        '01920000-0000-7000-8000-00000000e001','minor',
        'Pigment has bled at an edge', true),
       ('01920000-0000-7000-8000-00000000d002','QC.STRUCTURAL_CRACK', NULL,
        'major','Structural crack in the body', true),
       ('01920000-0000-7000-8000-00000000d003','QC.MOUNT_NOT_SQUARE',
        '01920000-0000-7000-8000-00000000e001','minor',
        'Mount is out of square', true);

INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
        batch_id, batch_ref, manifest_line_id, arrival_kind, bin_id,
        condition_on_arrival, tag_applied, received_by, received_at)
VALUES ('01920000-0000-7000-8000-00000000f001',
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-000000001001',
        'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
        '01920000-0000-7000-8000-000000002001',
        'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0W',
        '01920000-0000-7000-8000-000000003001','cluster_batch',
        '01920000-0000-7000-8000-00000000b001','sound', true,
        'user_01JQ0000000000000000000003','2026-08-19 11:40:00+05:30'),
       ('01920000-0000-7000-8000-00000000f002',
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-000000001002',
        'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V02',
        '01920000-0000-7000-8000-000000002001',
        'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0W',
        '01920000-0000-7000-8000-000000003002','cluster_batch',
        '01920000-0000-7000-8000-00000000b001','sound', true,
        'user_01JQ0000000000000000000003','2026-08-19 11:44:00+05:30'),
       ('01920000-0000-7000-8000-00000000f003',
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-000000001003',
        'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V03', NULL, NULL, NULL,'direct_drop',
        '01920000-0000-7000-8000-00000000b001','sound', true,
        'user_01JQ0000000000000000000003','2026-08-19 12:10:00+05:30');

INSERT INTO app.supply_item (supply_item_id, supply_ref, item_kind, display_name,
        uom, hsn_code, gst_rate_bp, is_perishable, shelf_life_days,
        reorder_point, reorder_qty, lead_time_days)
VALUES ('01920000-0000-7000-8000-000000004001',
        'supply_01JQ8Z9K2M3N4P5Q6R7S8T9V01','gourmet','Kangra tea 100g',
        'each','09024010', 500, true, 540, 100, 400, 21),
       ('01920000-0000-7000-8000-000000004002',
        'supply_01JQ8Z9K2M3N4P5Q6R7S8T9V02','packaging','Gift box, medium',
        'each','48191010', 1200, false, NULL, 100, 500, 14);

INSERT INTO app.supply_lot (supply_lot_id, lot_ref, supply_item_id, hub_id,
        bin_id, supplier_lot_code, received_qty, remaining_qty, unit_cost_minor,
        expires_on, status, received_at)
VALUES ('01920000-0000-7000-8000-000000005001',
        'lot_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
        '01920000-0000-7000-8000-000000004001',
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-00000000b004','KT-26-07', 240, 0, 18000,
        '2027-03-31','available','2026-07-14 10:00:00+05:30'),
       ('01920000-0000-7000-8000-000000005002',
        'lot_01JQ8Z9K2M3N4P5Q6R7S8T9V02',
        '01920000-0000-7000-8000-000000004001',
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-00000000b004','KT-26-09', 300, 0, 18500,
        '2027-09-30','available','2026-09-02 10:00:00+05:30'),
       ('01920000-0000-7000-8000-000000005003',
        'lot_01JQ8Z9K2M3N4P5Q6R7S8T9V03',
        '01920000-0000-7000-8000-000000004002',
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-00000000b004','GB-26-04', 410, 0, 4200,
        NULL,'available','2026-04-20 10:00:00+05:30');

INSERT INTO app.supply_lot (supply_lot_id, lot_ref, supply_item_id, hub_id,
        bin_id, supplier_lot_code, received_qty, remaining_qty, unit_cost_minor,
        expires_on, status, received_at)
VALUES ('01920000-0000-7000-8000-000000005009',
        'lot_01JQ8Z9K2M3N4P5Q6R7S8T9V09',
        '01920000-0000-7000-8000-000000004002',
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-00000000b004','GB-26-99', 60, 0, 4200,
        NULL,'available','2026-08-20 08:00:00+05:30');

-- The receipts that put the stock into the lots. The ledger is the only writer
-- of remaining_qty and on_hand_qty, so the fixture posts them like anyone else.
INSERT INTO app.stock_movement (stock_movement_id, occurred_at, supply_item_id,
        supply_lot_id, movement_kind, qty_delta, reason_code, moved_by)
VALUES ('019f5ee8-2520-7000-8000-00000000a901','2026-07-14 10:05:00+05:30',
        '01920000-0000-7000-8000-000000004001',
        '01920000-0000-7000-8000-000000005001','receipt', 240,
        'STOCK.PO_RECEIPT','user_01JQ0000000000000000000006'),
       ('01a06066-1d20-7000-8000-00000000a902','2026-09-02 10:05:00+05:30',
        '01920000-0000-7000-8000-000000004001',
        '01920000-0000-7000-8000-000000005002','receipt', 300,
        'STOCK.PO_RECEIPT','user_01JQ0000000000000000000006'),
       ('01a01d01-0040-7000-8000-00000000a903','2026-08-20 08:00:00+05:30',
        '01920000-0000-7000-8000-000000004002',
        '01920000-0000-7000-8000-000000005003','receipt', 410,
        'STOCK.PO_RECEIPT','user_01JQ0000000000000000000006');

-- ===========================================================================
-- §A · Hubs, bins and the zones that must not feed packing
-- ===========================================================================
SELECT pg_temp.refuses('A01 a malformed bin code is refused', $q$
  INSERT INTO app.bin (bin_id, hub_id, bin_code, zone, bin_kind, capacity)
  VALUES ('01920000-0000-7000-8000-00000000b010',
    '01920000-0000-7000-8000-00000000a001','shelf 3','intake','shelf', 10)$q$);

SELECT pg_temp.refuses('A02 a zone outside the seven is refused', $q$
  INSERT INTO app.bin (bin_id, hub_id, bin_code, zone, bin_kind, capacity)
  VALUES ('01920000-0000-7000-8000-00000000b011',
    '01920000-0000-7000-8000-00000000a001','XX-01-01','overflow','shelf', 10)$q$);

SELECT pg_temp.refuses('A03 a zero-capacity bin is refused', $q$
  INSERT INTO app.bin (bin_id, hub_id, bin_code, zone, bin_kind, capacity)
  VALUES ('01920000-0000-7000-8000-00000000b012',
    '01920000-0000-7000-8000-00000000a001','XX-01-02','intake','shelf', 0)$q$);

SELECT pg_temp.refuses('A04 two bins cannot share a code in one hub', $q$
  INSERT INTO app.bin (bin_id, hub_id, bin_code, zone, bin_kind, capacity)
  VALUES ('01920000-0000-7000-8000-00000000b013',
    '01920000-0000-7000-8000-00000000a001','IN-01-01','intake','shelf', 10)$q$);

SELECT pg_temp.refuses('A05 a cabinet cannot be placed in the packing zone', $q$
  INSERT INTO app.bin (bin_id, hub_id, bin_code, zone, bin_kind, capacity)
  VALUES ('01920000-0000-7000-8000-00000000b014',
    '01920000-0000-7000-8000-00000000a001','PK-01-01','packing','cabinet', 10)$q$);

-- ===========================================================================
-- §B · Intake, D-25, and the manifest it reconciles against
-- ===========================================================================
SELECT pg_temp.refuses('B01 D-25 · one piece cannot be received twice', $q$
  INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
    batch_id, batch_ref, manifest_line_id, arrival_kind, bin_id,
    condition_on_arrival, tag_applied, received_by, received_at)
  VALUES ('01920000-0000-7000-8000-00000000f010',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000001001',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-000000002001',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0W',
    '01920000-0000-7000-8000-000000003001','cluster_batch',
    '01920000-0000-7000-8000-00000000b001','sound', true,
    'user_01JQ0000000000000000000003','2026-08-19 13:00:00+05:30')$q$);

SELECT pg_temp.refuses('B02 a batch arrival with no manifest line is refused', $q$
  INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
    batch_id, batch_ref, manifest_line_id, arrival_kind, bin_id,
    condition_on_arrival, tag_applied, received_by, received_at)
  VALUES ('01920000-0000-7000-8000-00000000f011',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000001010',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V10',
    '01920000-0000-7000-8000-000000002001',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0W', NULL,'cluster_batch',
    '01920000-0000-7000-8000-00000000b001','sound', true,
    'user_01JQ0000000000000000000003','2026-08-19 13:00:00+05:30')$q$);

SELECT pg_temp.refuses('B03 a direct drop carrying a batch reference is refused', $q$
  INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
    batch_id, batch_ref, manifest_line_id, arrival_kind, bin_id,
    condition_on_arrival, tag_applied, received_by, received_at)
  VALUES ('01920000-0000-7000-8000-00000000f012',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000001011',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V11',
    '01920000-0000-7000-8000-000000002001',
    'batch_01JQ8Z9K2M3N4P5Q6R7S8T9V0W',
    '01920000-0000-7000-8000-000000003009','direct_drop',
    '01920000-0000-7000-8000-00000000b001','sound', true,
    'user_01JQ0000000000000000000003','2026-08-19 13:00:00+05:30')$q$);

SELECT pg_temp.refuses('B04 a damaged arrival must say what was wrong', $q$
  INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
    arrival_kind, bin_id, condition_on_arrival, tag_applied, received_by,
    received_at)
  VALUES ('01920000-0000-7000-8000-00000000f013',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000001012',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V12','direct_drop',
    '01920000-0000-7000-8000-00000000b001','damaged', true,
    'user_01JQ0000000000000000000003','2026-08-19 13:00:00+05:30')$q$);

SELECT pg_temp.refuses('B05 a device claim recorded as confirmed is refused', $q$
  INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
    arrival_kind, bin_id, condition_on_arrival, tag_applied, received_by,
    received_at, client_occurred_at, clock_offset_ms, observation_confidence)
  VALUES ('01920000-0000-7000-8000-00000000f014',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000001013',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V13','direct_drop',
    '01920000-0000-7000-8000-00000000b001','sound', true,
    'user_01JQ0000000000000000000003', clock_timestamp(), clock_timestamp(),
    400,'confirmed')$q$);

SELECT pg_temp.refuses('B06 TIME.SKEW_EXCEEDED · a device eight days out is refused', $q$
  INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
    arrival_kind, bin_id, condition_on_arrival, tag_applied, received_by,
    received_at, client_occurred_at, clock_offset_ms, observation_confidence)
  VALUES ('01920000-0000-7000-8000-00000000f015',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000001014',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V14','direct_drop',
    '01920000-0000-7000-8000-00000000b001','sound', true,
    'user_01JQ0000000000000000000003', clock_timestamp(),
    clock_timestamp() - interval '8 days', 691200000,'reported')$q$);

SELECT pg_temp.accepts('B07 a device forty minutes out is inside the window', $q$
  INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
    arrival_kind, bin_id, condition_on_arrival, tag_applied, received_by,
    received_at, client_occurred_at, clock_offset_ms, observation_confidence)
  VALUES ('01920000-0000-7000-8000-00000000f016',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000001015',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V15','direct_drop',
    '01920000-0000-7000-8000-00000000b001','sound', true,
    'user_01JQ0000000000000000000003', clock_timestamp(),
    clock_timestamp() - interval '40 minutes', 2400000,'reported')$q$);

SELECT pg_temp.refuses('B08 a piece reference outside Crockford base32 is refused', $q$
  INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
    arrival_kind, bin_id, condition_on_arrival, tag_applied, received_by,
    received_at)
  VALUES ('01920000-0000-7000-8000-00000000f017',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000001016',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9VOW','direct_drop',
    '01920000-0000-7000-8000-00000000b001','sound', true,
    'user_01JQ0000000000000000000003','2026-08-19 13:00:00+05:30')$q$);

-- ===========================================================================
-- §C · QC checklists, the craft that owns them, and the version pinned
-- ===========================================================================
SELECT pg_temp.refuses('C01 D-35 · a rule set outside this service is refused', $q$
  INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by)
  VALUES ('01920000-0000-7000-8000-00000000c010','logistics.rate_card.bluedart',
    1,'2027-01-01 00:00:00+05:30','{}'::jsonb,'draft',
    'user_01JQ0000000000000000000001')$q$);

SELECT pg_temp.refuses('C02 two active checklist versions cannot overlap', $q$
  INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by, approved_by)
  VALUES ('01920000-0000-7000-8000-00000000c011','qc.checklist.kangra_miniature',
    3,'2026-10-01 00:00:00+05:30','{}'::jsonb,'active',
    'user_01JQ0000000000000000000001','user_01JQ0000000000000000000002')$q$);

SELECT pg_temp.accepts('C03 several drafts may be prepared side by side', $q$
  INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by)
  VALUES ('01920000-0000-7000-8000-00000000c012','qc.checklist.kangra_miniature',
    4,'2026-10-01 00:00:00+05:30','{}'::jsonb,'draft',
    'user_01JQ0000000000000000000001'),
   ('01920000-0000-7000-8000-00000000c013','qc.checklist.kangra_miniature',
    5,'2026-10-01 00:00:00+05:30','{}'::jsonb,'draft',
    'user_01JQ0000000000000000000001')$q$);

SELECT pg_temp.refuses('C04 a checklist cannot become active without an approver', $q$
  UPDATE app.rule_version SET status='active'
   WHERE rule_version_id='01920000-0000-7000-8000-00000000c012'$q$);

SELECT pg_temp.refuses('C05 a finding code outside the QC namespace is refused', $q$
  INSERT INTO app.qc_finding_code (qc_finding_code_id, code, craft_id, severity,
    display_label, is_active)
  VALUES ('01920000-0000-7000-8000-00000000d010','chipped', NULL,'minor','x', true)$q$);

SELECT pg_temp.refuses('C06 a third severity is refused', $q$
  INSERT INTO app.qc_finding_code (qc_finding_code_id, code, craft_id, severity,
    display_label, is_active)
  VALUES ('01920000-0000-7000-8000-00000000d011','QC.COSMETIC', NULL,
    'cosmetic','x', true)$q$);

-- ===========================================================================
-- §D · QC attempts, the sequence, and what append-only means here
-- ===========================================================================
SELECT pg_temp.refuses('D01 D-25 · a piece cannot be inspected before it arrived', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006001',
    '01920000-0000-7000-8000-000000001099',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V01', 1,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','passed','QC.CLEAN', 4,
    'user_01JQ0000000000000000000004','2026-08-19 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('D02 the first attempt must be numbered one', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006002',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V02', 2,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','passed','QC.CLEAN', 4,
    'user_01JQ0000000000000000000004','2026-08-19 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('D03 a major failure with no photograph is refused', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006003',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V03', 1,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','failed_major','QC.STRUCTURAL_CRACK',
    4,'user_01JQ0000000000000000000004','2026-08-19 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('D04 a verdict outside the three is refused', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006004',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V04', 1,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','borderline','QC.CLEAN', 4,
    'user_01JQ0000000000000000000004','2026-08-19 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('D05 a free-text verdict reason is refused', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006005',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V05', 1,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','failed_minor','looked a bit off', 4,
    'user_01JQ0000000000000000000004','2026-08-19 15:00:00+05:30')$q$);

SELECT pg_temp.accepts('D06 a minor failure is recorded against a pinned checklist', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006010',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V0A', 1,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','failed_minor','QC.PIGMENT_BLEED', 4,
    'user_01JQ0000000000000000000004','2026-08-19 15:00:00+05:30')$q$);

SELECT pg_temp.accepts('D07 the finding is a structured code, not prose', $q$
  INSERT INTO app.qc_finding (qc_finding_id, piece_id, qc_attempt_id,
    qc_finding_code_id, checklist_item, note)
  VALUES ('01920000-0000-7000-8000-000000007001',
    '01920000-0000-7000-8000-000000001001',
    '01920000-0000-7000-8000-000000006010',
    '01920000-0000-7000-8000-00000000d001','pigment_bleed',
    'Bleed at the lower left border, roughly 4mm.')$q$);

SELECT pg_temp.refuses('D08 an attempt cannot skip a number', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006011',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V0B', 3,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','passed','QC.CLEAN', 4,
    'user_01JQ0000000000000000000004','2026-08-20 10:00:00+05:30')$q$);

SELECT pg_temp.accepts('D09 rework produces a second attempt that passes', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006012',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V0C', 2,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','passed','QC.CLEAN', 4,
    'user_01JQ0000000000000000000004','2026-08-20 10:00:00+05:30')$q$);

SELECT pg_temp.refuses('D10 a passed piece cannot be inspected again', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at, photo_asset_id)
  VALUES ('01920000-0000-7000-8000-000000006013',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V0D', 3,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','failed_major','QC.STRUCTURAL_CRACK',
    4,'user_01JQ0000000000000000000004','2026-08-20 11:00:00+05:30',
    '01920000-0000-7000-8000-0000000a5e01')$q$);

SELECT pg_temp.accepts('D11 a major failure on another piece is recorded', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at, photo_asset_id)
  VALUES ('01920000-0000-7000-8000-000000006020',
    '01920000-0000-7000-8000-000000001002',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V0E', 1,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','failed_major','QC.STRUCTURAL_CRACK',
    4,'user_01JQ0000000000000000000004','2026-08-20 11:00:00+05:30',
    '01920000-0000-7000-8000-0000000a5e02')$q$);

SELECT pg_temp.refuses('D12 F-03 · a rejected piece gets no second opinion', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006021',
    '01920000-0000-7000-8000-000000001002',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V0F', 2,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','passed','QC.CLEAN', 4,
    'user_01JQ0000000000000000000005','2026-08-20 12:00:00+05:30')$q$);

SELECT pg_temp.refuses('D13 a QC attempt cannot be updated', $q$
  UPDATE app.qc_attempt SET verdict='passed'
   WHERE qc_attempt_id='01920000-0000-7000-8000-000000006020'$q$);

SELECT pg_temp.refuses('D14 a QC attempt cannot be deleted', $q$
  DELETE FROM app.qc_attempt
   WHERE qc_attempt_id='01920000-0000-7000-8000-000000006020'$q$);

SELECT pg_temp.refuses('D15 a QC attempt cannot be updated through its partition', $q$
  UPDATE app.qc_attempt_p0 SET verdict='passed'$q$);

SELECT pg_temp.refuses('D16 a finding cannot be deleted', $q$
  DELETE FROM app.qc_finding
   WHERE qc_finding_id='01920000-0000-7000-8000-000000007001'$q$);

SELECT pg_temp.refuses('D17 a repeated attempt number is caught by the sequence guard', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006022',
    '01920000-0000-7000-8000-000000001003',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V0G', 1,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','passed','QC.CLEAN', 4,
    'user_01JQ0000000000000000000004','2026-08-20 12:00:00+05:30');
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006023',
    '01920000-0000-7000-8000-000000001003',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V0H', 1,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','passed','QC.CLEAN', 4,
    'user_01JQ0000000000000000000004','2026-08-20 12:00:00+05:30')$q$);

-- ===========================================================================
-- §E · The verdict that must agree with its own findings
-- ===========================================================================
SELECT pg_temp.refuses('E01 a passed attempt cannot carry a finding', $q$
  INSERT INTO app.qc_finding (qc_finding_id, piece_id, qc_attempt_id,
    qc_finding_code_id, checklist_item)
  VALUES ('01920000-0000-7000-8000-000000007010',
    '01920000-0000-7000-8000-000000001001',
    '01920000-0000-7000-8000-000000006012',
    '01920000-0000-7000-8000-00000000d001','pigment_bleed')$q$);

SELECT pg_temp.refuses('E02 a major finding under a minor verdict is refused', $q$
  INSERT INTO app.qc_finding (qc_finding_id, piece_id, qc_attempt_id,
    qc_finding_code_id, checklist_item)
  VALUES ('01920000-0000-7000-8000-000000007011',
    '01920000-0000-7000-8000-000000001001',
    '01920000-0000-7000-8000-000000006010',
    '01920000-0000-7000-8000-00000000d002','structural')$q$);

SELECT pg_temp.accepts('E03 a major finding under a major verdict is accepted', $q$
  INSERT INTO app.qc_finding (qc_finding_id, piece_id, qc_attempt_id,
    qc_finding_code_id, checklist_item, note)
  VALUES ('01920000-0000-7000-8000-000000007012',
    '01920000-0000-7000-8000-000000001002',
    '01920000-0000-7000-8000-000000006020',
    '01920000-0000-7000-8000-00000000d002','structural',
    'Hairline crack across the base, visible under raking light.')$q$);

SELECT pg_temp.refuses('E04 the same code cannot be recorded twice on one item', $q$
  INSERT INTO app.qc_finding (qc_finding_id, piece_id, qc_attempt_id,
    qc_finding_code_id, checklist_item)
  VALUES ('01920000-0000-7000-8000-000000007013',
    '01920000-0000-7000-8000-000000001002',
    '01920000-0000-7000-8000-000000006020',
    '01920000-0000-7000-8000-00000000d002','structural')$q$);

SELECT pg_temp.refuses('E05 a finding must cite a registered code', $q$
  INSERT INTO app.qc_finding (qc_finding_id, piece_id, qc_attempt_id,
    qc_finding_code_id, checklist_item)
  VALUES ('01920000-0000-7000-8000-000000007014',
    '01920000-0000-7000-8000-000000001002',
    '01920000-0000-7000-8000-000000006020',
    '01920000-0000-7000-8000-00000000d0ff','structural')$q$);

SELECT pg_temp.refuses('E06 a malformed checklist item name is refused', $q$
  INSERT INTO app.qc_finding (qc_finding_id, piece_id, qc_attempt_id,
    qc_finding_code_id, checklist_item)
  VALUES ('01920000-0000-7000-8000-000000007015',
    '01920000-0000-7000-8000-000000001002',
    '01920000-0000-7000-8000-000000006020',
    '01920000-0000-7000-8000-00000000d003','Mount Not Square!')$q$);

-- ===========================================================================
-- §F · Packing, and what may never go in a box
-- ===========================================================================
INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
        hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
        items_checked, inspector, inspected_at)
VALUES ('01920000-0000-7000-8000-000000006050',
        '01920000-0000-7000-8000-000000001003',
        'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V50', 1,
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-00000000e001',
        '01920000-0000-7000-8000-00000000c002','passed','QC.CLEAN', 4,
        'user_01JQ0000000000000000000004','2026-08-20 09:00:00+05:30');

SELECT pg_temp.refuses('F01 a piece with no QC attempt cannot be packed', $q$
  INSERT INTO app.packing_record (packing_record_id, piece_id, piece_ref, hub_id,
    order_id, fragility_class, spec_rule_version_id, gross_weight_g,
    length_mm, width_mm, height_mm, packed_by, packed_at)
  VALUES ('01920000-0000-7000-8000-000000008001',
    '01920000-0000-7000-8000-000000001015',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V15',
    '01920000-0000-7000-8000-00000000a001', NULL,'fragile',
    '01920000-0000-7000-8000-00000000c003', 1400, 300, 200, 150,
    'user_01JQ0000000000000000000006','2026-08-20 14:00:00+05:30')$q$);

SELECT pg_temp.refuses('F02 a rejected piece cannot be packed', $q$
  INSERT INTO app.packing_record (packing_record_id, piece_id, piece_ref, hub_id,
    order_id, fragility_class, spec_rule_version_id, gross_weight_g,
    length_mm, width_mm, height_mm, packed_by, packed_at)
  VALUES ('01920000-0000-7000-8000-000000008002',
    '01920000-0000-7000-8000-000000001002',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V02',
    '01920000-0000-7000-8000-00000000a001', NULL,'fragile',
    '01920000-0000-7000-8000-00000000c003', 1400, 300, 200, 150,
    'user_01JQ0000000000000000000006','2026-08-20 14:00:00+05:30')$q$);

SELECT pg_temp.accepts('F03 a passed piece is packed against a pinned spec', $q$
  INSERT INTO app.packing_record (packing_record_id, piece_id, piece_ref, hub_id,
    order_id, fragility_class, spec_rule_version_id, gross_weight_g,
    length_mm, width_mm, height_mm, packed_by, packed_at)
  VALUES ('01920000-0000-7000-8000-000000008010',
    '01920000-0000-7000-8000-000000001001',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000009001','very_fragile',
    '01920000-0000-7000-8000-00000000c003', 1400, 300, 200, 150,
    'user_01JQ0000000000000000000006','2026-08-20 14:00:00+05:30')$q$);

SELECT pg_temp.refuses('F04 one piece cannot be packed twice', $q$
  INSERT INTO app.packing_record (packing_record_id, piece_id, piece_ref, hub_id,
    order_id, fragility_class, spec_rule_version_id, gross_weight_g,
    length_mm, width_mm, height_mm, packed_by, packed_at)
  VALUES ('01920000-0000-7000-8000-000000008011',
    '01920000-0000-7000-8000-000000001001',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-00000000a001', NULL,'fragile',
    '01920000-0000-7000-8000-00000000c003', 1400, 300, 200, 150,
    'user_01JQ0000000000000000000006','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('F05 a fragility class outside the four is refused', $q$
  INSERT INTO app.packing_record (packing_record_id, piece_id, piece_ref, hub_id,
    order_id, fragility_class, spec_rule_version_id, gross_weight_g,
    length_mm, width_mm, height_mm, packed_by, packed_at)
  VALUES ('01920000-0000-7000-8000-000000008012',
    '01920000-0000-7000-8000-000000001003',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V03',
    '01920000-0000-7000-8000-00000000a001', NULL,'delicate',
    '01920000-0000-7000-8000-00000000c003', 1400, 300, 200, 150,
    'user_01JQ0000000000000000000006','2026-08-20 15:00:00+05:30')$q$);

SELECT pg_temp.refuses('F06 a zero-height parcel is refused', $q$
  INSERT INTO app.packing_record (packing_record_id, piece_id, piece_ref, hub_id,
    order_id, fragility_class, spec_rule_version_id, gross_weight_g,
    length_mm, width_mm, height_mm, packed_by, packed_at)
  VALUES ('01920000-0000-7000-8000-000000008013',
    '01920000-0000-7000-8000-000000001003',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V03',
    '01920000-0000-7000-8000-00000000a001', NULL,'robust',
    '01920000-0000-7000-8000-00000000c003', 1400, 300, 200, 0,
    'user_01JQ0000000000000000000006','2026-08-20 15:00:00+05:30')$q$);

-- ===========================================================================
-- §G · Supply items, lots and expiry
-- ===========================================================================
SELECT pg_temp.refuses('G01 a perishable item with no shelf life is refused', $q$
  INSERT INTO app.supply_item (supply_item_id, supply_ref, item_kind,
    display_name, uom, hsn_code, gst_rate_bp, is_perishable, shelf_life_days,
    reorder_point, reorder_qty, lead_time_days)
  VALUES ('01920000-0000-7000-8000-000000004010',
    'supply_01JQ8Z9K2M3N4P5Q6R7S8T9V10','gourmet','Honey 250g','each',
    '04090000', 500, true, NULL, 50, 200, 21)$q$);

SELECT pg_temp.refuses('G02 a non-perishable item carrying a shelf life is refused', $q$
  INSERT INTO app.supply_item (supply_item_id, supply_ref, item_kind,
    display_name, uom, hsn_code, gst_rate_bp, is_perishable, shelf_life_days,
    reorder_point, reorder_qty, lead_time_days)
  VALUES ('01920000-0000-7000-8000-000000004011',
    'supply_01JQ8Z9K2M3N4P5Q6R7S8T9V11','packaging','Ribbon','metre',
    '58061000', 1200, false, 400, 50, 200, 14)$q$);

SELECT pg_temp.refuses('G03 a GST rate outside the statutory slabs is refused', $q$
  INSERT INTO app.supply_item (supply_item_id, supply_ref, item_kind,
    display_name, uom, hsn_code, gst_rate_bp, is_perishable, shelf_life_days,
    reorder_point, reorder_qty, lead_time_days)
  VALUES ('01920000-0000-7000-8000-000000004012',
    'supply_01JQ8Z9K2M3N4P5Q6R7S8T9V12','packaging','Tape','metre',
    '39191000', 1500, false, NULL, 50, 200, 14)$q$);

SELECT pg_temp.refuses('G04 a perishable lot with no expiry date is refused', $q$
  INSERT INTO app.supply_lot (supply_lot_id, lot_ref, supply_item_id, hub_id,
    bin_id, supplier_lot_code, received_qty, remaining_qty, unit_cost_minor,
    expires_on, status, received_at)
  VALUES ('01920000-0000-7000-8000-000000005010',
    'lot_01JQ8Z9K2M3N4P5Q6R7S8T9V10',
    '01920000-0000-7000-8000-000000004001',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000b004','KT-26-11', 100, 0, 18000,
    NULL,'available','2026-11-01 10:00:00+05:30')$q$);

SELECT pg_temp.refuses('G05 a non-perishable lot carrying an expiry is refused', $q$
  INSERT INTO app.supply_lot (supply_lot_id, lot_ref, supply_item_id, hub_id,
    bin_id, supplier_lot_code, received_qty, remaining_qty, unit_cost_minor,
    expires_on, status, received_at)
  VALUES ('01920000-0000-7000-8000-000000005011',
    'lot_01JQ8Z9K2M3N4P5Q6R7S8T9V11',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000b004','GB-26-09', 100, 0, 4200,
    '2028-01-01','available','2026-09-01 10:00:00+05:30')$q$);

SELECT pg_temp.refuses('G06 remaining cannot be raised above what was received', $q$
  UPDATE app.supply_lot SET remaining_qty = received_qty + 1
   WHERE supply_lot_id='01920000-0000-7000-8000-000000005003'$q$);

SELECT pg_temp.refuses('G07 one supplier lot code cannot be received twice', $q$
  INSERT INTO app.supply_lot (supply_lot_id, lot_ref, supply_item_id, hub_id,
    bin_id, supplier_lot_code, received_qty, remaining_qty, unit_cost_minor,
    expires_on, status, received_at)
  VALUES ('01920000-0000-7000-8000-000000005013',
    'lot_01JQ8Z9K2M3N4P5Q6R7S8T9V13',
    '01920000-0000-7000-8000-000000004001',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000b004','KT-26-07', 100, 0, 18000,
    '2027-05-31','available','2026-09-01 10:00:00+05:30')$q$);

SELECT pg_temp.refuses('G08 a lot cannot be created with stock already in it', $q$
  INSERT INTO app.supply_lot (supply_lot_id, lot_ref, supply_item_id, hub_id,
    bin_id, supplier_lot_code, received_qty, remaining_qty, unit_cost_minor,
    expires_on, status, received_at)
  VALUES ('01920000-0000-7000-8000-000000005014',
    'lot_01JQ8Z9K2M3N4P5Q6R7S8T9V14',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000b004','GB-26-12', 100, 100, 4200,
    NULL,'available','2026-09-01 10:00:00+05:30')$q$);

SELECT pg_temp.refuses('G09 a lot cannot be received twice', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by)
  VALUES ('01a01d1c-7780-7000-8000-00000000a910','2026-08-20 08:30:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005003','receipt', 410,'STOCK.PO_RECEIPT',
    'user_01JQ0000000000000000000006')$q$);

SELECT pg_temp.refuses('G10 an expired lot must give a STOCK reason code', $q$
  UPDATE app.supply_lot SET status='expired'
   WHERE supply_lot_id='01920000-0000-7000-8000-000000005002'$q$);

-- ===========================================================================
-- §H · The stock ledger, its signs, and FEFO
-- ===========================================================================
SELECT pg_temp.refuses('H01 an upward adjustment that decrements is refused', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by, approved_by, note)
  VALUES ('01a01d37-eec0-7000-8000-00000000aa01','2026-08-20 09:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005003','adjustment_up', -10,
    'STOCK.COUNT_CORRECTION','user_01JQ0000000000000000000006',
    'user_01JQ0000000000000000000007','Recount after the shelf collapse.')$q$);

SELECT pg_temp.refuses('H01b a receipt for the wrong quantity is refused', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by)
  VALUES ('01a01d37-eec0-7000-8000-00000000aa1b','2026-08-20 09:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005009','receipt', 59,
    'STOCK.PO_RECEIPT','user_01JQ0000000000000000000006')$q$);

SELECT pg_temp.refuses('H02 an issue that increments is refused', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, moved_by)
  VALUES ('01a01d37-eec0-7000-8000-00000000aa02','2026-08-20 09:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005003','issue', 10,'STOCK.PACKING_ISSUE',
    '01920000-0000-7000-8000-000000008010',
    'user_01JQ0000000000000000000006')$q$);

SELECT pg_temp.refuses('H03 a zero-quantity movement is refused', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by, approved_by, note)
  VALUES ('01a01d37-eec0-7000-8000-00000000aa03','2026-08-20 09:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005003','adjustment_up', 0,
    'STOCK.COUNT_CORRECTION','user_01JQ0000000000000000000006',
    'user_01JQ0000000000000000000007','A recount that found nothing.')$q$);

SELECT pg_temp.refuses('H04 an issue with no packing record is refused', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by)
  VALUES ('01a01d37-eec0-7000-8000-00000000aa04','2026-08-20 09:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005003','issue', -2,'STOCK.PACKING_ISSUE',
    'user_01JQ0000000000000000000006')$q$);

SELECT pg_temp.refuses('H05 an adjustment by one person alone is refused', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by, note)
  VALUES ('01a01d37-eec0-7000-8000-00000000aa05','2026-08-20 09:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005003','adjustment_down', -4,
    'STOCK.COUNT_CORRECTION','user_01JQ0000000000000000000006',
    'Four boxes crushed under a pallet.')$q$);

SELECT pg_temp.refuses('H06 an adjustment approved by its own author is refused', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by, approved_by, note)
  VALUES ('01a01d37-eec0-7000-8000-00000000aa06','2026-08-20 09:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005003','adjustment_down', -4,
    'STOCK.COUNT_CORRECTION','user_01JQ0000000000000000000006',
    'user_01JQ0000000000000000000006','Four boxes crushed.')$q$);

SELECT pg_temp.refuses('H07 an adjustment with no sentence is refused', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by, approved_by)
  VALUES ('01a01d37-eec0-7000-8000-00000000aa07','2026-08-20 09:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005003','adjustment_down', -4,
    'STOCK.COUNT_CORRECTION','user_01JQ0000000000000000000006',
    'user_01JQ0000000000000000000007')$q$);

SELECT pg_temp.accepts('H08 a two-name adjustment with a sentence is accepted', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by, approved_by, note)
  VALUES ('01a01d37-eec0-7000-8000-00000000aa08','2026-08-20 09:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005003','adjustment_down', -4,
    'STOCK.COUNT_CORRECTION','user_01JQ0000000000000000000006',
    'user_01JQ0000000000000000000007','Four boxes crushed under a pallet.')$q$);

SELECT pg_temp.accepts('H09 the ledger moved the lot and the item together', $q$
  DO $$ DECLARE r integer; o integer; BEGIN
    SELECT remaining_qty INTO r FROM app.supply_lot
     WHERE supply_lot_id='01920000-0000-7000-8000-000000005003';
    SELECT on_hand_qty INTO o FROM app.supply_item
     WHERE supply_item_id='01920000-0000-7000-8000-000000004002';
    IF r <> 406 THEN RAISE EXCEPTION 'lot is % not 406', r; END IF;
    IF o <> 406 THEN RAISE EXCEPTION 'item is % not 406', o; END IF;
  END $$$q$);

SELECT pg_temp.refuses('H10 FEFO · the later-expiring lot cannot be issued first', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, moved_by)
  VALUES ('01a01d6e-dd40-7000-8000-00000000aa10','2026-08-20 10:00:00+05:30',
    '01920000-0000-7000-8000-000000004001',
    '01920000-0000-7000-8000-000000005002','issue', -5,'STOCK.PACKING_ISSUE',
    '01920000-0000-7000-8000-000000008010',
    'user_01JQ0000000000000000000006')$q$);

SELECT pg_temp.accepts('H11 FEFO · the earliest-expiring lot is issued', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, moved_by)
  VALUES ('01a01d6e-dd40-7000-8000-00000000aa11','2026-08-20 10:00:00+05:30',
    '01920000-0000-7000-8000-000000004001',
    '01920000-0000-7000-8000-000000005001','issue', -5,'STOCK.PACKING_ISSUE',
    '01920000-0000-7000-8000-000000008010',
    'user_01JQ0000000000000000000006')$q$);

SELECT pg_temp.accepts('H12 once the first lot is empty the second may be issued', $q$
  DO $$ BEGIN
    INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
      supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
      packing_record_id, moved_by)
    VALUES ('01a01d73-7120-7000-8000-00000000aa12','2026-08-20 10:05:00+05:30',
      '01920000-0000-7000-8000-000000004001',
      '01920000-0000-7000-8000-000000005001','issue', -235,
      'STOCK.PACKING_ISSUE','01920000-0000-7000-8000-000000008010',
      'user_01JQ0000000000000000000006');
    INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
      supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
      packing_record_id, moved_by)
    VALUES ('01a01d78-0500-7000-8000-00000000aa13','2026-08-20 10:10:00+05:30',
      '01920000-0000-7000-8000-000000004001',
      '01920000-0000-7000-8000-000000005002','issue', -5,
      'STOCK.PACKING_ISSUE','01920000-0000-7000-8000-000000008010',
      'user_01JQ0000000000000000000006');
  END $$$q$);

SELECT pg_temp.accepts('H13 the emptied lot marked itself depleted', $q$
  DO $$ DECLARE s text; BEGIN
    SELECT status INTO s FROM app.supply_lot
     WHERE supply_lot_id='01920000-0000-7000-8000-000000005001';
    IF s <> 'depleted' THEN RAISE EXCEPTION 'status is %', s; END IF;
  END $$$q$);

SELECT pg_temp.refuses('H14 a lot cannot be issued below zero', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, moved_by)
  VALUES ('01a01d81-2cc0-7000-8000-00000000aa14','2026-08-20 10:20:00+05:30',
    '01920000-0000-7000-8000-000000004001',
    '01920000-0000-7000-8000-000000005002','issue', -9999,
    'STOCK.PACKING_ISSUE','01920000-0000-7000-8000-000000008010',
    'user_01JQ0000000000000000000006')$q$);

SELECT pg_temp.refuses('H15 a stock movement cannot be updated', $q$
  UPDATE app.stock_movement SET qty_delta = -1
   WHERE stock_movement_id='01a01d6e-dd40-7000-8000-00000000aa11'$q$);

SELECT pg_temp.refuses('H16 a stock movement cannot be deleted', $q$
  DELETE FROM app.stock_movement
   WHERE stock_movement_id='01a01d6e-dd40-7000-8000-00000000aa11'$q$);

SELECT pg_temp.refuses('H17 a stock movement cannot be deleted through its partition', $q$
  DELETE FROM app.stock_movement_2026_08$q$);

SELECT pg_temp.refuses('H18 a free-text stock reason is refused', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by)
  VALUES ('01a01da5-cbc0-7000-8000-00000000aa18','2026-08-20 11:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005009','receipt', 60,'restock',
    'user_01JQ0000000000000000000006')$q$);

-- ===========================================================================
-- §J · Dispatch
-- ===========================================================================
SELECT pg_temp.accepts('J01 a packed piece is dispatched with an AWB', $q$
  INSERT INTO app.dispatch_record (dispatch_record_id, piece_id, piece_ref,
    packing_record_id, hub_id, consignment_awb, courier_code, handed_over_to,
    dispatched_by, dispatched_at)
  VALUES ('01920000-0000-7000-8000-00000000bb01',
    '01920000-0000-7000-8000-000000001001',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-000000008010',
    '01920000-0000-7000-8000-00000000a001','BD1234567890','BLUEDART',
    'Blue Dart pickup, 16:30 run','user_01JQ0000000000000000000006',
    '2026-08-20 16:30:00+05:30')$q$);

SELECT pg_temp.refuses('J02 an AWB with no courier is refused', $q$
  INSERT INTO app.dispatch_record (dispatch_record_id, piece_id, piece_ref,
    packing_record_id, hub_id, consignment_awb, courier_code, handed_over_to,
    dispatched_by, dispatched_at)
  VALUES ('01920000-0000-7000-8000-00000000bb02',
    '01920000-0000-7000-8000-000000001003',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V03',
    '01920000-0000-7000-8000-000000008010',
    '01920000-0000-7000-8000-00000000a001','BD1234567891', NULL,
    'x','user_01JQ0000000000000000000006','2026-08-20 16:30:00+05:30')$q$);

SELECT pg_temp.refuses('J03 one packing record cannot be dispatched twice', $q$
  INSERT INTO app.dispatch_record (dispatch_record_id, piece_id, piece_ref,
    packing_record_id, hub_id, consignment_awb, courier_code, handed_over_to,
    dispatched_by, dispatched_at)
  VALUES ('01920000-0000-7000-8000-00000000bb03',
    '01920000-0000-7000-8000-000000001003',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V03',
    '01920000-0000-7000-8000-000000008010',
    '01920000-0000-7000-8000-00000000a001','BD1234567892','BLUEDART',
    'x','user_01JQ0000000000000000000006','2026-08-20 16:30:00+05:30')$q$);

SELECT pg_temp.refuses('J04 a dispatch cannot cite a packing record that does not exist', $q$
  INSERT INTO app.dispatch_record (dispatch_record_id, piece_id, piece_ref,
    packing_record_id, hub_id, consignment_awb, courier_code, handed_over_to,
    dispatched_by, dispatched_at)
  VALUES ('01920000-0000-7000-8000-00000000bb04',
    '01920000-0000-7000-8000-000000001003',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V03',
    '01920000-0000-7000-8000-0000000080ff',
    '01920000-0000-7000-8000-00000000a001','BD1234567893','BLUEDART',
    'x','user_01JQ0000000000000000000006','2026-08-20 16:30:00+05:30')$q$);

-- ===========================================================================
-- §K · The exception queue
-- ===========================================================================
SELECT pg_temp.accepts('K01 a major QC failure raises an exception', $q$
  INSERT INTO app.hub_exception (hub_exception_id, hub_id, kind, subject_kind,
    subject_ref, raised_reason, detail, owner_principal, sla_due_at, status)
  VALUES ('01920000-0000-7000-8000-00000000cc01',
    '01920000-0000-7000-8000-00000000a001','qc_major_failure','piece',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V02','HUB.QC_MAJOR_REJECT',
    'Structural crack. Order is paid; F-03 resolution required.',
    'user_01JQ0000000000000000000004','2026-08-21 12:00:00+05:30','open')$q$);

SELECT pg_temp.refuses('K02 a free-text exception reason is refused', $q$
  INSERT INTO app.hub_exception (hub_exception_id, hub_id, kind, subject_kind,
    subject_ref, raised_reason, detail, owner_principal, sla_due_at, status)
  VALUES ('01920000-0000-7000-8000-00000000cc02',
    '01920000-0000-7000-8000-00000000a001','stock_shortfall','supply_lot',
    'lot_01JQ8Z9K2M3N4P5Q6R7S8T9V01','ran out','x',
    'user_01JQ0000000000000000000004','2026-08-21 12:00:00+05:30','open')$q$);

SELECT pg_temp.refuses('K03 an exception kind outside the seven is refused', $q$
  INSERT INTO app.hub_exception (hub_exception_id, hub_id, kind, subject_kind,
    subject_ref, raised_reason, detail, owner_principal, sla_due_at, status)
  VALUES ('01920000-0000-7000-8000-00000000cc03',
    '01920000-0000-7000-8000-00000000a001','something_odd','piece',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V02','HUB.QC_MAJOR_REJECT','x',
    'user_01JQ0000000000000000000004','2026-08-21 12:00:00+05:30','open')$q$);

SELECT pg_temp.refuses('K04 an open exception cannot carry a resolution', $q$
  UPDATE app.hub_exception SET resolution_reason='HUB.SUBSTITUTED_FROM_SET'
   WHERE hub_exception_id='01920000-0000-7000-8000-00000000cc01'$q$);

SELECT pg_temp.refuses('K05 a resolution with no reason is refused', $q$
  UPDATE app.hub_exception SET status='resolved',
    resolved_by='user_01JQ0000000000000000000005', resolved_at=clock_timestamp()
   WHERE hub_exception_id='01920000-0000-7000-8000-00000000cc01'$q$);

SELECT pg_temp.refuses('K06 the raiser cannot resolve their own exception', $q$
  UPDATE app.hub_exception SET status='resolved',
    resolution_reason='HUB.SUBSTITUTED_FROM_SET',
    resolved_by='user_01JQ0000000000000000000004', resolved_at=clock_timestamp()
   WHERE hub_exception_id='01920000-0000-7000-8000-00000000cc01'$q$);

SELECT pg_temp.accepts('K07 a second pair of eyes resolves it', $q$
  UPDATE app.hub_exception SET status='resolved',
    resolution_reason='HUB.SUBSTITUTED_FROM_SET',
    resolved_by='user_01JQ0000000000000000000005', resolved_at=clock_timestamp()
   WHERE hub_exception_id='01920000-0000-7000-8000-00000000cc01'$q$);

-- ===========================================================================
-- §M · The grant matrix, and that the app role can still do its job
-- ===========================================================================
SET SESSION AUTHORIZATION kalakar_hub_app;

SELECT pg_temp.refuses('M01 the app role cannot update a QC attempt', $q$
  UPDATE app.qc_attempt SET verdict='passed'$q$);

SELECT pg_temp.refuses('M02 the app role cannot delete a stock movement', $q$
  DELETE FROM app.stock_movement$q$);

SELECT pg_temp.refuses('M03 the app role cannot widen the finding vocabulary', $q$
  INSERT INTO app.qc_finding_code (qc_finding_code_id, code, craft_id, severity,
    display_label, is_active)
  VALUES ('01920000-0000-7000-8000-00000000d020','QC.MINOR_SCUFF', NULL,
    'minor','x', true)$q$);

SELECT pg_temp.refuses('M04 the app role cannot lower a QC checklist', $q$
  INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by)
  VALUES ('01920000-0000-7000-8000-00000000c020','qc.checklist.kangra_miniature',
    9,'2027-01-01 00:00:00+05:30','{}'::jsonb,'draft','user_x')$q$);

SELECT pg_temp.refuses('M05 the app role cannot add a hub', $q$
  INSERT INTO app.hub (hub_id, hub_code, display_name, city, pincode, is_active)
  VALUES ('01920000-0000-7000-8000-00000000a010','BOM','Mumbai','Mumbai',
    '400001', true)$q$);

SELECT pg_temp.refuses('M06 the app role cannot truncate the QC table', $q$
  TRUNCATE app.qc_attempt$q$);

SELECT pg_temp.refuses('M07 the app role cannot update a dedup row', $q$
  UPDATE app.processed_event SET topic='x'$q$);

SELECT pg_temp.accepts('M08 the app role reads the active checklist it must pin', $q$
  DO $$ DECLARE b jsonb; BEGIN
    SELECT body INTO STRICT b FROM app.rule_version
     WHERE rule_set='qc.checklist.kangra_miniature' AND status='active'
       AND effective_from <= '2026-08-19 00:00:00+05:30'
       AND (effective_to IS NULL OR effective_to > '2026-08-19 00:00:00+05:30');
  END $$$q$);

SELECT pg_temp.accepts('M09 the app role records an intake', $q$
  INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref,
    arrival_kind, bin_id, condition_on_arrival, tag_applied, received_by,
    received_at)
  VALUES ('01920000-0000-7000-8000-00000000f020',
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-000000001020',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V20','direct_drop',
    '01920000-0000-7000-8000-00000000b001','sound', true,
    'user_01JQ0000000000000000000003','2026-08-20 09:00:00+05:30')$q$);

SELECT pg_temp.accepts('M10 the app role appends a QC attempt and its finding', $q$
  DO $$ BEGIN
    INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
      hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
      items_checked, inspector, inspected_at)
    VALUES ('01920000-0000-7000-8000-000000006030',
      '01920000-0000-7000-8000-000000001020',
      'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V20', 1,
      '01920000-0000-7000-8000-00000000a001',
      '01920000-0000-7000-8000-00000000e001',
      '01920000-0000-7000-8000-00000000c002','failed_minor','QC.MOUNT_NOT_SQUARE',
      4,'user_01JQ0000000000000000000004','2026-08-20 09:30:00+05:30');
    INSERT INTO app.qc_finding (qc_finding_id, piece_id, qc_attempt_id,
      qc_finding_code_id, checklist_item)
    VALUES ('01920000-0000-7000-8000-000000007020',
      '01920000-0000-7000-8000-000000001020',
      '01920000-0000-7000-8000-000000006030',
      '01920000-0000-7000-8000-00000000d003','mount_square');
  END $$$q$);

SELECT pg_temp.accepts('M11 the app role appends a stock receipt', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by)
  VALUES ('01a01ddc-ba40-7000-8000-00000000aa20','2026-08-20 12:00:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-000000005009','receipt', 60,'STOCK.PO_RECEIPT',
    'user_01JQ0000000000000000000006')$q$);

SELECT pg_temp.accepts('M12 the app role sweeps and marks the outbox', $q$
  DO $$ BEGIN
    INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
      topic, envelope)
    VALUES ('01920000-0000-7000-8000-00000000dd01','piece',
      'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01','QCPassed',
      'kalakar.supply.hub.v1','{"schema_version":1}'::jsonb);
    UPDATE app.outbox SET status='sent', sent_at=clock_timestamp()
     WHERE event_id='01920000-0000-7000-8000-00000000dd01';
    DELETE FROM app.outbox WHERE status='sent'
       AND created_at < clock_timestamp() - interval '7 days';
  END $$$q$);

SELECT pg_temp.refuses('M13 the outbox refuses a topic this service does not own', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd02','piece',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01','PieceStateChanged',
    'kalakar.supply.piece.v1','{}'::jsonb)$q$);

SELECT pg_temp.accepts('M14 the app role dedups a consumed event', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('hub.batch_projection',
      '01a15792-c940-7000-8000-0000000ee001','kalakar.supply.batch.v1')
    ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('hub.batch_projection',
      '01a15792-c940-7000-8000-0000000ee001','kalakar.supply.batch.v1')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'duplicate was not suppressed'; END IF;
  END $$$q$);

RESET SESSION AUTHORIZATION;

-- ===========================================================================
-- §N · The gates
-- ===========================================================================
SELECT pg_temp.accepts('N01 Gate 1 · no login role holds a mutating privilege', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n
      FROM information_schema.role_table_grants g
      LEFT JOIN pg_roles r ON r.rolname = g.grantee
     WHERE g.table_schema='app'
       AND g.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
       AND (g.table_name LIKE 'qc_attempt%' OR g.table_name = 'qc_finding'
            OR g.table_name LIKE 'stock_movement%')
       AND (g.grantee='PUBLIC' OR r.rolcanlogin);
    IF n > 0 THEN RAISE EXCEPTION 'Gate 1: % grants', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N02 Gate 2 · no append-only table is owned by a login role', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n
      FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
      JOIN pg_namespace ns ON ns.oid=c.relnamespace
     WHERE ns.nspname='app' AND r.rolcanlogin
       AND (c.relname LIKE 'qc_attempt%' OR c.relname='qc_finding'
            OR c.relname LIKE 'stock_movement%');
    IF n > 0 THEN RAISE EXCEPTION 'Gate 2: % tables', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N03 Gate 3 · every QC partition and the parent carry a guard', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM (
      SELECT c.oid FROM pg_class c
       WHERE c.oid='app.qc_attempt'::regclass
          OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i
                        WHERE i.inhparent='app.qc_attempt'::regclass)) f
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid=f.oid AND NOT t.tgisinternal AND t.tgenabled='A'
         AND t.tgname LIKE '%_ao');
    IF n > 0 THEN RAISE EXCEPTION 'Gate 3: % relations unguarded', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N04 Gate 3 · the same, for the stock ledger', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM (
      SELECT c.oid FROM pg_class c
       WHERE c.oid='app.stock_movement'::regclass
          OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i
                        WHERE i.inhparent='app.stock_movement'::regclass)) f
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid=f.oid AND NOT t.tgisinternal AND t.tgenabled='A'
         AND t.tgname LIKE '%_ao');
    IF n > 0 THEN RAISE EXCEPTION 'Gate 3: % relations unguarded', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N05 the QC sequence guard is ENABLE ALWAYS', $q$
  DO $$ DECLARE e char; BEGIN
    SELECT tgenabled INTO STRICT e FROM pg_trigger
     WHERE tgrelid='app.qc_attempt'::regclass AND tgname='qc_attempt_sequence_t';
    IF e <> 'A' THEN RAISE EXCEPTION 'guard is % not A', e; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N06 the FEFO guard is ENABLE ALWAYS', $q$
  DO $$ DECLARE e char; BEGIN
    SELECT tgenabled INTO STRICT e FROM pg_trigger
     WHERE tgrelid='app.stock_movement'::regclass AND tgname='fefo_guard_t';
    IF e <> 'A' THEN RAISE EXCEPTION 'guard is % not A', e; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N07 D-05 · quantity exists only on supply items and their ledger', $q$
  DO $$ DECLARE bad text; BEGIN
    SELECT string_agg(table_name || '.' || column_name, ', ') INTO bad
      FROM information_schema.columns
     WHERE table_schema='app'
       AND (column_name ILIKE '%_qty%' OR column_name ILIKE 'qty%'
            OR column_name ILIKE '%quantity%')
       AND table_name NOT IN ('supply_item','supply_lot','stock_movement')
       AND table_name !~ '^stock_movement_[0-9]{4}_[0-9]{2}$';
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'D-05 violated by %', bad; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N08 no column in this service is floating point', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM information_schema.columns
     WHERE table_schema='app' AND data_type IN ('real','double precision');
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
     WHERE table_schema='app' AND data_type='timestamp without time zone';
    IF n > 0 THEN RAISE EXCEPTION '% naive timestamps', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N11 no constraint carries a generated name', $q$
  DO $$ DECLARE bad text; BEGIN
    SELECT string_agg(c.conname, ', ') INTO bad FROM pg_constraint c
      JOIN pg_class t ON t.oid=c.conrelid
      JOIN pg_namespace ns ON ns.oid=t.relnamespace
     WHERE ns.nspname='app' AND c.contype IN ('c','u','p','f','x')
       AND (c.conname ~ '_check$' OR c.conname ~ '_key$'
            OR c.conname ~ '_pkey$' OR c.conname ~ '_fkey$');
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'generated: %', bad; END IF;
  END $$$q$);

SELECT pg_temp.accepts('N12 no index carries a generated name', $q$
  DO $$ DECLARE bad text; BEGIN
    SELECT string_agg(i.relname, ', ') INTO bad FROM pg_class i
      JOIN pg_namespace ns ON ns.oid=i.relnamespace
     WHERE ns.nspname='app' AND i.relkind IN ('i','I')
       AND (i.relname ~ '_idx$' OR i.relname ~ '_pkey$' OR i.relname ~ '_key$');
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'generated: %', bad; END IF;
  END $$$q$);

-- ===========================================================================
-- §P · The layering. A BEFORE ROW trigger fires before every CHECK on its
-- table. These prove the CHECK layer underneath is observable.
-- ===========================================================================
ALTER TABLE app.stock_movement DISABLE TRIGGER fefo_guard_t;

SELECT pg_temp.refuses('P01 with FEFO off, the sign CHECK still fires', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, moved_by)
  VALUES ('01a01e13-a8c0-7000-8000-00000000af01','2026-08-20 13:00:00+05:30',
    '01920000-0000-7000-8000-000000004001',
    '01920000-0000-7000-8000-000000005002','issue', 5,'STOCK.PACKING_ISSUE',
    '01920000-0000-7000-8000-000000008010',
    'user_01JQ0000000000000000000006')$q$);

ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER fefo_guard_t;

SELECT pg_temp.accepts('P02 the FEFO guard is ENABLE ALWAYS again', $q$
  DO $$ DECLARE e char; BEGIN
    SELECT tgenabled INTO STRICT e FROM pg_trigger
     WHERE tgrelid='app.stock_movement'::regclass AND tgname='fefo_guard_t';
    IF e <> 'A' THEN RAISE EXCEPTION 'guard is % not A', e; END IF;
  END $$$q$);

ALTER TABLE app.qc_attempt DISABLE TRIGGER qc_attempt_sequence_t;

SELECT pg_temp.refuses('P03 with the sequence guard off, the verdict CHECK still fires', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006040',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V30', 9,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','maybe','QC.CLEAN', 4,
    'user_01JQ0000000000000000000004','2026-08-20 17:00:00+05:30')$q$);

SELECT pg_temp.refuses('P04 with the sequence guard off, the photo CHECK still fires', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006041',
    '01920000-0000-7000-8000-000000001001',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V31', 9,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','failed_major','QC.STRUCTURAL_CRACK',
    4,'user_01JQ0000000000000000000004','2026-08-20 17:00:00+05:30')$q$);

ALTER TABLE app.qc_attempt ENABLE ALWAYS TRIGGER qc_attempt_sequence_t;

SELECT pg_temp.accepts('P05 the QC sequence guard is ENABLE ALWAYS again', $q$
  DO $$ DECLARE e char; BEGIN
    SELECT tgenabled INTO STRICT e FROM pg_trigger
     WHERE tgrelid='app.qc_attempt'::regclass AND tgname='qc_attempt_sequence_t';
    IF e <> 'A' THEN RAISE EXCEPTION 'guard is % not A', e; END IF;
  END $$$q$);

ALTER TABLE app.qc_attempt DISABLE TRIGGER qc_attempt_sequence_t;

SELECT pg_temp.refuses('P06 with the sequence guard off, the unique constraint still fires', $q$
  INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no,
    hub_id, craft_id, checklist_rule_version_id, verdict, verdict_reason,
    items_checked, inspector, inspected_at)
  VALUES ('01920000-0000-7000-8000-000000006060',
    '01920000-0000-7000-8000-000000001003',
    'qc_01JQ8Z9K2M3N4P5Q6R7S8T9V60', 1,
    '01920000-0000-7000-8000-00000000a001',
    '01920000-0000-7000-8000-00000000e001',
    '01920000-0000-7000-8000-00000000c002','passed','QC.CLEAN', 4,
    'user_01JQ0000000000000000000004','2026-08-20 18:00:00+05:30')$q$);

ALTER TABLE app.qc_attempt ENABLE ALWAYS TRIGGER qc_attempt_sequence_t;

SELECT pg_temp.accepts('P07 the sequence guard is ENABLE ALWAYS after that too', $q$
  DO $$ DECLARE e char; BEGIN
    SELECT tgenabled INTO STRICT e FROM pg_trigger
     WHERE tgrelid='app.qc_attempt'::regclass AND tgname='qc_attempt_sequence_t';
    IF e <> 'A' THEN RAISE EXCEPTION 'guard is % not A', e; END IF;
  END $$$q$);

SELECT pg_temp.refuses('P08 a movement against a lot that does not exist raises', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    moved_by)
  VALUES ('01a01e2f-2000-7000-8000-00000000af06','2026-08-20 13:30:00+05:30',
    '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050ff','receipt', 5,'STOCK.PO_RECEIPT',
    'user_01JQ0000000000000000000006')$q$);

-- ===========================================================================
-- §R · Revision 1.1. Each erratum has an assertion that fails on the 1.0
-- files and passes on these; a refusal names the rule that must refuse.
-- ===========================================================================

-- R01–R03 · processed_event in its DM-00 1.6 form.
SELECT pg_temp.accepts('R01 a redelivery with no processed_at is suppressed', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('hub.order_projection','01a15792-c940-7000-8000-0000000ee101',
      'kalakar.commerce.order.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('hub.order_projection','01a15792-c940-7000-8000-0000000ee101',
      'kalakar.commerce.order.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$$q$);

SELECT pg_temp.accepts('R02 a redelivery stamped later still conflicts', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic,
      processed_at)
    VALUES ('hub.order_projection','01a15792-c940-7000-8000-0000000ee102',
      'kalakar.commerce.order.v1','2026-10-20 10:00:00+05:30')
    ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic,
      processed_at)
    VALUES ('hub.order_projection','01a15792-c940-7000-8000-0000000ee102',
      'kalakar.commerce.order.v1','2026-10-20 10:00:07+05:30')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$$q$);

SELECT pg_temp.refuses_by('R03 an event id that is not UUIDv7 is refused',
  'processed_event_uuidv7', $q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
  VALUES ('hub.order_projection','01a15792-c940-4000-8000-0000000ee103',
    'kalakar.commerce.order.v1')$q$);

-- R04–R06 · the outbox's audit exception (DM-00 2.2 §15).
SELECT pg_temp.accepts('R04 the outbox admits this service''s AuditRecorded', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd10','audit_record',
    'audit_01JQ8Z9K2M3N4P5Q6R7S8T9V01','AuditRecorded',
    'kalakar.platform.audit.v1','{"schema_version":1}'::jsonb)$q$);

SELECT pg_temp.refuses_by('R05 a domain event on the audit topic is refused',
  'outbox_topic', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd11','piece',
    'piece_01JQ8Z9K2M3N4P5Q6R7S8T9V01','QCPassed',
    'kalakar.platform.audit.v1','{}'::jsonb)$q$);

SELECT pg_temp.refuses_by('R06 an audit event with a malformed id is refused',
  'outbox_topic', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01920000-0000-7000-8000-00000000dd12','audit_record',
    'audit_8ZZZ','AuditRecorded','kalakar.platform.audit.v1','{}'::jsonb)$q$);

-- R07 · the QC photograph is SVC-07's asset id.
SELECT pg_temp.accepts('R07 the QC photograph is a uuid naming an SVC-07 asset', $q$
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema='app' AND table_name='qc_attempt'
                      AND column_name='photo_asset_id' AND data_type='uuid')
    THEN RAISE EXCEPTION 'no uuid photo_asset_id'; END IF;
  END $$$q$);

-- R08 · Gate 4 as DM-00 2.3 states it: partition clones are named too.
SELECT pg_temp.accepts('R08 Gate 4 · no generated name, numbered clones included', $q$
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

-- R09–R27 · the lot commitment (DM-13 §07 open item 3). A fresh item, two
-- lots of a hundred, received through the ledger like any other stock.
INSERT INTO app.supply_item (supply_item_id, supply_ref, item_kind, display_name,
        uom, hsn_code, gst_rate_bp, is_perishable, shelf_life_days,
        reorder_point, reorder_qty, lead_time_days)
VALUES ('01920000-0000-7000-8000-000000004003','supply_01JQ8Z9K2M3N4P5Q6R7S8T9V03','gourmet',
        'Kangra honey 250g','each','04090000', 500, true, 365, 50, 200, 21);
INSERT INTO app.supply_lot (supply_lot_id, lot_ref, supply_item_id, hub_id,
        bin_id, supplier_lot_code, received_qty, remaining_qty, unit_cost_minor,
        expires_on, status, received_at)
VALUES ('01920000-0000-7000-8000-000000005101','lot_01JQ8Z9K2M3N4P5Q6R7S8T9V11', '01920000-0000-7000-8000-000000004003',
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-00000000b004','KH-26-08', 100, 0, 32000,
        '2027-01-31','available','2026-09-01 10:00:00+05:30'),
       ('01920000-0000-7000-8000-000000005102','lot_01JQ8Z9K2M3N4P5Q6R7S8T9V12', '01920000-0000-7000-8000-000000004003',
        '01920000-0000-7000-8000-00000000a001',
        '01920000-0000-7000-8000-00000000b004','KH-26-09', 100, 0, 32500,
        '2027-06-30','available','2026-09-01 10:00:00+05:30');
INSERT INTO app.stock_movement (stock_movement_id, occurred_at, supply_item_id,
        supply_lot_id, movement_kind, qty_delta, reason_code, moved_by)
VALUES ('01a05b3f-c120-7000-8000-00000000b001','2026-09-01 10:05:00+05:30',
        '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101','receipt', 100,'STOCK.PO_RECEIPT','user_01JQ0000000000000000000006'),
       ('01a05b40-ab80-7000-8000-00000000b002','2026-09-01 10:06:00+05:30',
        '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102','receipt', 100,'STOCK.PO_RECEIPT','user_01JQ0000000000000000000006');

SELECT pg_temp.accepts('R09 a received lot holds nothing until committed', $q$
  DO $$ DECLARE r integer; c integer; o integer; BEGIN
    SELECT remaining_qty, committed_qty INTO r, c FROM app.supply_lot
     WHERE supply_lot_id='01920000-0000-7000-8000-000000005101';
    SELECT on_hand_qty INTO o FROM app.supply_item WHERE supply_item_id='01920000-0000-7000-8000-000000004003';
    IF (r, c, o) IS DISTINCT FROM (100, 0, 200) THEN
      RAISE EXCEPTION 'lot %/% item %', r, c, o; END IF;
  END $$$q$);

SELECT pg_temp.accepts('R10 an order commits sixty from the first lot', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a06061-8940-7000-8000-00000000b010','2026-09-02 10:00:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101', 'commit', 60, 'STOCK.CORPORATE_COMMIT',
    NULL, '01920000-0000-7000-8000-0000000c0001', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.accepts('R11 the commitment moved what is held, not what is on hand', $q$
  DO $$ DECLARE r integer; c integer; o integer; BEGIN
    SELECT remaining_qty, committed_qty INTO r, c FROM app.supply_lot
     WHERE supply_lot_id='01920000-0000-7000-8000-000000005101';
    SELECT on_hand_qty INTO o FROM app.supply_item WHERE supply_item_id='01920000-0000-7000-8000-000000004003';
    IF (r, c, o) IS DISTINCT FROM (100, 60, 200) THEN
      RAISE EXCEPTION 'lot %/% item %', r, c, o; END IF;
  END $$$q$);

SELECT pg_temp.refuses_by('R12 a second order cannot hold more than remains',
  'supply_lot_commitment_covered', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a0606a-b100-7000-8000-00000000b012','2026-09-02 10:10:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101', 'commit', 50, 'STOCK.CORPORATE_COMMIT',
    NULL, '01920000-0000-7000-8000-0000000c0002', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('R13 an uncommitted issue cannot eat into the hold',
  'supply_lot_commitment_covered', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a06073-d8c0-7000-8000-00000000b013','2026-09-02 10:20:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101', 'issue', -50, 'STOCK.PACKING_ISSUE',
    '01920000-0000-7000-8000-000000008010', NULL, 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('R14 FEFO · the first lot still has free stock to issue',
  'KLK.FEFO_VIOLATION', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a0607d-0080-7000-8000-00000000b014','2026-09-02 10:30:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102', 'issue', -5, 'STOCK.PACKING_ISSUE',
    '01920000-0000-7000-8000-000000008010', NULL, 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.accepts('R15 FEFO counts free stock: once all is held, the next lot issues', $q$
  DO $$ BEGIN
    INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a06086-2840-7000-8000-00000000b015','2026-09-02 10:40:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101', 'commit', 40, 'STOCK.CORPORATE_COMMIT',
    NULL, '01920000-0000-7000-8000-0000000c0002', 'user_01JQ0000000000000000000006', NULL, NULL);
    INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a06087-12a0-7000-8000-00000000b016','2026-09-02 10:41:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102', 'issue', -5, 'STOCK.PACKING_ISSUE',
    '01920000-0000-7000-8000-000000008010', NULL, 'user_01JQ0000000000000000000006', NULL, NULL);
  END $$$q$);

SELECT pg_temp.refuses_by('R16 a commitment must name its earmark',
  'stock_movement_commitment_named', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a06098-77c0-7000-8000-00000000b017','2026-09-02 11:00:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102', 'commit', 5, 'STOCK.CORPORATE_COMMIT',
    NULL, NULL, 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('R17 a commitment packs nothing',
  'stock_movement_commitment_packs_nothing', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060a1-9f80-7000-8000-00000000b018','2026-09-02 11:10:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102', 'commit', 5, 'STOCK.CORPORATE_COMMIT',
    '01920000-0000-7000-8000-000000008010', '01920000-0000-7000-8000-0000000c0003', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('R18 an adjustment cannot claim a commitment',
  'stock_movement_commitment_only_to_hold_or_draw', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060aa-c740-7000-8000-00000000b019','2026-09-02 11:20:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION',
    NULL, '01920000-0000-7000-8000-0000000c0001', 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'One jar cracked.')$q$);

SELECT pg_temp.refuses_by('R19 a release larger than the hold is refused',
  'KLK.COMMITMENT_EXCEEDED', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060b3-ef00-7000-8000-00000000b020','2026-09-02 11:30:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101', 'commit_release', -70, 'STOCK.CORPORATE_RELEASE',
    NULL, '01920000-0000-7000-8000-0000000c0001', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.accepts('R20 part of a hold is released when the order shrinks', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060bd-16c0-7000-8000-00000000b021','2026-09-02 11:40:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101', 'commit_release', -10, 'STOCK.CORPORATE_RELEASE',
    NULL, '01920000-0000-7000-8000-0000000c0001', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('R21 an earmark is committed once',
  'KLK.COMMITMENT_ALREADY_MADE', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060c6-3e80-7000-8000-00000000b022','2026-09-02 11:50:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101', 'commit', 5, 'STOCK.CORPORATE_COMMIT',
    NULL, '01920000-0000-7000-8000-0000000c0001', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('R22 an earmark cannot draw on another lot',
  'KLK.COMMITMENT_OTHER_LOT', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060cf-6640-7000-8000-00000000b023','2026-09-02 12:00:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102', 'commit_release', -5, 'STOCK.CORPORATE_RELEASE',
    NULL, '01920000-0000-7000-8000-0000000c0001', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('R23 nothing is committed from a depleted lot',
  'KLK.COMMITMENT_LOT_UNAVAILABLE', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060d8-8e00-7000-8000-00000000b024','2026-09-02 12:10:00+05:30',
    '01920000-0000-7000-8000-000000004001', '01920000-0000-7000-8000-000000005001', 'commit', 5, 'STOCK.CORPORATE_COMMIT',
    NULL, '01920000-0000-7000-8000-0000000c0004', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.accepts('R24 a committed issue draws its own lot, outside FEFO', $q$
  DO $$ BEGIN
    INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060e1-b5c0-7000-8000-00000000b025','2026-09-02 12:20:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102', 'commit', 20, 'STOCK.CORPORATE_COMMIT',
    NULL, '01920000-0000-7000-8000-0000000c0005', 'user_01JQ0000000000000000000006', NULL, NULL);
    INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060e2-a020-7000-8000-00000000b026','2026-09-02 12:21:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102', 'issue', -20, 'STOCK.CORPORATE_ISSUE',
    '01920000-0000-7000-8000-000000008010', '01920000-0000-7000-8000-0000000c0005', 'user_01JQ0000000000000000000006', NULL, NULL);
  END $$$q$);

SELECT pg_temp.accepts('R25 the committed issue took the stock and the hold together', $q$
  DO $$ DECLARE r integer; c integer; o integer; BEGIN
    SELECT remaining_qty, committed_qty INTO r, c FROM app.supply_lot
     WHERE supply_lot_id='01920000-0000-7000-8000-000000005102';
    SELECT on_hand_qty INTO o FROM app.supply_item WHERE supply_item_id='01920000-0000-7000-8000-000000004003';
    IF (r, c, o) IS DISTINCT FROM (75, 0, 175) THEN
      RAISE EXCEPTION 'lot %/% item %', r, c, o; END IF;
  END $$$q$);

SELECT pg_temp.refuses_by('R26 an issue cannot draw more than its earmark holds',
  'KLK.COMMITMENT_EXCEEDED', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060ea-dd80-7000-8000-00000000b027','2026-09-02 12:30:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005101', 'issue', -41, 'STOCK.CORPORATE_ISSUE',
    '01920000-0000-7000-8000-000000008010', '01920000-0000-7000-8000-0000000c0002', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SET SESSION AUTHORIZATION kalakar_hub_app;
SELECT pg_temp.accepts('R27 the app role commits and releases', $q$
  DO $$ BEGIN
    INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060f4-0540-7000-8000-00000000b028','2026-09-02 12:40:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102', 'commit', 5, 'STOCK.CORPORATE_COMMIT',
    NULL, '01920000-0000-7000-8000-0000000c0006', 'user_01JQ0000000000000000000006', NULL, NULL);
    INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    packing_record_id, commitment_id, moved_by, approved_by, note)
  VALUES ('01a060f4-efa0-7000-8000-00000000b029','2026-09-02 12:41:00+05:30',
    '01920000-0000-7000-8000-000000004003', '01920000-0000-7000-8000-000000005102', 'commit_release', -5, 'STOCK.CORPORATE_RELEASE',
    NULL, '01920000-0000-7000-8000-0000000c0006', 'user_01JQ0000000000000000000006', NULL, NULL);
  END $$$q$);
RESET SESSION AUTHORIZATION;

SELECT pg_temp.accepts('R28 the commitment guard is ENABLE ALWAYS', $q$
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger
                    WHERE tgrelid='app.stock_movement'::regclass
                      AND tgname='commitment_guard_t' AND tgenabled='A')
    THEN RAISE EXCEPTION 'not ENABLE ALWAYS'; END IF;
  END $$$q$);

-- ===========================================================================
-- §S · Revision 1.2 — the ledger keyed by its own UUIDv7, and its months
-- Every ID here is the UUIDv7 of its row's own instant. Lot A is received in
-- August 2026, a month v1.1 has; lot B today, a month v1.1 does not.
-- ===========================================================================
INSERT INTO app.supply_lot (supply_lot_id, lot_ref, supply_item_id, hub_id,
        bin_id, supplier_lot_code, received_qty, remaining_qty, unit_cost_minor,
        expires_on, status, received_at)
VALUES ('01920000-0000-7000-8000-0000000050a1', 'lot_01JQ8Z9K2M3N4P5Q6R7S8T9VA1', '01920000-0000-7000-8000-000000004002', '01920000-0000-7000-8000-00000000a001', '01920000-0000-7000-8000-00000000b004', 'GB-26-S1',
        20, 0, 4200, NULL, 'available', '2026-08-25 10:00:00+05:30'),
       ('01920000-0000-7000-8000-0000000050a2', 'lot_01JQ8Z9K2M3N4P5Q6R7S8T9VA2', '01920000-0000-7000-8000-000000004002', '01920000-0000-7000-8000-00000000a001', '01920000-0000-7000-8000-00000000b004', 'GB-26-S2',
        30, 0, 4200, NULL, 'available', '2026-11-19 10:00:00+05:30');
CREATE TEMP TABLE s_before AS
  SELECT on_hand_qty FROM app.supply_item WHERE supply_item_id = '01920000-0000-7000-8000-000000004002';

SELECT pg_temp.accepts('S01 lot A is received in August 2026', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a0372e-a940-7000-8000-00000000c000', '2026-08-25 10:00:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'receipt', 20, 'STOCK.PO_RECEIPT', NULL, 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.accepts('S02 lot B is received today, in a month v1.1 never created', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a1f211-9140-7000-8000-00000000c001', '2026-11-19 10:00:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a2', 'receipt', 30, 'STOCK.PO_RECEIPT', NULL, 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('S03 a retried receipt is refused by the key, not by the receipt guard',
  'stock_movement_2026_11_pk', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a1f211-9140-7000-8000-00000000c001', '2026-11-19 10:00:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a2', 'receipt', 30, 'STOCK.PO_RECEIPT', NULL, 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.accepts('S04 under ON CONFLICT DO NOTHING the same retry posts nothing', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a1f211-9140-7000-8000-00000000c001', '2026-11-19 10:00:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a2', 'receipt', 30, 'STOCK.PO_RECEIPT', NULL, 'user_01JQ0000000000000000000006', NULL, NULL)
  ON CONFLICT (stock_movement_id) DO NOTHING$q$);

SELECT pg_temp.accepts('S05 an adjustment of -1 on lot A in August', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a03765-97c0-7000-8000-00000000c002', '2026-08-25 11:00:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION', NULL, 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'Recount at the S fixture shelf.')$q$);

SELECT pg_temp.refuses_by('S06 the same adjustment retried after re-reading the clock is refused',
  'stock_movement_id_is_occurrence', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a03765-97c0-7000-8000-00000000c002', '2026-08-25 11:00:03+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION', NULL, 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'Recount at the S fixture shelf.')$q$);

SELECT pg_temp.accepts('S07 nothing posted twice: lot A holds 19, lot B 30, the item 49 more', $q$
  DO $$ DECLARE a integer; b integer; d integer; BEGIN
    SELECT remaining_qty INTO a FROM app.supply_lot WHERE supply_lot_id = '01920000-0000-7000-8000-0000000050a1';
    SELECT remaining_qty INTO b FROM app.supply_lot WHERE supply_lot_id = '01920000-0000-7000-8000-0000000050a2';
    SELECT i.on_hand_qty - s.on_hand_qty INTO d FROM app.supply_item i, s_before s
     WHERE i.supply_item_id = '01920000-0000-7000-8000-000000004002';
    IF (a, b, d) IS DISTINCT FROM (19, 30, 49) THEN
      RAISE EXCEPTION 'lot A %, lot B %, item moved %', a, b, d; END IF;
  END $$$q$);

SELECT pg_temp.accepts('S08 lot B commits ten to an earmark', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a1f248-7fc0-7000-8000-00000000c003', '2026-11-19 11:00:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a2', 'commit', 10, 'STOCK.CORPORATE_COMMIT', '01920000-0000-7000-8000-00000000c0a1', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('S09 a retried commitment is refused by the key, not COMMITMENT_ALREADY_MADE',
  'stock_movement_2026_11_pk', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a1f248-7fc0-7000-8000-00000000c003', '2026-11-19 11:00:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a2', 'commit', 10, 'STOCK.CORPORATE_COMMIT', '01920000-0000-7000-8000-00000000c0a1', 'user_01JQ0000000000000000000006', NULL, NULL)$q$);

SELECT pg_temp.refuses_by('S10 a movement that does not state its instant is refused',
  'null value in column "occurred_at"', $q$
  INSERT INTO app.stock_movement (stock_movement_id,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a0379c-8640-7000-8000-00000000c004', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION', NULL, 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'Recount at the S fixture shelf.')$q$);

SELECT pg_temp.refuses_by('S11 a movement ID that is not a UUIDv7 is refused',
  'stock_movement_id_is_v7', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a0379d-70a0-4000-8000-00000000c005', '2026-08-25 12:01:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION', NULL, 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'Recount at the S fixture shelf.')$q$);

SELECT pg_temp.accepts('S12 the ID''s millisecond is the instant''s floor: 0.6 ms later is the same', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a0379e-5b00-7000-8000-00000000c006', '2026-08-25 12:02:00.0006+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION', NULL, 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'Recount at the S fixture shelf.')$q$);

SELECT pg_temp.refuses_by('S13 an ID one millisecond after its instant is refused',
  'stock_movement_id_is_occurrence', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01a0379f-4561-7000-8000-00000000c007', '2026-08-25 12:03:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION', NULL, 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'Recount at the S fixture shelf.')$q$);

SELECT pg_temp.accepts('S14 December 2027, the factory''s last month, takes a movement', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01aa250d-f5e0-7000-8000-00000000c008', '2027-12-31 23:59:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION', NULL, 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'Recount at the S fixture shelf.')$q$);

SELECT pg_temp.refuses_by('S15 January 2028 does not exist until the scheduled job makes it',
  'no partition of relation "stock_movement" found for row', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01aa3bcd-a140-7000-8000-00000000c009', '2028-01-05 10:00:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION', NULL, 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'Recount at the S fixture shelf.')$q$);

SELECT pg_temp.refuses_by('S16 the job is given a month, never a day',
  'KLK.PARTITION_NOT_A_MONTH', $q$
  SELECT app.add_stock_movement_month('2028-01-15')$q$);

SET SESSION AUTHORIZATION kalakar_hub_app;

SELECT pg_temp.refuses_by('S17 the application cannot add a month',
  'permission denied for function add_stock_movement_month', $q$
  SELECT app.add_stock_movement_month('2028-01-01')$q$);

RESET SESSION AUTHORIZATION;

SELECT pg_temp.accepts('S18 the job adds January 2028', $q$
  SELECT app.add_stock_movement_month('2028-01-01')$q$);

SET SESSION AUTHORIZATION kalakar_hub_app;

SELECT pg_temp.accepts('S19 the application posts into the job''s month: the grant came with it', $q$
  INSERT INTO app.stock_movement (stock_movement_id, occurred_at,
    supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
    commitment_id, moved_by, approved_by, note)
  VALUES ('01aa3bcd-a140-7000-8000-00000000c009', '2028-01-05 10:00:00+05:30', '01920000-0000-7000-8000-000000004002',
    '01920000-0000-7000-8000-0000000050a1', 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION', NULL, 'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'Recount at the S fixture shelf.')$q$);

RESET SESSION AUTHORIZATION;

SELECT pg_temp.refuses_by('S20 nor can its owner delete from it: the guard came with the month',
  'KLK.APPEND_ONLY_VIOLATION', $q$
  SET LOCAL ROLE kalakar_hub_owner; DELETE FROM app.stock_movement_2028_01$q$);

SELECT pg_temp.accepts('S21 every month July 2026 to January 2028 exists, each starting where the last ended', $q$
  DO $$ DECLARE n integer; gaps integer; BEGIN
    WITH b AS (
      SELECT (regexp_match(pg_get_expr(c.relpartbound, c.oid),
                'FROM \(''([^'']+)''\) TO \(''([^'']+)''\)')) AS r
        FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
       WHERE i.inhparent = 'app.stock_movement'::regclass),
    o AS (SELECT r[1]::uuid lo, r[2]::uuid hi,
                 lead(r[1]::uuid) OVER (ORDER BY r[1]::uuid) nxt FROM b)
    SELECT count(*), count(*) FILTER (WHERE nxt IS NOT NULL AND nxt <> hi)
      INTO n, gaps FROM o;
    IF n <> 19 OR gaps <> 0 THEN
      RAISE EXCEPTION '% months, % gaps', n, gaps; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'stock_movement_2027_12')
    THEN RAISE EXCEPTION 'no December 2027'; END IF;
  END $$$q$);

SELECT pg_temp.accepts('S22 the ledger is partitioned by its ID, and the ID alone is its key', $q$
  DO $$ BEGIN
    IF pg_get_partkeydef('app.stock_movement'::regclass)
         <> 'RANGE (stock_movement_id)' THEN
      RAISE EXCEPTION 'partitioned by %',
        pg_get_partkeydef('app.stock_movement'::regclass); END IF;
    IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
         WHERE conname = 'stock_movement_pk'
           AND conrelid = 'app.stock_movement'::regclass)
         <> 'PRIMARY KEY (stock_movement_id)' THEN
      RAISE EXCEPTION 'key is not the ID alone'; END IF;
  END $$$q$);

SELECT pg_temp.accepts('S23 Gates 2 and 3 and the grant on every month, including the job months', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM pg_inherits i
     WHERE i.inhparent = 'app.stock_movement'::regclass
       AND ((SELECT relowner::regrole::text FROM pg_class
              WHERE oid = i.inhrelid) <> 'kalakar_hub_owner'
            OR NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = i.inhrelid
                         AND t.tgname LIKE '%_ao' AND t.tgenabled = 'A')
            OR NOT has_table_privilege('kalakar_hub_app', i.inhrelid, 'INSERT')
            OR has_table_privilege('kalakar_hub_app', i.inhrelid, 'UPDATE')
            OR has_table_privilege('kalakar_hub_app', i.inhrelid, 'DELETE'));
    IF n > 0 THEN RAISE EXCEPTION '% months unguarded or wrongly granted', n; END IF;
  END $$$q$);

SELECT pg_temp.accepts('S24 Gate 4 over the whole schema: no name PostgreSQL chose', $q$
  DO $$ DECLARE bad text; BEGIN
    SELECT string_agg(nm, ', ') INTO bad FROM (
      SELECT conname nm FROM pg_constraint WHERE connamespace = 'app'::regnamespace
      UNION
      SELECT c.relname FROM pg_class c WHERE c.relkind IN ('i','I')
         AND c.relnamespace = 'app'::regnamespace) x
     WHERE nm ~ '(_check|_key|_pkey|_fkey|_idx)[0-9]*$';
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'generated: %', bad; END IF;
  END $$$q$);

SELECT pg_temp.accepts('S25 the stock guards are still ENABLE ALWAYS', $q$
  DO $$ DECLARE n integer; BEGIN
    SELECT count(*) INTO n FROM pg_trigger
     WHERE tgrelid = 'app.stock_movement'::regclass AND tgenabled = 'A'
       AND tgname IN ('receipt_matches_lot_t','fefo_guard_t','commitment_guard_t',
                      'stock_apply_movement_t','stock_movement_ao');
    IF n <> 5 THEN RAISE EXCEPTION '% of 5', n; END IF;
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

\echo ''
\echo 'REFUSAL AUDIT'
SELECT n, name, constraint_hit FROM result
 WHERE expect='refusal' AND pass ORDER BY n;
