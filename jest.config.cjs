/** @type {import('jest').Config} */
const sharedModuleNameMapper = {
  '^(\\.{1,2}/.*)\\.(js|mjs)$': '$1',
};

const esmPackages = ['uuid'];
const esmPattern = `[/\\\\]node_modules[/\\\\](?!(\\.pnpm[/\\\\].*[/\\\\])?(${esmPackages.join('|')})[/\\\\])`;

module.exports = {
  maxWorkers: 1,
  testTimeout: 30000,
  projects: [
    {
      displayName: 'unit',
      testMatch: ['<rootDir>/tests/unit/**/*.test.ts'],
      transform: {
        '^.+\\.ts$': ['ts-jest', { tsconfig: { module: 'CommonJS', moduleResolution: 'Node', esModuleInterop: true, isolatedModules: true } }],
        '^.+\\.js$': ['ts-jest', { tsconfig: { module: 'CommonJS', moduleResolution: 'Node', esModuleInterop: true, isolatedModules: true }, allowJs: true }],
      },
      moduleNameMapper: sharedModuleNameMapper,
      transformIgnorePatterns: [esmPattern],
    },
    {
      displayName: 'integration',
      testMatch: [
        '<rootDir>/tests/integration/**/*.test.ts',
        '<rootDir>/tests/e2e/**/*.test.ts',
      ],
      extensionsToTreatAsEsm: ['.ts'],
      transform: {
        '^.+\\.ts$': ['ts-jest', {
          tsconfig: 'tsconfig.test.json',
          useESM: true,
        }],
      },
      moduleNameMapper: sharedModuleNameMapper,
      setupFiles: ['<rootDir>/tests/setup/env.ts'],
      setupFilesAfterEnv: ['<rootDir>/tests/setup/integration.setup.ts'],
    },
  ],
};
