const cpmHeader = `        ORG 0100h
BDOS    EQU 0005h
CELLS   EQU 8000h
SAVED   EQU 8100h
SAVESP  EQU 8200h
DEPTH   EQU 8202h
OUTMODE EQU 8203h
        LD HL, (0006h)
        LD L, 0
        LD A, H
        CP 89h
        JP C, stack_error
        LD SP, HL
`;
const pcHeader = `        ORG PC_ORIGIN
BDOS    EQU pc_console
        JP pc_enter
pc_program:
`;
const clearCells = `
        LD HL, CELLS
        LD DE, CELLS + 1
        LD BC, 255
        LD (HL), 0
        LDIR
`;

// CP/M may clobber registers on a BDOS call. E is the character to write.
const putc = `putc:
        PUSH AF
        PUSH BC
        PUSH DE
        PUSH HL
        LD C, 2
        CALL BDOS
        POP HL
        POP DE
        POP BC
        POP AF
        RET
`;

function finish(lines, errors, exit, pc8001) {
  errors={...errors, stack_error:pc8001
    ? ['PC-8001のスタック領域がいっぱいです。','PC-8001 stack exhausted']
    : ['CP/Mの空きメモリが不足しています。','Insufficient CP/M memory']};
  for (const [label, [, message]] of Object.entries(errors)) {
    lines.push(`${label}:
        LD DE, ${label}_message
        LD C, 9
        CALL BDOS
        JP ${exit}
${label}_message:
        DB "${message}$"`);
  }
  lines.push('        END');
  return {assembly:lines.join('\n')+'\n', errors:Object.fromEntries(
    Object.entries(errors).map(([label, [message]])=>[label, message]))};
}

export function lowerChukei(code, pc8001 = false) {
  const exit = pc8001 ? 'pc_exit' : '0';
  const lines = [pc8001 ? pcHeader : cpmHeader, clearCells, '        LD HL, CELLS'];
  const targets = new Set(code.filter(ins=>ins.arg!==undefined).map(ins=>ins.arg));
  const ops = {
    INC:'INC (HL)', DEC:'DEC (HL)', RIGHT:'INC L', OUT:'CALL ascii_output',
    JZ:'LD A, (HL)\n        OR A\n        JP Z,',
    JNZ:'LD A, (HL)\n        OR A\n        JP NZ,',
  };
  for (const {pc, op, arg} of code) {
    if (targets.has(pc)) lines.push(`op_${pc}:`);
    lines.push('        '+ops[op]+(arg===undefined?'':` op_${arg}`));
  }
  lines.push(`op_${code.length}:
        JP ${exit}
ascii_output:
        LD A, (HL)
        CP 128
        JP NC, ascii_error
        LD E, A
        JP putc
`, putc);
  return finish(lines, {ascii_error:['ASCII出力範囲外（0〜127のみ対応）','ASCII output out of range (0-127)']}, exit, pc8001);
}

const output8888 = `char_output:
        LD A, (HL)
        CP 10
        JR Z, newline_char
        CP 32
        JP C, char_error
        CP 127
        JP NC, char_error
        LD D, 2
        JR emit_char
newline_char:
        LD D, 3
emit_char:
        LD E, A
        CALL text_separator
        JP putc

text_output:
        LD D, A
        CALL text_separator
text_loop:
        LD A, B
        OR C
        RET Z
        LD E, (HL)
        CALL putc
        INC HL
        DEC BC
        JR text_loop

; Output states: 0 initial, 1 number, 2 text, 3 a lone newline.
text_separator:
        LD A, (OUTMODE)
        CP 1
        LD A, D
        LD (OUTMODE), A
        RET NZ
        PUSH DE
        LD E, 10
        CALL putc
        POP DE
        RET

number_output:
        LD D, A
        LD A, (OUTMODE)
        CP 1
        JR Z, number_space
        CP 2
        JR NZ, number_start
        LD E, 10
        JR number_separator
number_space:
        LD E, 32
number_separator:
        CALL putc
number_start:
        LD A, 1
        LD (OUTMODE), A
        LD A, D
        LD B, 0
hundreds_loop:
        CP 100
        JR C, hundreds_done
        SUB 100
        INC B
        JR hundreds_loop
hundreds_done:
        LD C, B
        INC B
        DEC B
        JR Z, tens_start
        LD E, B
        PUSH AF
        CALL digit_output
        POP AF
tens_start:
        LD B, 0
tens_loop:
        CP 10
        JR C, tens_done
        SUB 10
        INC B
        JR tens_loop
tens_done:
        PUSH AF
        LD A, B
        OR C
        LD E, B
        CALL NZ, digit_output
        POP AF
        LD E, A
digit_output:
        LD A, E
        ADD A, 48
        LD E, A
        JP putc
`;

