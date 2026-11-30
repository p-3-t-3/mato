// ---------------------------------------------------------------------------
//  I8080 / MHB8080A – interpretační jádro s přesným počtem taktů 8080
//  bus = { read(a), write(a,v), in(p), out(p,v) }
// ---------------------------------------------------------------------------
'use strict';

const I8080_PARITY = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let p = 0, v = i;
  while (v) { p ^= v & 1; v >>= 1; }
  I8080_PARITY[i] = p ? 0 : 1;
}
// S Z P podle výsledku
const I8080_SZP = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  I8080_SZP[i] = (i & 0x80) | (i === 0 ? 0x40 : 0) | (I8080_PARITY[i] ? 0x04 : 0);
}
const I8080_CYC = new Uint8Array([
// 0  1  2  3  4  5  6  7  8  9  A  B  C  D  E  F
   4,10, 7, 5, 5, 5, 7, 4, 4,10, 7, 5, 5, 5, 7, 4, // 0
   4,10, 7, 5, 5, 5, 7, 4, 4,10, 7, 5, 5, 5, 7, 4, // 1
   4,10,16, 5, 5, 5, 7, 4, 4,10,16, 5, 5, 5, 7, 4, // 2
   4,10,13, 5,10,10,10, 4, 4,10,13, 5, 5, 5, 7, 4, // 3
   5, 5, 5, 5, 5, 5, 7, 5, 5, 5, 5, 5, 5, 5, 7, 5, // 4
   5, 5, 5, 5, 5, 5, 7, 5, 5, 5, 5, 5, 5, 5, 7, 5, // 5
   5, 5, 5, 5, 5, 5, 7, 5, 5, 5, 5, 5, 5, 5, 7, 5, // 6
   7, 7, 7, 7, 7, 7, 7, 7, 5, 5, 5, 5, 5, 5, 7, 5, // 7
   4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4, // 8
   4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4, // 9
   4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4, // A
   4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4, // B
   5,10,10,10,11,11, 7,11, 5,10,10,10,11,17, 7,11, // C
   5,10,10,10,11,11, 7,11, 5,10,10,10,11,17, 7,11, // D
   5,10,10,18,11,11, 7,11, 5, 5,10, 4,11,17, 7,11, // E
   5,10,10, 4,11,11, 7,11, 5, 5,10, 4,11,17, 7,11  // F
]);

