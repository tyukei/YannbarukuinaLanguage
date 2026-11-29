import {runYanbaruKuina, runZ80} from './runtime.js';
import {runChukei} from './chukei-runtime.js';
import {compile as compile8888} from '../dist/8888/engine.mjs';
import {execute8888} from '../dist/8888/worker.mjs';
import {lower8888, lowerChukei} from './z80-targets.js';
import {isPC8001, residentTarget} from './pc8001.js';

export function runLanguage(language, source, debug = false, target = 'cpm') {
  const isPC = isPC8001(target);
  if (language === 'chukei') {
    const result = runChukei(source, {debug, compileOnly:!debug});
    if (!result.ast) return result;
    const {assembly, errors} = lowerChukei(result.bytecode, isPC);
    const native = runZ80(assembly, {errors, utf8:true, execute:!debug, target, language});
    return debug && native.ok ? {...native, ...result} : {...result, ...native};
  }

  let tokens = [], ast = null;
  try {
    const program = compile8888(source, {sourceMap:debug, analysis:true});
    ({tokens, ast} = program);
    const {assembly, errors} = lower8888(program, isPC, target === residentTarget);
    const native = runZ80(assembly, {errors, utf8:true, execute:!debug, target, language:'8888'});
    const replay = debug && native.ok ? execute8888(source, true, program) : null;
    return {tokens, ast, ...native, ...replay};
  } catch (error) {
    return {ok:false, tokens, ast, output:'', error:error.message};
  }
}

if (typeof self !== 'undefined') {
  self.onmessage = async ({data}) => {
    try {
      if (data.language && data.language !== 'yanbarukuina') {
        self.postMessage(runLanguage(data.language, data.source, data.debug, data.target));
        return;
      }
      const response = await fetch(new URL('./yanbarukuina.wasm?v=pc8001-resident-1', import.meta.url));
      if (!response.ok) throw Error('WASMを読み込めませんでした。');
      self.postMessage(await runYanbaruKuina(data.source, await response.arrayBuffer(), {debug:data.debug,target:data.target}));
    } catch (error) {
      self.postMessage({ok:false, ast:null, tokens:[], output:'', error:error.message});
    }
  };
}
