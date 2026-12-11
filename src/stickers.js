// Video -> sticker pipeline (FFmpeg + wa-sound-sticker) and on-disk history.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import {
  mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, statSync,
} from 'node:fs';
import sharp from 'sharp';
import {
  createSoundSticker, buildWhatsAppStickerMeta, extractWhatsAppExifMeta, injectWhatsAppExif,
} from 'wa-sound-sticker';

// Write the pack id, name and creator into the sticker's EXIF (what WhatsApp shows on tap).
// Keeps the emojis and sound hash already there, so a sound sticker still plays its sound.
export function withPackInfo(webpBuffer, pack) {
  let old = null;
  try { old = extractWhatsAppExifMeta(webpBuffer); } catch {}
  const meta = buildWhatsAppStickerMeta({
    packId: pack.id,
    packName: pack.name,
    publisher: pack.publisher || '',
    emojis: old?.emojis,
    soundSha256: old?.['sound-sha256'] || null,
  });
  return injectWhatsAppExif(webpBuffer, meta);
}

const run = promisify(execFile);

export const MAX_SECONDS = 10; // WhatsApp sound sticker limit
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.3gp', '.avi']);
const IMAGE_EXTS = new Set(['.gif', '.png', '.jpg', '.jpeg', '.webp']);

// crop = { x, y, w, h } as fractions (0..1) of the displayed frame. Returns null for "whole frame".
export function parseCrop(raw) {
  if (!raw) return null;
  let c = raw;
  if (typeof raw === 'string') { try { c = JSON.parse(raw); } catch { return null; } }
  const n = (v) => Math.min(1, Math.max(0, Number(v)));
  let x = n(c.x), y = n(c.y), w = n(c.w), h = n(c.h);
  if (![x, y, w, h].every(Number.isFinite) || w < 0.02 || h < 0.02) return null;
  w = Math.min(w, 1 - x); h = Math.min(h, 1 - y);
  if (x < 0.002 && y < 0.002 && w > 0.996 && h > 0.996) return null; // basically the whole frame
  return { x, y, w, h };
}

const cropFilter = (c) => c
  ? `crop=trunc(iw*${c.w.toFixed(5)}/2)*2:trunc(ih*${c.h.toFixed(5)}/2)*2:trunc(iw*${c.x.toFixed(5)}):trunc(ih*${c.y.toFixed(5)}),`
  : '';

// Crop a picture. Static images go through sharp (respects iPhone EXIF rotation); GIFs through FFmpeg.
async function cropImage(input, ext, crop, jobDir) {
  if (!crop) return input;
  if (ext === '.gif') {
    const out = path.join(jobDir, 'cropped.gif');
    await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', input,
      '-vf', `${cropFilter(crop)}split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse`, out], { timeout: 60_000 });
    return out;
  }
  const img = sharp(input).rotate();
  const { data, info } = await img.toBuffer({ resolveWithObject: true });
  const left = Math.floor(crop.x * info.width), top = Math.floor(crop.y * info.height);
  const width = Math.max(1, Math.min(info.width - left, Math.round(crop.w * info.width)));
  const height = Math.max(1, Math.min(info.height - top, Math.round(crop.h * info.height)));
  const out = path.join(jobDir, 'cropped.png');
  await sharp(data).extract({ left, top, width, height }).png().toFile(out);
  return out;
}

export async function checkFfmpeg() {
  try {
    await run('ffmpeg', ['-version']);
    await run('ffprobe', ['-version']);
    return true;
  } catch {
    return false;
  }
}

export async function probe(filePath) {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath,
  ], { timeout: 20_000 });
  const j = JSON.parse(stdout);
  const streams = j.streams || [];
  return {
    duration: parseFloat(j.format?.duration) || 0,
    hasVideo: streams.some((s) => s.codec_type === 'video'),
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
  };
}

