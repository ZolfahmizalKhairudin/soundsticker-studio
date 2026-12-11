const $ = (id) => document.getElementById(id);
const els = {
  lock: $('lock'), lockForm: $('lockForm'), pinInput: $('pinInput'), lockErr: $('lockErr'),
  pill: $('statusPill'), statusText: $('statusText'), connCard: $('connCard'), connBadge: $('connBadge'),
  connOpen: $('connOpen'), connLink: $('connLink'), connRetry: $('connRetry'), retryMsg: $('retryMsg'),
  meName: $('meName'), meId: $('meId'), qrImg: $('qrImg'), qrPh: $('qrPlaceholder'),
  pairForm: $('pairForm'), pairPhone: $('pairPhone'), pairCode: $('pairCode'),
  logoutBtn: $('logoutBtn'), reconnectBtn: $('reconnectBtn'),
  drop: $('drop'), fileInput: $('fileInput'), editor: $('editor'), video: $('video'), imgPreview: $('imgPreview'),
  fileName: $('fileName'), changeFile: $('changeFile'),
  trimBox: $('trimBox'), playClip: $('playClip'),
  emoji: $('emoji'), autoSend: $('autoSend'), goBtn: $('goBtn'), sendNote: $('sendNote'), typeNote: $('typeNote'),
  cancelBtn: $('cancelBtn'),
  progress: $('progress'), barFill: $('barFill'), progressText: $('progressText'), createErr: $('createErr'),
  result: $('result'), resImg: $('resImg'), resTitle: $('resTitle'), resMeta: $('resMeta'),
  resAudio: $('resAudio'), resSend: $('resSend'), resDl: $('resDl'), newBtn: $('newBtn'),
  grid: $('grid'), histEmpty: $('histEmpty'), histCount: $('histCount'), toast: $('toast'),
  packSelect: $('packSelect'), packHint: $('packHint'), managePacks: $('managePacks'),
  packsCard: $('packsCard'), newPackBtn: $('newPackBtn'), packForm: $('packForm'), packFormH: $('packFormH'),
  packName: $('packName'), packCreator: $('packCreator'), packFormNote: $('packFormNote'), packFormErr: $('packFormErr'),
  packSave: $('packSave'), packCancel: $('packCancel'), packsEmpty: $('packsEmpty'), packList: $('packList'),
  histFilter: $('histFilter'),
};

let MAX = 10;
let waStatus = 'connecting';
let file = null;
let fileUrl = null;
let isVideo = false;
let duration = 0;
let currentItem = null;
let clipStopper = null;
const player = new Audio();

// ---------- helpers ----------
async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json', ...opts.headers } : opts.headers,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.locked) { showLock(); throw new Error('locked'); }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
let toastTimer;
function toast(msg, bad = false) {
  els.toast.textContent = msg;
  els.toast.classList.toggle('bad', bad);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.textContent = ''; }, bad ? 6000 : 3500);
}
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const radio = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
const kb = (n) => `${Math.round(n / 1024)} KB`;
const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};

// ---------- lock ----------
function showLock() { els.lock.hidden = false; els.pinInput.focus(); }
els.lockForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.lockErr.textContent = '';
  try {
    await api('/api/login', { method: 'POST', body: JSON.stringify({ pin: els.pinInput.value }) });
    els.lock.hidden = true;
    els.pinInput.value = '';
    refreshStatus(); refresh();
  } catch (err) { if (err.message !== 'locked') els.lockErr.textContent = err.message; }
});

// ---------- WhatsApp status ----------
const LABELS = {
  open: ['Connected', 'open'], qr: ['Scan QR to link', 'wait'], connecting: ['Connecting…', 'wait'],
  idle: ['Starting…', 'wait'], qr_expired: ['Not linked', 'off'], logged_out: ['Not linked', 'off'], error: ['Disconnected', 'off'],
};
async function refreshStatus() {
  let s;
  clearTimeout(refreshStatus.t);
  try { s = await api('/api/status'); } catch (err) {
    if (err.message === 'locked') return;
    els.statusText.textContent = 'Server offline';
    els.pill.dataset.state = 'off';
    els.pill.setAttribute('aria-label', 'Server offline. Retrying. Show connection details.');
    els.connBadge.textContent = 'Offline'; els.connBadge.classList.remove('ok');
    els.connOpen.hidden = true; els.connLink.hidden = true; els.connRetry.hidden = false;
    els.retryMsg.textContent = 'Cannot reach the SoundSticker server. Check it is still running. Retrying every 5 seconds.';
    refreshStatus.t = setTimeout(refreshStatus, 5000);
    return;
  }
  MAX = s.maxSeconds || 10;
  const w = s.whatsapp;
  waStatus = w.status;
  const [label, state] = LABELS[w.status] || [w.status, 'wait'];
  els.statusText.textContent = label;
  els.pill.dataset.state = state;
  els.pill.setAttribute('aria-label', `WhatsApp status: ${label}. Show connection details.`);
  els.connBadge.textContent = label;
  els.connBadge.classList.toggle('ok', w.status === 'open');

  els.connOpen.hidden = w.status !== 'open';
  els.connLink.hidden = !['qr', 'connecting', 'idle'].includes(w.status);
  els.connRetry.hidden = !['qr_expired', 'logged_out', 'error'].includes(w.status);

  if (w.status === 'open') {
    els.meName.textContent = w.me?.name || 'Connected';
    els.meName.title = w.me?.name || '';
    els.meId.textContent = w.me?.id ? '+' + w.me.id.split('@')[0] : '';
  }
  if (w.qr) {
    els.qrImg.src = w.qr; els.qrImg.hidden = false; els.qrPh.hidden = true;
  } else {
    els.qrImg.hidden = true; els.qrPh.hidden = false;
    els.qrPh.textContent = w.error || (w.status === 'connecting' ? 'Connecting to WhatsApp…' : 'Waiting for QR…');
  }
  if (w.pairingCode) { els.pairCode.textContent = w.pairingCode; els.pairCode.hidden = false; }
  if (w.status === 'qr_expired') els.retryMsg.textContent = 'The QR code expired before it was scanned.';
  if (w.status === 'logged_out') els.retryMsg.textContent = 'WhatsApp is not linked.';
  if (w.status === 'error') els.retryMsg.textContent = w.error || 'Connection problem.';

  updateGoLabel();
  refreshStatus.t = setTimeout(refreshStatus, w.status === 'open' ? 10000 : 2000);
}
els.pill.addEventListener('click', () => els.connCard.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }));
els.reconnectBtn.addEventListener('click', async () => {
  els.reconnectBtn.disabled = true;
  try { await api('/api/whatsapp/connect', { method: 'POST' }); } catch (e) { toast(e.message, true); }
  els.reconnectBtn.disabled = false;
  setTimeout(refreshStatus, 800);
});
els.logoutBtn.addEventListener('click', async () => {
  if (els.logoutBtn.dataset.confirm !== '1') {
    els.logoutBtn.dataset.confirm = '1'; els.logoutBtn.textContent = 'Tap again to log out';
    setTimeout(() => { els.logoutBtn.dataset.confirm = ''; els.logoutBtn.textContent = 'Log out'; }, 3000);
    return;
  }
  await api('/api/whatsapp/logout', { method: 'POST' }).catch((e) => toast(e.message, true));
  els.logoutBtn.dataset.confirm = ''; els.logoutBtn.textContent = 'Log out';
  refreshStatus();
});
els.pairForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = els.pairForm.querySelector('button');
  btn.disabled = true; btn.textContent = 'Getting…';
  try {
    const { code } = await api('/api/whatsapp/pair', { method: 'POST', body: JSON.stringify({ phone: els.pairPhone.value }) });
    els.pairCode.textContent = code; els.pairCode.hidden = false;
  } catch (err) { toast(err.message, true); }
  btn.disabled = false; btn.textContent = 'Get code';
});

