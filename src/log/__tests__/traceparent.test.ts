import { newTraceparent } from '@/log/traceparent';

describe('newTraceparent', () => {
  it('matches the W3C format', () => {
    const { header, traceId } = newTraceparent();
    expect(header).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(header.split('-')[1]).toBe(traceId);
  });

  it('differs between calls', () => {
    expect(newTraceparent().header).not.toBe(newTraceparent().header);
  });

  it('is never all zeros', () => {
    const spy = jest.spyOn(Math, 'random').mockReturnValue(0);
    const { traceId, header } = newTraceparent();
    spy.mockRestore();
    expect(traceId).not.toMatch(/^0+$/);
    expect(header.split('-')[2]).not.toMatch(/^0+$/);
  });
});
