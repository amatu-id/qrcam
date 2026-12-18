(() => {
'use strict';
const $ = id => document.getElementById(id);
const { parse, idOf, mergeDel, mergeHist, csv } = window.QR;
const stage = $('stage'), view = $('view'), video = $('video'), still = $('still'), marks = $('marks');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const use = n => `<svg><use href="#i-${n}"/></svg>`;
const phoneLayout = matchMedia('(max-width:860px)');

// ---------- saved state: history and switches follow the account (amatu.js), the chosen camera stays on this device
const jget = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const CAM = 'pt.qrcam.cam';
let prefs = { multi: false, sound: true, ...jget('qrcam.prefs', {}) };
let hist = [], dels = {};
function load() { dels = jget('qrcam.del', {}); hist = mergeHist(jget('qrcam.hist', []), [], dels); }
function save() {
  // fold in what another tab or device stored meanwhile, so neither side loses a scan
  dels = mergeDel(jget('qrcam.del', {}), dels);
  hist = mergeHist(jget('qrcam.hist', []), hist, dels);
  if (!jset('qrcam.hist', hist) || !jset('qrcam.del', dels)) toast('Penyimpanan browser penuh, riwayat belum tersimpan');
}
load();
addEventListener('storage', e => {
  if (e.key === 'qrcam.prefs') { prefs = { ...prefs, ...jget('qrcam.prefs', {}) }; paintPrefs(); }
  if (e.key === null || e.key === 'qrcam.hist' || e.key === 'qrcam.del') { load(); renderHist(); }
});

// ---------- small helpers
let toastT, undo = null;
function toast(msg, onUndo) {
  const t = $('toast'); t.firstElementChild.textContent = msg; undo = onUndo || null; t.lastElementChild.hidden = !undo;
  t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => { t.classList.remove('on'); undo = null; }, undo ? 5000 : 1900);
}
$('toast').lastElementChild.onclick = () => { const f = undo; $('toast').classList.remove('on'); undo = null; f && f(); };
async function copy(s) {
  let ok = false;
  try { await navigator.clipboard.writeText(s); ok = true; } catch {
    const a = document.createElement('textarea'); a.value = s; a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.select();
    try { ok = document.execCommand('copy'); } catch { } a.remove();
  }
  toast(ok ? 'Tersalin' : 'Gagal menyalin, tekan lama pada teksnya');
}
let ac = null;
const audio = () => { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state !== 'running') ac.resume().catch(() => { }); } catch { } };
addEventListener('pointerdown', () => { if (prefs.sound) audio(); }, { passive: true });
function beep() {
  try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(60); } catch { }
  if (!prefs.sound) return;
  audio(); if (!ac || ac.state !== 'running') return;
  const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
  o.type = 'square'; o.frequency.value = 1960; g.gain.setValueAtTime(.09, t); g.gain.setValueAtTime(.09, t + .09); g.gain.exponentialRampToValueAtTime(.0001, t + .13);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .14);
}

// ---------- decoder
let worker = null, wait = new Map(), seq = 0, dead = '';
function boot() {
  worker = new Worker('worker.js?v=1');
  worker.onmessage = e => {
    const d = e.data;
    if (d.error) return fail(d.error);
    if (d.fail) console.warn('[qrcam]', d.fail);
    const f = wait.get(d.id); if (f) { wait.delete(d.id); f(d.list); }
  };
  worker.onerror = e => fail(e.message || 'worker');
  function fail(m) {
    console.error('[qrcam] pembaca kode', m); dead = m; worker.terminate(); worker = null;
    for (const f of wait.values()) f([]); wait.clear();
    stopCam(); showStart('Pembaca kode gagal dimuat. Periksa koneksi internet, lalu coba lagi.', 'Coba lagi');
  }
}
function decode(img, opt) {
  if (!worker) { dead = ''; boot(); }
  return new Promise(res => { const id = ++seq; wait.set(id, res); worker.postMessage({ id, buf: img.data.buffer, w: img.width, h: img.height, ...opt }, [img.data.buffer]); });
}

