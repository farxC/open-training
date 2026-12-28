module.exports = function (api) {
  api.cache(true);
  return {
    presets: [
      ["babel-preset-expo", { jsxImportSource: "nativewind" }],
    ],
    plugins: [
      // Current Radix builds (web only, behind @rn-primitives) use ES2022 static class blocks,
      // which babel-preset-expo in SDK 52 does not transform.
      "@babel/plugin-transform-class-static-block",
      "react-native-reanimated/plugin",
    ],
  };
};
