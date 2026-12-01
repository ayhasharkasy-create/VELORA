import fs from 'node:fs';
import vm from 'node:vm';
const file = new URL('../../app/src/main/assets/index.html', import.meta.url);
const html = fs.readFileSync(file, 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
if (!scripts.length) throw new Error('No inline application script found.');
for (const [index, match] of scripts.entries()) new vm.Script(match[1], { filename: `index.html:inline-script-${index + 1}` });
console.log(`Frontend JavaScript syntax OK (${scripts.length} inline script block(s)).`);
