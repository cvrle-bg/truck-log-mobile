import fs from 'fs';
import path from 'path';

const SRC = path.join(__dirname, '..', '..', '..');

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : sources(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/**
 * The package's main file also exports the agenda, the timeline and the expandable calendar, which bring the whole of
 * lodash, moment and recyclerlistview into the app. Only the plain calendar is used, so only it is imported.
 */
it('no app file imports react-native-calendars through its main file', () => {
  const barrel = /from 'react-native-calendars'/;
  expect(sources(SRC).filter((file) => barrel.test(fs.readFileSync(file, 'utf8'))).map((file) => path.relative(SRC, file))).toEqual([]);
});
