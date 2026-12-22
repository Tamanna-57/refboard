import test from 'node:test';
import assert from 'node:assert/strict';
import { baseName, pinPaths, pathEntries } from '../src/lib/paths.js';
import { folderName, cleanFolder, splitMedia, sanitizePin } from '../src/lib/db.js';

const t = Date.UTC(2026, 9, 22, 10, 0, 0);

test('two captures of the same page in the same second get different files', () => {
  const a = { id: 'mxz2xj1384fggl', kind: 'page', createdAt: t, hostname: 'acme.test', title: 'Home', image: 'data:image/png;base64,AA' };
  const b = { ...a, id: 'mxz2xj3ly11y81' };
  assert.notEqual(pinPaths(a).screenshot, pinPaths(b).screenshot);
  assert.match(baseName(a), /_acme-test_home_fggl$/);
});

test('light records (media flags, no media) map to the same paths as full ones', () => {
  const full = { id: 'abc123', kind: 'recording', createdAt: t, hostname: 'acme.test', title: 'Reveal', videoType: 'video/mp4', video: {}, contactSheet: 'data:image/jpeg;base64,AA', frames: [{ t: 0, image: 'x' }, { t: 1, image: 'y' }] };
  const { light } = splitMedia(full);
  light.media = { video: true, contactSheet: true, frames: 2 };
  assert.deepEqual(pinPaths(light), pinPaths(full));
  assert.deepEqual(pathEntries(pinPaths(full)), [pinPaths(full).video, pinPaths(full).contactSheet, pinPaths(full).frames[0].split('/').slice(0, 2).join('/')]);
});

test('splitMedia moves screenshots, videos and frame images out of the record', () => {
  const { light, media } = splitMedia({ id: 'p', image: 'data:image/png;base64,AA', frames: [{ t: 5, image: 'data:image/jpeg;base64,BB' }], note: 'x' });
  assert.deepEqual(light, { id: 'p', frames: [{ t: 5 }], note: 'x' });
  assert.deepEqual(media, { image: 'data:image/png;base64,AA', frames: ['data:image/jpeg;base64,BB'] });
  assert.equal(splitMedia({ id: 'p', note: 'only text' }).media, null);
});

test('project folder names Chrome can write to', () => {
  assert.equal(cleanFolder('con'), '_con');
  assert.equal(cleanFolder('AUX.backup'), '_AUX.backup');
  assert.equal(cleanFolder('.design'), 'design');
  assert.equal(cleanFolder('  Tape: Shop?. '), 'Tape Shop');
  assert.equal(cleanFolder(''), 'Untitled');
  assert.equal(cleanFolder('Console'), 'Console');
  assert.equal(folderName('Tape Shop', ['tape shop']), 'Tape Shop 2');
});

test('backups and shared refboard.json files are cleaned before they are trusted', () => {
  const p = sanitizePin({
    id: 'x', url: 'javascript:alert(1)', favicon: 'https://acme.test/favicon.ico', downloads: { 'Refboard/a.png': 7 },
    thumb: '"><a href=https://phish.example>', image: 'data:image/png;base64,AA', frames: [{ t: 1, image: 'https://evil.example/x.png' }], tags: 'nope',
  });
  assert.equal(p.downloads, undefined);
  assert.equal(p.url, '');
  assert.equal(p.favicon, 'https://acme.test/favicon.ico');
  assert.equal(p.thumb, null);
  assert.equal(p.image, 'data:image/png;base64,AA');
  assert.deepEqual(p.frames, [{ t: 1, image: null }]);
  assert.deepEqual(p.tags, []);
});
