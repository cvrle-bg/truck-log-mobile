import { translatorFor } from '@/i18n/t';
import { vehicleLine } from '../vehicleLine';

const t = translatorFor('sr');
const truck = { ulid: 'a', name: 'MAN', registration_plate: 'BG 1234-AB' };
const trailer = { ulid: 'b', name: 'Schmitz', registration_plate: 'BG 567-PR' };

describe('vehicleLine', () => {
  it('names the truck and the trailer', () => {
    expect(vehicleLine({ vehicle: truck, trailer }, t)).toBe('Vozilo: BG 1234-AB · Prikolica: BG 567-PR');
  });

  it('names the truck alone', () => {
    expect(vehicleLine({ vehicle: truck, trailer: null }, t)).toBe('Vozilo: BG 1234-AB');
  });

  it('says None for a trip without a truck', () => {
    expect(vehicleLine({ vehicle: null, trailer: null }, t)).toBe('Vozilo: Nema');
  });
});