// ---------- file pick + preview ----------
els.fileInput.addEventListener('change', () => { if (els.fileInput.files[0]) loadFile(els.fileInput.files[0]); });
['dragenter', 'dragover'].forEach((ev) => els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.remove('over'); }));
els.drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) loadFile(f); });
els.changeFile.addEventListener('click', () => els.fileInput.click());

function loadFile(f) {
  file = f;
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = URL.createObjectURL(f);
  isVideo = f.type.startsWith('video/') || /\.(mov|mp4|webm|m4v|mkv|3gp)$/i.test(f.name);
  els.fileName.textContent = f.name;
  els.drop.hidden = true; els.editor.hidden = false; els.result.hidden = true;
  els.createErr.textContent = '';
  els.trimBox.hidden = !isVideo;
  stripJob++; // stop drawing frames from the previous file
  trim.strip.getContext('2d')?.clearRect(0, 0, trim.strip.width, trim.strip.height);
  document.getElementById('tSound').disabled = !isVideo;
  if (!isVideo) document.getElementById('tNormal').checked = true;
  els.typeNote.hidden = isVideo;

  if (isVideo) {
    els.imgPreview.hidden = true; els.video.hidden = false;
    els.video.src = fileUrl;
    els.video.load();
  } else {
    els.video.hidden = true; els.video.removeAttribute('src');
    els.imgPreview.src = fileUrl; els.imgPreview.hidden = false;
    els.imgPreview.onload = () => placeGuide(els.imgPreview.naturalWidth, els.imgPreview.naturalHeight);
  }
  updateGoLabel();
}

els.video.addEventListener('loadedmetadata', () => {
  // Some WEBM files report an unknown (Infinity) length; treat those as MAX seconds long.
  const d = els.video.duration;
  duration = Number.isFinite(d) && d > 0 ? d : MAX;
  initClip();
  els.video.currentTime = 0.01; // makes iPhone Safari show the first frame instead of black
  placeGuide(els.video.videoWidth, els.video.videoHeight);
});

// ---------- free crop ----------
// The crop is kept in media pixels (X, Y, W, H) of the frame as displayed (rotation already applied).
let mediaW = 0, mediaH = 0;
const crop = { X: 0, Y: 0, W: 0, H: 0 };
const cropStage = $('cropStage'), cropBox = $('cropBox'), cropInfo = $('cropInfo');
const isSquare = () => radio('shape') === 'square';
const MIN_FRAC = 0.08; // smallest crop = 8% of the shorter side

function placeGuide(w, h) {
  mediaW = w; mediaH = h;
  resetCrop();
}
function resetCrop() {
  if (!mediaW) return;
  if (isSquare()) {
    const s = Math.min(mediaW, mediaH);
    Object.assign(crop, { W: s, H: s, X: (mediaW - s) / 2, Y: (mediaH - s) / 2 });
  } else {
    Object.assign(crop, { X: 0, Y: 0, W: mediaW, H: mediaH });
  }
  layoutCrop();
}
// Position the stage exactly over the visible picture (object-fit: contain leaves bars).
function layoutCrop() {
  const el = isVideo ? els.video : els.imgPreview;
  if (!mediaW || !el.clientWidth) { cropStage.hidden = true; return; }
  const scale = Math.min(el.clientWidth / mediaW, el.clientHeight / mediaH);
  const w = mediaW * scale, h = mediaH * scale;
  Object.assign(cropStage.style, {
    width: `${w}px`, height: `${h}px`,
    left: `${el.offsetLeft + (el.clientWidth - w) / 2}px`,
    top: `${el.offsetTop + (el.clientHeight - h) / 2}px`,
  });
  cropStage.hidden = false;
  renderCrop();
}
function renderCrop() {
  Object.assign(cropBox.style, {
    left: `${(crop.X / mediaW) * 100}%`, top: `${(crop.Y / mediaH) * 100}%`,
    width: `${(crop.W / mediaW) * 100}%`, height: `${(crop.H / mediaH) * 100}%`,
  });
  cropBox.classList.toggle('square', isSquare());
  cropInfo.textContent = `${Math.round(crop.W)} × ${Math.round(crop.H)}`;
}
function cropFractions() {
  return { x: crop.X / mediaW, y: crop.Y / mediaH, w: crop.W / mediaW, h: crop.H / mediaH };
}

