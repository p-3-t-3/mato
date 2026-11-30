// web.js — webové čelo emulátoru Maťo (UI, obraz, zvuk, klávesnice, magnetofon).
// Rozhraní sjednocené s IQ 151, PMD 85 a Ondrou.
import { MatoMachine, MATO_CPU_HZ, MATO_FPS, MATO_FRAME_CYCLES } from './src/mato.js';

// ROM 16 kB: monitor 8000–8FFF, BASIC-G V2.1 + DEMO, nebo monitor + hry (SOLID SOFTWARE)
const loadRom = async path => {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`nelze načíst ${path} (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
};
const ROMS = { basic: await loadRom('./roms/Mato-BASIC-G.rom'), hry: await loadRom('./roms/Mato-hry.rom') };

// ---------------------------------------------------------------------------
//  Maťo webulátor – UI, obraz, zvuk, klávesnice, magnetofon
// ---------------------------------------------------------------------------
'use strict';
(() => {
const $ = id => document.getElementById(id);

const ROM_DEFAULT = ROMS.basic;
const m = new MatoMachine(ROM_DEFAULT);
const ROM_HRY = ROMS.hry;

// ---------------------------------------------------------------- klávesnice
// Pozice kláves se čte z dekódovací tabulky v ROM (83F2h): 7 řádků po 25 B
// [bit řádku][7 kódů normálně][0][7 se SHIFT][0][7 s CNT][0], index = sloupec.
const KPOS = {};          // kód znaku -> {col,rowBit,mod}
const KMAT = [];          // seznam fyzických kláves {col,rowBit,codes:[n,s,c]}
(function parseKeyTable(rom) {
  for (let r = 0; r < 7; r++) {
    const base = 0x3F2 + r * 25, rowBit = rom[base];
    for (let c = 0; c < 7; c++) {
      const codes = [0, 1, 2].map(mod => rom[base + 1 + mod * 8 + c]);
      KMAT.push({ col: c, rowBit, codes });
      codes.forEach((code, mod) => {
        if (!(code in KPOS) || mod < KPOS[code].mod) KPOS[code] = { col: c, rowBit, mod };
      });
    }
  }
})(ROM_DEFAULT);
const K_EOL = { eol: true, mod: 0 };        // EOL je na PB7 mimo matici
const isMat = k => !!(k.rowBit || k.stop || k.eol);
const K_STOP = { stop: true, mod: 0 };
const kc = (code, mod) => {           // fyzická klávesa s kódem `code`, vynucený modifikátor
  const p = KPOS[code]; return p ? { col: p.col, rowBit: p.rowBit, mod: mod ?? p.mod } : null;
};

const active = new Map();             // id -> klávesa
let latchShift = false, latchCnt = false;
function applyKeys() {
  m.keys.fill(0);
  let sh = latchShift, cn = latchCnt, st = false, eol = false;
  for (const k of active.values()) {
    if (k.stop) st = true;
    if (k.eol) eol = true;
    if (k.rowBit) m.keys[k.col] |= k.rowBit;
    if (k.mod === 1) sh = true;
    if (k.mod === 2) cn = true;
    if (k.shiftKey) sh = true;
    if (k.cntKey) cn = true;
  }
  m.shift = sh; m.cnt = cn; m.stop = st; m.eol = eol;
  // zvýraznění na obrazovkové klávesnici
  document.querySelectorAll('#kbd .key').forEach(el => {
    const id = el.dataset.id;
    let down = false;
    for (const k of active.values()) {
      if (k.rowBit && id === k.col + ':' + k.rowBit) down = true;
      if (k.stop && id === 'stop') down = true;
      if (k.eol && id === 'eol') down = true;
    }
    if (id === 'shift') down = m.shift; if (id === 'cnt') down = m.cnt;
    el.classList.toggle('down', down);
  });
}

// fronta pro makra a vepisování textu
const queue = [];   // {k, hold, gap}
let qCur = null, qTimer = 0;
function enqueue(k, hold = 2, gap = 2) { if (k) queue.push({ k, hold, gap }); }
function queueTick() {               // volá se před každým snímkem
  if (qCur) {
    if (--qTimer > 0) return;
    if (qCur.phase === 0) { active.delete('q'); applyKeys(); qCur.phase = 1; qTimer = qCur.gap; return; }
    qCur = null;
  }
  if (queue.length) {
    if (pendingUp.size || frames - lastUp < MIN_GAP) return;   // počkej na uvolnění předchozí klávesy
    qCur = queue.shift(); qCur.phase = 0; qTimer = qCur.hold;
    active.set('q', qCur.k); applyKeys();
  }
}
function typeText(txt, upper) {
  for (let ch of txt.replace(/\r\n?/g, '\n')) {
    if (ch === '\n') { enqueue(K_EOL, 2, 8); continue; }
    if (ch === '\t') ch = ' ';
    if (upper) ch = ch.toUpperCase();
    let k;
    if (/[a-z]/.test(ch)) k = kc(ch.toUpperCase().charCodeAt(0), 1);       // malé = SHIFT
    else if (/[A-Z]/.test(ch)) k = kc(ch.charCodeAt(0), 0);
    else k = kc(ch.charCodeAt(0));
    if (k) enqueue(k, 2, 2);
  }
}

// mapování PC klávesnice
// Písmena podle polohy klávesy (e.code = poloha na americké QWERTY), ne podle znaku:
// rozložení PC (QWERTY/QWERTZ/AZERTY…) tak nehraje roli. Maťo je QWERTZ, takže
// poloha US „Y“ (horní řada) je na Maťovi Z a poloha US „Z“ (dolní řada) je Y.
function posLetter(code) {
  if (!/^Key[A-Z]$/.test(code)) return 0;
  const c = code.charCodeAt(3);
  return c === 0x59 ? 0x5A : c === 0x5A ? 0x59 : c;
}
function keyFromEvent(e) {
  const k = e.key;
  const pl = posLetter(e.code);
  if (pl && e.ctrlKey) return kc(pl, 2);
  if (pl && !e.altKey) return kc(pl, e.shiftKey ? 1 : 0);   // Shift = malá písmena, Caps Lock nevadí
  if (e.ctrlKey && /^Digit[0-9]$/.test(e.code)) return kc(e.code.charCodeAt(5), 2);
  // číselná řada podle polohy (e.code): bez Shiftu číslice, se Shiftem znak Maťa
  // – nezáleží na rozložení PC (česká klávesnice dává bez Shiftu ěščř…)
  if (/^Digit[0-9]$/.test(e.code) && !e.altKey) return kc(e.code.charCodeAt(5), e.shiftKey ? 1 : 0);
  const fk = /^F([1-9]|10)$/.exec(k);
  if (fk) return kc((+fk[1] % 10 + 48), 2);
  switch (k) {
    case 'Enter': return K_EOL;
    case 'ArrowLeft': return kc(0x08, e.shiftKey ? 1 : 0);   // SHIFT+← = 1Ah (monitor: kurzor dolů)
    case 'ArrowRight': return kc(0x18, e.shiftKey ? 1 : 0);  // SHIFT+→ = 19h (monitor: kurzor nahoru)
    case 'ArrowUp': return kc(0x11, e.shiftKey ? 1 : 0);     // ↑ = 11h (PB1, výběr BFh)
    case 'ArrowDown': return kc(0x13, e.shiftKey ? 1 : 0);   // ↓ = 13h (PB0, výběr BFh)
    case 'Escape': return K_STOP;
    case 'Home': return kc(0x0C, 2);
    case 'Delete': return kc(0x1D, 2);
    case 'Insert': return kc(0x1C, 2);      // INST = CNT+M
    case 'End': return kc(0x03, 2);         // ENDL = CNT+→
    case ' ': return kc(0x20, 0);
    case 'Shift': return { shiftKey: true };
    case 'Control': return { cntKey: true };
  }
  if (k.length === 1) {
    // záloha pro prostředí bez e.code: písmena podle znaku
    if (/^[a-z]$/i.test(k)) return kc(k.toUpperCase().charCodeAt(0), e.shiftKey ? 1 : 0);
    return kc(k.charCodeAt(0));
  }
  return null;
}
function inForm(e) { const t = e.target; return t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT'); }
window.addEventListener('keydown', e => {
  if (inForm(e) || $('dPaste').open) return;
  audio.resume();
  if (e.key === 'F11') { e.preventDefault(); coldStart(); return; }
  if (e.key === 'F12') { e.preventDefault(); setTurbo(!turbo); return; }
  if (e.key === 'Backspace') {
    e.preventDefault(); enqueue(kc(0x08, 0)); enqueue(kc(0x1D, 2)); return;
  }
  const key = keyFromEvent(e);
  if (!key) return;
  e.preventDefault();
  if (e.repeat) return;                  // Maťo má vlastní autorepeat
  // Shift/Ctrl z PC se uplatní jen u kláves, které modifikátor nevynucují

  key.t = frames;
  // Rychlé psaní: když je ještě (i virtuálně) držená jiná klávesa nebo běží fronta,
  // dá se nová klávesa do fronty jako ťuknutí – monitor tak vidí znaky po jednom.
  if (isMat(key)) {
    let busy = !!(qCur || queue.length) || frames - lastUp < MIN_GAP;
    for (const [id, k] of active) {
      if (id === 'q' || !isMat(k)) continue;   // i tatáž klávesa (rychlé „55“) musí napřed pustit
      // dlouho držená klávesa (hra, autorepeat) zůstává – stisk dvou kláves naráz funguje dál
      if (!pendingUp.has(id) && frames - k.t >= ROLLOVER) continue;
      busy = true;
      if (frames - k.t >= MIN_HOLD) dropKey(id); else pendingUp.add(id);
    }
    if (busy) { enqueue(key, 3, 2); applyKeys(); return; }
  }
  pendingUp.delete(e.code);
  active.set(e.code, key);
  if (key.rowBit) { active.delete('ShiftLeft'); active.delete('ShiftRight'); active.delete('ControlLeft'); active.delete('ControlRight'); }
  applyKeys();
});
// klávesa musí být stisknutá aspoň MIN_HOLD snímků, jinak by ji monitor nestihl
// přečíst (rychlé ťuknutí se jinak celé vejde mezi dva snímky emulace)
// a mezi puštěním a dalším stiskem musí uplynout aspoň MIN_GAP snímků
const MIN_HOLD = 3, MIN_GAP = 2, ROLLOVER = 8;
const pendingUp = new Set();
let lastUp = -100;
function dropKey(id) {
  const k = active.get(id);
  if (k && isMat(k)) lastUp = frames;
  active.delete(id); pendingUp.delete(id); applyKeys();
}
function releaseKey(id) {
  const k = active.get(id); if (!k) return;
  if (k.t !== undefined && frames - k.t < MIN_HOLD) { pendingUp.add(id); return; }
  dropKey(id);
}
function releasePending() {
  for (const id of pendingUp) {
    const k = active.get(id);
    if (!k) { pendingUp.delete(id); continue; }
    if (frames - k.t >= MIN_HOLD) dropKey(id);
  }
}
window.addEventListener('keyup', e => {
  if (!inForm(e) && active.has(e.code)) e.preventDefault();   // mezerník by jinak „kliknul“ na tlačítko s fokusem
  releaseKey(e.code);
});
// tlačítka po kliknutí neberou fokus – klávesnice patří Maťovi
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('button'); if (b) b.blur(); });
window.addEventListener('blur', () => { active.clear(); applyKeys(); });

// obrazovková klávesnice – rozložení podle originálu (souřadnice z výkresu mato.svg)
(function buildKbd() {
  const X0 = 50, Y0 = 94, W = 214, H = 75, KW = 13.48, KH = 12.9, P = 14.78;
  const kbd = $('kbd');
  const plane = document.createElement('div'); plane.className = 'kplane'; kbd.appendChild(plane);
  const label = c => c === 0x20 ? '' : (c >= 0x20 && c < 0x7F ? String.fromCharCode(c) : c.toString(16).toUpperCase().padStart(2, '0') + 'h');
  const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function put(x, y, w, cls, html, id, title) {
    const d = document.createElement('div');
    d.className = 'key ' + cls; d.dataset.id = id;
    d.style.left = ((x - X0) / W * 100) + '%'; d.style.top = ((y - Y0) / H * 100) + '%';
    d.style.width = (w / W * 100) + '%'; d.style.height = (KH / H * 100) + '%';
    d.innerHTML = html; if (title) d.title = title;
    plane.appendChild(d); return d;
  }
  function mat(x, y, code, cls = '', txt, w = KW) {
    const p = KPOS[code], phys = KMAT.find(q => q.col === p.col && q.rowBit === p.rowBit);
    const sh = phys.codes[1];
    const shTxt = (sh >= 0x21 && sh < 0x7F && !/[a-z]/.test(String.fromCharCode(sh))) ? `<span class="sh">${esc(String.fromCharCode(sh))}</span>` : '';
    const t = `řádek ${p.rowBit.toString(16)}h, sloupec ${p.col}\nnormálně ${label(phys.codes[0])}, SHIFT ${label(phys.codes[1])}, CNT ${label(phys.codes[2])}`;
    const el = put(x, y, w, cls, shTxt + `<span class="m">${txt ?? esc(label(code))}</span>`, p.col + ':' + p.rowBit, t);
    el._key = { col: p.col, rowBit: p.rowBit, mod: 0 };
  }
  const row = (x, y, chars) => [...chars].forEach((ch, i) => mat(x + i * P, y, ch.charCodeAt(0)));
  // 1. řada
  row(70.81, 96.90, '1234567890-\\');
  // 2. řada
  row(75.69, 111.10, 'QWERTZUIOP@');
  // 3. řada: RST, A…:, STOP
  put(64.90, 125.30, KW, 'red', '<span class="m t">RST</span>', 'rst', 'RST – funguje jen s drženým CNT (CNT+RST = reset)')._rst = true;
  row(79.68, 125.30, 'ASDFGHJKL;:');
  put(242.25, 125.30, KW, 'red', '<span class="m t">STOP</span>', 'stop', 'STOP (PC4) – BREAK, přeruší MGLD')._key = K_STOP;
  // 4. řada: ↓ ↑ Y…/ ← →
  mat(54.55, 139.50, 0x13, 'blue', '↓');
  mat(69.33, 139.50, 0x11, 'blue', '↑');
  row(84.11, 139.50, 'YXCVBNM,./');
  mat(231.91, 139.50, 0x08, 'blue', '←');
  mat(246.69, 139.50, 0x18, 'blue', '→');
  // 5. řada: CNT SHF mezera EOL EOL
  put(84.11, 153.70, KW, 'red', '<span class="m t">CNT</span>', 'cnt', 'CNT – Control (PC6) – klik = přidržet')._latch = 'cnt';
  put(98.89, 153.70, KW, 'red', '<span class="m t">SHF</span>', 'shift', 'SHIFT (PC5) – klik = přidržet')._latch = 'shift';
  mat(128.45, 153.70, 0x20, '', '', 60.77);
  put(203.83, 153.70, KW, 'red', '<span class="m t">EOL</span>', 'eol', 'EOL / ENTER')._key = K_EOL;
  put(218.61, 153.70, KW, 'red', '<span class="m t">EOL</span>', 'eol', 'EOL / ENTER')._key = K_EOL;

  let held = null;
  kbd.addEventListener('pointerdown', ev => {
    const el = ev.target.closest('.key'); if (!el) return;
    audio.resume(); ev.preventDefault();
    if (el._rst) {
      el.classList.add('down'); setTimeout(() => el.classList.remove('down'), 150);
      if (!m.cnt) { msg('RST funguje jen s CNT (klikni nejdřív na CNT)'); return; }
      latchCnt = false; kbd.querySelectorAll('[data-id=cnt]').forEach(e => e.classList.remove('latched'));
      m.reset(false); applyKeys(); msg('CNT+RST'); return;
    }
    if (el._latch === 'shift') { latchShift = !latchShift; markLatch(); applyKeys(); return; }
    if (el._latch === 'cnt') { latchCnt = !latchCnt; markLatch(); applyKeys(); return; }
    held = el; pendingUp.delete('mouse'); active.set('mouse', Object.assign({ t: frames, shiftKey: latchShift, cntKey: latchCnt }, el._key)); applyKeys();
  });
  const up = () => {
    if (!held) return; held = null;
    if (latchShift || latchCnt) { latchShift = latchCnt = false; markLatch(); }
    releaseKey('mouse'); applyKeys();
  };
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  function markLatch() {
    kbd.querySelectorAll('[data-id=shift]').forEach(e => e.classList.toggle('latched', latchShift));
    kbd.querySelectorAll('[data-id=cnt]').forEach(e => e.classList.toggle('latched', latchCnt));
  }
})();

// ---------------------------------------------------------------- obraz
const cv = $('screen'), ctx = cv.getContext('2d', { alpha: false });
const img = ctx.createImageData(288, 256);
const px = new Uint32Array(img.data.buffer);
// Barva stínítka (jako ostatní webulátory): bílá / zelený fosfor / jantar; druhá hodnota = poloviční jas.
const PHOS = { white: [0xFFFFFF, 0x888888], green: [0x33FF66, 0x1A8A3C], amber: [0xFFB000, 0x8A5A00] };
const PHOS_LABEL = { white: 'Bílá', green: 'Zelený fosfor', amber: 'Jantar' };
const PHOS_CSS = { white: '#ffffff', green: '#33ff66', amber: '#ffb000' };
let phos = PHOS.white, attrMode = false, blinkPhase = 0;
const rgba = c => 0xFF000000 | ((c & 0xFF) << 16) | (c & 0xFF00) | ((c >> 16) & 0xFF);
function render() {
  const fg = rgba(phos[0]), half = rgba(phos[1]), bg = 0xFF000000;
  const ram = m.ram;
  let o = 0;
  for (let y = 0; y < 256; y++) {
    const row = 0xC000 + y * 64;
    for (let x = 0; x < 48; x++) {
      const v = ram[row + x];
      let on = fg;
      if (attrMode) {
        if (v & 0x40) on = half;
        if ((v & 0x80) && blinkPhase) on = bg;
      }
      px[o]     = v & 0x01 ? on : bg; px[o + 1] = v & 0x02 ? on : bg;
      px[o + 2] = v & 0x04 ? on : bg; px[o + 3] = v & 0x08 ? on : bg;
      px[o + 4] = v & 0x10 ? on : bg; px[o + 5] = v & 0x20 ? on : bg;
      o += 6;
    }
  }
  ctx.putImageData(img, 0, 0);
}

// ---------------------------------------------------------------- zvuk
const audio = {
  ctx: null, next: 0, level: 0, enabled: true, hp: 0, last: 0, gestured: false,
  // Do prvního kliknutí / klávesy zvuk vůbec nevznikne (jako SORD M5), pak se
  // kontext probouzí při každém gestu, návratu do okna a změně stavu.
  resume() {
    this.gestured = true;
    if (!this.ctx) {
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
      this.ctx.onstatechange = () => this.wake();
    }
    this.wake();
  },
  wake() { const c = this.ctx; if (c && c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {}); },
  frame(log) {      // log = [takt, úroveň, ...] v rámci snímku
    const ac = this.ctx;
    if (!ac || ac.state !== 'running') { if (log.length) this.level = log[log.length - 1]; return; }
    const sr = ac.sampleRate, n = Math.round(sr / MATO_FPS);
    const buf = ac.createBuffer(1, n, sr), d = buf.getChannelData(0);
    let j = 0, lvl = this.level;
    const k = MATO_FRAME_CYCLES / n;
    for (let i = 0; i < n; i++) {
      const t0 = i * k, t1 = t0 + k;
      // průměr úrovně přes vzorek (jednoduchý box filtr proti aliasu)
      let acc = 0, t = t0;
      while (j < log.length && log[j] < t1) { acc += lvl * (log[j] - t); t = log[j]; lvl = log[j + 1]; j += 2; }
      acc += lvl * (t1 - t);
      const x = acc / k - 0.5;
      // DC filtr
      this.hp = 0.995 * (this.hp + x - this.last); this.last = x;
      d[i] = this.enabled ? this.hp * 0.35 : 0;
    }
    this.level = lvl;
    const now = ac.currentTime;
    if (this.next < now + 0.02 || this.next > now + 0.25) this.next = now + 0.06;
    const src = ac.createBufferSource(); src.buffer = buf; src.connect(ac.destination);
    src.start(this.next); this.next += n / sr;
  },
  silence() { this.next = 0; }
};

// ---------------------------------------------------------------- magnetofon
let tapeData = null;      // {samples, rate, name}
function decodeWav(arrayBuf) {
  // vlastní parser PCM WAV (přesnější než decodeAudioData, které převzorkovává)
  const dv = new DataView(arrayBuf);
  if (dv.getUint32(0, false) !== 0x52494646 || dv.getUint32(8, false) !== 0x57415645) return null;
  let p = 12, fmt = null;
  while (p + 8 <= dv.byteLength) {
    const id = dv.getUint32(p, false), len = dv.getUint32(p + 4, true);
    if (id === 0x666d7420) fmt = { tag: dv.getUint16(p + 8, true), ch: dv.getUint16(p + 10, true), rate: dv.getUint32(p + 12, true), bits: dv.getUint16(p + 22, true) };
    if (id === 0x64617461 && fmt) {
      const len2 = Math.min(len, dv.byteLength - p - 8);
      const bps = fmt.bits / 8, frame = bps * fmt.ch, n = Math.floor(len2 / frame);
      const out = new Float32Array(n);
      for (let i = 0, q = p + 8; i < n; i++, q += frame) {
        let v;
        if (fmt.tag === 3 && fmt.bits === 32) v = dv.getFloat32(q, true);
        else if (fmt.bits === 8) v = (dv.getUint8(q) - 128) / 128;
        else if (fmt.bits === 16) v = dv.getInt16(q, true) / 32768;
        else if (fmt.bits === 24) v = ((dv.getUint8(q) | dv.getUint8(q + 1) << 8 | dv.getInt8(q + 2) << 16)) / 8388608;
        else if (fmt.bits === 32) v = dv.getInt32(q, true) / 2147483648;
        else return null;
        out[i] = v;
      }
      return { pcm: out, rate: fmt.rate };
    }
    p += 8 + len + (len & 1);
  }
  return null;
}
function binarize(pcm) {
  // odstranění DC posunu klouzavým průměrem + Schmittův klopný obvod
  const n = pcm.length, out = new Uint8Array(n);
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const hyst = Math.max(0.02, peak * 0.08);
  let mean = 0, lvl = 0;
  for (let i = 0; i < n; i++) {
    mean += (pcm[i] - mean) * 0.0005;
    const v = pcm[i] - mean;
    if (lvl === 0 && v > hyst) lvl = 1; else if (lvl === 1 && v < -hyst) lvl = 0;
    out[i] = lvl;
  }
  return out;
}
async function loadTapeFile(file) {
  const buf = await file.arrayBuffer();
  let dec = decodeWav(buf);
  if (!dec) {
    audio.resume();
    const ac = audio.ctx || new AudioContext();
    const ab = await ac.decodeAudioData(buf.slice(0));
    dec = { pcm: ab.getChannelData(0), rate: ab.sampleRate };
  }
  tapeData = { samples: binarize(dec.pcm), rate: dec.rate, name: file.name };
  m.tapeIn = { samples: tapeData.samples, rate: dec.rate, startCycle: 0, offset: 0, invert: tapeInvert ? 1 : 0, playing: false, pos: 0 };
  updTapeUI();
  msg(tapeAutoOn ? `📼 ${file.name} — stačí napsat MGLD (číslo)` : `📼 ${file.name} — napiš MGLD (číslo) a stiskni ▶`);
}
function tapePlay() {
  const t = m.tapeIn; if (!t) return;
  if (t.playing) { t.offset = t.pos; t.playing = false; }
  else { if (t.ended) { t.offset = 0; t.ended = false; } t.startCycle = m.cpu.cycles; t.playing = true; }
  updTapeUI();
}
function tapeRewind() { const t = m.tapeIn; if (!t) return; t.playing = false; t.ended = false; t.offset = 0; t.pos = 0; updTapeUI(); }
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
let tapeShown = '';
function updTapeUI() {
  const t = m.tapeIn, rec = m.tapeRecording;
  const pos = t ? (t.playing ? t.pos : t.offset) / t.rate : 0, len = t ? t.samples.length / t.rate : 0;
  const recS = rec && m.tapeRecLog.length ? (m.cpu.cycles - m.tapeRecStart) / MATO_CPU_HZ : 0;
  const mode = rec ? `nahrává ${mmss(recS)}` : t && t.playing ? 'přehrává' : 'stojí';
  const fast = tapeTurbo && ((t && t.playing) || rec) ? ' · turbo' : '';
  const info = `${mmss(Math.min(pos, len))} / ${mmss(len)} · ${mode}${fast}${tapeInvert ? ' · obráceně' : ''}`;
  const name = tapeData ? tapeData.name : rec ? 'nahrávka' : recWav ? 'nahrávka (neuložená)' : null;
  const key = info + name + !!recWav + tapeAutoOn + tapeInvert + tapeTurbo + paused;
  if (key === tapeShown) return;
  tapeShown = key;
  $('tape-info').textContent = info;
  $('tape-name').textContent = name || 'prázdná kazeta';
  $('tape-name').classList.toggle('set', !!name);
  $('tape-name').classList.toggle('dirty', !!recWav);
  $('tape-save').disabled = !recWav;
  $('tape-eject').disabled = !t;
  $('tape-play').classList.toggle('on', !!(t && t.playing));
  $('tape-rec').classList.toggle('on', !!rec);
  for (const [id, on] of [['tape-auto', tapeAutoOn], ['tape-inv', tapeInvert], ['tape-turbo', tapeTurbo]]) {
    $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', String(on));
  }
  $('tape-slot').classList.toggle('running', !paused && (!!(t && t.playing) || !!rec));
  $('tape-slot').classList.toggle('turbo', tapeTurbo);
}
let recWav = null;
function toggleRec() {
  if (!m.tapeRecording) {
    m.tapeRecLog = []; m.tapeRecStart = m.cpu.cycles; m.tapeRecording = true; m.autoRecStarted = false; recIdle = 0;
    recWav = null;
    msg('● nahrávám — teď v Maťovi spusť MGSV / SAVE');
  } else {
    m.tapeRecording = false; m.autoRecStarted = false;
    recWav = buildWav(m.tapeRecLog, m.cpu.cycles - m.tapeRecStart);
    msg(recWav ? `■ nahráno ${(m.tapeRecLog[m.tapeRecLog.length - 1] / MATO_CPU_HZ).toFixed(1)} s — ulož WAV ikonou se šipkou nahoru` : '■ nic se nenahrálo');
  }
  updTapeUI();
}
function buildWav(log, totalCyc) {
  if (log.length < 2) return null;
  const rate = 44100;
  // ořez ticha na začátku/konci (ponechá 0,5 s)
  const first = Math.max(0, log[0] - MATO_CPU_HZ / 2);
  const last = Math.min(totalCyc, log[log.length - 1] + MATO_CPU_HZ / 2);
  const n = Math.ceil((last - first) * rate / MATO_CPU_HZ);
  const data = new Uint8Array(44 + n);
  const dv = new DataView(data.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) data[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true);
  str(36, 'data'); dv.setUint32(40, n, true);
  let lvl = 0, j = 0;
  while (j < log.length && log[j] < first) { lvl ^= 1; j++; }
  for (let i = 0; i < n; i++) {
    const cyc = first + i * MATO_CPU_HZ / rate;
    while (j < log.length && log[j] <= cyc) { lvl ^= 1; j++; }
    data[44 + i] = lvl ? 0xD8 : 0x28;
  }
  return new Blob([data], { type: 'audio/wav' });
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_');

// ---------------------------------------------------------------- hlavní smyčka
let turbo = false, paused = false, acc = 0, lastT = 0, frames = 0, spdT = 0, spdF = 0, speed = 100;
let tapeAutoOn = true, tapeInvert = false, tapeTurbo = true;
function setTurbo(v) { turbo = v; audio.silence(); msg(v ? '⏩ turbo zapnuto (F12)' : 'turbo vypnuto'); }
// Hlášení ve stavovém řádku pod obrazovkou; po chvíli se vrátí běžný stav.
let note = '', noteUntil = 0;
function msg(s) { note = s; noteUntil = performance.now() + 6000; showStatus(); }
const h4 = n => n.toString(16).toUpperCase().padStart(4, '0');
function showStatus() {
  if (note && performance.now() > noteUntil) note = '';
  $('status').textContent = paused ? 'pauza' : note || `běží · PC ${h4(m.cpu.pc)} · ${speed} %`;
}
// automatický magnetofon: čtení z pásky pustí kazetu, po 1 s bez čtení ji zastaví;
// MGSV spustí nahrávání, po 1 s ticha na PC0 se nahrávání ukončí
const TAPE_IDLE = 50;
let tapeIdle = 0, recIdle = 0;
function tapeAuto() {
  const auto = tapeAutoOn;
  m.autoRec = auto && !(m.tapeIn && m.tapeIn.playing);
  const t = m.tapeIn;
  if (t) {
    if (m.tapeReading) {
      tapeIdle = 0;
      if (t.playing) t.seen = true;
      else if (auto && !t.ended) { tapePlay(); t.seen = true; t.autoStarted = true; }
    } else if (t.playing && t.seen && auto) {
      if (++tapeIdle >= TAPE_IDLE) { tapePlay(); t.seen = false; msg('Čtení z pásky skončilo – kazeta zastavena'); }
    }
  }
  if (m.tapeRecording) {
    if (m.autoRecStarted && !autoRecShown) {
      autoRecShown = true; recWav = null;
      msg('● MGSV — nahrávám automaticky'); recIdle = 0;
    }
    if (m.tapeEdges) recIdle = 0;
    else if (tapeAutoOn && m.tapeRecLog.length && ++recIdle >= TAPE_IDLE) { toggleRec(); recIdle = 0; }
  } else autoRecShown = false;
}
let autoRecShown = false;
function emuFrame() {
  if (pendingUp.size) releasePending();
  queueTick();
  m.runFrame();
  tapeAuto();
  frames++;
}
function loop(t) {
  requestAnimationFrame(loop);
  if (!lastT) lastT = t;
  let dt = Math.min(100, t - lastT); lastT = t;
  updTapeUI(); updateSoundHint();
  if (paused) return;
  const tapeFast = tapeTurbo && ((m.tapeIn && m.tapeIn.playing) || m.tapeRecording);
  const pasteFast = queue.length > 20;
  if (turbo || tapeFast || pasteFast) {
    const t0 = performance.now();
    let n = 0;
    do { emuFrame(); n++; } while (performance.now() - t0 < 12 && n < 400);
    spdF += n;
    acc = 0;
  } else {
    acc += dt;
    let n = 0;
    while (acc >= 20 && n < 5) { emuFrame(); audio.frame(m.audioLog); acc -= 20; n++; spdF++; }
    if (n === 5) acc = 0;
  }
  blinkPhase = (Math.floor(t / 320) & 1);
  render();
  spdT += dt;
  if (spdT >= 500) { speed = Math.round(spdF * 20 / spdT * 100); spdT = 0; spdF = 0; showStatus(); }
}

// ---------------------------------------------------------------- ovládání
function coldStart() { queue.length = 0; qCur = null; pendingUp.clear(); active.clear(); m.releaseAll(); m.reset(true); applyKeys(); msg('⟲ RESET'); }
const focusScreen = () => cv.focus({ preventScroll: true });
function setPaused(p) {
  paused = p; lastT = 0;
  $('pause').textContent = paused ? '▶ BĚH' : '⏸ PAUZA';
  $('led').classList.toggle('on', !paused);
  audio.silence(); showStatus(); updTapeUI();
}
$('reset').onclick = coldStart;
$('pause').onclick = () => setPaused(!paused);
$('sound').onclick = () => {
  audio.resume();
  audio.enabled = !audio.enabled;
  $('sound').classList.toggle('on', audio.enabled);
  $('sound').setAttribute('aria-pressed', String(audio.enabled));
  $('sound').textContent = audio.enabled ? '🔊 ZVUK' : '🔇 ZVUK';
};
// ROM s hrami po startu testuje STOP (PC4): držený = monitor, jinak menu her
$('stopboot').onclick = () => { audio.resume(); coldStart(); queue.push({ k: K_STOP, hold: 60, gap: 2 }); msg('start s drženou klávesou STOP'); };
$('paste').onclick = () => { $('dPaste').showModal(); $('taPaste').focus(); };
$('bPasteCancel').onclick = () => $('dPaste').close();
$('bPasteGo').onclick = () => { typeText($('taPaste').value + ($('taPaste').value.endsWith('\n') ? '' : '\n'), $('cUpper').checked); $('dPaste').close(); };
$('shot').onclick = () => cv.toBlob(b => download(b, `mato_${stamp()}.png`));

// --- kazeta ---
const tapeError = err => msg('WAV nejde načíst: ' + err.message);
$('tape-load').onclick = () => $('fTape').click();
$('fTape').onchange = e => { const f = e.target.files[0]; if (f) loadTapeFile(f).catch(tapeError); e.target.value = ''; };
$('tape-play').onclick = () => {
  audio.resume();
  if (!m.tapeIn) { msg('kazeta je prázdná — vložte WAV'); return; }
  if (!m.tapeIn.playing) tapePlay();
};
$('tape-stop').onclick = () => { if (m.tapeIn && m.tapeIn.playing) tapePlay(); if (m.tapeRecording) toggleRec(); updTapeUI(); };
$('tape-rec').onclick = () => { if (!m.tapeRecording) toggleRec(); };
$('tape-rew').onclick = tapeRewind;
$('tape-save').onclick = () => {
  if (!recWav) return;
  download(recWav, `mato_${stamp()}.wav`); recWav = null; updTapeUI();
};
$('tape-eject').onclick = () => { m.tapeIn = null; tapeData = null; updTapeUI(); msg('kazeta vysunuta'); };
try { tapeInvert = localStorage.getItem('mato.tapeInvert') === '1'; } catch {}
$('tape-auto').onclick = () => { tapeAutoOn = !tapeAutoOn; updTapeUI(); };
$('tape-inv').onclick = () => {
  tapeInvert = !tapeInvert;
  if (m.tapeIn) m.tapeIn.invert = tapeInvert ? 1 : 0;
  try { localStorage.setItem('mato.tapeInvert', tapeInvert ? '1' : '0'); } catch {}
  updTapeUI();
};
$('tape-turbo').onclick = () => { tapeTurbo = !tapeTurbo; updTapeUI(); };
window.addEventListener('beforeunload', e => { if (recWav) { e.preventDefault(); e.returnValue = ''; } });

// --- ROM a modul ---
const ROM_TITLES = {
  basic: 'Monitor + BASIC-G V2.1 + DEMO',
  hry: 'Monitor + 6 her: libovolná klávesa = výběr, EOL = start; START + STOP = monitor',
};
const romSel = $('rom-select'), romFileOpt = $('rom-file-opt');
let romId = 'basic';
romSel.onchange = () => {
  const id = romSel.value;
  if (id === 'file') return;
  romId = id;
  m.loadRom(id === 'hry' ? ROM_HRY : ROM_DEFAULT); coldStart();
  romSel.title = ROM_TITLES[id];
  focusScreen();
};
romSel.title = ROM_TITLES.basic;
$('rom-load').onclick = () => $('fRom').click();
async function loadRomFile(f) {
  const d = new Uint8Array(await f.arrayBuffer());
  if (d.length < 0x1000) { msg(`ROM ${f.name} je podezřele malá (${d.length} B)`); romSel.value = romId; return; }
  m.loadRom(d); coldStart();
  romFileOpt.textContent = `${f.name} (${d.length} B)`; romFileOpt.hidden = false;
  romSel.value = romId = 'file'; romSel.title = romFileOpt.textContent;
}
$('fRom').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await loadRomFile(f); };
$('mod-load').onclick = () => $('fMod').click();
$('fMod').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  m.module = new Uint8Array(await f.arrayBuffer());
  $('mod-name').textContent = `${f.name} (${m.module.length} B)`; $('mod-name').classList.add('set');
  $('mod-eject').disabled = false;
  msg(`modul ${f.name} vložen — spusť ho příkazem JOB`);
};
$('mod-eject').onclick = () => {
  m.module = null;
  $('mod-name').textContent = '— prázdno —'; $('mod-name').classList.remove('set');
  $('mod-eject').disabled = true;
};

// --- obraz: barva stínítka, scanlines, atributy (volby se pamatují) ---
function applyColor(id) {
  if (!PHOS[id]) return;
  phos = PHOS[id];
  document.querySelectorAll('#display .swatch[data-color]').forEach(s => s.classList.toggle('on', s.dataset.color === id));
  try { localStorage.setItem('mato.color', id); } catch {}
  render();
}
for (const id of Object.keys(PHOS)) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'swatch'; b.dataset.color = id;
  b.innerHTML = `<span class="chips"><i style="background:${PHOS_CSS[id]}"></i><i style="background:#000"></i></span><span class="lbl">${PHOS_LABEL[id]}</span>`;
  b.onclick = () => applyColor(id);
  $('display').insertBefore(b, $('btn-scanlines'));
}
function setScanlines(on) {
  $('crt').classList.toggle('no-scanlines', !on);
  $('btn-scanlines').classList.toggle('on', on); $('btn-scanlines').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem('mato.scanlines', on ? '1' : '0'); } catch {}
}
function setAttr(on) {
  attrMode = on;
  $('btn-attr').classList.toggle('on', on); $('btn-attr').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem('mato.attr', on ? '1' : '0'); } catch {}
  render();
}
$('btn-scanlines').onclick = () => setScanlines($('crt').classList.contains('no-scanlines'));
$('btn-attr').onclick = () => setAttr(!attrMode);
{
  let c = null, sl = '1', at = '0';
  try { c = localStorage.getItem('mato.color'); sl = localStorage.getItem('mato.scanlines') ?? '1'; at = localStorage.getItem('mato.attr') ?? '0'; } catch {}
  applyColor(PHOS[c] ? c : 'white'); setScanlines(sl !== '0'); setAttr(at === '1');
}

// --- měřítko obrazovky a scanlines ve FYZICKÝCH pixelech (jako IQ 151 / Ondra) ---
// Obraz Maťa je 288 × 256 čtvercových bodů. Celé k = device px na bod, CSS
// velikost = k / devicePixelRatio, takže řádky ani písmena se při škálování
// systému nebo zoomu prohlížeče netrhají a scanlines nedělají zázněje.
const SRC_W = 288, SRC_H = 256, SCAN_ALPHA = 0.65, DESK_MAX_CSS = 600;
const NARROW_MQ = matchMedia('(max-width: 1000px)');
const stage = $('stage'), crt = $('crt'), tube = $('tube'), scanCanvas = $('scanlines'), scanCtx = scanCanvas.getContext('2d');
let crtK = 0, crtDpr = 0;
function fitCrt() {
  const dpr = window.devicePixelRatio || 1;
  let avail;
  if (document.fullscreenElement === stage) avail = Math.min(innerWidth, innerHeight * SRC_W / SRC_H);
  else if (!NARROW_MQ.matches) avail = DESK_MAX_CSS;
  else { const cs = getComputedStyle(crt); avail = crt.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); }
  const k = Math.max(1, Math.floor(avail * dpr / SRC_W));
  tube.style.width = (SRC_W * k / dpr) + 'px';
  tube.style.height = (SRC_H * k / dpr) + 'px';
  $('kbd').style.maxWidth = (SRC_W * k / dpr + 48) + 'px';
  if (k !== crtK || dpr !== crtDpr) {
    crtK = k; crtDpr = dpr;
    scanCanvas.height = SRC_H * k;
    scanCtx.clearRect(0, 0, scanCanvas.width, scanCanvas.height);
    if (k >= 2) {
      const dark = Math.floor(k / 2);
      scanCtx.fillStyle = `rgba(0,0,0,${SCAN_ALPHA})`;
      for (let y = k - dark; y < scanCanvas.height; y += k) scanCtx.fillRect(0, y, scanCanvas.width, dark);
    }
  }
}
let fitPending = false;
const requestFit = () => { if (fitPending) return; fitPending = true; requestAnimationFrame(() => { fitPending = false; fitCrt(); }); };
function watchDpr() {
  matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener('change', () => { requestFit(); watchDpr(); }, { once: true });
}
window.addEventListener('resize', requestFit);
document.addEventListener('fullscreenchange', () => {
  requestFit();
  $('fullscreen').textContent = document.fullscreenElement ? '⛶ Zpět z celé obrazovky' : '⛶ Celá obrazovka';
});
NARROW_MQ.addEventListener('change', requestFit);
watchDpr(); fitCrt();
const toggleFullscreen = () => { if (!document.fullscreenElement) stage.requestFullscreen?.(); else document.exitFullscreen?.(); };
$('fullscreen').onclick = toggleFullscreen;
cv.addEventListener('dblclick', toggleFullscreen);

// --- hláška: zvuk čeká na kliknutí ---
const soundHint = $('sound-hint');
function updateSoundHint() {
  const st = audio.ctx?.state;
  const blocked = audio.enabled && !paused && !document.hidden
    && (!audio.gestured || (st && st !== 'running' && st !== 'closed'));
  if (soundHint.hidden === blocked) soundHint.hidden = !blocked;
}
soundHint.onclick = () => { audio.resume(); soundHint.blur(); focusScreen(); };
window.addEventListener('pointerdown', () => audio.resume());
window.addEventListener('focus', () => audio.wake());
document.addEventListener('visibilitychange', () => audio.wake());

// --- přetažení souboru na obrazovku: .wav = kazeta, ostatní = ROM ---
['dragenter', 'dragover'].forEach(ev => stage.addEventListener(ev, e => { e.preventDefault(); stage.classList.add('drag'); }));
['dragleave', 'drop'].forEach(ev => stage.addEventListener(ev, e => { e.preventDefault(); stage.classList.remove('drag'); }));
stage.addEventListener('drop', async e => {
  const f = e.dataTransfer?.files?.[0]; if (!f) return;
  if (/\.wav$/i.test(f.name) || f.type.startsWith('audio/')) loadTapeFile(f).catch(tapeError);
  else await loadRomFile(f);
});

setPaused(false);
applyKeys();
requestAnimationFrame(loop);
window.mato = m;     // pro ladění z konzole
})();
