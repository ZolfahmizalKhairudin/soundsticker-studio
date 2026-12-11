// Sticker packs: a name and a creator that WhatsApp shows when you tap a sticker.
// Stored in one small JSON file. One pack is the default and cannot be deleted.
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const PACK_TEXT_MAX = 128; // WhatsApp keeps up to 128 characters for pack name and creator
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class PackError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const isPackId = (id) => typeof id === 'string' && ID_RE.test(id);

function cleanText(value, label, { required }) {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw new PackError(`${label} must be text.`);
  }
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (required && !text) throw new PackError(`Give the pack a name.`);
  if (text.length > PACK_TEXT_MAX) throw new PackError(`${label} is too long. Keep it under ${PACK_TEXT_MAX + 1} characters.`);
  return text;
}

export function createPackStore({ file, defaults = { name: 'SoundSticker Studio', publisher: 'Me' } }) {
  let packs = [];
  if (existsSync(file)) {
    try {
      packs = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(packs)) throw new Error('not a list');
    } catch (err) {
      // Never overwrite a file we cannot read: the user would lose every pack.
      throw new Error(`Cannot read ${path.basename(file)} (${err.message}). Fix or move the file, then start again.`);
    }
  }
  packs = packs.filter((p) => p && isPackId(p.id) && typeof p.name === 'string');
  if (!packs.some((p) => p.isDefault)) {
    packs.unshift({ id: randomUUID(), name: defaults.name, publisher: defaults.publisher, isDefault: true, createdAt: Date.now() });
    save();
  }

  function save() {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(packs, null, 2));
    renameSync(tmp, file); // whole-file swap, so a crash never leaves half a file
  }

  const copy = (p) => (p ? { ...p } : null);
  const find = (id) => (isPackId(id) ? packs.find((p) => p.id === id) : null);
  // Names match case-insensitively; the error quotes the pack you already have.
  const refuseTaken = (name, exceptId) => {
    const other = packs.find((p) => p.id !== exceptId && p.name.toLowerCase() === name.toLowerCase());
    if (other) throw new PackError(`You already have a pack called "${other.name}". Pick another name.`);
  };

  function create({ name, publisher } = {}) {
    const clean = cleanText(name, 'Pack name', { required: true });
    const creator = cleanText(publisher, 'Creator name', { required: false });
    refuseTaken(clean);
    const pack = { id: randomUUID(), name: clean, publisher: creator, isDefault: false, createdAt: Date.now() };
    packs.push(pack);
    save();
    return copy(pack);
  }

  function update(id, patch = {}) {
    const pack = find(id);
    if (!pack) throw new PackError('That pack no longer exists.', 404);
    const next = { ...pack };
    if (patch.name !== undefined) {
      next.name = cleanText(patch.name, 'Pack name', { required: true });
      refuseTaken(next.name, id);
    }
    if (patch.publisher !== undefined) next.publisher = cleanText(patch.publisher, 'Creator name', { required: false });
    Object.assign(pack, next);
    save();
    return copy(pack);
  }

  function remove(id) {
    const pack = find(id);
    if (!pack) throw new PackError('That pack no longer exists.', 404);
    if (pack.isDefault) throw new PackError('The default pack cannot be deleted.');
    packs = packs.filter((p) => p.id !== id);
    save();
    return copy(pack);
  }

  return {
    list: () => packs.map(copy),
    get: (id) => copy(find(id)),
    defaultPack: () => copy(packs.find((p) => p.isDefault)),
    create,
    update,
    remove,
  };
}