let drag = null;
cropBox.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const rect = cropStage.getBoundingClientRect();
  const handle = e.target.dataset?.h || 'move';
  drag = {
    handle, k: mediaW / rect.width, rect,
    sx: e.clientX, sy: e.clientY, start: { ...crop },
  };
  cropBox.setPointerCapture(e.pointerId);
});
cropBox.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const { handle, k, start } = drag;
  const dx = (e.clientX - drag.sx) * k, dy = (e.clientY - drag.sy) * k;
  const minS = Math.min(mediaW, mediaH) * MIN_FRAC;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  if (handle === 'move') {
    crop.X = clamp(start.X + dx, 0, mediaW - start.W);
    crop.Y = clamp(start.Y + dy, 0, mediaH - start.H);
    return renderCrop();
  }

  // Resize: the opposite side/corner stays put.
  const hasE = handle.includes('e'), hasW = handle.includes('w');
  const hasS = handle.includes('s'), hasN = handle.includes('n');
  let left = start.X, top = start.Y, right = start.X + start.W, bottom = start.Y + start.H;
  if (hasE) right = clamp(right + dx, left + minS, mediaW);
  if (hasW) left = clamp(left + dx, 0, right - minS);
  if (hasS) bottom = clamp(bottom + dy, top + minS, mediaH);
  if (hasN) top = clamp(top + dy, 0, bottom - minS);

  if (isSquare()) {
    // Corner drag only (edges hidden): keep 1:1, anchored at the opposite corner.
    const ax = hasW ? start.X + start.W : start.X;
    const ay = hasN ? start.Y + start.H : start.Y;
    const maxS = Math.min(hasW ? ax : mediaW - ax, hasN ? ay : mediaH - ay);
    const s = clamp(Math.max(right - left, bottom - top), minS, maxS);
    left = hasW ? ax - s : ax; right = left + s;
    top = hasN ? ay - s : ay; bottom = top + s;
  }
  Object.assign(crop, { X: left, Y: top, W: right - left, H: bottom - top });
  renderCrop();
});
const endDrag = () => { drag = null; };
cropBox.addEventListener('pointerup', endDrag);
cropBox.addEventListener('pointercancel', endDrag);

window.addEventListener('resize', layoutCrop);
new ResizeObserver(layoutCrop).observe($('preview'));
document.querySelectorAll('input[name="shape"]').forEach((r) => r.addEventListener('change', () => {
  if (isSquare()) {
    // Turn the current box into the largest square that fits inside it.
    const s = Math.min(crop.W, crop.H);
    Object.assign(crop, { X: crop.X + (crop.W - s) / 2, Y: crop.Y + (crop.H - s) / 2, W: s, H: s });
  }
  renderCrop();
}));
$('cropReset').addEventListener('click', resetCrop);
document.querySelectorAll('input[name="type"]').forEach((r) => r.addEventListener('change', updateGoLabel));
els.autoSend.addEventListener('change', updateGoLabel);

// ---------- clip trimmer ----------
// A strip of frames with a window. Drag its edges to set start/end, drag the middle to move it,
// tap outside it to jump there. The big preview seeks to the frame under your finger.
const MIN_CLIP = 0.5;
const clip = { start: 0, end: 0 };
const trim = {
  box: $('trimmer'), track: $('trimTrack'), strip: $('strip'), sel: $('trimSel'),
  shadeL: $('shadeL'), shadeR: $('shadeR'), hStart: $('hStart'), hEnd: $('hEnd'),
  playhead: $('playhead'), range: $('clipRange'), len: $('clipLen'),
};
const fmtSec = (t) => `${t.toFixed(1)}s`;
const clampN = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const startLimits = () => [Math.max(0, clip.end - MAX), Math.max(0, clip.end - MIN_CLIP)];
const endLimits = () => [Math.min(duration, clip.start + MIN_CLIP), Math.min(duration, clip.start + MAX)];

function initClip() {
  clip.start = 0;
  clip.end = Math.min(MAX, duration);
  $('maxSec').textContent = MAX;
  renderClip();
  buildStrip();
}

function setClip(start, end, seekTo) {
  clip.start = start;
  clip.end = end;
  renderClip();
  if (seekTo !== undefined) seekPreview(seekTo);
}

function renderClip() {
  if (!duration) return;
  const pct = (t) => `${(t / duration) * 100}%`;
  trim.sel.style.left = pct(clip.start);
  trim.sel.style.width = pct(clip.end - clip.start);
  trim.shadeL.style.width = pct(clip.start);
  trim.shadeR.style.left = pct(clip.end);
  trim.hStart.style.left = pct(clip.start);
  trim.hEnd.style.left = pct(clip.end);
  trim.range.textContent = `${fmtSec(clip.start)} to ${fmtSec(clip.end)}`;
  trim.len.textContent = fmtSec(clip.end - clip.start);
  for (const [h, v, [lo, hi]] of [[trim.hStart, clip.start, startLimits()], [trim.hEnd, clip.end, endLimits()]]) {
    h.setAttribute('aria-valuemin', lo.toFixed(1));
    h.setAttribute('aria-valuemax', hi.toFixed(1));
    h.setAttribute('aria-valuenow', v.toFixed(1));
    h.setAttribute('aria-valuetext', `${v.toFixed(1)} seconds`);
  }
}