// Strojové cykly pro brzdění videem: pro každý opcode seznam [délka, druh]
// druh: 0 = bez sběrnice (DAD, HLT), 1 = čtení (fetch/paměť/IN), 2 = zápis (paměť/OUT)
// Podmíněné CALL/RET mají variantu „skok proveden“ (index 256 + op).
const I8080_MC = (() => {
  const R = 1, W = 2, I = 0, t = new Array(512);
  for (let op = 0; op < 256; op++) {
    let c;
    const lo = op & 7, hi = (op >> 3) & 7;
    if (op === 0x76) c = [[4, R], [3, I]];
    else if (op >= 0x40 && op < 0x80) c = (lo === 6) ? [[4, R], [3, R]] : (hi === 6) ? [[4, R], [3, W]] : [[5, R]];
    else if (op >= 0x80 && op < 0xC0) c = (lo === 6) ? [[4, R], [3, R]] : [[4, R]];
    else if (op < 0x40) {
      switch (lo) {
        case 0: c = [[4, R]]; break;
        case 1: c = (op & 8) ? [[4, R], [3, I], [3, I]] : [[4, R], [3, R], [3, R]]; break;
        case 2:
          if (op === 0x02 || op === 0x12) c = [[4, R], [3, W]];
          else if (op === 0x0A || op === 0x1A) c = [[4, R], [3, R]];
          else if (op === 0x22) c = [[4, R], [3, R], [3, R], [3, W], [3, W]];
          else if (op === 0x2A) c = [[4, R], [3, R], [3, R], [3, R], [3, R]];
          else if (op === 0x32) c = [[4, R], [3, R], [3, R], [3, W]];
          else c = [[4, R], [3, R], [3, R], [3, R]];
          break;
        case 3: c = [[5, R]]; break;
        case 4: case 5: c = (hi === 6) ? [[4, R], [3, R], [3, W]] : [[5, R]]; break;
        case 6: c = (hi === 6) ? [[4, R], [3, R], [3, W]] : [[4, R], [3, R]]; break;
        default: c = [[4, R]];
      }
    } else {
      switch (lo) {
        case 0: c = [[5, R]]; t[256 + op] = [[5, R], [3, R], [3, R]]; break;        // Rcc
        case 1:
          if (op === 0xE9 || op === 0xF9) c = [[5, R]];
          else if (op === 0xC9 || op === 0xD9) c = [[4, R], [3, R], [3, R]];
          else c = [[4, R], [3, R], [3, R]];                                       // POP
          break;
        case 2: c = [[4, R], [3, R], [3, R]]; break;                                // Jcc
        case 3:
          if (op === 0xC3 || op === 0xCB) c = [[4, R], [3, R], [3, R]];
          else if (op === 0xD3) c = [[4, R], [3, R], [3, W]];
          else if (op === 0xDB) c = [[4, R], [3, R], [3, R]];
          else if (op === 0xE3) c = [[4, R], [3, R], [3, R], [3, W], [5, W]];
          else c = [[4, R]];                                                       // XCHG DI EI
          break;
        case 4: c = [[5, R], [3, R], [3, R]]; t[256 + op] = [[5, R], [3, R], [3, R], [3, W], [3, W]]; break; // Ccc
        case 5: c = (op & 8) ? [[5, R], [3, R], [3, R], [3, W], [3, W]] : [[5, R], [3, W], [3, W]]; break;  // CALL / PUSH
        case 6: c = [[4, R], [3, R]]; break;
        default: c = [[5, R], [3, W], [3, W]];                                     // RST
      }
    }
    t[op] = c;
  }
  // kontrola: součet délek musí sedět s tabulkou taktů
  for (let op = 0; op < 256; op++) {
    const sum = t[op].reduce((a, x) => a + x[0], 0);
    if (sum !== I8080_CYC[op]) throw new Error('I8080_MC nesouhlasí u ' + op.toString(16) + ': ' + sum);
  }
  return t;
})();

class I8080 {
  constructor(bus) {
    this.bus = bus;
    this.reset();
  }
  reset() {
    this.a = 0; this.b = 0; this.c = 0; this.d = 0; this.e = 0; this.h = 0; this.l = 0;
    this.f = 0x02;                 // S Z 0 AC 0 P 1 CY
    this.sp = 0; this.pc = 0;
    this.halted = false;
    this.inte = false;
    this.cycles = 0;               // celkový čítač taktů
    // this.brake (nastavuje stroj): brzdění videem – READY = VIDEO xor WO, vzorkováno v T2
    // každého busového cyklu; VIDEO = poloviční frekvence hodin, mění se každý takt
  }
  // --- pomocné -------------------------------------------------------------
  rd(a) { return this.bus.read(a & 0xFFFF); }
  wr(a, v) { this.bus.write(a & 0xFFFF, v & 0xFF); }
  imm8() { const v = this.rd(this.pc); this.pc = (this.pc + 1) & 0xFFFF; return v; }
  imm16() { const lo = this.imm8(); return lo | (this.imm8() << 8); }
  push(v) {
    this.sp = (this.sp - 1) & 0xFFFF; this.wr(this.sp, v >> 8);
    this.sp = (this.sp - 1) & 0xFFFF; this.wr(this.sp, v);
  }
  pop() {
    const lo = this.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF;
    const hi = this.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF;
    return lo | (hi << 8);
  }
  get bc() { return (this.b << 8) | this.c; }
  get de() { return (this.d << 8) | this.e; }
  get hl() { return (this.h << 8) | this.l; }
  set bc(v) { this.b = (v >> 8) & 0xFF; this.c = v & 0xFF; }
  set de(v) { this.d = (v >> 8) & 0xFF; this.e = v & 0xFF; }
  set hl(v) { this.h = (v >> 8) & 0xFF; this.l = v & 0xFF; }

