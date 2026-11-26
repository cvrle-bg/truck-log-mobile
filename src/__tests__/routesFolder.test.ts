import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const APP_DIR = join(__dirname, '..', 'app');

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

/**
 * Expo Router turns every `.tsx`/`.ts` under `src/app` into a route that ships in the bundle and can be opened by
 * a link. Tests and helpers there would run in the app (and crash it: `describe` does not exist on a phone).
 */
describe('src/app holds only routes', () => {
  it('has no test files or test folders', () => {
    const offenders = filesUnder(APP_DIR)
      .map((path) => relative(APP_DIR, path))
      .filter((path) => /(^|\/)__tests__\/|\.(test|spec)\.[jt]sx?$/.test(path));
    expect(offenders).toEqual([]);
  });

  it('has only route modules (.tsx/.ts files)', () => {
    const others = filesUnder(APP_DIR)
      .map((path) => relative(APP_DIR, path))
      .filter((path) => !/\.[jt]sx?$/.test(path));
    expect(others).toEqual([]);
  });
});
