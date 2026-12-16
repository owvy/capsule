import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		include: ['src/**/*.test.ts'],
		exclude: ['**/node_modules/**', '.stryker-tmp/**'],
		typecheck: { include: ['src/**/*.test-d.ts'], tsconfig: './tsconfig.json' },
		coverage: {
			provider: 'v8',
			include: ['src/**'],
			exclude: ['src/**/*.test.ts', 'src/**/*.test-d.ts', 'src/test/**'],
			// Never lower these. Mutation testing (stryker.config.mjs) checks that the tests also assert.
			thresholds: { branches: 100, functions: 100, lines: 100, statements: 100 },
		},
	},
});