// Cut the chosen part of the video into a small, standard H.264/AAC clip.
// This also normalises iPhone HEVC .MOV files before the sticker encoder sees them.
async function trimClip(input, output, { start, duration, keepAudio, crop }) {
  const args = ['-y', '-hide_banner', '-loglevel', 'error'];
  if (start > 0) args.push('-ss', start.toFixed(3));
  args.push(
    '-i', input,
    '-t', duration.toFixed(3),
    '-map', '0:v:0',
  );
  if (keepAudio) args.push('-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k', '-ac', '1');
  else args.push('-an');
  args.push(
    '-vf', `${cropFilter(crop)}scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    output,
  );
  await run('ffmpeg', args, { timeout: 120_000 });
}

export function createStickerStore({ historyDir, tmpDir, maxItems = 60 }) {
  mkdirSync(historyDir, { recursive: true });
  mkdirSync(tmpDir, { recursive: true });

  // Clear leftovers from a previous run.
  for (const f of readdirSync(tmpDir)) {
    try { rmSync(path.join(tmpDir, f), { recursive: true, force: true }); } catch {}
  }

  const metaPath = (id) => path.join(historyDir, id, 'meta.json');
  const safeId = (id) => /^[a-z0-9-]+$/i.test(id) ? id : null;

  function list() {
    if (!existsSync(historyDir)) return [];
    return readdirSync(historyDir)
      .filter((id) => existsSync(metaPath(id)))
      .map((id) => { try { return JSON.parse(readFileSync(metaPath(id), 'utf8')); } catch { return null; } })
      .filter(Boolean)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  function get(id) {
    id = safeId(id);
    if (!id || !existsSync(metaPath(id))) return null;
    return JSON.parse(readFileSync(metaPath(id), 'utf8'));
  }

  function update(id, patch) {
    const meta = { ...get(id), ...patch };
    writeFileSync(metaPath(id), JSON.stringify(meta, null, 2));
    return meta;
  }

  function remove(id) {
    id = safeId(id);
    if (!id) return false;
    rmSync(path.join(historyDir, id), { recursive: true, force: true });
    return true;
  }

  function prune() {
    const items = list();
    for (const item of items.slice(maxItems)) remove(item.id);
  }

  // Load the stored files back into the shape sendToSelf() needs.
  function loadForSend(id) {
    const meta = get(id);
    if (!meta) return null;
    const dir = path.join(historyDir, meta.id);
    return {
      webpBuffer: readFileSync(path.join(dir, 'sticker.webp')),
      audioBuffer: meta.hasAudio ? readFileSync(path.join(dir, 'sound.ogg')) : null,
      width: meta.width,
      height: meta.height,
      isAnimated: meta.isAnimated,
      emojis: meta.emojis,
      audioSeconds: meta.audioSeconds,
      soundSha256: meta.soundSha256,
    };
  }

  // Move a saved sticker to another pack (or apply a renamed pack): rewrites the file's pack info.
  function setPack(id, pack) {
    const meta = get(id);
    if (!meta) return null;
    const file = path.join(historyDir, meta.id, 'sticker.webp');
    const webp = withPackInfo(readFileSync(file), pack);
    writeFileSync(file, webp);
    return update(meta.id, { packId: pack.id, webpBytes: webp.length });
  }

  async function create({ uploadPath, originalName, type, start, duration, fit, crop, emoji, pack }) {
    if (!pack?.id) throw new Error('No sticker pack given.');
    crop = parseCrop(crop);
    const ext = path.extname(originalName || uploadPath).toLowerCase();
    const isVideo = VIDEO_EXTS.has(ext);
    const isImage = IMAGE_EXTS.has(ext);
    if (!isVideo && !isImage) {
      throw new Error('Unsupported file. Use a video (MP4, MOV, WEBM) or GIF/PNG/JPG.');
    }

    const jobDir = path.join(tmpDir, randomBytes(6).toString('hex'));
    mkdirSync(jobDir, { recursive: true });

    try {
      let sourcePath = path.join(jobDir, `input${ext}`);
      // multer stored the upload without extension; give it one so tools detect the type.
      writeFileSync(sourcePath, readFileSync(uploadPath));

      let wantSound = type === 'sound';
      let clipDuration = 0;

      if (isVideo) {
        const info = await probe(sourcePath);
        if (!info.hasVideo) throw new Error('That file has no video track.');
        if (wantSound && !info.hasAudio) {
          throw new Error('This video has no sound. Pick another video or choose "Normal sticker".');
        }
        const total = info.duration || MAX_SECONDS;
        const s = Math.min(Math.max(0, Number(start) || 0), Math.max(0, total - 0.3));
        clipDuration = Math.min(MAX_SECONDS, Math.max(0.5, Number(duration) || MAX_SECONDS), total - s);
        const clipPath = path.join(jobDir, 'clip.mp4');
        await trimClip(sourcePath, clipPath, { start: s, duration: clipDuration, keepAudio: wantSound, crop });
        sourcePath = clipPath;
      } else {
        wantSound = false; // images become normal stickers
        sourcePath = await cropImage(sourcePath, ext, crop, jobDir);
      }

      const emojis = (emoji || '').trim() ? [emoji.trim()] : null;
      const media = await createSoundSticker({
        filePath: sourcePath,
        useVideoAudio: wantSound,
        fit: fit === 'contain' ? 'contain' : 'cover',
        durationSec: clipDuration || null,
        emojis,
        packName: pack.name,
        publisher: pack.publisher || '',
      });
      // The library derives a pack id from name + creator; use the pack's own id so a rename
      // keeps every sticker in the same WhatsApp pack.
      media.webpBuffer = withPackInfo(media.webpBuffer, pack);

      const id = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
      const dir = path.join(historyDir, id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'sticker.webp'), media.webpBuffer);
      if (media.audioBuffer) writeFileSync(path.join(dir, 'sound.ogg'), media.audioBuffer);

      const meta = {
        id,
        createdAt: Date.now(),
        sourceName: originalName || null,
        type: media.audioBuffer ? 'sound' : 'normal',
        crop: crop || null,
        hasAudio: Boolean(media.audioBuffer),
        width: media.width,
        height: media.height,
        isAnimated: media.isAnimated,
        emojis: media.emojis,
        audioSeconds: media.audioSeconds,
        soundSha256: media.soundSha256,
        packId: pack.id,
        webpBytes: media.webpBuffer.length,
        audioBytes: media.audioBuffer?.length || 0,
        sent: false,
        sentAt: null,
        sendError: null,
      };
      writeFileSync(metaPath(id), JSON.stringify(meta, null, 2));
      prune();
      return { meta, media };
    } finally {
      // Delete temporary files (upload + trimmed clip) after processing.
      try { rmSync(jobDir, { recursive: true, force: true }); } catch {}
      try { rmSync(uploadPath, { force: true }); } catch {}
    }
  }

  return { create, list, get, update, remove, setPack, loadForSend, historyDir, fileExists: (p) => existsSync(p) && statSync(p).isFile() };
}
