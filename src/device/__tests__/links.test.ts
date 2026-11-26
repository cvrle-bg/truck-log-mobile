import { Linking } from 'react-native';

import { callNumber, isOpenableLink, openLink } from '../links';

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
