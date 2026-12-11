// SoundSticker Studio — personal WhatsApp sound sticker maker.
// Run: npm start   then open the printed URL on your laptop or iPhone (same Wi-Fi).
import express from 'express';
import multer from 'multer';
import os from 'node:os';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createWhatsApp } from './src/whatsapp.js';
import { createStickerStore, checkFfmpeg, MAX_SECONDS } from './src/stickers.js';
import { createPackStore, PackError } from './src/packs.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const APP_PIN = (process.env.APP_PIN || '').trim();
const ON_RENDER = Boolean(process.env.RENDER);

// On a public server the page must be locked, or anyone with the link could send from your WhatsApp.
if (ON_RENDER && APP_PIN.length < 4) {
  console.error('\n✖ APP_PIN is missing. Set APP_PIN (at least 4 characters) in Render → Environment, then redeploy.\n');
  process.exit(1);
}

const wa = createWhatsApp({ authDir: path.join(DATA, 'auth') });
const store = createStickerStore({
  historyDir: path.join(DATA, 'history'),
  tmpDir: path.join(DATA, 'tmp'),
});
const packs = createPackStore({ file: path.join(DATA, 'packs.json') });
// Stickers made before packs existed, or left behind by a deleted pack, belong to the default pack.
const packIdOf = (item) => (item.packId && packs.get(item.packId) ? item.packId : packs.defaultPack().id);
const stickersIn = (packId) => store.list().filter((i) => packIdOf(i) === packId);