// Seek at most once per frame while dragging, so the preview keeps up without flooding the decoder.
let seekRaf = 0;
let seekTarget = 0;
function seekPreview(t) {
  seekTarget = t;
  if (seekRaf) return;
  seekRaf = requestAnimationFrame(() => {
    seekRaf = 0;
    if (!els.video.paused) els.video.pause();
    els.video.currentTime = Math.min(seekTarget, Math.max(0, duration - 0.05));
  });
}

const timeAt = (clientX) => {
  const r = trim.track.getBoundingClientRect();
  return clampN((clientX - r.left) / r.width, 0, 1) * duration;
};
let tdrag = null;
trim.box.addEventListener('pointerdown', (e) => {
  if (!duration || e.button > 0) return;
  const t = timeAt(e.clientX);
  let mode = 'move';
  if (e.target === trim.hStart) mode = 'start';
  else if (e.target === trim.hEnd) mode = 'end';
  else if (t < clip.start || t > clip.end) {
    // Tap outside the window: centre the clip on that moment.
    const len = clip.end - clip.start;
    const s = clampN(t - len / 2, 0, duration - len);
    setClip(s, s + len, s);
  }
  tdrag = { mode, t0: t, x0: e.clientX, moved: false, start: clip.start, end: clip.end };
  trim.box.setPointerCapture(e.pointerId);
  trim.box.classList.add('dragging');
  e.preventDefault();
});
trim.box.addEventListener('pointermove', (e) => {
  if (!tdrag) return;
  const t = timeAt(e.clientX);
  if (!tdrag.moved && Math.abs(e.clientX - tdrag.x0) < 4) return; // a tap, not a drag yet
  tdrag.moved = true;
  if (tdrag.mode === 'start') {
    const s = clampN(t, Math.max(0, tdrag.end - MAX), tdrag.end - MIN_CLIP);
    setClip(s, tdrag.end, s);
  } else if (tdrag.mode === 'end') {
    const en = clampN(t, tdrag.start + MIN_CLIP, Math.min(duration, tdrag.start + MAX));
    setClip(tdrag.start, en, en);
  } else {
    const len = tdrag.end - tdrag.start;
    const s = clampN(tdrag.start + (t - tdrag.t0), 0, duration - len);
    setClip(s, s + len, s);
  }
});
const endTrimDrag = (e) => {
  if (!tdrag) return;
  const tapped = !tdrag.moved && tdrag.mode === 'move';
  tdrag = null;
  trim.box.classList.remove('dragging');
  // A tap shows that frame; after a drag, the preview rests on the clip's first frame.
  seekPreview(tapped && e.type === 'pointerup' ? clampN(timeAt(e.clientX), clip.start, clip.end) : clip.start);
};
trim.box.addEventListener('pointerup', endTrimDrag);
trim.box.addEventListener('pointercancel', endTrimDrag);

// Keyboard: arrows move 0.1s, Shift+arrows or Page keys 1s, Home/End go to the limit.
function onHandleKey(e, which) {
  const step = e.shiftKey ? 1 : 0.1;
  const moves = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -1, PageUp: 1, Home: -Infinity, End: Infinity };
  if (!(e.key in moves) || !duration) return;
  e.preventDefault();
  if (which === 'start') {
    const [lo, hi] = startLimits();
    const s = clampN(clip.start + moves[e.key], lo, hi);
    setClip(s, clip.end, s);
  } else {
    const [lo, hi] = endLimits();
    const en = clampN(clip.end + moves[e.key], lo, hi);
    setClip(clip.start, en, en);
  }
}
trim.hStart.addEventListener('keydown', (e) => onHandleKey(e, 'start'));
trim.hEnd.addEventListener('keydown', (e) => onHandleKey(e, 'end'));

// Filmstrip: frames drawn from a second, hidden copy of the video. If the browser can't decode
// frames (some phones block hidden video), the strip stays plain and trimming still works.
let stripJob = 0;
const waitFor = (el, ev, ms) => new Promise((resolve, reject) => {
  const done = () => { clearTimeout(timer); resolve(); };
  const timer = setTimeout(() => { el.removeEventListener(ev, done); reject(new Error(`${ev} timed out`)); }, ms);
  el.addEventListener(ev, done, { once: true });
});
async function buildStrip() {
  const job = ++stripJob;
  const canvas = trim.strip;
  const w = trim.track.clientWidth;
  const h = trim.track.clientHeight;
  const ctx = canvas.getContext('2d');
  if (!w || !h || !duration || !fileUrl || !isVideo) { ctx?.clearRect(0, 0, canvas.width, canvas.height); return; }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = fileUrl;
  try {
    await waitFor(v, 'loadeddata', 8000);
    const n = clampN(Math.ceil(w / (h * ((v.videoWidth / v.videoHeight) || 1))), 4, 14);
    const slot = canvas.width / n;
    for (let i = 0; i < n; i++) {
      if (job !== stripJob) return;
      v.currentTime = Math.min(duration - 0.05, ((i + 0.5) * duration) / n);
      await waitFor(v, 'seeked', 4000);
      if (job !== stripJob) return;
      const scale = Math.max(slot / v.videoWidth, canvas.height / v.videoHeight);
      const dw = v.videoWidth * scale;
      const dh = v.videoHeight * scale;
      ctx.save();
      ctx.beginPath(); ctx.rect(i * slot, 0, slot, canvas.height); ctx.clip();
      ctx.drawImage(v, i * slot + (slot - dw) / 2, (canvas.height - dh) / 2, dw, dh);
      ctx.restore();
    }
  } catch {
    // plain strip
  } finally {
    v.removeAttribute('src');
    v.load();
  }
}
// Redraw only when the strip's width changes: iPhone Safari fires resize every time its toolbar
// shows or hides while scrolling, and a rebuild there would blank the strip for nothing.
let stripResize = 0;
window.addEventListener('resize', () => {
  clearTimeout(stripResize);
  stripResize = setTimeout(() => {
    if (els.editor.hidden || !isVideo) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (Math.round(trim.track.clientWidth * dpr) !== trim.strip.width) buildStrip();
  }, 250);
});

