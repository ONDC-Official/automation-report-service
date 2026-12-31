// Jest runs the GCR, report service and validation tests (npx jest); `npm test` (mocha) is unchanged.
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testMatch: [
    "<rootDir>/src/gcr/__tests__/**/*.test.ts",
    "<rootDir>/src/services/__tests__/**/*.test.ts",
    "<rootDir>/src/validations/**/__tests__/**/*.test.ts",
  ],
  testTimeout: 120000,
};
