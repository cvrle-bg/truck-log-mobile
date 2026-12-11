// https://docs.expo.dev/guides/customizing-metro/#adding-more-file-extensions-to-assetexts
// Sentry's Expo config is Expo's default config plus debug ids on the bundle and its source maps, so a Release crash
// can later be matched to its source (https://docs.sentry.io/platforms/react-native/manual-setup/expo/).
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

const config = getSentryExpoConfig(__dirname);

// The pdf.js bundled for the Android CMR viewer (`assets/pdfjs/`): its scripts ship as `.txt` and its image decoders
// as `.wasm`, so Metro copies them into the app as files instead of compiling them into the JS bundle.
config.resolver.assetExts.push('txt', 'wasm');

module.exports = config;