// Keep the cell pointer in HL in shared-memory programs. Return addresses and
// expression values use the CPU stack. Saved cell values have their own stack.
function memory8888(pc8001, resident) {
  const savedPage = 'SAVED / 256';
  const stackLimit = pc8001 ? '0E8h' : '89h';
  const checkStack = resident ? 'CALL pc_check_stack' : `PUSH HL
        LD HL, 0
        ADD HL, SP
        LD A, H
        POP HL
        CP ${stackLimit}
        JP C, stack_error`;
  return `save_cell:
        LD DE, (SAVESP)
        LD A, D
        CP ${savedPage}+1
        JP Z, save_error
        LD A, (HL)
        LD (DE), A
        INC DE
        LD (SAVESP), DE
        RET
pop_cell:
        LD DE, (SAVESP)
        LD A, D
        CP ${savedPage}
        JR NZ, pop_cell_ready
        LD A, E
        OR A
        JP Z, pop_error
pop_cell_ready:
        DEC DE
        LD (SAVESP), DE
        LD A, (DE)
        RET

enter_call:
        ; Allow space for expressions between calls and protect the cell area.
        ${checkStack}
        LD A, (DEPTH)
        CP 64
        JP Z, depth_error
        INC A
        LD (DEPTH), A
        RET
leave_call:
        PUSH AF
        LD A, (DEPTH)
        DEC A
        LD (DEPTH), A
        POP AF
        RET
`;
}

export function lower8888({code, literals, functions}, pc8001 = false, resident = false) {
  const exit = pc8001 ? 'pc_exit' : '0';
  const lines = [pc8001 ? pcHeader : cpmHeader, clearCells, `        XOR A
        LD (DEPTH), A
        LD (OUTMODE), A
        LD HL, SAVED
        LD (SAVESP), HL
        LD HL, CELLS`];
  const entries = new Map(functions?.map(fn=>[fn.pc, fn.arity]));
  const strings = literals.map(text=>new TextEncoder().encode(text));
  const checkPush = resident ? ['CALL pc_check_stack'] : [];
  let arity = 0;
  const ops = {
    1:()=>['INC (HL)'],
    2:()=>['DEC (HL)'],
    3:()=>['INC L'],
    4:()=>['DEC L'],
    5:()=>['LD A, (HL)', 'CALL number_output'],
    6:arg=>['LD A, (HL)', 'OR A', `JP Z, op_${arg}`],
    7:arg=>['LD A, (HL)', 'OR A', `JP NZ, op_${arg}`],
    8:()=>['LD (HL), 0'],
    9:arg=>[`LD (HL), ${arg}`],
    10:()=>['CALL save_cell'],
    11:()=>['CALL pop_cell', 'ADD A, (HL)', 'LD (HL), A'],
    12:()=>['CALL pop_cell', 'SUB (HL)', 'LD (HL), A'],
    13:()=>['CALL char_output'],
    14:arg=>[`JP op_${arg}`],
    15:()=>['CALL leave_call', 'RET'],
    16:arg=>['CALL enter_call', `CALL op_${arg}`],
    17:arg=>['PUSH HL', `LD HL, text_${arg}`, `LD BC, ${strings[arg].length}`,
      `LD A, ${literals[arg]==='\n'?3:2}`, 'CALL text_output', 'POP HL'],
    18:arg=>[...checkPush, `LD A, ${arg}`, 'PUSH AF'],
    19:arg=>[...checkPush, `LD A, (IX+${5+2*(arity-1-arg)})`, 'PUSH AF'],
    20:()=>['POP AF', 'LD B, A', 'POP AF', 'ADD A, B', 'PUSH AF'],
    21:()=>['POP AF', 'LD B, A', 'POP AF', 'SUB B', 'PUSH AF'],
    22:arg=>{
      const fn=functions[arg];
      return ['CALL enter_call', `CALL op_${fn.pc}`,
        ...(fn.arity?[`LD HL, ${fn.arity*2}`, 'ADD HL, SP', 'LD SP, HL']:[]), 'PUSH AF'];
    },
    23:()=>['POP AF', 'POP IX', 'CALL leave_call', 'RET'],
    24:()=>['POP AF', 'CALL number_output'],
  };

  for (let pc=0; pc<code.length; pc+=3) {
    lines.push(`op_${pc}:`);
    if (entries.has(pc)) {
      arity=entries.get(pc);
      // IX points to saved IX, then the return address, then packed AF pairs.
      lines.push('        PUSH IX', '        LD IX, 0', '        ADD IX, SP');
    }
    for (const ins of ops[code[pc]](code[pc+1]+(code[pc+2]<<8))) lines.push('        '+ins);
  }
  lines.push(`op_${code.length}:\n        JP ${exit}`, putc, output8888, memory8888(pc8001, resident));
  for (const [index, value] of strings.entries()) {
    lines.push(`text_${index}:`);
    for (let offset=0; offset<value.length; offset+=32) {
      lines.push('        DB '+value.slice(offset,offset+32).join(','));
    }
  }
  return finish(lines, {
    char_error:['char はASCIIの表示文字（32〜126）と改行（10）に対応しています。','Invalid ASCII character'],
    save_error:['push で保存できるのは256個までです。','Saved value stack overflow'],
    pop_error:['先に push で左の値を保存してください。','Saved value stack underflow'],
    depth_error:['関数呼び出しは64段までです。','Call depth exceeds 64'],
  }, exit, pc8001);
}
