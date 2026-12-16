/** Mutation testing: `npm run test:mutation` (part of `npm run check`). Every mutant must die: never lower `break`. A mutant that cannot be killed (an equivalent mutant) gets a `// Stryker disable` comment with the reason. */
export default {
	testRunner: 'vitest',
	plugins: ['@stryker-mutator/vitest-runner'],
	mutate: ['src/**/*.ts', '!src/**/*.test.ts', '!src/**/*.test-d.ts', '!src/test/**', '!src/index.ts'],
	reporters: ['clear-text', 'progress'],
	coverageAnalysis: 'perTest',
	thresholds: { high: 100, low: 100, break: 100 },
	tempDirName: '.stryker-tmp',
};