// ---------- camera
let stream = null, track = null, cams = [], opening = null, on = false, held = false;
const shouldRun = () => on && !held && !document.hidden && !(phoneLayout.matches && document.body.dataset.view === 'hist');
function showStart(msg, btn) { if (msg) $('startMsg').textContent = msg; if (btn) $('startBtn').textContent = btn; $('start').hidden = false; $('hint').hidden = true; }
const CAM_ERR = {
  NotAllowedError: 'Izin kamera ditolak. Izinkan kamera untuk situs ini di pengaturan browser, lalu coba lagi.',
  NotFoundError: 'Kamera tidak ditemukan. Kode tetap bisa dibaca dari foto.',
  NotReadableError: 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi itu, lalu coba lagi.'
};
const ask = v => navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 1920 }, height: { ideal: 1080 }, ...v } });
const byId = id => ({ deviceId: { exact: id } });
async function openCam() {
  const saved = localStorage.getItem(CAM);
  let s;
  try { s = await ask(saved ? byId(saved) : { facingMode: { ideal: 'environment' } }); }
  catch (e) { if (!saved || e.name === 'NotAllowedError') throw e; localStorage.removeItem(CAM); s = await ask({ facingMode: { ideal: 'environment' } }); }
  cams = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter(d => d.kind === 'videoinput' && d.deviceId);
  // iPhones with several lenses: the combined camera changes to the close-up lens by itself, the plain one stays blurred
  const best = !saved && /iPhone|iPad/.test(navigator.userAgent) && (cams.find(c => /back triple/i.test(c.label)) || cams.find(c => /back dual wide/i.test(c.label)));
  if (best && s.getVideoTracks()[0].getSettings().deviceId !== best.deviceId) {
    s.getTracks().forEach(t => t.stop());
    s = await ask(byId(best.deviceId)).catch(() => ask({ facingMode: { ideal: 'environment' } }));
  }
  return s;
}
// Bring the camera in line with shouldRun(); safe to call at any time.
async function sync() {
  if (!shouldRun()) { stopCam(); return; }
  if (stream || opening) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { on = false; return showStart('Browser ini tidak memberi akses kamera. Buka di Safari atau Chrome terbaru, atau pilih foto.', 'Coba lagi'); }
  $('startBtn').disabled = true;
  opening = openCam();
  try {
    const s = await opening; opening = null;
    if (!shouldRun()) { s.getTracks().forEach(t => t.stop()); return; }
    stream = s; track = s.getVideoTracks()[0];
    track.addEventListener('ended', () => { if (track && stream === s) { stopCam(); sync(); } });
    video.srcObject = s; await video.play().catch(() => { });
    const set = track.getSettings(), front = set.facingMode === 'user' || (!set.facingMode && /facetime|front|integrated|built-?in|user/i.test(track.label));
    view.classList.toggle('mirror', front);
    caps(); $('start').hidden = true; still.hidden = true; marks.innerHTML = '';
    document.body.classList.add('scanning'); lastHit = performance.now(); loop();
  } catch (e) {
    opening = null; on = false; console.warn('[qrcam] kamera', e.name, e.message);
    showStart(CAM_ERR[e.name] || 'Kamera gagal dinyalakan. Coba lagi, atau pilih foto.', 'Coba lagi');
  } finally { $('startBtn').disabled = false; }
}
function stopCam() {
  document.body.classList.remove('scanning'); $('hint').hidden = true; $('zoom').hidden = true;
  if (!stream) return;
  const s = stream; stream = track = null; s.getTracks().forEach(t => t.stop()); video.srcObject = null;
}
function caps() {
  const c = track.getCapabilities ? track.getCapabilities() : {}, set = track.getSettings();
  $('tTorch').hidden = !c.torch; $('tTorch').setAttribute('aria-pressed', 'false');
  $('tFlip').hidden = cams.length < 2;
  if (c.focusMode && c.focusMode.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => { });
  const z = $('zoom'), r = z.querySelector('input'); z.hidden = !(c.zoom && c.zoom.max > c.zoom.min);
  if (!z.hidden) { r.min = c.zoom.min; r.max = Math.min(c.zoom.max, 8); r.step = c.zoom.step || .1; r.value = set.zoom || c.zoom.min; zoomText(); }
}
const zoomText = () => { $('zoom').querySelector('output').textContent = (+$('zoom').querySelector('input').value).toFixed(1).replace('.0', '').replace('.', ',') + '×'; };
$('zoom').addEventListener('input', e => { zoomText(); if (track) track.applyConstraints({ advanced: [{ zoom: +e.target.value }] }).catch(() => { }); });
$('tTorch').onclick = () => {
  if (!track) return; const b = $('tTorch'), v = b.getAttribute('aria-pressed') !== 'true';
  track.applyConstraints({ advanced: [{ torch: v }] }).then(() => b.setAttribute('aria-pressed', v)).catch(() => toast('Lampu tidak bisa dinyalakan'));
};
$('tFlip').onclick = () => {
  if (!track || cams.length < 2) return;
  const i = cams.findIndex(c => c.deviceId === track.getSettings().deviceId), n = cams[(i + 1) % cams.length];
  localStorage.setItem(CAM, n.deviceId); toast(n.label || 'Kamera ' + ((i + 1) % cams.length + 1)); stopCam(); sync();
};

