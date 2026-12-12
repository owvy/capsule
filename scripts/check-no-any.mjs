// Fails if any published type declaration contains the `any` type.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist';
const offenders = readdirSync(dir)
  .filter((file) => /\.d\.c?ts$/.test(file))
  .flatMap((file) =>
    readFileSync(join(dir, file), 'utf8')
      .split('\n')
      .map((line, i) => ({ file, line: i + 1, text: line }))
      .filter(({ text }) => /\bany\b/.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$|\*.*$/g, ''))),
  );

if (offenders.length > 0) {
  for (const o of offenders) console.error(`${o.file}:${String(o.line)}  ${o.text.trim()}`);
  console.error('\n`any` found in published types.');
  process.exit(1);
}
console.log('No `any` in published types.');