// Playhead follows the video while the clip plays.
function tickPlayhead() {
  if (els.video.paused || !duration) { trim.playhead.hidden = true; return; }
  trim.playhead.hidden = false;
  trim.playhead.style.left = `${(els.video.currentTime / duration) * 100}%`;
  requestAnimationFrame(tickPlayhead);
}

els.playClip.addEventListener('click', () => {
  if (!els.video.paused) { els.video.pause(); return; }
  const { start, end } = clip;
  els.video.muted = false;
  els.video.currentTime = start;
  els.video.play();
  if (clipStopper) els.video.removeEventListener('timeupdate', clipStopper);
  clipStopper = () => { if (els.video.currentTime >= end) { els.video.pause(); els.video.removeEventListener('timeupdate', clipStopper); } };
  els.video.addEventListener('timeupdate', clipStopper);
});
els.video.addEventListener('play', () => { els.playClip.textContent = '❚❚ Pause'; requestAnimationFrame(tickPlayhead); });
els.video.addEventListener('pause', () => { els.playClip.textContent = '▶ Play clip'; });

function updateGoLabel() {
  const send = els.autoSend.checked;
  els.goBtn.textContent = send ? 'Make & send sticker' : 'Make sticker';
  els.sendNote.hidden = !(send && waStatus !== 'open');
}

// ---------- generate ----------
els.goBtn.addEventListener('click', () => {
  if (!file) return;
  els.createErr.textContent = '';
  const fd = new FormData();
  fd.append('type', radio('type'));
  fd.append('fit', isSquare() ? 'cover' : 'contain');
  if (mediaW) fd.append('crop', JSON.stringify(cropFractions()));
  fd.append('start', isVideo ? clip.start.toFixed(2) : '0');
  fd.append('duration', isVideo ? (clip.end - clip.start).toFixed(2) : '0');
  fd.append('emoji', els.emoji.value);
  fd.append('send', String(els.autoSend.checked));
  if (els.packSelect.value) fd.append('packId', els.packSelect.value);
  fd.append('file', file, file.name);

  els.goBtn.disabled = true;
  els.progress.hidden = false;
  els.barFill.classList.remove('indeterminate');
  els.barFill.style.width = '0%';
  els.progressText.textContent = 'Uploading…';

  const xhr = new XMLHttpRequest();
  els.cancelBtn.hidden = false;
  els.cancelBtn.onclick = () => xhr.abort();
  xhr.onabort = () => {
    els.goBtn.disabled = false; els.progress.hidden = true;
    els.createErr.textContent = 'Cancelled. Nothing was sent.';
  };
  xhr.open('POST', '/api/stickers');
  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    const p = Math.round((e.loaded / e.total) * 100);
    els.barFill.style.width = `${p}%`;
    els.progressText.textContent = `Uploading… ${p}%`;
    if (p >= 100) {
      els.barFill.classList.add('indeterminate');
      els.progressText.textContent = els.autoSend.checked ? 'Making sticker and sending… this can take up to a minute' : 'Making sticker… this can take up to a minute';
      els.cancelBtn.hidden = true; // the server is already processing; aborting now would not stop it
    }
  };
  xhr.onload = () => {
    els.goBtn.disabled = false;
    els.progress.hidden = true;
    let data = {};
    try { data = JSON.parse(xhr.responseText); } catch {}
    if (xhr.status === 401) return showLock();
    if (xhr.status >= 400) { els.createErr.textContent = `${data.error || 'Something went wrong.'} Try a shorter clip or a different file.`; return; }
    showResult(data.item, data);
    refresh();
  };
  xhr.onerror = () => {
    els.goBtn.disabled = false; els.progress.hidden = true;
    els.createErr.textContent = 'Upload failed. Check the server is still running, then try again.';
  };
  xhr.send(fd);
});

function showResult(item, info = {}) {
  currentItem = item;
  els.editor.hidden = true;
  els.result.hidden = false;
  els.resImg.src = `/media/${item.id}/sticker.webp?v=${item.createdAt}`;
  els.resDl.href = `/media/${item.id}/sticker.webp?download=1`;
  if (item.hasAudio) {
    els.resAudio.src = `/media/${item.id}/sound.ogg`;
    els.resAudio.hidden = false;
  } else {
    els.resAudio.hidden = true; els.resAudio.removeAttribute('src');
  }
  const kind = item.hasAudio ? `Sound sticker · ${item.audioSeconds}s` : 'Normal sticker';
  const pack = packById(item.packId);
  els.resMeta.textContent = `${kind} · ${kb(item.webpBytes + item.audioBytes)}${pack ? ` · ${pack.name}` : ''}`;
  if (item.sent) {
    els.resTitle.textContent = 'Sent to your WhatsApp ✓';
    toast('Sticker sent. Check your “Message yourself” chat.');
  } else if (info.sendError) {
    els.resTitle.textContent = 'Saved, but not sent';
    els.resMeta.textContent += ` · ${info.sendError}`;
  } else {
    els.resTitle.textContent = 'Sticker ready';
  }
  els.resSend.textContent = item.sent ? 'Send again' : 'Send to WhatsApp';
}
els.resSend.addEventListener('click', () => currentItem && sendItem(currentItem.id, els.resSend));
els.newBtn.addEventListener('click', () => {
  els.result.hidden = true;
  els.drop.hidden = false; els.editor.hidden = true;
  els.fileInput.value = ''; file = null;
  els.video.pause();
  els.fileInput.focus();
});

