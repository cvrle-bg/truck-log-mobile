import { addSink, isLogged } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import { Linking } from 'react-native';

import { callNumber, isOpenableLink, LinkOpenError, openLink } from '../links';

describe('openLink', () => {
  it('opens an https link', async () => {
    await openLink('https://truck-log.example/cmr/1?signature=x');

    expect(Linking.openURL).toHaveBeenCalledWith('https://truck-log.example/cmr/1?signature=x');
  });

  it.each(['trucklog://planned/reject?trip=x', 'intent://x#Intent;end', 'sms:+381601234567', 'javascript:alert(1)', 'file:///etc/hosts', ''])(
    'refuses %p without opening anything',
    async (url) => {
      await expect(openLink(url)).rejects.toThrow();
      expect(Linking.openURL).not.toHaveBeenCalled();
    },
  );

  it('allows plain http only in development', () => {
    expect(isOpenableLink('http://192.168.1.10/cmr.pdf')).toBe(__DEV__);
  });
});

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

  it('openLink failure logs scheme https and no URL', async () => {
    jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('no app'));

    await expect(openLink('https://truck-log.example/cmr/1?signature=secret')).rejects.toThrow('Could not open a https link');
    expect(events[0].attributes).toEqual({ scheme: 'https' });
    expect(JSON.stringify(events)).not.toContain('signature');
  });
});
