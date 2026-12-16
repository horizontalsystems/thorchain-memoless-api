import { referenceAmountsAround } from '../src/utils/reference-amount';

describe('referenceAmountsAround', () => {
  it.each([
    // amount, reference, decimals, above, atOrBelow
    ['1.00000000', '31080', 8, '1.00031080', '0.99931080'],
    ['2.000000', '01158', 6, '2.001158', '1.901158'],
    ['0.00200000', '99999', 8, '0.00299999', '0.00199999'],
    ['0.200000', '99999', 6, '0.299999', '0.199999'],
    ['1000000', '31080', 8, '1000000.00031080', '999999.99931080'],
    ['1.00031080', '31080', 8, '1.00131080', '1.00031080'],
    ['0.5', '00000', 8, '0.50100000', '0.50000000'],
    // Below the reference itself: rounding down used to loop for ever
    ['0.00020000', '31080', 8, '0.00031080', '0.00031080'],
    // Too large for a float to tell neighbouring amounts apart: was off by several steps
    ['100000000000000', '31080', 8, '100000000000000.00031080', '99999999999999.99931080']
  ])('%s with reference %s at %i decimals', (amount, reference, decimals, above, atOrBelow) => {
    expect(referenceAmountsAround(amount, reference, decimals)).toEqual({ above, atOrBelow });
  });

  it.each([['1e-7', '31080', 8], ['', '31080', 8], ['-1', '31080', 8], ['1', '1234567', 6], ['1', '', 8]])(
    'refuses amount "%s" with reference "%s" at %i decimals',
    (amount, reference, decimals) => {
      expect(() => referenceAmountsAround(amount, reference, decimals)).toThrow();
    }
  );
});
