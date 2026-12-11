// Sticker packs: pack store rules, pack info written inside the sticker file, and the HTTP API.
// Run: node --test test/   (needs FFmpeg, like wire-check.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extractWhatsAppExifMeta } from 'wa-sound-sticker';
import { createPackStore, PackError } from '../src/packs.js';
import { createStickerStore } from '../src/stickers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = path.join(here, 'sample.mp4');
const tmp = () => mkdtempSync(path.join(tmpdir(), 'ss-packs-'));

// ---------- pack store ----------
test('first run creates one default pack', () => {
  const dir = tmp();
  const packs = createPackStore({ file: path.join(dir, 'packs.json') });
  const all = packs.list();
  assert.equal(all.length, 1);
  assert.equal(all[0].isDefault, true);
  assert.equal(all[0].name, 'SoundSticker Studio');
  assert.equal(all[0].publisher, 'Me');
  assert.match(all[0].id, /^[0-9a-f-]{36}$/);
  assert.equal(packs.defaultPack().id, all[0].id);
});

test('create trims text, strips control characters and persists', () => {
  const dir = tmp();
  const file = path.join(dir, 'packs.json');
  const packs = createPackStore({ file });
  const p = packs.create({ name: '  Kucing\n Lucu\u0007 ', publisher: '  Zol  ' });
  assert.equal(p.name, 'Kucing Lucu');
  assert.equal(p.publisher, 'Zol');
  assert.equal(p.isDefault, false);
  const reloaded = createPackStore({ file });
  assert.deepEqual(reloaded.get(p.id), p);
});

test('creator name is optional; pack name is required', () => {
  const packs = createPackStore({ file: path.join(tmp(), 'packs.json') });
  assert.equal(packs.create({ name: 'No creator' }).publisher, '');
  assert.throws(() => packs.create({ name: '   ' }), (e) => e instanceof PackError && /name/i.test(e.message));
  assert.throws(() => packs.create({}), PackError);
  assert.throws(() => packs.create({ name: 123 }), PackError);
});

test('text over 128 characters is refused, 128 is accepted', () => {
  const packs = createPackStore({ file: path.join(tmp(), 'packs.json') });
  assert.equal(packs.create({ name: 'a'.repeat(128) }).name.length, 128);
  assert.throws(() => packs.create({ name: 'b'.repeat(129) }), PackError);
  assert.throws(() => packs.create({ name: 'ok', publisher: 'c'.repeat(129) }), PackError);
});

test('duplicate pack names are refused, case-insensitive', () => {
  const packs = createPackStore({ file: path.join(tmp(), 'packs.json') });
  packs.create({ name: 'Memes' });
  assert.throws(() => packs.create({ name: ' memes ' }), (e) => e instanceof PackError && /already/i.test(e.message));
});

test('update renames and changes creator; renaming to its own name is fine', () => {
  const packs = createPackStore({ file: path.join(tmp(), 'packs.json') });
  const p = packs.create({ name: 'Old', publisher: 'A' });
  assert.equal(packs.update(p.id, { name: 'Old' }).name, 'Old');
  const u = packs.update(p.id, { name: 'New', publisher: 'B' });
  assert.equal(u.name, 'New');
  assert.equal(u.publisher, 'B');
  assert.equal(packs.update(p.id, { publisher: '' }).publisher, '');
  assert.equal(packs.get(p.id).name, 'New');
  assert.throws(() => packs.update('00000000-0000-4000-8000-000000000000', { name: 'x' }), (e) => e.status === 404);
});

test('default pack cannot be deleted; others can', () => {
  const packs = createPackStore({ file: path.join(tmp(), 'packs.json') });
  assert.throws(() => packs.remove(packs.defaultPack().id), (e) => e instanceof PackError && e.status === 400);
  const p = packs.create({ name: 'Temp' });
  packs.remove(p.id);
  assert.equal(packs.get(p.id), null);
  assert.throws(() => packs.remove(p.id), (e) => e.status === 404);
});

test('a broken packs.json is never overwritten', () => {
  const dir = tmp();
  const file = path.join(dir, 'packs.json');
  writeFileSync(file, '{not json');
  assert.throws(() => createPackStore({ file }), /packs\.json/);
  assert.equal(readFileSync(file, 'utf8'), '{not json');
});

