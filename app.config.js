// https://docs.expo.dev/workflow/configuration/ (dynamic config: gets app.json as `config`)

const TIME_SENSITIVE = 'com.apple.developer.usernotifications.time-sensitive';

/**
 * The app config is app.json, as it is. Only a build signed with a free Apple account (Personal Team) sets
 * `TOURA_FREE_SIGNING=1`: such a team cannot sign the Time Sensitive Notifications entitlement (owner 10.12., Xcode:
 * „Personal development teams … do not support the Time Sensitive Notifications capability”), so that build drops it.
 * The loud movement alert then still sounds, but a Focus may hold it back. Every other build keeps it (owner 07.12.).
 */
function appConfig(config, env) {
  if (env.TOURA_FREE_SIGNING !== '1') {
    return config;
  }
  const { [TIME_SENSITIVE]: _timeSensitive, ...entitlements } = config.ios?.entitlements ?? {};
  return { ...config, ios: { ...config.ios, entitlements } };
}

module.exports = ({ config }) => appConfig(config, process.env);
module.exports.appConfig = appConfig;
