// The public types, as published (dist/index.d.ts), are snapshotted in api/capsule.d.ts. Any change
// to them fails this check, so a type change is always a reviewed diff in the PR, never a surprise.
// After an intended change: npm run build && npm run api:update, and commit api/capsule.d.ts.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const built = readFileSync('dist/index.d.ts', 'utf8').replaceAll('\r\n', '\n');
const snapshot = 'api/capsule.d.ts';

if (process.argv.includes('--update')) {
	mkdirSync('api', { recursive: true });
	writeFileSync(snapshot, built);
	console.log(`Updated ${snapshot}.`);
	process.exit(0);
}

let saved = '';
try {
	saved = readFileSync(snapshot, 'utf8').replaceAll('\r\n', '\n');
} catch {
	// No snapshot yet: report below.
}
if (saved !== built) {
	const a = saved.split('\n');
	const b = built.split('\n');
	const line = b.findIndex((text, i) => text !== a[i]);
	console.error(`The public types changed (first difference at ${snapshot}:${String(line + 1)}):`);
	console.error(`  was: ${a[line] ?? '(nothing)'}`);
	console.error(`  now: ${b[line] ?? '(nothing)'}`);
	console.error('If this is intended, run `npm run api:update`, add a type test, and commit the snapshot.');
	process.exit(1);
}
console.log('Public types match the api/ snapshot.');