test('get() ignores ids that are not pack ids', () => {
  const packs = createPackStore({ file: path.join(tmp(), 'packs.json') });
  assert.equal(packs.get('../etc'), null);
  assert.equal(packs.get(undefined), null);
});

// ---------- pack info inside the sticker file ----------
test('new sticker carries its pack id, name and creator; moving rewrites them', async () => {
  const dir = tmp();
  const packs = createPackStore({ file: path.join(dir, 'packs.json') });
  const a = packs.create({ name: 'Pack A', publisher: 'Creator A' });
  const b = packs.create({ name: 'Pack B', publisher: '' });
  const store = createStickerStore({ historyDir: path.join(dir, 'history'), tmpDir: path.join(dir, 'tmp') });
  const upload = path.join(dir, 'upload');
  writeFileSync(upload, readFileSync(sample));

  const { meta, media } = await store.create({
    uploadPath: upload, originalName: 'sample.mp4', type: 'sound', start: 0, duration: 2, emoji: '😂', pack: a,
  });
  assert.equal(meta.packId, a.id);
  const sentExif = extractWhatsAppExifMeta(media.webpBuffer);
  assert.equal(sentExif['sticker-pack-id'], a.id);
  assert.equal(sentExif['sticker-pack-name'], 'Pack A');
  assert.equal(sentExif['sticker-pack-publisher'], 'Creator A');
  const soundSha = sentExif['sound-sha256'];
  assert.ok(soundSha, 'sound sticker keeps its sound hash');

  const file = path.join(dir, 'history', meta.id, 'sticker.webp');
  assert.deepEqual(extractWhatsAppExifMeta(readFileSync(file)), sentExif, 'saved file matches what was sent');

  const moved = store.setPack(meta.id, b);
  assert.equal(moved.packId, b.id);
  const after = extractWhatsAppExifMeta(readFileSync(file));
  assert.equal(after['sticker-pack-id'], b.id);
  assert.equal(after['sticker-pack-name'], 'Pack B');
  assert.equal(after['sticker-pack-publisher'], undefined, 'empty creator is left out');
  assert.deepEqual(after.emojis, ['😂']);
  assert.equal(after['sound-sha256'], soundSha);
  assert.equal(moved.webpBytes, readFileSync(file).length);

  const forSend = store.loadForSend(meta.id);
  assert.equal(extractWhatsAppExifMeta(forSend.webpBuffer)['sticker-pack-id'], b.id);
  assert.equal(store.setPack('nope/../x', b), null);
});

