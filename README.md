# 🔊 SoundSticker Studio

Personal WhatsApp **sound sticker** maker. Upload a video from your laptop or iPhone, pick up to 10 seconds, and the app turns it into a WhatsApp sound sticker (animated sticker + its own audio). It then sends it to **your own "Message yourself" chat** automatically. From there you can save the sticker and send it to anyone.

You only need one WhatsApp number. The app links to it as a "linked device", the same way WhatsApp Web does.

> ⚠️ **Account risk.** This uses **Baileys**, an unofficial WhatsApp library, through `wa-sound-sticker`. WhatsApp doesn't allow unofficial clients, so there is always some risk of your number being restricted. Keep it to personal use: only send to yourself, don't spam, and don't leave it sending in loops. Once WhatsApp's own "Create sticker → audio" feature reaches your account, the official way is safer.

---

## What it does

- Upload MP4 / MOV (iPhone HEVC works) / WEBM, or GIF/PNG/JPG for normal stickers
- Video preview, choose the start point and length (max 10 s), and play the selected part
- **Sound sticker** (keeps the video's audio) or **normal** sticker
- **Free crop**: drag and resize a box over the video. Use **Square** (fills the sticker) or **Free** (any shape, transparent sides). Plus a custom emoji
- Auto-compresses the sticker to fit WhatsApp's limits (512×512 WebP + 48 kHz Opus)
- **Auto-send** to your own WhatsApp
- Links WhatsApp with a **QR code** on the page, or a **pairing code** if you only have the phone
- **Sticker packs** with a pack name and a **creator name**. WhatsApp shows both when you tap a sticker. Create, rename, change the creator, or delete a pack (its stickers move to the default pack, nothing is lost). Pick the pack when you make a sticker, move a sticker to another pack from its menu, and **Send all** to send every sticker in a pack to your own chat
  - Renaming a pack updates the saved stickers. Stickers you already sent keep the old name in WhatsApp until you send them again
  - WhatsApp's "add whole pack" button needs the official sticker app format, which this unofficial link cannot send, so packs arrive as single stickers in "Message yourself"
- **History** of every sticker: tap to hear it, send again, download, delete, or filter by pack
- Deletes temporary files after each job
- Optional **PIN lock** so other people on the same Wi-Fi can't use it

## Requirements

- **Node.js 20+**: https://nodejs.org (LTS)
- **FFmpeg** (includes ffprobe)
  - Windows: `winget install Gyan.FFmpeg`, then **open a new terminal**
  - macOS: `brew install ffmpeg`
  - Ubuntu/Debian: `sudo apt install ffmpeg`

Check that they work: `node -v` and `ffmpeg -version`.

## Run it

```bash
cd soundsticker-studio
npm install
npm start
```

On Windows you can also double-click **`start.bat`**.

The terminal prints something like:

```
🔊 SoundSticker Studio is running
   Laptop:  http://localhost:3000
   iPhone:  http://192.168.1.23:3000   (same Wi-Fi)
```

### First time: link WhatsApp

1. Open `http://localhost:3000` on your laptop.
2. On your phone: WhatsApp → Settings → **Linked devices** → **Link a device** → scan the QR on the page.
3. The badge turns green ("Connected"). The login is saved in `data/auth/`, so you won't need to scan again.

**Only using your phone?** You can't scan a QR on the same screen. Open "Use a code instead" on the page, enter your number with country code (e.g. `60123456789`) and tap **Get code**. Then in WhatsApp go to Linked devices → Link a device → **Link with phone number instead** and type the code.

### Making a sticker from your iPhone

1. Keep the laptop running `npm start`, with the iPhone on the **same Wi-Fi**.
2. In Safari, open the **iPhone** address the terminal printed.
3. Choose a video, set start/length, and tap **Generate & Send Sticker**.
4. Open WhatsApp → your own chat ("Message yourself") → tap the sticker → **Add to favourites**.

Tip: in Safari use Share → **Add to Home Screen** so it opens like an app.

> If the iPhone can't open the page, Windows Firewall is probably blocking Node. Allow "Node.js" on **Private networks** when Windows asks, or in Windows Defender Firewall → Allow an app.

## Deploy on Render (use it from anywhere)

The project includes a `Dockerfile` (Node 22 + FFmpeg) and a `render.yaml` Blueprint. That sets up a Starter web service in Singapore with a 1 GB persistent disk at `/var/data`.

**Why not the free plan?** Free Render services go to sleep after 15 minutes and can't have a disk. Your WhatsApp login would be wiped on every sleep, and the app would be offline while it sleeps. Starter (about US$7/month) plus a 1 GB disk (about US$0.25/month) stays on and keeps the login.

1. **Put the code on GitHub** (a **private** repo):
   - On github.com, click **New repository**, name it `soundsticker-studio`, choose **Private** and create it.
   - Click **uploading an existing file**, drag in everything from this folder **except** `node_modules` and `data`, and commit.
   - Or from a terminal in this folder:
     ```bash
     git init && git add . && git commit -m "SoundSticker Studio"
     git branch -M main
     git remote add origin https://github.com/<your-username>/soundsticker-studio.git
     git push -u origin main
     ```
2. **Create the service on Render:**
   - In dashboard.render.com, go to **New** → **Blueprint** → connect GitHub → pick the `soundsticker-studio` repo.
   - Render reads `render.yaml` and asks for **APP_PIN**. Choose a PIN of at least 4 characters. The app won't start without one, because the page is on the public internet.
   - Click **Deploy Blueprint**. The first build takes a few minutes.
3. **Link WhatsApp:**
   - Open your `https://soundsticker-studio-xxxx.onrender.com` URL **on your laptop** and enter the PIN.
   - Scan the QR with your phone (WhatsApp → Linked devices → Link a device).
   - Phone only? Use "Use a code instead" with your number (e.g. `60123456789`).
4. **On your iPhone:** open the same URL in Safari → Share → **Add to Home Screen**. Now it works on mobile data too.

Notes:
- The login and history live on the Render disk, so they survive redeploys and restarts.
- Logging in from a cloud server instead of your home internet may look less normal to WhatsApp. The ban risk is the same kind as before, maybe slightly higher.
- To stop paying, suspend or delete the service in Render. Also remove "SoundSticker Studio / Mac OS" under WhatsApp → Linked devices.

## Settings (environment variables)

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Web port |
| `APP_PIN` | *(none)* | Lock the page with a PIN, e.g. `APP_PIN=1234` |
| `DATA_DIR` | `./data` | Where login, history and temp files are kept |
| `WA_LOG_LEVEL` | `silent` | Baileys log level (`info`, `debug`) for troubleshooting |
| `WA_DISABLED` | — | `1` = run without WhatsApp (just make stickers) |

Examples:

```bash
# macOS / Linux
APP_PIN=1234 npm start
```

```bat
:: Windows (cmd)
set APP_PIN=1234 && npm start
```

## Troubleshooting

- **"FFmpeg is not installed"**: install FFmpeg (see above) and open a new terminal.
- **"This video has no sound"**: the clip has no audio track. Choose "Normal" or another video.
- **Sticker arrives but has no sound / doesn't play**: your WhatsApp version may not support sound stickers yet. Update WhatsApp. Sound stickers are still rolling out.
- **QR expired**: tap **Show new QR**.
- **Logged out / start over**: tap **Log out** on the page, or stop the app and delete `data/auth/`.
- **Check the sticker encoding without WhatsApp**: `npm test` builds a sticker from `test/sample.mp4` and checks that the outgoing message is a real sound sticker. It doesn't log in or send anything.

## How it works

```
Browser (laptop/iPhone)
   │  upload video + options
   ▼
Express server (server.js)
   ├─ FFmpeg: cut the chosen part, normalise (HEVC → H.264)
   ├─ wa-sound-sticker: 512×512 animated WebP + Opus audio + WhatsApp EXIF
   ├─ saves to data/history/<id>/ (sticker.webp, sound.ogg, meta.json)
   └─ Baileys: sends the sound sticker to your own number
```

| Part | Tech |
|---|---|
| Frontend | HTML, CSS, vanilla JS (`public/`) |
| Backend | Node.js + Express (`server.js`) |
| WhatsApp | `@whiskeysockets/baileys` 7.x (`src/whatsapp.js`) |
| Sound sticker | `wa-sound-sticker` (`src/stickers.js`) |
| Media | FFmpeg / FFprobe |

## Files

```
server.js            web server + API
src/whatsapp.js      WhatsApp link, QR/pairing code, send to self
src/stickers.js      video → sticker pipeline + history
src/packs.js         sticker packs (name + creator), saved in data/packs.json
public/              the web page
test/wire-check.js   offline check of the sound-sticker message format
test/packs.test.js   packs: rules, pack info inside the sticker file, and the API
data/                created at runtime (login, history, temp) — keep it private
```

Never share the `data/auth/` folder. It is your WhatsApp login.