async function sendItem(id, btn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = 'Sending…';
  try {
    await api(`/api/stickers/${id}/send`, { method: 'POST' });
    toast('Sent to your WhatsApp ✓');
    btn.textContent = 'Sent ✓';
    loadHistory();
    setTimeout(() => { btn.textContent = old; }, 2000);
  } catch (err) {
    if (err.message !== 'locked') toast(err.message, true);
    btn.textContent = old;
  }
  btn.disabled = false;
}

// ---------- packs ----------
let packs = [];
let historyItems = [];
let editingPackId = null;
let packFormOpener = null;
const PACK_KEY = 'ss_pack';
const CREATOR_KEY = 'ss_creator';
const packById = (id) => packs.find((p) => p.id === id) || null;
const countLabel = (n) => `${n} sticker${n === 1 ? '' : 's'}`;
const byLine = (p) => (p.publisher ? `by ${p.publisher}` : 'No creator name');
const scrollToEl = (el) => el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
function option(value, text) {
  const o = document.createElement('option');
  o.value = value; o.textContent = text;
  return o;
}

async function refresh() {
  await loadPacks();
  await loadHistory();
}

async function loadPacks(preferId) {
  try { ({ packs } = await api('/api/packs')); } catch (err) {
    if (err.message === 'locked') return;
    els.packsEmpty.hidden = false;
    els.packsEmpty.textContent = 'Could not load your packs. Check the server is running, then reload the page.';
    return;
  }
  renderPackSelect(preferId);
  renderPackList();
  renderHistFilter();
}

function renderPackSelect(preferId) {
  const want = preferId || els.packSelect.value || store.get(PACK_KEY);
  els.packSelect.replaceChildren(...packs.map((p) => option(p.id, p.name)));
  els.packSelect.value = packById(want) ? want : (packs.find((p) => p.isDefault)?.id || '');
  updatePackHint();
}
function updatePackHint() {
  const p = packById(els.packSelect.value);
  els.packHint.textContent = p ? `${byLine(p)} · ${countLabel(p.count)}` : '';
}
els.packSelect.addEventListener('change', () => { store.set(PACK_KEY, els.packSelect.value); updatePackHint(); });
els.managePacks.addEventListener('click', () => { scrollToEl(els.packsCard); els.newPackBtn.focus({ preventScroll: true }); });

