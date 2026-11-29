import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Z80} from 'z80-emulator';
import {examples} from '../dist/8888/playground.mjs';
import {execute8888} from '../dist/8888/worker.mjs';
import {runChukei} from './chukei-runtime.js';
import {runYanbaruKuina} from './runtime.js';
import {runLanguage} from './worker.js';

// Boot the exported COM bytes at the CP/M load address with a page-zero
// jump vector. This exercises the downloaded artifact independently of assembly.
function boot(binary) {
  const memory = new Uint8Array(65536).fill(0xcc);
  const bdos = 0xd806;
  memory.set([0xc3, bdos & 255, bdos >> 8], 5);
  memory[bdos] = 0xc9;
  memory.set(binary, 0x100);
  const cpu = new Z80({
    tStateCount:0, readMemory:address=>memory[address], writeMemory:(address, value)=>{memory[address]=value;},
    contendMemory(){}, readPort:()=>255, writePort(){}, contendPort(){},
  });
  cpu.regs.pc=0x100;
  cpu.regs.sp=0xdc00;
  const output=[];
  for (let i=0; i<100000 && cpu.regs.pc!==0; i++) {
    if (cpu.regs.pc===bdos) {
      assert.equal(cpu.regs.c,2);
      output.push(cpu.regs.e);
      cpu.regs.a=0xcc;
      cpu.regs.hl=0xcccc;
    }
    cpu.step();
  }
  assert.equal(cpu.regs.pc,0);
  return new TextDecoder().decode(Uint8Array.from(output));
}

test('CHUKEI COM executes loops and wraps the cell pointer and bytes',()=>{
  const source='CHC'+'CHU'.repeat(256)+'CCCCHUKECHUKCHCHUKEI';
  const result=runLanguage('chukei',source);
  assert.equal(result.ok,true,result.error);
  assert.equal(result.output,runChukei(source).output);
  assert.equal(boot(result.binary),'\x03\x02\x01');
  const debug=runLanguage('chukei',source,true);
  assert.ok(debug.debug.frames.length>2);
  assert.deepEqual(debug.binary,result.binary);
});

test('8888 COM preserves every published example and output formatting',()=>{
  const samples=[...Object.values(examples),
    'set 255 88888 set 105 88888 set 5 88888 set 10 char set 9 88888 set 65 char set 66 char',
    'マジ差(a,b,c){88୪(a,88୪(b,c))} ৪৪৪(めっちゃ差(1,4,2))',
  ];
  for(const source of samples){
    const result=runLanguage('8888',source);
    assert.equal(result.ok,true,result.error);
    assert.equal(result.output,execute8888(source).output,source);
    assert.equal(boot(result.binary),result.output,source);
  }
});

test('runtime errors preserve binaries and syntax errors prevent export',()=>{
  const ascii=runLanguage('chukei','CHCHUK');
  assert.match(ascii.error,/ASCII出力範囲外/u);
  assert.ok(ascii.binary.length);
  const recursion=runLanguage('8888','マジ循環(a){めっちゃ循環(a)} ৪৪৪(めっちゃ循環(1))');
  assert.match(recursion.error,/64段/u);
  assert.ok(recursion.binary.length);
  assert.equal(runLanguage('chukei','CHUKE').binary,undefined);
  assert.equal(runLanguage('8888','???').binary,undefined);
});

test('YanbaruKuina exports the same Z80 bytes loaded by its debugger',async()=>{
  const wasm=await readFile(new URL('../dist/yanbarukuina.wasm',import.meta.url));
  const result=await runYanbaruKuina('naku(2+3)',wasm,{debug:true});
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(result.binary,result.debug.initial.slice(0x100,0x100+result.binary.length));
  assert.equal(boot(result.binary),'5\r\n');
});