const upload = multer({
  dest: path.join(DATA, 'tmp'),
  limits: { fileSize: 200 * 1024 * 1024, files: 1 },
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Render/Heroku-style HTTPS proxy in front
app.get('/healthz', (req, res) => res.json({ ok: true }));
app.use(express.json({ limit: '1mb' }));

// ---------- optional PIN lock (recommended when other people share your Wi-Fi) ----------
const pinToken = APP_PIN ? createHmac('sha256', APP_PIN).update('soundsticker-studio').digest('hex') : null;
const readCookie = (req, name) => {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
};
const isAuthed = (req) => {
  if (!APP_PIN) return true;
  const t = readCookie(req, 'ss_auth');
  return Boolean(t && t.length === pinToken.length && timingSafeEqual(Buffer.from(t), Buffer.from(pinToken)));
};

app.post('/api/login', (req, res) => {
  if (!APP_PIN) return res.json({ ok: true });
  const pin = String(req.body?.pin || '');
  if (pin.length !== APP_PIN.length || !timingSafeEqual(Buffer.from(pin), Buffer.from(APP_PIN))) {
    return res.status(401).json({ error: 'Wrong PIN' });
  }
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `ss_auth=${pinToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${60 * 60 * 24 * 90}${secure}`);
  res.json({ ok: true });
});

app.use(['/api', '/media'], (req, res, next) => {
  if (req.path === '/login' || isAuthed(req)) return next();
  res.status(401).json({ error: 'locked', locked: true });
});

// ---------- one job at a time (FFmpeg is CPU-heavy) ----------
let queue = Promise.resolve();
const enqueue = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

// ---------- API ----------
app.get('/api/status', (req, res) => {
  const s = wa.state;
  res.json({
    whatsapp: {
      status: s.status,
      qr: s.status === 'qr' ? s.qrDataUrl : null,
      pairingCode: s.pairingCode,
      me: s.me,
      error: s.lastError,
    },
    maxSeconds: MAX_SECONDS,
    locked: Boolean(APP_PIN),
  });
});

app.post('/api/whatsapp/connect', async (req, res) => {
  await wa.reconnect();
  res.json({ ok: true });
});

app.post('/api/whatsapp/pair', async (req, res) => {
  try {
    const code = await wa.requestPairingCode(req.body?.phone);
    res.json({ ok: true, code });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/whatsapp/logout', async (req, res) => {
  await wa.logout();
  res.json({ ok: true });
});

app.get('/api/stickers', (req, res) => res.json({ items: store.list().map((i) => ({ ...i, packId: packIdOf(i) })) }));

// ---------- packs ----------
const sendPackError = (res, err) => {
  if (err instanceof PackError) return res.status(err.status).json({ error: err.message });
  console.error('[packs] failed:', err.message);
  res.status(500).json({ error: 'Something went wrong with the pack. Try again.' });
};

app.get('/api/packs', (req, res) => {
  const items = store.list();
  res.json({
    packs: packs.list().map((p) => ({ ...p, count: items.filter((i) => packIdOf(i) === p.id).length })),
  });
});

app.post('/api/packs', (req, res) => {
  try {
    res.json({ pack: packs.create({ name: req.body?.name, publisher: req.body?.publisher }) });
  } catch (err) { sendPackError(res, err); }
});

// Rename and/or change creator. Saved stickers get the new info written into their files.
app.patch('/api/packs/:id', async (req, res) => {
  try {
    const result = await enqueue(() => {
      const before = packs.get(req.params.id);
      const pack = packs.update(req.params.id, { name: req.body?.name, publisher: req.body?.publisher });
      const changed = before.name !== pack.name || before.publisher !== pack.publisher;
      const list = changed ? stickersIn(pack.id) : [];
      for (const item of list) store.setPack(item.id, pack);
      return { pack, updated: list.length };
    });
    res.json(result);
  } catch (err) { sendPackError(res, err); }
});

// Delete a pack. Its stickers are kept and moved to the default pack.
app.delete('/api/packs/:id', async (req, res) => {
  try {
    const result = await enqueue(() => {
      const pack = packs.get(req.params.id);
      if (!pack) throw new PackError('That pack no longer exists.', 404);
      if (pack.isDefault) throw new PackError('The default pack cannot be deleted.');
      const target = packs.defaultPack();
      const list = stickersIn(pack.id);
      for (const item of list) store.setPack(item.id, target);
      packs.remove(pack.id);
      return { ok: true, moved: list.length, movedTo: target };
    });
    res.json(result);
  } catch (err) { sendPackError(res, err); }
});

// Send every sticker in a pack to "Message yourself", oldest first, one at a time.
app.post('/api/packs/:id/send', async (req, res) => {
  const pack = packs.get(req.params.id);
  if (!pack) return res.status(404).json({ error: 'That pack no longer exists.', sent: 0 });
  const list = stickersIn(pack.id).reverse();
  if (!list.length) return res.status(400).json({ error: 'This pack has no stickers yet.', sent: 0 });
  let sent = 0;
  try {
    for (const item of list) {
      const sticker = store.loadForSend(item.id);
      if (!sticker) continue;
      await enqueue(() => wa.sendToSelf(sticker));
      store.update(item.id, { sent: true, sentAt: Date.now(), sendError: null });
      sent += 1;
      if (sent < list.length) await new Promise((r) => setTimeout(r, 700)); // don't flood WhatsApp
    }
    res.json({ ok: true, sent, total: list.length });
  } catch (err) {
    res.status(400).json({ error: err.message, sent, total: list.length });
  }
});

app.post('/api/stickers', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const b = req.body || {};
  const wantSend = b.send === 'true' || b.send === true;
  try {
    const result = await enqueue(async () => {
      // Read the pack inside the queue so a rename or delete that ran first is respected.
      const pack = b.packId ? packs.get(b.packId) : packs.defaultPack();
      if (!pack) throw new PackError('That pack no longer exists. Pick another pack.');
      const { meta, media } = await store.create({
        uploadPath: req.file.path,
        originalName: req.file.originalname,
        type: b.type === 'normal' ? 'normal' : 'sound',
        start: Number(b.start) || 0,
        duration: Number(b.duration) || MAX_SECONDS,
        fit: b.fit,
        crop: b.crop,
        emoji: b.emoji,
        pack,
      });
      if (!wantSend) return { item: meta, sent: false };
      try {
        await wa.sendToSelf(media);
        return { item: store.update(meta.id, { sent: true, sentAt: Date.now(), sendError: null }), sent: true };
      } catch (err) {
        return { item: store.update(meta.id, { sendError: err.message }), sent: false, sendError: err.message };
      }
    });
    res.json(result);
  } catch (err) {
    if (err instanceof PackError) {
      try { rmSync(req.file.path, { force: true }); } catch {}
      return res.status(err.status).json({ error: err.message });
    }
    console.error('[sticker] failed:', err.message);
    res.status(400).json({ error: friendlyError(err) });
  }
});

// Move a sticker to another pack.
app.patch('/api/stickers/:id', async (req, res) => {
  try {
    const result = await enqueue(() => {
      if (!store.get(req.params.id)) throw new PackError('Sticker not found.', 404);
      const pack = packs.get(req.body?.packId);
      if (!pack) throw new PackError('That pack no longer exists. Pick another pack.');
      const item = store.setPack(req.params.id, pack);
      return { item: { ...item, packId: pack.id } };
    });
    res.json(result);
  } catch (err) { sendPackError(res, err); }
});

app.post('/api/stickers/:id/send', async (req, res) => {
  const sticker = store.loadForSend(req.params.id);
  if (!sticker) return res.status(404).json({ error: 'Sticker not found' });
  try {
    await enqueue(() => wa.sendToSelf(sticker));
    res.json({ ok: true, item: store.update(req.params.id, { sent: true, sentAt: Date.now(), sendError: null }) });
  } catch (err) {
    store.update(req.params.id, { sendError: err.message });
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/stickers/:id', (req, res) => {
  res.json({ ok: store.remove(req.params.id) });
});

// Sticker files for previews/downloads.
app.get('/media/:id/:file', (req, res) => {
  const { id, file } = req.params;
  if (!/^[a-z0-9-]+$/i.test(id) || !['sticker.webp', 'sound.ogg'].includes(file)) return res.sendStatus(404);
  const p = path.join(store.historyDir, id, file);
  if (!store.fileExists(p)) return res.sendStatus(404);
  if (req.query.download) res.attachment(`${id}-${file}`);
  res.sendFile(p);
});

// no-cache = browser re-checks the page on each load, so updates show up right away.
app.use(express.static(path.join(ROOT, 'public'), {
  extensions: ['html'],
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));

function friendlyError(err) {
  const msg = String(err?.message || err);
  if (/ENOENT.*ff(mpeg|probe)|spawn ff/i.test(msg)) return 'FFmpeg is not installed or not on PATH.';
  if (/Invalid data found|moov atom/i.test(msg)) return 'Could not read that video file.';
  return msg.split('\n')[0].slice(0, 300);
}

// ---------- boot ----------
const ffmpegOk = await checkFfmpeg();
if (!ffmpegOk) {
  console.error('\n✖ FFmpeg/FFprobe not found. Install it first (see README), then run npm start again.\n');
  process.exit(1);
}

app.listen(PORT, HOST, () => {
  // Skip virtual adapters (VirtualBox/GNS3 host-only, VMware, Hyper-V/WSL, Docker): phones can't reach them.
  const VIRTUAL = /virtualbox|vbox|vmware|vmnet|vethernet|hyper-v|wsl|docker|loopback|npcap/i;
  const lan = Object.entries(os.networkInterfaces())
    .filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([, addrs]) => addrs || [])
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('192.168.56.'))
    .map((i) => `http://${i.address}:${PORT}`);
  if (ON_RENDER) {
    console.log(`\n🔊 SoundSticker Studio is running on Render (port ${PORT}). Open your onrender.com URL.\n`);
    if (process.env.WA_DISABLED !== '1') wa.start();
    return;
  }
  console.log('\n🔊 SoundSticker Studio is running');
  console.log(`   Laptop:  http://localhost:${PORT}`);
  for (const u of lan) console.log(`   iPhone:  ${u}   (same Wi-Fi)`);
  if (!APP_PIN) console.log('   Tip: set APP_PIN=1234 to lock the page with a PIN.');
  console.log('');
  if (process.env.WA_DISABLED !== '1') wa.start();
});