// ---------- slide animation ----------
// Heights are measured, so panels of any length slide smoothly. Reduced motion = instant.
const SLIDE = { duration: 280, easing: 'cubic-bezier(.2, .8, .2, 1)' };
function slideOpen(el) {
  el.hidden = false;
  if (reduceMotion()) return;
  el.animate([{ height: '0px', opacity: 0 }, { height: `${el.scrollHeight}px`, opacity: 1 }], SLIDE);
}
function slideClose(el) {
  if (el.hidden) return Promise.resolve();
  if (reduceMotion()) { el.hidden = true; return Promise.resolve(); }
  const a = el.animate([{ height: `${el.offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0 }], { ...SLIDE, duration: 220 });
  return a.finished.catch(() => {}).then(() => { el.hidden = true; });
}
// Change what is inside an open panel, then slide its height from the old size to the new one.
function resizeWhile(el, change) {
  const from = el.offsetHeight;
  change();
  if (reduceMotion()) return;
  const to = el.offsetHeight;
  if (from !== to) el.animate([{ height: `${from}px` }, { height: `${to}px` }], SLIDE);
}

// ---------- pack rows: tap the name to open its buttons; Edit opens the form in the row ----------
let openPackId = null;
const packFormSlot = $('packFormSlot');
function rowParts(id) {
  const li = id && els.packList.querySelector(`.pack-row[data-id="${id}"]`);
  if (!li) return null;
  return {
    li,
    toggle: li.querySelector('.pack-toggle'),
    panel: li.querySelector('.pack-panel'),
    inner: li.querySelector('.pack-panel-inner'),
    actions: li.querySelector('.pack-actions'),
  };
}
// Put the form back in its slot (hidden) and show every row's buttons again.
function parkForm() {
  els.packForm.hidden = true;
  packFormSlot.append(els.packForm);
  editingPackId = null;
  els.packList.querySelectorAll('.pack-actions').forEach((r) => { r.hidden = false; });
}

function renderPackList() {
  if (els.packForm.closest('.pack-row')) parkForm();
  els.packsEmpty.hidden = true;
  if (!packById(openPackId)) openPackId = null;
  els.packList.replaceChildren(...packs.map(packRow));
}

function togglePack(id) {
  const prev = rowParts(openPackId);
  if (prev) {
    prev.toggle.setAttribute('aria-expanded', 'false');
    const hadForm = prev.panel.contains(els.packForm);
    slideClose(prev.panel).then(() => { if (hadForm) parkForm(); });
  }
  openPackId = openPackId === id ? null : id;
  const next = rowParts(openPackId);
  if (next) {
    next.toggle.setAttribute('aria-expanded', 'true');
    slideOpen(next.panel);
  }
}

function packRow(p) {
  const li = document.createElement('li');
  li.className = 'pack-row';
  li.dataset.id = p.id;
  const open = openPackId === p.id;

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'pack-toggle';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-controls', `pack-panel-${p.id}`);
  const text = document.createElement('span');
  text.className = 'pack-text';
  const name = document.createElement('span');
  name.className = 'pack-name';
  name.textContent = p.name;
  if (p.isDefault) {
    const tag = document.createElement('span');
    tag.className = 'pack-tag'; tag.textContent = 'Default';
    name.append(tag);
  }
  const meta = document.createElement('span');
  meta.className = 'pack-meta muted small';
  meta.textContent = `${byLine(p)} · ${countLabel(p.count)}`;
  text.append(name, meta);
  toggle.append(text);
  toggle.insertAdjacentHTML('beforeend',
    '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
  toggle.addEventListener('click', () => togglePack(p.id));

  const panel = document.createElement('div');
  panel.className = 'pack-panel';
  panel.id = `pack-panel-${p.id}`;
  panel.hidden = !open;
  const inner = document.createElement('div');
  inner.className = 'pack-panel-inner';
  if (p.isDefault) {
    const note = document.createElement('p');
    note.className = 'muted small note-line';
    note.textContent = 'Default pack. Stickers from deleted packs move here.';
    inner.append(note);
  }

  const row = document.createElement('div');
  row.className = 'row pack-actions';
  const btn = (label, onClick, variant = '') => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `btn small ${variant}`; b.textContent = label;
    b.setAttribute('aria-label', `${label}: ${p.name}`);
    b.addEventListener('click', () => onClick(b));
    row.append(b);
    return b;
  };
  btn('Show stickers', () => showPack(p.id), 'ghost');
  btn('Edit', (b) => openPackForm(p, b));
  btn('Send all', (b) => sendPack(p, b));
  if (!p.isDefault) btn('Delete', (b) => deletePack(p, b), 'ghost');
  inner.append(row);
  panel.append(inner);
  li.append(toggle, panel);
  return li;
}

function openPackForm(p = null, opener = els.newPackBtn) {
  editingPackId = p?.id || null;
  packFormOpener = opener;
  els.packFormH.textContent = p ? 'Edit pack' : 'New pack'; // inside the row, the name is right above
  els.packSave.textContent = p ? 'Save changes' : 'Create pack';
  els.packName.value = p ? p.name : '';
  els.packCreator.value = p ? p.publisher : (store.get(CREATOR_KEY) || '');
  const sentCount = p ? historyItems.filter((i) => i.packId === p.id && i.sent).length : 0;
  els.packFormNote.hidden = !sentCount;
  els.packFormNote.textContent = sentCount
    ? `${countLabel(sentCount)} in this pack ${sentCount === 1 ? 'was' : 'were'} already sent. WhatsApp keeps the old name on ${sentCount === 1 ? 'it' : 'those'}, so send again after saving.`
    : '';
  els.packFormErr.textContent = '';
  els.packName.removeAttribute('aria-invalid');

  // If the form is open in another pack's row, put it back there first.
  const host = els.packForm.closest('.pack-panel');
  if (host && (!p || host.id !== `pack-panel-${p.id}`)) resizeWhile(host, parkForm);
  editingPackId = p?.id || null;

  if (p) {
    // Edit: the form replaces this pack's buttons, inside its row.
    let parts = rowParts(p.id);
    if (parts.panel.hidden) { togglePack(p.id); parts = rowParts(p.id); }
    if (!packFormSlot.contains(els.packForm) || !els.packForm.hidden) {
      els.packForm.hidden = true;
      packFormSlot.append(els.packForm);
    }
    els.newPackBtn.setAttribute('aria-expanded', 'false');
    resizeWhile(parts.panel, () => {
      parts.actions.hidden = true;
      parts.inner.append(els.packForm);
      els.packForm.hidden = false;
    });
    parts.li.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'nearest' });
  } else {
    // New pack: the form slides open at the top of the card.
    if (els.packForm.hidden) slideOpen(els.packForm);
    els.newPackBtn.setAttribute('aria-expanded', 'true');
    els.packForm.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'nearest' });
  }
  els.packName.focus({ preventScroll: true });
}
function closePackForm() {
  const host = els.packForm.closest('.pack-panel');
  if (host) {
    resizeWhile(host, parkForm);
  } else {
    els.newPackBtn.setAttribute('aria-expanded', 'false');
    editingPackId = null;
    slideClose(els.packForm);
  }
  if (packFormOpener?.isConnected) packFormOpener.focus(); else els.newPackBtn.focus();
}
els.newPackBtn.addEventListener('click', () => {
  if (!els.packForm.hidden && !editingPackId) return closePackForm();
  openPackForm(null, els.newPackBtn);
});
els.packCancel.addEventListener('click', closePackForm);
els.packName.addEventListener('input', () => { els.packFormErr.textContent = ''; els.packName.removeAttribute('aria-invalid'); });
els.packForm.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePackForm(); });
els.packForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = els.packName.value.trim();
  const publisher = els.packCreator.value.trim();
  if (!name) {
    els.packFormErr.textContent = 'Give the pack a name.';
    els.packName.setAttribute('aria-invalid', 'true');
    els.packName.focus();
    return;
  }
  const label = els.packSave.textContent;
  els.packSave.disabled = true; els.packSave.textContent = 'Saving…';
  els.packFormErr.textContent = '';
  try {
    const body = JSON.stringify({ name, publisher });
    if (editingPackId) {
      const r = await api(`/api/packs/${editingPackId}`, { method: 'PATCH', body });
      toast(r.updated ? `Pack saved. Updated ${countLabel(r.updated)}.` : 'Pack saved.');
      closePackForm();
      await refresh();
    } else {
      const r = await api('/api/packs', { method: 'POST', body });
      store.set(PACK_KEY, r.pack.id);
      if (publisher) store.set(CREATOR_KEY, publisher);
      toast(`Pack "${r.pack.name}" created. New stickers go into it.`);
      closePackForm();
      await loadPacks(r.pack.id);
      await loadHistory();
    }
  } catch (err) {
    if (err.message !== 'locked') {
      els.packFormErr.textContent = err.message;
      els.packName.setAttribute('aria-invalid', 'true');
    }
  } finally {
    els.packSave.disabled = false; els.packSave.textContent = label;
  }
});

function showPack(id) {
  els.histFilter.value = id;
  renderHistory();
  scrollToEl(els.histFilter.closest('.card'));
  els.histFilter.focus({ preventScroll: true });
}

async function sendPack(p, btn) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Sending…';
  try {
    const r = await api(`/api/packs/${p.id}/send`, { method: 'POST' });
    toast(`Sent ${r.sent} of ${countLabel(r.total)} to your WhatsApp.`);
  } catch (err) {
    if (err.message !== 'locked') toast(`Could not send the pack: ${err.message}`, true);
  }
  btn.disabled = false; btn.textContent = label;
  await loadHistory();
}

async function deletePack(p, btn) {
  if (!btn.classList.contains('confirm')) {
    btn.classList.add('confirm'); btn.textContent = 'Tap again to delete';
    setTimeout(() => { if (btn.isConnected) { btn.classList.remove('confirm'); btn.textContent = 'Delete'; } }, 3000);
    return;
  }
  btn.disabled = true;
  try {
    const r = await api(`/api/packs/${p.id}`, { method: 'DELETE' });
    toast(r.moved ? `Deleted "${p.name}". ${countLabel(r.moved)} moved to "${r.movedTo.name}".` : `Deleted "${p.name}".`);
    if (els.histFilter.value === p.id) els.histFilter.value = '';
  } catch (err) {
    if (err.message !== 'locked') toast(`Could not delete the pack: ${err.message}`, true);
  }
  await refresh();
  els.newPackBtn.focus();
}

// ---------- history ----------
async function loadHistory() {
  try { ({ items: historyItems } = await api('/api/stickers')); } catch (err) {
    if (err.message === 'locked') return;
    els.histEmpty.hidden = false;
    els.histEmpty.textContent = 'Could not load your stickers. Check the server is running, then reload the page.';
    return;
  }
  renderHistory();
}

function renderHistFilter() {
  const keep = els.histFilter.value;
  els.histFilter.replaceChildren(option('', 'All packs'), ...packs.map((p) => option(p.id, `${p.name} (${p.count})`)));
  els.histFilter.value = packById(keep) ? keep : '';
}
els.histFilter.addEventListener('change', renderHistory);

function renderHistory() {
  const filter = els.histFilter.value;
  const items = filter ? historyItems.filter((i) => i.packId === filter) : historyItems;
  els.histEmpty.textContent = historyItems.length
    ? 'No stickers in this pack yet. Pick it under Options when you make a sticker, or move one here with the pack menu on a sticker.'
    : 'No stickers yet. Choose a video above to make your first one.';
  els.histEmpty.hidden = items.length > 0;
  els.histCount.textContent = !items.length ? ''
    : filter ? `${countLabel(items.length)} in "${packById(filter)?.name || 'this pack'}"` : countLabel(items.length);
  els.grid.replaceChildren(...items.map(tile));
}

function tile(item) {
  const t = document.createElement('div');
  t.className = 'tile';
  t.innerHTML = `
    ${item.hasAudio
      ? `<button class="tile-img" type="button" aria-label="Play sound, ${Number(item.audioSeconds)} seconds"><img loading="lazy" alt=""></button>`
      : '<div class="tile-img"><img loading="lazy" alt="Sticker"></div>'}
    ${item.hasAudio ? `<span class="tag" aria-hidden="true">Sound ${Number(item.audioSeconds)}s</span>` : ''}
    ${item.sent ? '<span class="tag sent">sent</span>' : ''}
    <div class="tile-actions">
      <button data-a="send" type="button">${item.sent ? 'Resend' : 'Send'}</button>
      <a data-a="dl" download>Save</a>
      <button data-a="del" class="danger" type="button">Delete</button>
    </div>`;
  t.querySelector('img').src = `/media/${item.id}/sticker.webp?v=${item.createdAt}`;
  t.querySelector('[data-a=dl]').href = `/media/${item.id}/sticker.webp?download=1`;
  t.title = `${item.sourceName || ''} · ${ago(item.createdAt)}`;
  t.querySelector('.tile-img').addEventListener('click', () => {
    if (!item.hasAudio) return;
    document.querySelectorAll('.tile.playing').forEach((x) => x.classList.remove('playing'));
    player.src = `/media/${item.id}/sound.ogg`;
    player.play().then(() => t.classList.add('playing')).catch(() => toast('This browser cannot play the .ogg preview. It plays fine in WhatsApp.'));
    player.onended = () => t.classList.remove('playing');
  });
  t.querySelector('[data-a=send]').addEventListener('click', (e) => sendItem(item.id, e.currentTarget));

  // Pack menu: move this sticker to another pack.
  const sel = document.createElement('select');
  sel.className = 'field select-in tile-pack';
  sel.setAttribute('aria-label', 'Pack for this sticker');
  sel.append(...packs.map((p) => option(p.id, p.name)));
  sel.value = item.packId;
  sel.addEventListener('change', async () => {
    const to = packById(sel.value);
    sel.disabled = true;
    try {
      await api(`/api/stickers/${item.id}`, { method: 'PATCH', body: JSON.stringify({ packId: sel.value }) });
      toast(`Moved to "${to?.name}".${item.sent ? ' Send it again to update it in WhatsApp.' : ''}`);
    } catch (err) {
      if (err.message !== 'locked') toast(`Could not move the sticker: ${err.message}`, true);
    }
    await refresh();
  });
  t.querySelector('.tile-actions').before(sel);

  const del = t.querySelector('[data-a=del]');
  del.addEventListener('click', async () => {
    if (!del.classList.contains('confirm')) {
      del.classList.add('confirm'); del.textContent = 'Tap again';
      setTimeout(() => { del.classList.remove('confirm'); del.textContent = 'Delete'; }, 2500);
      return;
    }
    try {
      await api(`/api/stickers/${item.id}`, { method: 'DELETE' });
      toast('Sticker deleted.');
    } catch (err) {
      if (err.message !== 'locked') toast(`Could not delete: ${err.message}`, true);
    }
    refresh();
  });
  return t;
}

refreshStatus();
refresh();
