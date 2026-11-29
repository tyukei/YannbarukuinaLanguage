import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {examples} from '../dist/8888/playground.mjs';
import {runYanbaruKuina, runZ80} from './runtime.js';
import {runLanguage} from './worker.js';
import {residentTarget, pcLayout} from './pc8001.js';

const wasm = await readFile(new URL('../dist/yanbarukuina.wasm', import.meta.url));

function checkLoader(result) {
  assert.equal(result.ok, true, result.error);
  assert.match(result.assembly, /ORG\s+0D800h/i);
  assert.match(result.assembly, /CALL 0257h/);
  assert.match(result.loader, /^10 CLEAR 256,55295\r\n20 P=55296\r\n/);
  assert.match(result.loader, /DEF USR=&HD800:A=USR\(0\)/);
  const lines = [...result.loader.matchAll(/^\d+ DATA "([0-9A-F]+)"\r?$/gm)];
  assert.ok(lines.length);
  assert.ok(lines.every(line=>line[0].length<=72 && line[1].length%2===0));
  assert.deepEqual(Buffer.from(lines.map(line=>line[1]).join(''),'hex'),Buffer.from(result.binary));
}

test('YanbaruKuina PC-8001 uses the normal compiler and returns from the BASIC entry',async()=>{
  const source = 'i=0\naruku(i<3){naku(i*7) i=i+1}';
  const result = await runYanbaruKuina(source,wasm,{target:'pc8001',debug:true});
  checkLoader(result);
  assert.equal(result.output,'0\n7\n14\n');
  assert.equal(result.debug.frames[0].next,0xd800);
  assert.equal(result.debug.frames.at(-1).next,0);
  assert.equal(result.debug.frames.at(-1).regs.SP,result.debug.frames[0].regs.SP+2);
  assert.equal((await runYanbaruKuina('naku(1+)',wasm,{target:'pc8001'})).loader,undefined);
  const fault=await runYanbaruKuina('naku(5/0)',wasm,{target:'pc8001'});
  assert.match(fault.error,/Division by zero/);
  assert.ok(fault.loader);
});

test('CHUKEI and 8888 match the CP/M output for loops, wrapping, functions and literal bytes',()=>{
  const cases = [
    ['chukei','CHU'.repeat(256)+'C'.repeat(65)+'CHUKCHUKECHCHUKEI'+'C'.repeat(66)+'CHUK'],
    ...Object.values(examples).map(source=>['8888',source]),
    ['8888','set 255 push set 1 add 88888 set 65 char set 9 88888'],
  ];
  for (const [language,source] of cases) {
    const result=runLanguage(language,source,false,'pc8001');
    checkLoader(result);
    assert.equal(result.output,runLanguage(language,source).output,source);
    const debug=runLanguage(language,source,true,'pc8001');
    assert.ok(debug.debug);
    assert.equal(debug.loader,result.loader);
  }
});

test('PC-8001 rejects assemblies exceeding its RAM window without affecting the CP/M target',()=>{
  const source='C'.repeat(2048);
  const result=runLanguage('chukei',source,false,'pc8001');
  assert.match(result.error,/2 KiB/);
  assert.equal(result.loader,undefined);
  assert.equal(runLanguage('chukei',source).ok,true);
});

test('resident binaries use D000 and return via D803 with the same sample output', async()=>{
  const cases = [
    ['yanbarukuina', await runYanbaruKuina('naku(6*7) naku(100/3)',wasm,{target:residentTarget,debug:true}), '42\n33\n'],
    ['chukei', runLanguage('chukei','C'.repeat(65)+'CHUK',false,residentTarget), 'A'],
    ['8888', runLanguage('8888','マジ足す(x,y){88৪(x,y)}৪৪৪(めっちゃ足す(2,3))',false,residentTarget), '5'],
  ];
  for (const [language,result,expected] of cases) {
    assert.equal(result.ok,true,result.error);
    assert.equal(result.output,expected);
    assert.equal(result.loader,undefined);
    assert.match(result.assembly,/ORG\s+0D000h/);
    assert.match(result.assembly,/JP 0D803h/);
    assert.ok(result.binary.length <= pcLayout(residentTarget,language).codeEnd - 0xd000);
  }
  const frames = cases[0][1].debug.frames;
  assert.equal(frames[0].next,0xd000);
  assert.equal(frames.at(-1).pc,0xd803);
  assert.equal(frames.at(-1).next,0);
  const videoWrites = frames.flatMap(frame=>frame.writes??[]).filter(write=>write.index>=0xf300);
  assert.deepEqual(videoWrites.map(write=>[write.index,write.to]),[[0xf300,52],[0xf301,50],[0xf378,51],[0xf379,51]]);
});

test('resident link accepts the exact end of each code range and rejects the first workspace byte',()=>{
  for (const language of ['yanbarukuina','chukei','8888']) {
    const link = (padding, expressionBytes = 128) => runZ80(`        ORG PC_ORIGIN
        JP pc_enter
pc_program:
        JP pc_exit
stack_error:
        JP pc_exit
PC_EXPRESSION_BYTES EQU ${expressionBytes}
        DS ${padding}, 0
        END`,{target:residentTarget,language,execute:false});
    const base = link(0);
    assert.equal(base.ok,true,base.error);
    const {origin, codeEnd} = pcLayout(residentTarget,language);
    const remaining = codeEnd - origin - base.binary.length;
    assert.equal(link(remaining).binary?.length,codeEnd-origin);
    const overlap = link(remaining+1);
    assert.match(overlap.error,/コード領域/);
    assert.equal(overlap.binary,undefined);
    if (language === 'yanbarukuina') assert.match(link(0,130).error,/式スタック/);
  }
});

test('resident 8888 detects native stack exhaustion before recursive writes reach workspace',()=>{
  const source = 'マジa(){めっちゃa()}৪৪৪(めっちゃa())';
  const result = runLanguage('8888',source,false,residentTarget);
  assert.match(result.error,/PC-8001のスタック領域/);
  assert.ok(result.binary);
  assert.match(runLanguage('8888',source,false,'pc8001').error,/64段/);
});
