import { describe, expect, it } from '@jest/globals';
import { LATE_CAPTURE_WAIT_MS, RUNNER, SAGA_TYPE } from '../../src/application/deps.js';
import { lateRefundKey } from '../../src/application/payment-steps.js';

// What ENG-01 is fixed to (DM-18 §06; decision 0097).
describe('ENG-01', () => {
  it('runs one kind of saga, under its own principal', () => {
    expect(SAGA_TYPE).toBe('consumer_order');
    expect(RUNNER).toMatch(/^system:eng_order\.[a-z_]+$/);
  });

  it('waits blueprint §12’s two hours for a late capture, the figure DM-11 §07 uses', () => {
    expect(LATE_CAPTURE_WAIT_MS).toBe(2 * 60 * 60 * 1000);
  });

  it('asks for one refund per order whose payment came too late, whatever path finds it', () => {
    expect(lateRefundKey('order_01ABC')).toBe('order_01ABC:late_capture_refund');
    expect(lateRefundKey('order_01ABC')).toMatch(/^[A-Za-z0-9_.:-]{1,200}$/);
  });
});