// ---------- the scan loop
const grab = document.createElement('canvas'), gx = grab.getContext('2d', { willReadFrequently: true }), sx = still.getContext('2d');
let looping = false, pass = 0, lastHit = 0;
const fit = (w, h, max) => { const k = Math.min(1, max / Math.max(w, h)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]; };
const pause = ms => new Promise(r => setTimeout(r, ms));
async function loop() {
  if (looping) return; looping = true;
  try {
    while (stream && shouldRun()) {
      if (video.readyState < 2 || !video.videoWidth || !stage.clientWidth) { await pause(60); continue; }
      // the part of the picture that is on screen (object-fit: cover)
      const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(stage.clientWidth / vw, stage.clientHeight / vh);
      const R = { w: stage.clientWidth / k, h: stage.clientHeight / k }; R.x = (vw - R.w) / 2; R.y = (vh - R.h) / 2;
      // whole view, then the middle at full sharpness (small or distant codes), now and then with noise removed
      const p = pass++, f = p % 2 ? .5 : 1, fx = (1 - f) / 2, fy = p % 2 ? Math.max(0, .44 - f / 2) : 0;
      [still.width, still.height] = fit(R.w, R.h, 1600); sx.drawImage(video, R.x, R.y, R.w, R.h, 0, 0, still.width, still.height);
      [grab.width, grab.height] = fit(R.w * f, R.h * f, 1280);
      gx.drawImage(video, R.x + R.w * fx, R.y + R.h * fy, R.w * f, R.h * f, 0, 0, grab.width, grab.height);
      const W = grab.width, H = grab.height, t0 = performance.now();
      const list = await decode(gx.getImageData(0, 0, W, H), { denoise: p % 6 === 4 });
      if (!stream || !shouldRun()) break;
      for (const r of list) r.quad = r.quad.map(([x, y]) => [fx + x / W * f, fy + y / H * f]);
      found(list);
      const now = performance.now();
      $('hint').hidden = prefs.multi && !$('result').hidden || now - lastHit < 7000;
      if (!$('hint').hidden) $('hint').textContent = now - lastHit < 16000 ? 'Dekatkan atau jauhkan kode sampai terlihat tajam' : 'Coba tempat lebih terang, atau pakai foto';
      await pause(Math.max(16, 70 - (now - t0)));
    }
  } finally { looping = false; }
  if (stream && shouldRun()) loop();
}

// A blurred bar code (PDF417 too) can be misread once, hardly twice the same way. Formats without a check digit need one
// read more.
const tally = new Map(), inView = new Map();
let readyAt = 0;
function found(list) {
  const now = performance.now(), ready = [];
  let pending = false;
  draw(list);
  for (const r of list) {
    const id = idOf(r.text, r.sym), c = tally.get(id), n = c && now - c.at < 1500 ? c.n + 1 : 1;
    tally.set(id, { n, at: now });
    if (n >= (r.fmt === 'PDF417' || r.fmt === 'CompactPDF417' ? 2 : !r.linear ? 1 : /^(Code39|Code32|PZN|ITF|Codabar|Telepen|DXFilm)/.test(r.fmt) ? 3 : 2)) ready.push(r); else pending = true;
  }
  if (tally.size > 200) for (const [k, v] of tally) if (now - v.at > 3000) tally.delete(k);
  if (!ready.length) { readyAt = 0; return; }
  lastHit = now;
  if (prefs.multi) {
    const fresh = ready.filter(r => { const id = idOf(r.text, r.sym), was = inView.get(id); inView.set(id, now); return !(now - was < 1800); });
    if (fresh.length) { remember(fresh); show(fresh); beep(); }
    return;
  }
  // several codes in one picture: give the slower ones a moment
  if (!readyAt) readyAt = now;
  if (pending && now - readyAt < 450) return;
  readyAt = 0; held = true; still.hidden = false;
  remember(ready); show(ready); beep(); stopCam();
}
let markT;
function draw(list) {
  clearTimeout(markT);
  marks.setAttribute('viewBox', '0 0 1000 1000');
  marks.innerHTML = list.map(r => `<polygon points="${r.quad.map(p => p.map(v => (v * 1000).toFixed(1)).join()).join(' ')}"/>`).join('');
  if (list.length && !held) markT = setTimeout(() => { if (!held) marks.innerHTML = ''; }, 500);
}

