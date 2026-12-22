import { etaMinutes, ticketCode } from './ticket.js';

describe('ticketCode', () => {
  it('pads the number to three digits', () => {
    expect(ticketCode('C', 7)).toBe('C-007');
    expect(ticketCode('P', 42)).toBe('P-042');
  });

  it('keeps numbers past 999 whole', () => {
    expect(ticketCode('A', 1204)).toBe('A-1204');
  });
});

describe('etaMinutes', () => {
  it('is 0 for the ticket that is next', () => {
    expect(etaMinutes(0, 200, 3)).toBe(0);
  });

  it('shares the people ahead between the counters, rounding up', () => {
    // 4 people x 120 s = 480 s of work, over 3 counters = 160 s.
    expect(etaMinutes(4, 120, 3)).toBe(3);
  });

  it('assumes 3 minutes per person until the day has a measured average', () => {
    expect(etaMinutes(2, null, 1)).toBe(6);
    expect(etaMinutes(2, 0, 1)).toBe(6);
  });

  it('never divides by zero counters', () => {
    expect(etaMinutes(1, 60, 0)).toBe(1);
  });
});
