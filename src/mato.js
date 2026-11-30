import { I8080 } from './intel8080.js';

// ---------------------------------------------------------------------------
//  Maťo (Štátny majetok Závadka, 1989) – model stroje
//
//  Paměť:  0000-7FFF RAM 32K
//          8000-BFFF ROM 16K (monitor 8000-8FFF, ROM BASIC-G 9800-BBFF, DEMO BC00-BFFF)
//          C000-FFFF RAM 16K = videopaměť (64 B/řádek, viditelných 48 B = 288 px, 256 řádků)
//  Po RESETu je ROM zrcadlena od 0000h, dokud CPU nesáhne pro instrukci nad 8000h.
//
//  8255 #1 (F4-F7) – klávesnice, magnetofon, zvuk  (monitor nastaví mode 8Ah)
//     PA  (F4) out  výběr sloupce klávesnice (aktivní 0, sloupce 0-6)
//     PB  (F5) in   řádky klávesnice (aktivní 0), PB7 = EOL mimo matici (platí pro každý výběr)
//     PC0 (F6) out  magnetofon – výstup
//     PC1      out  bzučák (PC2 není zapojen, monitor přepíná oba kvůli PMD)
//     PC3      out  přepínání polarity magnetofonu (monitor nevyužívá) – neemulováno
//     PC4      in   STOP – přerušení magnetofonu (aktivní 0)
//     PC5      in   SHIFT (aktivní 0)
//     PC6      in   CNT   (aktivní 0)
//     PC7      in   magnetofon – vstup
//  8255 #2 (F8-FB) – rozhraní ROM modulu PMD 85 (PA data, PB adr. L, PC adr. H)
// ---------------------------------------------------------------------------
'use strict';

const MATO_CPU_HZ = 2048000;
const MATO_FPS = 50;
const MATO_FRAME_CYCLES = MATO_CPU_HZ / MATO_FPS;   // 40960

class MatoMachine {
  constructor(rom) {
    this.ram = new Uint8Array(0x10000);
    this.rom = new Uint8Array(0x4000);
    this.module = null;                // obsah ROM modulu (Uint8Array) nebo null
    this.loadRom(rom);
    this.keys = new Uint8Array(8);     // keys[sloupec] = bity řádků (1 = stisknuto)
    this.shift = false;
    this.cnt = false;
    this.stop = false;                 // klávesa STOP (PC4, aktivní 0)
    this.eol = false;                  // EOL (2 klávesy) – přímo na PB7, mimo matici
    // magnetofon
    this.tapeIn = null;                // { samples: Float32Array|Uint8Array(0/1), rate, startCycle, invert }
    this.tapeRecording = false;
    this.tapeRecLog = [];              // takty změn PC0
    this.tapeRecStart = 0;
    this.tapeReads = 0;                // „váha“ čtení PC7 v aktuálním snímku
    this.tapeReading = false;          // výsledek za poslední snímek
    this.tapeEdges = 0;                // změny PC0 v aktuálním snímku
    this.autoRec = false;              // automatické nahrávání při MGSV
    this.autoRecStarted = false;
    // zvuk
    this.audioLog = [];                // [takt v rámci snímku, úroveň]
    this.frameStartCycle = 0;
    this.cpu = new I8080(this);
    this.cpu.brake = true;             // brzdění CPU videoprocesorem (READY = VIDEO xor WO) – na Maťovi napevno, jako v originále
    this.reset(true);
  }

  loadRom(rom) {
    this.rom.fill(0xFF);
    this.rom.set(rom.subarray(0, Math.min(rom.length, 0x4000)));
  }

  reset(cold) {
    if (cold) this.ram.fill(0);
    this.cpu.reset();
    this.boot = true;
    // 8255 #1
    this.pa = 0; this.pb = 0; this.pcLatch = 0; this.ctrl1 = 0x9B;
    // 8255 #2
    this.m_pa = 0; this.m_pb = 0; this.m_pc = 0; this.ctrl2 = 0x9B;
    this.speaker = 0;
  }

  // ----------------------------------------------------------------- sběrnice
  read(a) {
    if (a >= 0x8000 && a < 0xC000) return this.rom[a - 0x8000];
    if (this.boot && a < 0x8000) return this.rom[a & 0x3FFF];
    return this.ram[a];
  }
  write(a, v) {
    if (a >= 0x8000 && a < 0xC000) return;     // ROM
    this.ram[a] = v;
  }

  tapeLevel() {
    const t = this.tapeIn;
    if (!t || !t.playing) return 1;
    const pos = Math.floor((this.cpu.cycles - t.startCycle) * t.rate / MATO_CPU_HZ) + t.offset;
    if (pos >= t.samples.length) { t.playing = false; t.ended = true; return 1; }
    t.pos = pos;
    return t.samples[pos] ^ t.invert;
  }