// ---------- result
const main = p => p.kind === 'product' || p.kind === 'book' || p.kind === 'number' ? ' code' : '';
const link = (a, cls, inner) => `<a class="${cls}" href="${esc(a.href)}"${a.out ? ' target="_blank" rel="noopener noreferrer"' : ''}>${inner}</a>`;
let shown = [];
function show(list) {
  clearTimeout(markT); shown = list.map(r => parse(r.text, r.label));
  $('items').innerHTML = list.map((r, i) => {
    const p = shown[i], long = p.title.length > 90 ? ' long' : '';
    return `<div class="item" data-i="${i}"><div class="k">${use(p.kind)}${esc(p.name)}<span>${esc(r.label)}</span></div>` +
      (p.kind === 'link' ? link(p.act, 'x', esc(p.title)) : `<div class="x${main(p)}${long}">${esc(p.title)}</div>`) +
      (p.sub ? `<p class="s">${esc(p.sub)}</p>` : '') +
      (r.seq ? `<p class="s">Bagian ${r.seq[0]} dari ${r.seq[1]} kode yang bersambung</p>` : '') +
      (p.rows.length ? `<dl>${p.rows.map(x => `<dt>${esc(x[0])}</dt><dd>${esc(x[1])}</dd>`).join('')}</dl>` : '') +
      `<div class="acts">${p.act ? link(p.act, 'btn dark', use(p.act.out ? p.kind === 'product' || p.kind === 'book' ? 'search' : 'open' : p.kind === 'mail' ? 'mail' : 'phone') + esc(p.act.text)) : ''}` +
      `<button type="button" class="btn ${p.act ? 'line' : 'dark'}" data-copy>${use('copy')}${esc(p.copyName)}</button></div></div>`;
  }).join('');
  $('items').scrollTop = 0;
  $('again').textContent = held ? 'Scan lagi' : 'Tutup'; $('resFoot').hidden = false;
  const el = $('result'); el.hidden = true; void el.offsetWidth; el.hidden = false;
  $('tools').hidden = held; $('start').hidden = true; $('hint').hidden = true;
}
$('items').addEventListener('click', e => { if (e.target.closest('[data-copy]')) copy(shown[+e.target.closest('.item').dataset.i].copy); });
function resume() {
  $('result').hidden = true; $('tools').hidden = false; held = false; still.hidden = true; marks.innerHTML = ''; tally.clear();
  if (on) sync(); else $('start').hidden = false;
}
$('again').onclick = () => { if (held) resume(); else $('result').hidden = true; };

