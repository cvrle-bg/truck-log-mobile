/**
 * Jest runs the app's code the way Metro builds it for the phone: the jest-expo preset, plus the React Compiler
 * (`experiments.reactCompiler` in app.json). Without the compiler flag, memoization bugs that only the phone
 * shows (a stale translation after a language switch, say) would pass every test.
 */
const expoPreset = require('jest-expo/jest-preset');

const SOURCE_PATTERN = '\\.[jt]sx?$';
const [babelJest, babelOptions] = expoPreset.transform[SOURCE_PATTERN];

module.exports = {
  preset: 'jest-expo',
  transform: {
    [SOURCE_PATTERN]: [babelJest, { ...babelOptions, caller: { ...babelOptions.caller, supportsReactCompiler: true } }],
    // The extra asset types in metro.config.js (the bundled pdf.js): an asset module, as jest-expo does for images.
    '\\.(txt|wasm)$': require.resolve('jest-expo/src/preset/assetFileTransformer.js'),
  },
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  clearMocks: true,
  restoreMocks: true,
};
