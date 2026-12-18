import type { BffResponse } from '@kalakar/contracts';
import { codeOf, problem } from '@kalakar/staff-bff';

const CHECK = 'Check what was entered';
const CHANGED = 'This changed since it was opened: look at it again';

/**
 * The hub console's refusals, in words somebody standing at a bench can act on. A code that is not
 * here is a fault of ours, and goes to the log.
 */
export const PROBLEMS: Readonly<Record<string, readonly [status: number, title: string]>> = {
  'HUB.BAD_ENTRY': [422, CHECK],
  'HUB.CONFLICT': [409, CHANGED],
  'HUB.TEST_ACCOUNT': [403, 'A test account changes nothing where real pieces are'],
  'HUB.UNKNOWN_PIECE': [404, 'No piece has this ID or tag'],
  'HUB.UNKNOWN_HUB': [404, 'Hub not found'],
  'HUB.NOT_RECEIVED': [409, 'This piece has not been received at the hub'],
  'HUB.RECEIVED_ALREADY': [409, 'Already received. A piece is received exactly once'],
  'HUB.UNKNOWN_LINE': [404, 'That batch has no such line'],
  'HUB.NOT_THAT_PIECE': [409, 'This piece is not the one on that line'],
  'HUB.BATCH_NOT_HERE': [409, 'That batch has not arrived yet'],
  'HUB.SKEW_EXCEEDED': [
    422,
    'This device’s clock is more than three days out: set it, then scan again',
  ],
  'HUB.UNKNOWN_BIN': [404, 'Bin not found'],
  'HUB.BIN_RETIRED': [409, 'That bin is out of use'],
  'HUB.BIN_FULL': [409, 'That bin is full'],
  'HUB.BIN_NOT_EMPTY': [409, 'Move what is in the bin first'],
  'HUB.BIN_CODE_TAKEN': [409, 'A bin here already has that code'],
  'HUB.CABINET_ZONE': [422, 'A locked cabinet stands in quarantine or supply only'],
  'HUB.WRONG_ZONE': [
    409,
    'Damaged, wrong or rejected pieces go to quarantine, and nothing else does',
  ],
  'HUB.GONE': [409, 'This piece has already left the hub'],
  'HUB.NO_CHECKLIST': [409, 'This craft has no checklist yet: two founders write one'],
  'HUB.BAD_INSPECTION': [422, 'Check the items and the findings'],
  'HUB.CHECKLIST_NOT_WALKED': [422, 'Check every item before passing a piece'],
  'HUB.MAJOR_NEEDS_PHOTO': [422, 'A major failure needs a photograph'],
  'HUB.PICTURES_OFF': [503, 'Pictures cannot be taken here yet'],
  'HUB.PHOTO_NOT_OF_PIECE': [422, 'That photograph is not of this piece'],
  'HUB.QC_SETTLED': [409, 'This piece has passed, or failed for good: it is not inspected again'],
  'HUB.CODE_UNKNOWN': [422, 'That code is not one you can use'],
  'HUB.NO_PACKING_SPEC': [409, 'There is no packing specification yet: two founders write one'],
  'HUB.NOT_PASSED': [409, 'Not packed: this piece has not passed QC'],
  'HUB.IN_QUARANTINE': [409, 'Not packed: this piece is in quarantine'],
  'HUB.PACKED_ALREADY': [409, 'This piece is already packed'],
  'HUB.NOT_PACKED': [409, 'Pack this piece first'],
  'HUB.UNKNOWN_PARCEL': [404, 'No open parcel has that courier and tracking number'],
  'HUB.NO_REFERENCE_YET': [409, 'This piece’s certificate number is still being made: try again'],
  'HUB.UNKNOWN_EXCEPTION': [404, 'Exception not found'],
  'HUB.WRONG_STATE': [409, CHANGED],
  'HUB.OWN_EXCEPTION': [403, 'Somebody else settles an exception that is yours'],
  'HUB.SETTLED_ALREADY': [409, 'This exception is already settled'],
  'HUB.NO_HUB': [503, 'No hub is set up here'],
  // Writing a checklist or the packing specification (the founders', decision 0075).
  'HUB.BAD_STANDARD': [422, 'Check the items, the codes and the layers'],
  'HUB.WRITTEN_MEANWHILE': [409, 'Someone wrote another version meanwhile: look, then write again'],
  'HUB.UNKNOWN_DRAFT': [404, 'That draft is not waiting to be put in force'],
  'HUB.APPROVAL_REQUIRED': [
    403,
    'The other founder approves it first, and its writer puts it in force',
  ],
  'HUB.CODE_MEANS_OTHERWISE': [409, 'A code keeps its meaning: use a new code for a new meaning'],

  'LOGISTICS.BAD_ENTRY': [422, CHECK],
  'LOGISTICS.CONFLICT': [409, CHANGED],
  'LOGISTICS.TEST_ACCOUNT': [403, 'A test account changes nothing where real batches are'],
  'LOGISTICS.UNKNOWN_BATCH': [404, 'Batch not found'],
  'LOGISTICS.UNKNOWN_CLUSTER': [404, 'Cluster not found'],
  'LOGISTICS.UNKNOWN_DEPARTURE': [404, 'Departure not found'],
  'LOGISTICS.CLUSTER_CLOSED': [409, 'The cluster is closed that day'],
  'LOGISTICS.DEPARTURE_TAKEN': [409, 'That departure already has a batch'],
  'LOGISTICS.DEPARTURE_PAST': [409, 'That departure is more than three days gone'],
  'LOGISTICS.CODE_UNKNOWN': [422, 'That code is not one you can use'],
  'LOGISTICS.WRONG_STATE': [409, 'The batch has moved on: look at it again'],
  'LOGISTICS.NOT_OPEN': [409, 'Open the batch before adding pieces'],
  'LOGISTICS.ALREADY_ON_BATCH': [409, 'This piece is already on this batch'],
  'LOGISTICS.ON_ANOTHER_BATCH': [409, 'This piece is on another batch'],
  'LOGISTICS.UNKNOWN_PIECE': [404, 'No piece has this ID'],
  'LOGISTICS.OTHER_CLUSTER': [409, 'This piece is another cluster’s'],
  'LOGISTICS.NOT_IN_VILLAGE': [409, 'This piece is no longer with its maker'],
  'LOGISTICS.STAYS_IN_VILLAGE': [409, 'Kept in the village until it is sold'],
  'LOGISTICS.NOT_FOR_TRAVEL': [
    409,
    'This piece was withdrawn, rejected or lost: it does not travel',
  ],
  'LOGISTICS.SOLD_NEEDS_ORDER': [
    409,
    'A sold piece travels with its order, which is not built yet',
  ],
  'LOGISTICS.SEALED': [409, 'The manifest is sealed: it cannot change'],
  'LOGISTICS.UNKNOWN_LINE': [404, 'That line is not on this batch'],
  'LOGISTICS.EMPTY': [409, 'Put a piece on the batch before sealing it'],
  'LOGISTICS.CHANGED_MEANWHILE': [409, 'A piece was added while sealing: look, then seal again'],
  'LOGISTICS.PIECE_STOPPED': [409, 'A piece on this batch may no longer travel: take it off first'],
  'LOGISTICS.SKEW_EXCEEDED': [
    422,
    'This device’s clock is more than three days out: set it, then record the departure again',
  ],
  'LOGISTICS.CHECKED_ALREADY': [409, 'This line is already checked, and a check is never changed'],
  'LOGISTICS.ON_THE_MANIFEST': [409, 'This piece is on the manifest: check its line instead'],
  'LOGISTICS.UNKNOWN_DISCREPANCY': [404, 'Discrepancy not found'],
  'LOGISTICS.OWN_DISCREPANCY': [403, 'Somebody else settles a discrepancy you raised'],
  'LOGISTICS.SETTLED_ALREADY': [409, 'This discrepancy is already settled'],
  'LOGISTICS.DISCREPANCY_OPEN': [409, 'Settle every discrepancy first'],
  'LOGISTICS.LINES_UNCHECKED': [409, 'Check every line first'],
  'LOGISTICS.RECEIPT_TWICE': [409, 'That receipt is already recorded for this batch'],
  'LOGISTICS.UNKNOWN_FREIGHT': [404, 'Cost not found'],
  'LOGISTICS.FREIGHT_MISSING': [409, 'Record what the trip cost, or say it cost nothing'],
  'LOGISTICS.FREIGHT_RECORDED': [409, 'A cost is recorded: it did not cost nothing'],
  'LOGISTICS.UNKNOWN_PARCEL': [404, 'Shipment not found'],
  // A parcel's label (task 2.07, with the shipping aggregator).
  'LOGISTICS.UNKNOWN_COURIER': [404, 'That courier is not one we use'],
  'LOGISTICS.NO_RATE_CARD': [409, 'That courier has no rate card in force'],
  'LOGISTICS.BAD_RATE_CARD': [409, 'That courier’s rate card has no volumetric divisor'],
  'LOGISTICS.NO_SERVICEABILITY': [503, 'No serviceability list has been loaded yet'],
  // The nightly sync's own refusal (decision 0090): a courier's list that breaks its own rules.
  'LOGISTICS.BAD_MASTER': [
    409,
    'The courier list received was not consistent, so it was not loaded',
  ],
  'LOGISTICS.NOT_SERVICEABLE': [409, 'That courier does not deliver to this pincode'],
  'LOGISTICS.AWB_TAKEN': [409, 'That courier already has a parcel with this number'],
  'LOGISTICS.HAS_PARCEL': [409, 'This shipment already has a parcel'],
  'LOGISTICS.BAD_CLOSURE': [422, 'Check the days and the note'],
  'LOGISTICS.CLOSURE_OVERLAPS': [409, 'The cluster is already closed on one of those days'],
  'LOGISTICS.CLOSURE_IN_HISTORY': [409, 'A departure already missed keeps its reason'],
  'LOGISTICS.UNKNOWN_CLOSURE': [404, 'Closure not found'],

  'MEDIA.NOT_CONFIGURED': [503, 'Pictures cannot be taken here yet'],
  'MEDIA.INTAKE_RULE_REQUIRED': [503, 'Pictures need an approved intake rule first'],
  'MEDIA.SIZE_EXCEEDED': [413, 'The picture is larger than the limit'],
  'MEDIA.BAD_UPLOAD_ID': [422, CHECK],
  'MEDIA.BAD_LIKENESS': [422, CHECK],
  'MEDIA.UPLOAD_CONFLICT': [409, 'Take the picture again'],
  'MEDIA.UNKNOWN_UPLOAD': [404, 'Take the picture again'],
  'MEDIA.UNKNOWN_ASSET': [404, 'Picture not found'],
  'PROVENANCE.NOT_YET': [409, 'This piece’s record is still being made: try again'],
  // Returns (decision 0103).
  'ORDER.UNKNOWN_RETURN': [404, 'Return not found'],
  'ORDER.RETURN_NOT_APPROVED': [409, 'This return is not approved, or was received already'],
};

export function opsProblem(error: unknown): BffResponse | undefined {
  const code = codeOf(error);
  const known = code === undefined ? undefined : PROBLEMS[code];
  return code === undefined || known === undefined
    ? undefined
    : problem(known[0], known[1], { code });
}
