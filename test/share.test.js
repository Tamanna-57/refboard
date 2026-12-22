import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readZip } from '../src/lib/unzip.js';
import { createZip } from '../src/lib/zip.js';
import { projectsInZip } from '../src/lib/share.js';

test('reads the ZIPs Refboard writes', async () => {
  const zip = await readZip(createZip([{ name: 'p/refboard.json', data: '{"app":"refboard"}' }, { name: 'p/screenshots/a.png', data: new Uint8Array([1, 2, 3]) }]));
  assert.deepEqual(zip.names, ['p/refboard.json', 'p/screenshots/a.png']);
  assert.equal(await zip.text('p/refboard.json'), '{"app":"refboard"}');
  assert.deepEqual([...new Uint8Array(await (await zip.blob('p/screenshots/a.png')).arrayBuffer())], [1, 2, 3]);
  assert.equal(await zip.blob('missing'), null);
});

test('reads ZIPs re-packed by other tools (deflate, folder entries, __MACOSX)', async () => {
  const zip = await readZip(new Uint8Array(fs.readFileSync(new URL('./fixtures/deflated-project.zip', import.meta.url))));
  const [project, ...more] = projectsInZip(zip);
  assert.equal(more.length, 0, 'the __MACOSX copy is not a project');
  assert.equal(project.label, 'Fieldnote study');
  assert.equal(JSON.parse(await project.readIndex()).pins[0].title, 'Héro');
  const png = await project.read('screenshots/a.png');
  assert.equal(png.type, 'image/png');
  assert.equal(png.size, 308);
});

test('rejects files that are not ZIPs', async () => {
  await assert.rejects(readZip(new Uint8Array(100)), /not a ZIP/);
});
