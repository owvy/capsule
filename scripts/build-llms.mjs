// Builds llms-full.txt: llms.txt + README + AGENTS.md adoption guide + every example.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8').trim();
const examples = readdirSync('examples')
  .filter((file) => file.endsWith('.ts'))
  .sort()
  .map((file) => `### examples/${file}\n\n\`\`\`ts\n${read(`examples/${file}`)}\n\`\`\``);

const agents = read('AGENTS.md');
const adoption = agents.slice(agents.indexOf('## Adopting capsule'));

const out = [
  read('llms.txt'),
  '---',
  read('README.md'),
  '---',
  adoption,
  '---',
  '## Examples (type-checked in CI)',
  ...examples,
].join('\n\n');

writeFileSync('llms-full.txt', `${out}\n`);
console.log(`llms-full.txt written (${String(out.length)} chars)`);
