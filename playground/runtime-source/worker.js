import {runYanbaruKuina, runZ80} from './runtime.js';
import {runChukei} from './chukei-runtime.js';
import {compile as compile8888} from '../dist/8888/engine.mjs';
import {execute8888} from '../dist/8888/worker.mjs';
import {lower8888, lowerChukei} from './z80-targets.js';

export function runLanguage(language, source, debug = false) {
  if (language === 'chukei') {
    const result = runChukei(source, {debug, compileOnly:!debug});
    if (!result.ast) return result;
    const {assembly, errors} = lowerChukei(result.bytecode);
    const native = runZ80(assembly, {errors, utf8:true, execute:!debug});
    return debug && native.ok ? {...native, ...result, assembly} : {...result, ...native, assembly};
  }

  let tokens = [], ast = null;
  try {
    const program = compile8888(source, {sourceMap:debug, analysis:true});
    ({tokens, ast} = program);
    const {assembly, errors} = lower8888(program);
    const native = runZ80(assembly, {errors, utf8:true, execute:!debug});
    const replay = debug && native.ok ? execute8888(source, true, program) : null;
    return {tokens, ast, ...native, assembly, ...replay};
  } catch (error) {
    return {ok:false, tokens, ast, output:'', error:error.message};
  }
}

if (typeof self !== 'undefined') {
  self.onmessage = async ({data}) => {
    try {
      if (data.language && data.language !== 'yanbarukuina') {
        self.postMessage(runLanguage(data.language, data.source, data.debug));
        return;
      }
      const response = await fetch(new URL('./yanbarukuina.wasm', import.meta.url));
      if (!response.ok) throw Error('WASMを読み込めませんでした。');
      self.postMessage(await runYanbaruKuina(data.source, await response.arrayBuffer(), {debug:data.debug}));
    } catch (error) {
      self.postMessage({ok:false, ast:null, tokens:[], output:'', error:error.message});
    }
  };
}
