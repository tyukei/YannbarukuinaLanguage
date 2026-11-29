import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {examples} from '../dist/8888/playground.mjs';
import {runYanbaruKuina} from './runtime.js';
import {runLanguage} from './worker.js';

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
