// https://docs.expo.dev/guides/customizing-metro/#adding-more-file-extensions-to-assetexts
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The pdf.js bundled for the Android CMR viewer (`assets/pdfjs/`): its scripts ship as `.txt` and its image decoders
// as `.wasm`, so Metro copies them into the app as files instead of compiling them into the JS bundle.
config.resolver.assetExts.push('txt', 'wasm');

module.exports = config;
