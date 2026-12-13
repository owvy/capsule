// Fails if any published type declaration contains the `any` type.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist';

/** The code part of one declaration line: drops JSDoc lines and anything after `//` or `/*`. */
function stripComments(line) {
	if (line.trimStart().startsWith('*')) {
		return '';
	}
	const cuts = [line.indexOf('//'), line.indexOf('/*')].filter((index) => index !== -1);
	return cuts.length > 0 ? line.slice(0, Math.min(...cuts)) : line;
}
const offenders = readdirSync(dir)
	.filter((file) => /\.d\.c?ts$/.test(file))
	.flatMap((file) =>
		readFileSync(join(dir, file), 'utf8')
			.split('\n')
			.map((line, i) => ({ file, line: i + 1, text: line }))
			.filter(({ text }) => /\bany\b/.test(stripComments(text))),
	);

if (offenders.length > 0) {
	for (const o of offenders) {
		console.error(`${o.file}:${String(o.line)}  ${o.text.trim()}`);
	}
	console.error('\n`any` found in published types.');
	process.exit(1);
}
console.log('No `any` in published types.');
