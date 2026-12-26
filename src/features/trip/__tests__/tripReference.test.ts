import type { Trip } from '@/api/types';

import { clientReference, referenceLabel } from '../tripReference';

const withOrder = { reference: 'TR-2612-1004', client_reference: '6046059' };
const withoutOrder = { reference: 'TR-2612-1005', client_reference: null };

describe('clientReference', () => {
  it('is the forwarder order number when the trip has one', () => {
    expect(clientReference(withOrder)).toBe('6046059');
  });

  it('is null without an order number, also from a server that does not send the field yet', () => {
    expect(clientReference(withoutOrder)).toBeNull();
    expect(clientReference({ reference: 'TR-1' })).toBeNull();
  });

  it('treats a blank order number as none', () => {
    expect(clientReference({ reference: 'TR-1', client_reference: '  ' })).toBeNull();
  });

  it('trims the order number', () => {
    expect(clientReference({ reference: 'TR-1', client_reference: ' 6046059 ' })).toBe('6046059');
  });

  it('a value that is not text (a server sending a number) counts as none, without throwing', () => {
    const numeric = { reference: 'TR-1', client_reference: 6046059 as unknown as Trip['client_reference'] };

    expect(clientReference(numeric)).toBeNull();
    expect(referenceLabel(numeric)).toBe('TR-1');
  });
});

describe('referenceLabel', () => {
  it('puts the order number first, then our number', () => {
    expect(referenceLabel(withOrder)).toBe('6046059 · TR-2612-1004');
  });

  it('is our number alone without an order number, also from a server that does not send the field', () => {
    expect(referenceLabel(withoutOrder)).toBe('TR-2612-1005');
    expect(referenceLabel({ reference: 'TR-2612-1005' })).toBe('TR-2612-1005');
  });
});
