import { airDistanceLabel, haversineKm } from '../distance';
import { translatorFor } from '@/i18n/t';

describe('haversineKm', () => {
  it('measures Beograd to München as about 770 km through the air', () => {
    const km = haversineKm({ lat: 44.8125, lng: 20.4612 }, { lat: 48.1351, lng: 11.582 });

    expect(km).toBeGreaterThan(760);
    expect(km).toBeLessThan(790);
  });

  it('is zero for the same point and symmetric', () => {
    const a = { lat: 45.2671, lng: 19.8335 };
    const b = { lat: 48.2082, lng: 16.3738 };

    expect(haversineKm(a, a)).toBe(0);
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 6);
  });
});

describe('airDistanceLabel', () => {
  it('rounds to whole kilometres behind a tilde', () => {
    expect(airDistanceLabel(419.6, translatorFor('en'))).toBe('~420 km');
  });

  it('shows a short distance as ~0 km', () => {
    expect(airDistanceLabel(0.37, translatorFor('en'))).toBe('~0 km');
  });
});
