import { addSink, isLogged } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import { Linking } from 'react-native';

import { callNumber, LinkOpenError } from '../links';

describe('callNumber', () => {
  it('dials only digits and the plus sign', async () => {
    await callNumber('+381 11 123-4567;x');

    expect(Linking.openURL).toHaveBeenCalledWith('tel:+381111234567');
  });
});

let events: LogEvent[] = [];
let removeSink: () => void;
beforeEach(() => {
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});
afterEach(() => removeSink());

describe('link failures', () => {
  it('callNumber throws LinkOpenError without the number and logs scheme tel', async () => {
    jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('Unable to open URL: tel:+381601234567'));

    const error = await callNumber('+381 60 123 4567').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LinkOpenError);
    expect(isLogged(error)).toBe(true);
    expect((error as Error).name).toBe('LinkOpenError');
    expect((error as Error).message).toBe('Could not open a tel link');
    expect(events).toMatchObject([{ severity: 'error', source: 'os', area: 'device.link', attributes: { scheme: 'tel' }, error: { type: 'Error', message: 'link open failed' } }]);
    expect(JSON.stringify(events)).not.toContain('381');
    expect(JSON.stringify(events)).not.toContain('Unable to open');
  });
});
