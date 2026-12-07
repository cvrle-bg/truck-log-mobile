// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // Generated: native projects (expo prebuild), web export, Expo cache, test coverage report.
    // `npm run lint` is `eslint .` (not `expo lint`, which loads `.env` files), so these must be ignored here.
    ignores: ['ios/*', 'android/*', 'dist/*', 'web-build/*', '.expo/*', 'coverage/*'],
  },
  {
    // Node scripts (`npm run vendor:pdfjs`); eslint-config-expo gives Node globals only to metro.config.js.
    files: ['scripts/**/*.js'],
    languageOptions: { globals: { __dirname: 'readonly', __filename: 'readonly' } },
  },
  {
    // TypeScript already checks namespace members (`npm run typecheck`); this rule misses re-exported enums such as
    // `Notifications.AndroidImportance` and is slow (typescript-eslint performance troubleshooting).
    files: ['**/*.ts', '**/*.tsx'],
    rules: { 'import/namespace': 'off' },
  },
]);
