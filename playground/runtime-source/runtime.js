import { assemble } from '@fugloy/asm';
import { Z80 } from 'z80-emulator';
import {basicLoader, linkPC8001, pc8001} from './pc8001.js';

export async function runYanbaruKuina(source, wasmBytes, {debug = false, target = 'cpm'} = {}) {
 let assembly='',ast=null,tokens=[];
 try {
  if(typeof source !== 'string'||!source.trim()) throw Error('コードを入力してください。');
  const bytes=new TextEncoder().encode(source);
  if(bytes.length>16384) throw Error('コードは16 KiB以内にしてください。');
  const {instance}=await WebAssembly.instantiate(wasmBytes);
  const e=instance.exports;
  new Uint8Array(e.memory.buffer,e.input_ptr(),bytes.length).set(bytes);
  const status=e.compile(bytes.length, target==='pc8001');
  if(e.tokens_length()>0) tokens=JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer,e.tokens_ptr(),e.tokens_length())));
  if(e.ast_length()>0) ast=JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer,e.ast_ptr(),e.ast_length())));
  assembly=new TextDecoder().decode(new Uint8Array(e.memory.buffer,e.output_ptr(),e.output_len()));
  if(status) throw Error(assembly);
  return {ast,tokens,assembly,...runZ80(assembly,{debug,target})};
 } catch(err) {return {ok:false,ast,tokens,output:'',error:err instanceof WebAssembly.RuntimeError?'コンパイラの実行上限に達しました。コードを短くしてください。':String(err.message||err),assembly,binary_bytes:0,elapsed_ms:0};}
}

export function runZ80(assembly, {debug = false, execute = true, utf8 = false, errors = {}, target = 'cpm'} = {}) {
 const start=performance.now();
 const isPC=target==='pc8001';
 const origin=isPC?pc8001.origin:0x100;
 const consoleEntry=isPC?pc8001.characterOutput:5;
 if(isPC) assembly=linkPC8001(assembly);
 let output='', recording, binary, loader;
 const formatted=()=>utf8?new TextDecoder('utf-8',{ignoreBOM:true}).decode(Uint8Array.from(output,ch=>ch.charCodeAt(0))):output.replace(/\r\n/g,'\n');
 try {
  const built=assemble(assembly);
  if(!built.ok) throw Error(built.diagnostics.filter(d=>d.severity==='error').map(d=>`${d.line}:${d.column}: ${d.message}`).join('\n'));
  const mem=new Uint8Array(65536); mem.fill(0xa5); mem[consoleEntry]=0xc9;
  if(isPC) {
   // Simulate the return address pushed by N-BASIC USR.
   mem[pc8001.basicStack]=mem[pc8001.basicStack+1]=0;
  } else {
   // Keep the BDOS entry address at 0006h available to COM programs.
   mem[6]=0; mem[7]=0xf0;
  }
  let end=origin;
  const listing = debug ? [] : null;
  for(const line of built.listing){
   if(!line.bytes.length) continue;
   if(line.load!==end || line.load+line.bytes.length>(isPC?pc8001.end:0x7000)) {
    throw Error(isPC?'PC-8001用の機械語が2 KiBを超えました。':'生成プログラムが安全なコード領域を超えました。');
   }
   mem.set(line.bytes,line.load); end+=line.bytes.length;
   if(listing) listing.push({address:line.load, bytes:line.bytes, text:line.text.trim(), line:line.line});
  }
  binary=mem.slice(origin,end);
  if(isPC) loader=basicLoader(binary);
  if(!execute) return {ok:true,assembly,binary,loader,binary_bytes:binary.length};
  const errorAddresses=new Map(Object.entries(errors).map(([label,message])=>[built.symbol(label)?.value,message]));
  let writes = null;
  const hal={tStateCount:0,readMemory:a=>mem[a&65535],writeMemory:(a,v)=>{
   a&=65535;v&=255;
   if(writes && mem[a]!==v) writes.push({index:a,from:mem[a],to:v});
   mem[a]=v;
  },contendMemory(){},readPort:()=>255,writePort(){},contendPort(){}};
  const cpu=new Z80(hal); cpu.regs.pc=origin; cpu.regs.sp=isPC?pc8001.basicStack:0xf000;
  let count=0;
  const registers=()=>Object.fromEntries(['a','f','bc','de','hl','ix','iy','sp'].map(key=>[key.toUpperCase(),cpu.regs[key]]).filter(([,value])=>Number.isInteger(value)));
  if(listing) {
   listing.unshift({address:consoleEntry,bytes:[0xc9],text:isPC?'RET · N-BASIC コンソール入口':'RET · CP/M コンソール入口'});
   recording={initial:mem.slice(),listing,frames:[{next:origin,pointer:origin,regs:registers()}],steps:0};
  }
  function put(ch) { if(output.length>=16384) throw Error('出力が16 KiBを超えたため停止しました。'); output+=String.fromCharCode(ch); }
  while(cpu.regs.pc!==0){
   if(++count>5000000) throw Error('命令実行上限に達しました。繰り返し条件を確認してください。');
   if((count&4095)===0 && performance.now()-start>2500) throw Error('実行時間の上限に達しました。');
   const pc=cpu.regs.pc, beforeOutput=output.length;
   if(errorAddresses.has(pc)) throw Error(errorAddresses.get(pc));
   writes=recording && recording.frames.length<=4096 ? [] : null;
   if(pc===consoleEntry && isPC) put(cpu.regs.a);
   if(pc===consoleEntry && !isPC){
    const fn=cpu.regs.c;
    if(fn===2) put(cpu.regs.e);
    else if(fn===9){let a=cpu.regs.de, i=0; while(mem[a]!==36){if(++i>16384) throw Error('CP/M文字列出力が上限を超えました。'); put(mem[a]); a=(a+1)&65535;}}
    else throw Error(`未対応のCP/Mコンソール呼び出し: ${fn}`);
   }
   cpu.step();
   if(recording){
    recording.steps++;
    if(writes) recording.frames.push({pc,next:cpu.regs.pc,pointer:writes.at(-1)?.index??pc,
      writes,regs:registers(),emitted:output.length>beforeOutput?output.slice(beforeOutput):undefined});
   }
   if(cpu.regs.halted) throw Error('プログラムがHALTで停止しました。');
  }
  if(!utf8 && output.includes('Division by zero')) throw Error('Division by zero');
  return {ok:true,output:formatted(),assembly,binary,loader,binary_bytes:binary.length,elapsed_ms:Math.round(performance.now()-start),instructions:count,...(recording?{debug:recording}:{})};
 } catch(err) {return {ok:false,output:formatted(),error:String(err.message||err),assembly,binary,loader,binary_bytes:binary?.length??0,elapsed_ms:Math.round(performance.now()-start),...(recording?{debug:recording}:{})};}
}

export {runYanbaruKuina as runQueena};
