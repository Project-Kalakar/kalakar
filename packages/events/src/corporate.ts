import { defineEvent } from './define.js';

/** Only the receipt's correlation reference is public. No fields from the form travel. */
export const GiftingEnquiryReceived = defineEvent({
  topic: 'kalakar.demand.corporate.v1',
  eventType: 'GiftingEnquiryReceived',
  eventVersion: 1,
  aggregateType: 'gifting_enquiry',
  payload: {},
});
