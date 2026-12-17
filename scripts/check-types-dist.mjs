// Compiles test-dist/ (the type contract and a consumer) against the built package, as a user would
// import it. CI runs the same on TypeScript 5.4, 5.9 and 7.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';

const link = 'test-dist/node_modules/@owvy/capsule';
mkdirSync('test-dist/node_modules/@owvy', { recursive: true });
rmSync(link, { force: true, recursive: true });
symlinkSync('../../..', link);

const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
execFileSync(process.execPath, [tsc, '-p', 'test-dist'], { stdio: 'inherit' });
console.log('Type contract holds against dist.');
