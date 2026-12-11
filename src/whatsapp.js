// WhatsApp connection (Baileys) for a single personal account.
// Holds the socket, exposes status/QR for the web UI, and sends stickers to your own chat.
import { rmSync, mkdirSync } from 'node:fs';
import pino from 'pino';
import QRCode from 'qrcode';
import * as baileys from '@whiskeysockets/baileys';
import { installSoundStickerCodec, sendSoundSticker } from 'wa-sound-sticker';

const {
  makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  Browsers,
  jidNormalizedUser,
  proto,
} = baileys;

// Must be installed before the socket is created so field 134 is encoded/decoded.
installSoundStickerCodec(proto);

const logger = pino({ level: process.env.WA_LOG_LEVEL || 'silent' });

export function createWhatsApp({ authDir }) {
  const state = {
    status: 'idle', // idle | connecting | qr | open | qr_expired | logged_out | error
    qrDataUrl: null,
    pairingCode: null,
    me: null,
    lastError: null,
    updatedAt: Date.now(),
  };
  let sock = null;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let qrCount = 0;
  let starting = false;

  const set = (patch) => Object.assign(state, patch, { updatedAt: Date.now() });

  async function start() {
    if (starting) return;
    starting = true;
    clearTimeout(reconnectTimer);
    try {
      mkdirSync(authDir, { recursive: true });
      const { state: authState, saveCreds } = await useMultiFileAuthState(authDir);

      let version;
      try {
        ({ version } = await fetchLatestBaileysVersion());
      } catch {
        version = undefined; // fall back to the version bundled with Baileys
      }

      set({ status: 'connecting', lastError: null, pairingCode: null });
      qrCount = 0;

      const s = makeWASocket({
        auth: authState,
        version,
        logger,
        browser: Browsers.windows('Chrome'), // shows as "Chrome (Windows)"; also required for phone-number pairing codes
        markOnlineOnConnect: false, // don't mark you "online" every time the server runs
        syncFullHistory: false,
        generateHighQualityLinkPreview: false,
      });
      sock = s;

      s.ev.on('creds.update', saveCreds);

      s.ev.on('connection.update', async (u) => {
        if (s !== sock) return; // event from an old socket
        const { connection, lastDisconnect, qr } = u;

        if (qr) {
          qrCount += 1;
          const qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
          set({ status: 'qr', qrDataUrl });
          if (qrCount === 1) {
            console.log('\n[WhatsApp] Scan this QR in WhatsApp > Linked devices > Link a device');
            console.log(await QRCode.toString(qr, { type: 'terminal', small: true }));
            console.log('(The QR is also shown on the web page.)\n');
          }
        }

        if (connection === 'open') {
          reconnectAttempt = 0;
          const me = s.user ? {
            id: jidNormalizedUser(s.user.id),
            name: s.user.name || s.user.verifiedName || null,
          } : null;
          set({ status: 'open', qrDataUrl: null, pairingCode: null, me, lastError: null });
          console.log(`[WhatsApp] Connected as ${me?.name || ''} ${me?.id || ''}`);
        }

        if (connection === 'close') {
          const code = lastDisconnect?.error?.output?.statusCode;
          const registered = Boolean(authState.creds?.registered || authState.creds?.me?.id);

          if (code === DisconnectReason.loggedOut) {
            console.log('[WhatsApp] Logged out. Clearing session; open the web page to link again.');
            sock = null;
            wipeAuth();
            set({ status: 'logged_out', me: null, qrDataUrl: null });
            return;
          }
          if (!registered && code !== DisconnectReason.restartRequired && qrCount > 0) {
            // QR codes ran out; wait for the user to ask for a new one instead of looping forever.
            sock = null;
            set({ status: 'qr_expired', qrDataUrl: null, pairingCode: null });
            return;
          }
          if (code === DisconnectReason.connectionReplaced) {
            sock = null;
            set({ status: 'error', lastError: 'Session was replaced by another connection. Click Reconnect.' });
            return;
          }
          // Any other drop (network, restart-required after pairing, etc.): reconnect with backoff.
          reconnectAttempt += 1;
          const delay = code === DisconnectReason.restartRequired
            ? 0
            : Math.min(30_000, 1000 * 2 ** Math.min(reconnectAttempt - 1, 5));
          const why = lastDisconnect?.error?.message || 'connection closed';
          if (reconnectAttempt >= 3) {
            console.log(`[WhatsApp] Can't reach WhatsApp (${why}). Retrying in ${Math.round(delay / 1000)}s…`);
          }
          set({
            status: 'connecting',
            lastError: reconnectAttempt >= 3 ? `Can't reach WhatsApp (${why}). Check your internet; retrying…` : null,
          });
          sock = null;
          reconnectTimer = setTimeout(() => { start(); }, delay);
        }
      });
    } catch (err) {
      set({ status: 'error', lastError: err.message });
      console.error('[WhatsApp] start failed:', err);
    } finally {
      starting = false;
    }
  }

  function wipeAuth() {
    try { rmSync(authDir, { recursive: true, force: true }); } catch {}
  }

  async function waitForStatus(statuses, ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (statuses.includes(state.status) && sock) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  }

  async function requestPairingCode(phone) {
    let digits = String(phone || '').replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2); // 0060... -> 60...
    if (digits.startsWith('0')) {
      throw new Error(`Add your country code and drop the first 0: e.g. 6${digits} for a Malaysian number.`);
    }
    if (digits.length < 9 || digits.length > 15) {
      throw new Error('Enter your full number with country code, e.g. 60123456789');
    }
    if (state.status === 'open') throw new Error('Already connected');
    if (!sock || ['qr_expired', 'logged_out', 'error'].includes(state.status)) {
      await start();
    }
    // A code can only be requested once the socket has reached the QR stage.
    const ready = await waitForStatus(['qr'], 20_000);
    if (!ready) throw new Error('WhatsApp is still connecting. Wait a few seconds and try again.');
    try {
      const code = await sock.requestPairingCode(digits);
      const pretty = code?.match(/.{1,4}/g)?.join('-') || code;
      set({ pairingCode: pretty });
      return pretty;
    } catch (err) {
      const msg = String(err?.message || err);
      console.error('[WhatsApp] pairing code failed:', msg);
      if (/rate|overlimit|429/i.test(msg)) {
        throw new Error('Too many code requests. Wait about 10-15 minutes, or scan the QR instead.');
      }
      if (/bad.?request|400/i.test(msg)) {
        throw new Error(`WhatsApp refused the code for +${digits}. Check the number is the one on your WhatsApp (country code, no leading 0), or scan the QR instead.`);
      }
      throw new Error(`Could not get a code: ${msg}`);
    }
  }

  async function logout() {
    clearTimeout(reconnectTimer);
    try { await sock?.logout(); } catch {}
    sock = null;
    wipeAuth();
    set({ status: 'logged_out', me: null, qrDataUrl: null, pairingCode: null });
  }

  async function sendToSelf(sticker) {
    if (state.status !== 'open' || !sock?.user) {
      throw new Error('WhatsApp is not connected');
    }
    const jid = jidNormalizedUser(sock.user.id); // your own number = "Message yourself" chat
    return sendSoundSticker(sock, jid, {
      webpBuffer: sticker.webpBuffer,
      width: sticker.width,
      height: sticker.height,
      isAnimated: sticker.isAnimated,
      emojis: sticker.emojis,
      audioBuffer: sticker.audioBuffer || null,
      audioSeconds: sticker.audioSeconds || null,
      soundSha256: sticker.soundSha256 || null,
      baileys,
    });
  }

  return {
    state,
    start,
    logout,
    requestPairingCode,
    sendToSelf,
    reconnect: () => { clearTimeout(reconnectTimer); reconnectAttempt = 0; return start(); },
  };
}
