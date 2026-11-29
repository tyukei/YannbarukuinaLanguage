import { assemble } from '@fugloy/asm';
import { Z80 } from 'z80-emulator';
export async function runYanbaruKuina(source, wasmBytes, {debug = false} = {}) {
 let assembly='',ast=null,tokens=[];
 try {
  if(typeof source !== 'string'||!source.trim()) throw Error('コードを入力してください。');
  const bytes=new TextEncoder().encode(source);
  if(bytes.length>16384) throw Error('コードは16 KiB以内にしてください。');
  const {instance}=await WebAssembly.instantiate(wasmBytes);
  const e=instance.exports;
  new Uint8Array(e.memory.buffer,e.input_ptr(),bytes.length).set(bytes);
  const status=e.compile(bytes.length);
  if(e.tokens_length()>0) tokens=JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer,e.tokens_ptr(),e.tokens_length())));
  if(e.ast_length()>0) ast=JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer,e.ast_ptr(),e.ast_length())));
  assembly=new TextDecoder().decode(new Uint8Array(e.memory.buffer,e.output_ptr(),e.output_len()));
  if(status) throw Error(assembly);
  return {ast,tokens,assembly,...runZ80(assembly,{debug})};
 } catch(err) {return {ok:false,ast,tokens,output:'',error:err instanceof WebAssembly.RuntimeError?'コンパイラの実行上限に達しました。コードを短くしてください。':String(err.message||err),assembly,binary_bytes:0,elapsed_ms:0};}
}

export function runZ80(assembly, {debug = false, execute = true, utf8 = false, errors = {}} = {}) {
 const start=performance.now();
 let output='', recording, binary;
 const formatted=()=>utf8?new TextDecoder('utf-8',{ignoreBOM:true}).decode(Uint8Array.from(output,ch=>ch.charCodeAt(0))):output.replace(/\r\n/g,'\n');
 try {
  const built=assemble(assembly);
  if(!built.ok) throw Error(built.diagnostics.filter(d=>d.severity==='error').map(d=>`${d.line}:${d.column}: ${d.message}`).join('\n'));
  const mem=new Uint8Array(65536); mem.fill(0xa5); mem[5]=0xc9;
  // Keep the BDOS entry address at 0006h available to COM programs.
  mem[6]=0; mem[7]=0xf0;
  let end=0x100;
  const listing = debug ? [] : null;
  for(const line of built.listing){
   if(!line.bytes.length) continue;
   if(line.load!==end || line.load+line.bytes.length>0x7000) throw Error('生成プログラムが安全なコード領域を超えました。');
   mem.set(line.bytes,line.load); end+=line.bytes.length;
   if(listing) listing.push({address:line.load, bytes:line.bytes, text:line.text.trim(), line:line.line});
  }
  binary=mem.slice(0x100,end);
  if(!execute) return {ok:true,binary,binary_bytes:binary.length};
  const errorAddresses=new Map(Object.entries(errors).map(([label,message])=>[built.symbol(label)?.value,message]));
  let writes = null;
  const hal={tStateCount:0,readMemory:a=>mem[a&65535],writeMemory:(a,v)=>{
   a&=65535;v&=255;
   if(writes && mem[a]!==v) writes.push({index:a,from:mem[a],to:v});
   mem[a]=v;
  },contendMemory(){},readPort:()=>255,writePort(){},contendPort(){}};
  const cpu=new Z80(hal); cpu.regs.pc=0x100; cpu.regs.sp=0xf000;
  let count=0;
  const registers=()=>Object.fromEntries(['a','f','bc','de','hl','ix','iy','sp'].map(key=>[key.toUpperCase(),cpu.regs[key]]).filter(([,value])=>Number.isInteger(value)));
  if(listing) {
   listing.unshift({address:5,bytes:[0xc9],text:'RET · CP/M コンソール入口'});
   recording={initial:mem.slice(),listing,frames:[{next:0x100,pointer:0x100,regs:registers()}],steps:0};
  }
  function put(ch) { if(output.length>=16384) throw Error('出力が16 KiBを超えたため停止しました。'); output+=String.fromCharCode(ch); }
  while(cpu.regs.pc!==0){
   if(++count>5000000) throw Error('命令実行上限に達しました。繰り返し条件を確認してください。');
   if((count&4095)===0 && performance.now()-start>2500) throw Error('実行時間の上限に達しました。');
   const pc=cpu.regs.pc, beforeOutput=output.length;
   if(errorAddresses.has(pc)) throw Error(errorAddresses.get(pc));
   writes=recording && recording.frames.length<=4096 ? [] : null;
   if(pc===5){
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
  return {ok:true,output:formatted(),binary,binary_bytes:binary.length,elapsed_ms:Math.round(performance.now()-start),instructions:count,...(recording?{debug:recording}:{})};
 } catch(err) {return {ok:false,output:formatted(),error:String(err.message||err),binary,binary_bytes:binary?.length??0,elapsed_ms:Math.round(performance.now()-start),...(recording?{debug:recording}:{})};}
}

export {runYanbaruKuina as runQueena};
