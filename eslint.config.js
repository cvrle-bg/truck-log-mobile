// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // Generated: native projects (expo prebuild), web export, Expo cache.
    ignores: ['ios/*', 'android/*', 'dist/*', '.expo/*'],
  },
]);