// ---------- HTTP API (real server, WhatsApp off) ----------
async function startServer() {
  const dataDir = tmp();
  const port = 4400 + Math.floor(Math.random() * 400);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(here, '..'),
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', WA_DISABLED: '1', APP_PIN: '', RENDER: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const call = async (method, p, body) => {
    const res = await fetch(base + p, {
      method, headers: body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { call, dataDir, stop: () => { child.kill(); try { rmSync(dataDir, { recursive: true, force: true }); } catch {} } };
}

test('API: packs CRUD, sticker into pack, move, rename rewrites files, delete moves stickers to default', async (t) => {
  const s = await startServer();
  t.after(s.stop);

  let r = await s.call('GET', '/api/packs');
  assert.equal(r.status, 200);
  assert.equal(r.data.packs.length, 1);
  const def = r.data.packs[0];
  assert.equal(def.isDefault, true);
  assert.equal(def.count, 0);

  r = await s.call('POST', '/api/packs', { name: '' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /name/i);

  r = await s.call('POST', '/api/packs', { name: 'Raya', publisher: 'Zol' });
  assert.equal(r.status, 200);
  const raya = r.data.pack;

  // Make a sticker straight into the Raya pack.
  const fd = new FormData();
  fd.append('type', 'normal'); fd.append('duration', '1'); fd.append('packId', raya.id); fd.append('send', 'false');
  fd.append('file', new Blob([readFileSync(sample)]), 'sample.mp4');
  r = await s.call('POST', '/api/stickers', fd);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const sticker = r.data.item;
  assert.equal(sticker.packId, raya.id);
  const file = path.join(s.dataDir, 'history', sticker.id, 'sticker.webp');
  assert.equal(extractWhatsAppExifMeta(readFileSync(file))['sticker-pack-publisher'], 'Zol');

  // Unknown pack on create is refused, not silently swapped.
  const bad = new FormData();
  bad.append('type', 'normal'); bad.append('packId', '00000000-0000-4000-8000-000000000000');
  bad.append('file', new Blob([readFileSync(sample)]), 'sample.mp4');
  r = await s.call('POST', '/api/stickers', bad);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /pack/i);

  r = await s.call('GET', '/api/stickers');
  assert.equal(r.data.items.find((i) => i.id === sticker.id).packId, raya.id);
  r = await s.call('GET', '/api/packs');
  assert.equal(r.data.packs.find((p) => p.id === raya.id).count, 1);

  // A sticker saved before packs existed (no packId in meta.json) shows up in the default pack.
  const metaFile = path.join(s.dataDir, 'history', sticker.id, 'meta.json');
  const saved = JSON.parse(readFileSync(metaFile, 'utf8'));
  const { packId: _drop, ...legacy } = saved;
  writeFileSync(metaFile, JSON.stringify(legacy));
  r = await s.call('GET', '/api/stickers');
  assert.equal(r.data.items.find((i) => i.id === sticker.id).packId, def.id);
  r = await s.call('GET', '/api/packs');
  assert.equal(r.data.packs.find((p) => p.id === def.id).count, 1);
  writeFileSync(metaFile, JSON.stringify(saved));

  // Rename + new creator rewrites the sticker file.
  r = await s.call('PATCH', `/api/packs/${raya.id}`, { name: 'Raya 2026', publisher: 'Zolf' });
  assert.equal(r.status, 200);
  assert.equal(r.data.updated, 1);
  let exif = extractWhatsAppExifMeta(readFileSync(file));
  assert.equal(exif['sticker-pack-name'], 'Raya 2026');
  assert.equal(exif['sticker-pack-publisher'], 'Zolf');

  r = await s.call('PATCH', `/api/packs/${raya.id}`, { name: def.name });
  assert.equal(r.status, 400, 'cannot rename onto another pack name');

  // Move the sticker to the default pack and back.
  r = await s.call('PATCH', `/api/stickers/${sticker.id}`, { packId: def.id });
  assert.equal(r.status, 200);
  assert.equal(extractWhatsAppExifMeta(readFileSync(file))['sticker-pack-id'], def.id);
  r = await s.call('PATCH', `/api/stickers/${sticker.id}`, { packId: 'not-a-pack' });
  assert.equal(r.status, 400);
  r = await s.call('PATCH', '/api/stickers/missing-123', { packId: def.id });
  assert.equal(r.status, 404);
  r = await s.call('PATCH', `/api/stickers/${sticker.id}`, { packId: raya.id });
  assert.equal(r.status, 200);

  // Send all needs WhatsApp; with it off the error says so and nothing is marked sent.
  r = await s.call('POST', `/api/packs/${raya.id}/send`);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /not connected/i);
  assert.equal(r.data.sent, 0);

  // Deleting the pack moves its sticker to the default pack instead of deleting it.
  r = await s.call('DELETE', `/api/packs/${def.id}`);
  assert.equal(r.status, 400);
  r = await s.call('DELETE', `/api/packs/${raya.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.moved, 1);
  assert.ok(existsSync(file), 'sticker file still there');
  exif = extractWhatsAppExifMeta(readFileSync(file));
  assert.equal(exif['sticker-pack-id'], def.id);
  assert.equal(exif['sticker-pack-name'], def.name);
  r = await s.call('GET', '/api/packs');
  assert.equal(r.data.packs.length, 1);
  assert.equal(r.data.packs[0].count, 1);

  // Empty pack send is refused with a helpful message.
  r = await s.call('POST', '/api/packs', { name: 'Empty' });
  r = await s.call('POST', `/api/packs/${r.data.pack.id}/send`);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /no stickers/i);
});
