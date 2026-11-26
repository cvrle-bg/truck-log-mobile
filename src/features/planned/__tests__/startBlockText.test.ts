import { startBlockText } from '@/features/planned/startBlockText';
import { t } from '@/i18n/t';

describe('startBlockText', () => {
  it('tells the driver when they can start, while another trip is on the road (the web’s wording)', () => {
    expect(startBlockText({ code: 'trip.already_active', params: {} }, t)).toBe('You can start it once the current trip is completed.');
  });

  it('falls back to the error text for any other reason', () => {
    expect(startBlockText({ code: 'trip.truck_busy', params: {} }, t)).toBe('This truck is on another trip right now.');
  });
});
