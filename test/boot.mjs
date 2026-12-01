// Startovací test Maťa: obě ROM naběhnou, kreslí, monitor bere klávesy,
// start s drženou STOP skončí v monitoru, studený / teplý reset.
// Spuštění: node test/boot.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { MatoMachine, MATO_FPS } from '../src/mato.js';

const rom = name => new Uint8Array(fs.readFileSync(new URL(`../roms/${name}`, import.meta.url)));
const run = (m, seconds) => { for (let i = 0; i < seconds * MATO_FPS; i++) m.runFrame(); };
// Viditelná videopaměť: C000–FFFF, 64 B na řádek, z nich 48 B (288 bodů) na obrazovce.
const visible = m => { const out = []; for (let y = 0; y < 256; y++) out.push(...m.ram.subarray(0xC000 + y * 64, 0xC000 + y * 64 + 48)); return out; };
const lit = m => visible(m).filter(Boolean).length;
const hash = m => visible(m).reduce((h, v) => (h * 31 + v) >>> 0, 0);
const inMonitor = m => m.cpu.pc >= 0x8000 && m.cpu.pc <= 0x8FFF;

// 1) BASIC-G: po startu monitor čeká na klávesu, obrazovka se nemění.
{
  const m = new MatoMachine(rom('Mato-BASIC-G.rom'));
  run(m, 2);
  assert.equal(m.boot, false, 'BASIC-G: ROM se po startu odmapovala z 0000h');
  assert.ok(inMonitor(m), `BASIC-G: CPU je v monitoru (PC=${m.cpu.pc.toString(16)})`);
  assert.ok(lit(m) > 0, 'BASIC-G: monitor něco vykreslil');
  const before = hash(m);
  run(m, 2);
  assert.equal(hash(m), before, 'BASIC-G: v klidu se obrazovka nemění');

  // EOL (PB7, mimo matici) monitor přijme a obrazovka se změní.
  m.eol = true; for (let i = 0; i < 5; i++) m.runFrame(); m.eol = false;
  run(m, 0.5);
  assert.notEqual(hash(m), before, 'BASIC-G: EOL se projeví na obrazovce');
  assert.ok(inMonitor(m), 'BASIC-G: po EOL zpět v monitoru');
}

// 2) Hry: DEMO běží, obrazovka se v čase mění.
{
  const m = new MatoMachine(rom('Mato-hry.rom'));
  run(m, 1);
  assert.equal(m.boot, false, 'hry: ROM se po startu odmapovala z 0000h');
  assert.ok(lit(m) > 1000, `hry: DEMO kreslí (${lit(m)} nenulových bajtů)`);
  const frames = new Set();
  for (let s = 0; s < 4; s++) { run(m, 1); frames.add(hash(m)); }
  assert.ok(frames.size >= 3, 'hry: DEMO animuje');
}

// 3) Hry se STOP drženou při startu: skončí v monitoru, obrazovka stojí.
{
  const m = new MatoMachine(rom('Mato-hry.rom'));
  m.stop = true; run(m, 1.2); m.stop = false;
  const still = hash(m);
  run(m, 2);
  assert.ok(inMonitor(m), 'hry+STOP: CPU je v monitoru');
  assert.equal(hash(m), still, 'hry+STOP: DEMO neběží');
}

// 4) Teplý reset (CNT+RST, Ctrl+F11) RAM zachová, studený (RESET, F11) ji smaže.
{
  const m = new MatoMachine(rom('Mato-BASIC-G.rom'));
  run(m, 1);
  m.ram[0x4000] = 0x55;
  m.reset(false); run(m, 1);
  assert.equal(m.ram[0x4000], 0x55, 'teplý reset: RAM zůstala');
  assert.ok(inMonitor(m), 'teplý reset: monitor znovu běží');
  m.reset(true);
  assert.equal(m.ram[0x4000], 0, 'studený reset: RAM smazaná');
}

console.log('PASS: Maťo — BASIC-G i hry naběhnou, EOL, STOP při startu, teplý / studený reset');
