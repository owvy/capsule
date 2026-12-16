// Fails if the npm tarball would ship anything beyond the expected files, or if the package
// gained runtime dependencies. Keeps the footprint small (no source maps, no stray files).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const allowed = new Set([
	'AGENTS.md',
	'CHANGELOG.md',
	'LICENSE',
	'README.md',
	'dist/index.cjs',
	'dist/index.d.cts',
	'dist/index.d.ts',
	'dist/index.js',
	'llms-full.txt',
	'llms.txt',
	'package.json',
]);

// Use the npm that runs this script (`npm run test:dist`), not whatever `npm` is first on PATH.
const npmCli = process.env['npm_execpath'];
if (!npmCli) {
	console.error('Run this through npm: npm run test:dist');
	process.exit(1);
}
const output = JSON.parse(
	execFileSync(process.execPath, [npmCli, 'pack', '--dry-run', '--json', '--ignore-scripts'], { encoding: 'utf8' }),
);
// npm 10/11 print an array, npm 12 an object keyed by package name.
const pack = Array.isArray(output) ? output[0] : Object.values(output)[0];
const files = (pack?.files ?? []).map((file) => file.path);
const unexpected = files.filter((file) => !allowed.has(file));
const missing = [...allowed].filter((file) => !files.includes(file));

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const deps = ['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap((key) =>
	Object.keys(pkg[key] ?? {}).map((name) => `${key}: ${name}`),
);

const problems = [
	...unexpected.map((file) => `unexpected file in the tarball: ${file}`),
	...missing.map((file) => `missing from the tarball: ${file}`),
	...deps.map((dep) => `runtime dependency (capsule has none): ${dep}`),
];
if (problems.length > 0) {
	console.error(problems.join('\n'));
	process.exit(1);
}
console.log(`Tarball: ${String(files.length)} files, ${String(pack.size)} bytes, no runtime dependencies.`);