  in(p) {
    switch (p) {
      case 0xF4: return this.pa;
      case 0xF5: {
        const sel = ~this.pa & 0xFF;
        let r = 0;
        for (let c = 0; c < 8; c++) if (sel & (1 << c)) r |= this.keys[c];
        if (this.eol) r |= 0x80;           // EOL je na PB7 mimo matici – čte se při jakémkoli výběru
        return (~r) & 0xFF;
      }
      case 0xF6: {
        // detekce činnosti magnetofonu (pro automatický start/stop pásky):
        // čtecí rutiny monitoru, nebo hustý polling PC7 z kódu v RAM (vlastní loadery)
        const at = (this.cpu.pc - 2) & 0xFFFF;
        if (at === 0x8D66 || at === 0x8F49 || at === 0x8F4F) this.tapeReads += 1000;
        else if (at < 0x8000 || at >= 0xC000) this.tapeReads++;
        let v = this.pcLatch & 0x0F;
        if (!this.stop) v |= 0x10;
        if (!this.shift) v |= 0x20;
        if (!this.cnt) v |= 0x40;
        if (this.tapeLevel()) v |= 0x80;
        return v;
      }
      case 0xF7: return 0xFF;
      // ROM modul
      case 0xF8: {
        if (!this.module) return 0xFF;
        const a = this.m_pb | (this.m_pc << 8);
        return a < this.module.length ? this.module[a] : 0xFF;
      }
      case 0xF9: return this.m_pb;
      case 0xFA: return this.m_pc;
      default: return 0xFF;
    }
  }

  out(p, v) {
    switch (p) {
      case 0xF4: this.pa = v; break;
      case 0xF5: this.pb = v; break;
      case 0xF6: this.setPC(v); break;
      case 0xF7:
        if (v & 0x80) { this.ctrl1 = v; this.pa = 0; this.pb = 0; this.setPC(0); }
        else {
          const bit = (v >> 1) & 7;
          this.setPC(v & 1 ? this.pcLatch | (1 << bit) : this.pcLatch & ~(1 << bit));
        }
        break;
      case 0xF8: break;
      case 0xF9: this.m_pb = v; break;
      case 0xFA: this.m_pc = v; break;
      case 0xFB:
        if (v & 0x80) { this.ctrl2 = v; this.m_pb = 0; this.m_pc = 0; }
        else {
          const bit = (v >> 1) & 7;
          this.m_pc = v & 1 ? this.m_pc | (1 << bit) : this.m_pc & ~(1 << bit);
        }
        break;
    }
  }

  setPC(v) {
    const old = this.pcLatch;
    this.pcLatch = v & 0xFF;
    if ((old ^ v) & 0x01) {
      this.tapeEdges++;
      if (this.autoRec && !this.tapeRecording) {          // automatika: první hrana MGSV spustí nahrávání
        this.tapeRecording = true; this.tapeRecLog = []; this.tapeRecStart = this.cpu.cycles - 1000;
        this.autoRecStarted = true;
      }
      if (this.tapeRecording) this.tapeRecLog.push(this.cpu.cycles - this.tapeRecStart);
    }
    const spk = ((v >> 1) & 1);
    if (spk !== this.speaker) {
      this.speaker = spk;
      this.audioLog.push(this.cpu.cycles - this.frameStartCycle, spk);
    }
  }

  // ------------------------------------------------------------------ běh
  runFrame() {
    const cpu = this.cpu;
    this.frameStartCycle = cpu.cycles;
    this.audioLog.length = 0;
    this.tapeReads = 0; this.tapeEdges = 0;
    const end = cpu.cycles + MATO_FRAME_CYCLES;
    if (this.boot) {
      while (cpu.cycles < end) {
        cpu.step();
        if (cpu.pc >= 0x8000) { this.boot = false; break; }
      }
    }
    while (cpu.cycles < end) cpu.step();
    this.tapeReading = this.tapeReads >= 300;
  }

  // ------------------------------------------------------------------ klávesnice
  keyDown(col, rowBit) { this.keys[col] |= rowBit; }
  keyUp(col, rowBit) { this.keys[col] &= ~rowBit; }
  releaseAll() { this.keys.fill(0); this.shift = false; this.cnt = false; this.stop = false; this.eol = false; }
}

if (typeof module !== 'undefined') module.exports = { MatoMachine, MATO_CPU_HZ, MATO_FRAME_CYCLES };

export { MatoMachine, MATO_CPU_HZ, MATO_FPS, MATO_FRAME_CYCLES };
