/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  // minimessage-js can only be loaded from its ES module build, which Jest has to
  // convert to CommonJS.
  transform: {
    "^.+\\.ts$": "ts-jest",
    "minimessage\\.esm\\.js$": [
      "ts-jest",
      { isolatedModules: true, diagnostics: false },
    ],
  },
  transformIgnorePatterns: ["/node_modules/(?!minimessage-js/)"],
};
