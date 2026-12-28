const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

// Radix (behind @rn-primitives, web only) imports subpaths such as `@radix-ui/utils/aria` that
// exist only in the package `exports` map, which Metro in Expo SDK 52 ignores by default.
// Resolve just those requests with `exports` on, so the rest of the graph is unchanged.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith("@radix-ui/utils/")) {
    return context.resolveRequest(
      { ...context, unstable_enablePackageExports: true },
      moduleName,
      platform,
    );
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = withNativeWind(config, { input: "./global.css" });
