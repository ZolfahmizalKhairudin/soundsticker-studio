// Offline check: builds a real sound sticker from test/sample.mp4 and runs it
// through sendSoundSticker() with a fake Baileys socket (no WhatsApp login, no network).
// Passes if the outgoing protobuf contains field 134 (audioStickerMessage) with audio inside.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as baileys from '@whiskeysockets/baileys';
import { sendSoundSticker, scanWireFields, extractSoundStickerInfo } from 'wa-sound-sticker';

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = path.join(here, 'sample.mp4');

const relayed = [];
const fakeSock = {
  user: { id: '60123456789:1@s.whatsapp.net' },
  authState: { creds: { me: { id: '60123456789:1@s.whatsapp.net' } } },
  logger: { info() {}, debug() {}, warn() {}, error() {}, trace() {}, child() { return this; } },
  waUploadToServer: async (_stream, { mediaType }) => ({
    mediaUrl: `https://mmg.whatsapp.net/fake/${mediaType}`,
    directPath: `/fake/${mediaType}`,
  }),
  relayMessage: async (jid, message, opts) => { relayed.push({ jid, message, opts }); return opts.messageId; },
};

const t0 = Date.now();
const result = await sendSoundSticker(fakeSock, '60123456789@s.whatsapp.net', {
  filePath: sample,
  useVideoAudio: true,
  fit: 'cover',
  durationSec: 4,
  baileys,
});

const { message } = relayed[0];
const bytes = baileys.proto.Message.encode(message).finish();
const fields = scanWireFields(Buffer.from(bytes)).map((f) => f.fieldNum);
const decoded = baileys.proto.Message.decode(bytes);
const info = extractSoundStickerInfo({ message: decoded });

console.log({
  ms: Date.now() - t0,
  hasAudio: result.hasAudio,
  webpKB: Math.round(result.webpBytes / 1024),
  audioKB: Math.round(result.audioBytes / 1024),
  audioSeconds: result.audioSeconds,
  topLevelFields: fields,
  decodedHasAudio: info?.hasAudio,
});

const ok = result.hasAudio && JSON.stringify(fields).includes('134') && info?.hasAudio;
console.log(ok ? 'PASS: outgoing message is a native sound sticker (field 134)' : 'FAIL');
process.exit(ok ? 0 : 1);
