import { owvy } from '@owvy/config/eslint';
import functional from 'eslint-plugin-functional';

export default [
	...owvy({
		tsconfigRootDir: import.meta.dirname,
		publicApi: ['src/index.ts'],
		ignores: ['test-dist', '.stryker-tmp', 'reports'],
	}),
	// Functional core: no `let`, no mutation, no `this`, no loops. Exceptions need a reasoned eslint-disable.
	{
		files: ['src/**/*.ts'],
		ignores: ['src/**/*.test.ts', 'src/**/*.test-d.ts', 'src/test/**'],
		plugins: { functional },
		rules: {
			'functional/no-let': 'error',
			'functional/immutable-data': 'error',
			'functional/no-this-expressions': 'error',
			'functional/no-classes': 'error',
			'functional/no-loop-statements': 'error',
		},
	},
];