  getR(r) {
    switch (r) {
      case 0: return this.b; case 1: return this.c; case 2: return this.d; case 3: return this.e;
      case 4: return this.h; case 5: return this.l; case 6: return this.rd(this.hl); default: return this.a;
    }
  }
  setR(r, v) {
    v &= 0xFF;
    switch (r) {
      case 0: this.b = v; break; case 1: this.c = v; break; case 2: this.d = v; break; case 3: this.e = v; break;
      case 4: this.h = v; break; case 5: this.l = v; break; case 6: this.wr(this.hl, v); break; default: this.a = v;
    }
  }
  cond(cc) {
    const f = this.f;
    switch (cc) {
      case 0: return !(f & 0x40); case 1: return !!(f & 0x40);
      case 2: return !(f & 0x01); case 3: return !!(f & 0x01);
      case 4: return !(f & 0x04); case 5: return !!(f & 0x04);
      case 6: return !(f & 0x80); default: return !!(f & 0x80);
    }
  }
  // --- ALU -------------------------------------------------------------------
  alu(op, v) {
    const a = this.a;
    let r, f;
    switch (op) {
      case 0: case 1: { // ADD / ADC
        const cy = (op === 1) ? (this.f & 1) : 0;
        r = a + v + cy;
        f = I8080_SZP[r & 0xFF] | (r > 0xFF ? 1 : 0) | (((a & 0xF) + (v & 0xF) + cy) & 0x10);
        this.a = r & 0xFF; break;
      }
      case 2: case 3: case 7: { // SUB / SBB / CMP
        const cy = (op === 3) ? (this.f & 1) : 0;
        r = a - v - cy;
        // 8080: AC = nepřenos z bitu 3 při sčítání a + ~v + !cy
        const ac = ((a & 0xF) + ((~v) & 0xF) + (cy ? 0 : 1)) & 0x10;
        f = I8080_SZP[r & 0xFF] | (r < 0 ? 1 : 0) | ac;
        if (op !== 7) this.a = r & 0xFF;
        break;
      }
      case 4: // ANA
        r = a & v;
        f = I8080_SZP[r] | (((a | v) & 0x08) ? 0x10 : 0);
        this.a = r; break;
      case 5: // XRA
        r = a ^ v; f = I8080_SZP[r]; this.a = r; break;
      default: // ORA
        r = a | v; f = I8080_SZP[r]; this.a = r; break;
    }
    this.f = f | 0x02;
  }
  inr(v) {
    const r = (v + 1) & 0xFF;
    this.f = (this.f & 0x01) | I8080_SZP[r] | ((r & 0x0F) === 0 ? 0x10 : 0) | 0x02;
    return r;
  }
  dcr(v) {
    const r = (v - 1) & 0xFF;
    this.f = (this.f & 0x01) | I8080_SZP[r] | ((r & 0x0F) !== 0x0F ? 0x10 : 0) | 0x02;
    return r;
  }
  daa() {
    let a = this.a, cy = this.f & 1, corr = 0;
    const lo = a & 0x0F;
    if ((this.f & 0x10) || lo > 9) corr |= 0x06;
    if (cy || (a >> 4) > 9 || ((a >> 4) >= 9 && lo > 9)) { corr |= 0x60; cy = 1; }
    const r = (a + corr) & 0xFF;
    const ac = ((a & 0x0F) + (corr & 0x0F)) & 0x10;
    this.a = r;
    this.f = I8080_SZP[r] | cy | ac | 0x02;
  }
  // --- přerušení (RST n) -----------------------------------------------------
  interrupt(n) {
    if (!this.inte) return false;
    this.inte = false; this.halted = false;
    this.push(this.pc); this.pc = n * 8;
    this.cycles += 11;
    return true;
  }
  // --- jedna instrukce, vrací počet taktů ---------------------------------
  step() {
    if (this.halted) { this.cycles += 4; return 4; }
    const start = this.cycles;
    const op = this.imm8();
    let cyc = I8080_CYC[op];
    if (op >= 0x40 && op < 0x80) {
      if (op === 0x76) this.halted = true;
      else this.setR((op >> 3) & 7, this.getR(op & 7));
    } else if (op >= 0x80 && op < 0xC0) {
      this.alu((op >> 3) & 7, this.getR(op & 7));
    } else {
      switch (op) {
        case 0x00: case 0x08: case 0x10: case 0x18: case 0x20: case 0x28: case 0x30: case 0x38: break;
        case 0x01: this.bc = this.imm16(); break;
        case 0x11: this.de = this.imm16(); break;
        case 0x21: this.hl = this.imm16(); break;
        case 0x31: this.sp = this.imm16(); break;
        case 0x02: this.wr(this.bc, this.a); break;
        case 0x12: this.wr(this.de, this.a); break;
        case 0x0A: this.a = this.rd(this.bc); break;
        case 0x1A: this.a = this.rd(this.de); break;
        case 0x22: { const a = this.imm16(); this.wr(a, this.l); this.wr(a + 1, this.h); break; }
        case 0x2A: { const a = this.imm16(); this.l = this.rd(a); this.h = this.rd((a + 1) & 0xFFFF); break; }
        case 0x32: this.wr(this.imm16(), this.a); break;
        case 0x3A: this.a = this.rd(this.imm16()); break;
        case 0x03: this.bc = (this.bc + 1) & 0xFFFF; break;
        case 0x13: this.de = (this.de + 1) & 0xFFFF; break;
        case 0x23: this.hl = (this.hl + 1) & 0xFFFF; break;
        case 0x33: this.sp = (this.sp + 1) & 0xFFFF; break;
        case 0x0B: this.bc = (this.bc - 1) & 0xFFFF; break;
        case 0x1B: this.de = (this.de - 1) & 0xFFFF; break;
        case 0x2B: this.hl = (this.hl - 1) & 0xFFFF; break;
        case 0x3B: this.sp = (this.sp - 1) & 0xFFFF; break;
        case 0x09: case 0x19: case 0x29: case 0x39: {
          const v = op === 0x09 ? this.bc : op === 0x19 ? this.de : op === 0x29 ? this.hl : this.sp;
          const r = this.hl + v;
          this.f = (this.f & 0xFE) | (r > 0xFFFF ? 1 : 0);
          this.hl = r & 0xFFFF; break;
        }
        case 0x04: case 0x0C: case 0x14: case 0x1C: case 0x24: case 0x2C: case 0x34: case 0x3C: {
          const r = (op >> 3) & 7; this.setR(r, this.inr(this.getR(r))); break;
        }
        case 0x05: case 0x0D: case 0x15: case 0x1D: case 0x25: case 0x2D: case 0x35: case 0x3D: {
          const r = (op >> 3) & 7; this.setR(r, this.dcr(this.getR(r))); break;
        }
        case 0x06: case 0x0E: case 0x16: case 0x1E: case 0x26: case 0x2E: case 0x36: case 0x3E:
          this.setR((op >> 3) & 7, this.imm8()); break;
        case 0x07: { const c = this.a >> 7; this.a = ((this.a << 1) | c) & 0xFF; this.f = (this.f & 0xFE) | c; break; }
        case 0x0F: { const c = this.a & 1; this.a = (this.a >> 1) | (c << 7); this.f = (this.f & 0xFE) | c; break; }
        case 0x17: { const c = this.a >> 7; this.a = ((this.a << 1) | (this.f & 1)) & 0xFF; this.f = (this.f & 0xFE) | c; break; }
        case 0x1F: { const c = this.a & 1; this.a = (this.a >> 1) | ((this.f & 1) << 7); this.f = (this.f & 0xFE) | c; break; }
        case 0x27: this.daa(); break;
        case 0x2F: this.a ^= 0xFF; break;
        case 0x37: this.f |= 1; break;
        case 0x3F: this.f ^= 1; break;
        // skoky
        case 0xC3: case 0xCB: this.pc = this.imm16(); break;
        case 0xC2: case 0xCA: case 0xD2: case 0xDA: case 0xE2: case 0xEA: case 0xF2: case 0xFA: {
          const a = this.imm16(); if (this.cond((op >> 3) & 7)) this.pc = a; break;
        }
        case 0xCD: case 0xDD: case 0xED: case 0xFD: { const a = this.imm16(); this.push(this.pc); this.pc = a; break; }
        case 0xC4: case 0xCC: case 0xD4: case 0xDC: case 0xE4: case 0xEC: case 0xF4: case 0xFC: {
          const a = this.imm16();
          if (this.cond((op >> 3) & 7)) { this.push(this.pc); this.pc = a; cyc = 17; } break;
        }
        case 0xC9: case 0xD9: this.pc = this.pop(); break;
        case 0xC0: case 0xC8: case 0xD0: case 0xD8: case 0xE0: case 0xE8: case 0xF0: case 0xF8:
          if (this.cond((op >> 3) & 7)) { this.pc = this.pop(); cyc = 11; } break;
        case 0xC7: case 0xCF: case 0xD7: case 0xDF: case 0xE7: case 0xEF: case 0xF7: case 0xFF:
          this.push(this.pc); this.pc = op & 0x38; break;
        case 0xE9: this.pc = this.hl; break;
        // zásobník
        case 0xC5: this.push(this.bc); break;
        case 0xD5: this.push(this.de); break;
        case 0xE5: this.push(this.hl); break;
        case 0xF5: this.push((this.a << 8) | (this.f & 0xD7) | 0x02); break;
        case 0xC1: this.bc = this.pop(); break;
        case 0xD1: this.de = this.pop(); break;
        case 0xE1: this.hl = this.pop(); break;
        case 0xF1: { const v = this.pop(); this.a = v >> 8; this.f = (v & 0xD7) | 0x02; break; }
        case 0xE3: {
          const lo = this.rd(this.sp), hi = this.rd((this.sp + 1) & 0xFFFF);
          this.wr(this.sp, this.l); this.wr((this.sp + 1) & 0xFFFF, this.h);
          this.l = lo; this.h = hi; break;
        }
        case 0xF9: this.sp = this.hl; break;
        case 0xEB: { const t = this.de; this.de = this.hl; this.hl = t; break; }
        // ALU s operandem
        case 0xC6: case 0xCE: case 0xD6: case 0xDE: case 0xE6: case 0xEE: case 0xF6: case 0xFE:
          this.alu((op >> 3) & 7, this.imm8()); break;
        // I/O
        case 0xD3: this.bus.out(this.imm8(), this.a); break;
        case 0xDB: this.a = this.bus.in(this.imm8()) & 0xFF; break;
        case 0xF3: this.inte = false; break;
        case 0xFB: this.inte = true; break;
      }
    }
    if (this.brake) {
      // podmíněné CALL/RET: varianta podle toho, zda skok proběhl
      const mc = (I8080_MC[256 + op] && cyc !== I8080_CYC[op]) ? I8080_MC[256 + op] : I8080_MC[op];
      let t = start, w = 0;
      for (let i = 0; i < mc.length; i++) {
        const k = mc[i][1];
        if (k) {
          const video = (t + 1) & 1;              // fáze VIDEO v T2 (v ustáleném stavu nehraje roli)
          const wo = k === 2 ? 1 : 0;
          if (!(video ^ wo)) { t++; w++; }        // READY = VIDEO xor WO (Maťo: /Q latche D1)
        }
        t += mc[i][0];
      }
      cyc += w;
    }
    this.cycles += cyc;
    return cyc;
  }
}

if (typeof module !== 'undefined') module.exports = { I8080, I8080_MC };

export { I8080 };
