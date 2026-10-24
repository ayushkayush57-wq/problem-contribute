// htmlparser2 (via sanitize-html) and its siblings ship ES modules only; Jest runs CommonJS, so those packages are transpiled.
const ESM_DEPS = ['htmlparser2', 'entities', 'domhandler', 'domutils', 'domelementtype', 'dom-serializer'];
const base = {
  transform: { '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.jest.json', diagnostics: false }] },
  transformIgnorePatterns: [`/node_modules/(?!(\\.pnpm/)?(${ESM_DEPS.join('|')})[@/])`],
  testEnvironment: 'node',
  moduleFileExtensions: ['js', 'json', 'ts'],
};
module.exports = {
  projects: [
    { ...base, displayName: 'unit', rootDir: '.', testMatch: ['<rootDir>/test/unit/**/*.spec.ts'] },
    { ...base, displayName: 'e2e', rootDir: '.', testMatch: ['<rootDir>/test/e2e/**/*.e2e-spec.ts'], setupFiles: ['<rootDir>/test/e2e/env.ts'], globalSetup: '<rootDir>/test/e2e/global-setup.ts', testTimeout: 30000 },
  ],
};