// ---------- pictures: file, paste, drop
async function bitmap(file) {
  try { return await createImageBitmap(file); } catch {
    const i = new Image(), u = URL.createObjectURL(file);
    try { i.src = u; await i.decode(); return i; } finally { setTimeout(() => URL.revokeObjectURL(u), 4000); }
  }
}
let reading = false;
async function readPicture(file) {
  if (reading) return; reading = true;
  setView('scan'); held = true; stopCam(); $('result').hidden = true; $('start').hidden = true; $('tools').hidden = true; marks.innerHTML = '';
  $('hint').hidden = false; $('hint').textContent = 'Membaca foto…';
  let list = [];
  try {
    const b = await bitmap(file), bw = b.width || b.naturalWidth, bh = b.height || b.naturalHeight;
    // shown whole on the stage, with room around it
    const sw = still.width = Math.round(stage.clientWidth * 1.5), sh = still.height = Math.round(stage.clientHeight * 1.5), k = Math.min(sw / bw, sh / bh);
    const ox = (sw - bw * k) / 2, oy = (sh - bh * k) / 2;
    view.classList.remove('mirror'); still.hidden = false; sx.fillStyle = '#0c0d10'; sx.fillRect(0, 0, sw, sh); sx.drawImage(b, ox, oy, bw * k, bh * k);
    // usual size, then every pixel of a big picture, then a small one enlarged; a white edge helps codes cut off tightly
    const sizes = [Math.min(1, 1800 / Math.max(bw, bh))];
    if (Math.max(bw, bh) > 1800) sizes.push(Math.min(1, 4000 / Math.max(bw, bh)));
    if (Math.max(bw, bh) < 900) sizes.push(3);
    for (const q of sizes) {
      const m = 24, w = Math.round(bw * q), h = Math.round(bh * q);
      grab.width = w + m * 2; grab.height = h + m * 2; gx.fillStyle = '#fff'; gx.fillRect(0, 0, grab.width, grab.height);
      gx.imageSmoothingEnabled = q < 1; gx.drawImage(b, m, m, w, h);
      list = await decode(gx.getImageData(0, 0, grab.width, grab.height), { deep: true });
      for (const r of list) r.quad = r.quad.map(([x, y]) => [(ox + (x - m) / q * k) / sw, (oy + (y - m) / q * k) / sh]);
      if (list.length) break;
    }
  } catch (e) { console.warn('[qrcam] foto', e); }
  reading = false; $('hint').hidden = true;
  if (dead) { resume(); return showStart('Pembaca kode gagal dimuat. Periksa koneksi internet, lalu coba lagi.', 'Coba lagi'); }
  const seen = new Set(); list = list.filter(r => { const i = idOf(r.text, r.sym); return !seen.has(i) && seen.add(i); });
  if (!list.length) { resume(); return toast('Tidak ada kode yang terbaca di foto itu'); }
  draw(list); remember(list); show(list); beep();
}
const pick = () => $('file').click();
$('tPhoto').onclick = $('startPhoto').onclick = pick;
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) readPicture(f); };
addEventListener('paste', e => { const f = [...(e.clipboardData ? e.clipboardData.files : [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); readPicture(f); } });
const hasFile = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
addEventListener('dragover', e => { if (hasFile(e)) { e.preventDefault(); $('drop').hidden = false; } });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').hidden = true; });
addEventListener('drop', e => { if (!hasFile(e)) return; e.preventDefault(); $('drop').hidden = true; const f = [...e.dataTransfer.files].find(x => x.type.startsWith('image/')); f ? readPicture(f) : toast('Itu bukan gambar'); });

// ---------- history
let filter = '', flash = new Set();
function remember(list) {
  const now = Date.now(); flash = new Set();
  list.forEach((r, i) => {
    const id = idOf(r.text, r.sym), old = hist.find(h => idOf(h.x, h.s) === id); flash.add(id);
    const h = { x: r.text, s: r.sym, f: r.label, t: now - i, u: now, n: (old ? old.n : 0) + 1 };
    hist = [h, ...hist.filter(x => x !== old)];
  });
  save(); renderHist(); flash.clear();
  try { window.AMATU && AMATU.touch && AMATU.touch(); } catch { }   // scanning without touching the screen is not idle
}
const group = p => p.kind === 'link' || (p.act && p.act.out && p.kind === 'text') ? 'link' : p.kind === 'product' || p.kind === 'book' ? 'product' : 'other';
const dayName = t => {
  const d = new Date(t), n = new Date(), a = new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate()), k = Math.round(a / 864e5);
  return k <= 0 ? 'Hari ini' : k === 1 ? 'Kemarin' : d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' });
};
const clock = t => new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
function renderHist() {
  $('count').hidden = !hist.length; $('count').textContent = hist.length;
  $('hCsv').hidden = $('hClear').hidden = !hist.length;
  const q = $('q').value.trim().toLowerCase(); let day = '', out = [];
  for (const h of hist) {
    const p = parse(h.x, h.f);
    if (filter && group(p) !== filter) continue;
    if (q && !(h.x + ' ' + p.name + ' ' + h.f).toLowerCase().includes(q)) continue;
    const d = dayName(h.t), id = idOf(h.x, h.s);
    if (d !== day) { if (out.length) out.push(out.pop().replace('class="row', 'class="row end')); out.push(`<h3>${d}</h3>`); day = d; }
    const extra = p.kind === 'link' ? '' : p.kind === 'wifi' && p.rows[1][0] === 'Kata sandi' ? 'Kata sandi ' + p.rows[1][1] : p.kind === 'contact' ? p.rows.slice(1).map(x => x[1]).join(', ') : p.kind === 'phone' ? p.sub : '';
    const text = p.kind === 'link' ? p.copy.replace(/^https?:\/\//i, '') : p.title;
    out.push(`<div class="row${flash.has(id) ? ' new' : ''}" data-id="${esc(id)}">${use(p.kind)}<div class="t">` +
      (p.kind === 'link' ? link(p.act, 'm', esc(text)) : `<button type="button" class="m${main(p)}" data-copy title="Klik untuk menyalin">${esc(text)}</button>`) +
      `<span class="d">${extra ? esc(extra) + '<br>' : ''}${esc(h.f)} · ${clock(h.t)}${h.n > 1 ? ' · ' + h.n + ' kali' : ''}</span></div>` +
      (p.act ? link(p.act, 'ib', use(p.kind === 'product' || p.kind === 'book' ? 'search' : 'open')).replace('<a ', `<a title="${esc(p.act.text)}" aria-label="${esc(p.act.text)}" `) : '') +
      `<button type="button" class="ib" data-copy title="${esc(p.copyName)}" aria-label="${esc(p.copyName)}">${use('copy')}</button>` +
      `<button type="button" class="ib" data-del title="Hapus" aria-label="Hapus dari riwayat">${use('x')}</button></div>`);
  }
  if (out.length) out.push(out.pop().replace('class="row', 'class="row end'));
  $('list').innerHTML = out.join('') || `<p class="empty">${hist.length ? 'Tidak ada yang cocok.' : 'Belum ada scan. Semua kode yang terbaca akan tersimpan di sini.'}</p>`;
}
$('list').addEventListener('click', e => {
  const row = e.target.closest('.row'); if (!row) return;
  const h = hist.find(x => idOf(x.x, x.s) === row.dataset.id); if (!h) return;
  if (e.target.closest('[data-del]')) {
    const id = row.dataset.id; dels[id] = Date.now(); hist = hist.filter(x => x !== h); save(); renderHist();
    toast('Dihapus dari riwayat', () => { hist.push({ ...h, u: Date.now() + 1 }); save(); renderHist(); });
  } else if (e.target.closest('[data-copy]')) { row.classList.add('open'); copy(parse(h.x, h.f).copy); }
});
$('hClear').onclick = () => {
  if (!confirm('Hapus semua ' + hist.length + ' kode dari riwayat?')) return;
  const now = Date.now(); for (const h of hist) dels[idOf(h.x, h.s)] = now; hist = []; save(); renderHist();
};
$('hCsv').onclick = () => {
  const a = document.createElement('a'), d = new Date(); a.href = URL.createObjectURL(new Blob([csv(hist)], { type: 'text/csv;charset=utf-8' }));
  a.download = `qrcam-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
$('q').oninput = renderHist;
$('chips').onclick = e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; for (const x of $('chips').children) x.setAttribute('aria-pressed', x === b); renderHist(); };

// ---------- menu and switches
function setView(v) {
  document.body.dataset.view = v;
  for (const b of $('tabs').children) b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  if (v === 'hist') $('list').scrollTop = 0;
  sync();
}
$('tabs').onclick = e => { const b = e.target.closest('button'); if (b) setView(b.dataset.v); };
function paintPrefs() {
  document.body.classList.toggle('multi', prefs.multi);
  $('tMulti').setAttribute('aria-pressed', prefs.multi); $('tSound').setAttribute('aria-pressed', prefs.sound);
  $('tSound').querySelector('use').setAttribute('href', prefs.sound ? '#i-sound' : '#i-mute');
}
$('tMulti').onclick = () => { prefs.multi = !prefs.multi; jset('qrcam.prefs', prefs); paintPrefs(); inView.clear(); $('result').hidden = true; toast(prefs.multi ? 'Beruntun: scan terus tanpa berhenti' : 'Berhenti setelah tiap scan'); };
$('tSound').onclick = () => { prefs.sound = !prefs.sound; jset('qrcam.prefs', prefs); paintPrefs(); toast(prefs.sound ? 'Suara aktif' : 'Suara mati'); if (prefs.sound) beep(); };
$('startBtn').onclick = () => { on = true; audio(); if (!worker) boot(); sync(); };
document.addEventListener('visibilitychange', () => { sync(); if (!document.hidden) renderHist(); });
phoneLayout.addEventListener('change', sync);

paintPrefs(); renderHist(); boot();
// Camera already allowed for this site: start right away, otherwise wait for the button.
if (navigator.permissions && navigator.permissions.query) navigator.permissions.query({ name: 'camera' }).then(p => { if (p.state === 'granted' && !on && !held) { on = true; sync(); } }).catch(() => { });
window.QRCam = { state: () => ({ on, held, live: !!stream, hist: hist.length, dead }), readPicture };
})();
