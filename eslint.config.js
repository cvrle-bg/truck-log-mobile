// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // Generated: native projects (expo prebuild), web export, Expo cache.
    ignores: ['ios/*', 'android/*', 'dist/*', '.expo/*'],
  },
  {
    // TypeScript already checks namespace members (`npm run typecheck`); this rule misses re-exported enums such as
    // `Notifications.AndroidImportance` and is slow (typescript-eslint performance troubleshooting).
    files: ['**/*.ts', '**/*.tsx'],
    rules: { 'import/namespace': 'off' },
  },
]);
