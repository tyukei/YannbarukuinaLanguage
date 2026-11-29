export const pc8001 = {
  origin: 0xd800,
  end: 0xe000,
  basicStack: 0xd700,
  characterOutput: 0x0257,
};

export const residentTarget = 'pc8001-resident';
export const isPC8001 = target => target === 'pc8001' || target === residentTarget;

const resident = {origin: 0xd000, end: 0xd800, returnVector: 0xd803, loaderStack: 0xe7fe};
const residentWorkspace = {
  yanbarukuina: [['PC_VARS', 0xd640, 64], ['PC_EXPR', 0xd680, 128]],
  chukei: [['CELLS', 0xd600, 256]],
  8888: [['CELLS', 0xd500, 256], ['SAVED', 0xd600, 256],
    ['SAVESP', 0xd700, 2], ['DEPTH', 0xd702, 1], ['OUTMODE', 0xd703, 1]],
};
const basicWorkspace = {
  yanbarukuina: [['PC_VARS', 0xe000], ['PC_EXPR', 0xe100]],
  chukei: [['CELLS', 0xe000]],
  8888: [['CELLS', 0xe000], ['SAVED', 0xe100], ['SAVESP', 0xe200], ['DEPTH', 0xe202], ['OUTMODE', 0xe203]],
};
const hex = value => `0${value.toString(16).toUpperCase()}h`;

export function pcLayout(target, language) {
  if (target !== residentTarget) return {...pc8001, workspace: basicWorkspace[language]};
  const stackBottom = language === '8888' ? 0xd710 : 0xd700;
  const workspace = residentWorkspace[language];
  return {...resident, codeEnd: workspace[0][1], stackBottom, workspace, guardStack: language === '8888'};
}

export function checkResidentLayout(layout, imageEnd, expressionBytes) {
  let end = imageEnd;
  for (const [name, start, size] of [...layout.workspace,
    ['CPU stack', layout.stackBottom, layout.end - layout.stackBottom]]) {
    if (start < end || size <= 0 || start + size > layout.end) {
      throw Error(`PC-8001 常駐ローダ用メモリ領域が重複または超過しています (${name})。`);
    }
    end = start + size;
  }
  const expressionStack = layout.workspace.find(([name])=>name === 'PC_EXPR');
  if (expressionStack && (!Number.isInteger(expressionBytes) || expressionBytes > expressionStack[2])) {
    throw Error('PC-8001 常駐ローダ用の式スタックが 128 bytes を超えました。');
  }
}

// USR supplies the return address. Save the BASIC stack before switching to
// private RAM, and preserve the argument registers for the return to USR.
const basicEntry = `pc_enter:
        PUSH AF
        PUSH BC
        PUSH DE
        PUSH HL
        PUSH IX
        PUSH IY
        LD (pc_saved_sp), SP
        LD SP, 0E9F0h
        JP pc_program
pc_exit:
        LD SP, (pc_saved_sp)
        POP IY
        POP IX
        POP HL
        POP DE
        POP BC
        POP AF
        RET
pc_saved_sp:
        DW 0
`;

const residentEntry = `pc_enter:
        LD SP, PC_STACK_TOP
        LD HL, 0F300h
        LD (pc_row), HL
        XOR A
        LD (pc_column), A
        LD A, 19
        LD (pc_rows_left), A
        JP pc_program
pc_exit:
        XOR A
        JP ${hex(resident.returnVector)}
`;

// Adapter for the shared console routines: C=2 outputs E, C=9 outputs the
// dollar-terminated string at DE. pc_print receives a byte in A.
const consoleAdapter = `pc_console:
        PUSH AF
        PUSH DE
        LD A, C
        CP 2
        JR Z, pc_character
        CP 9
        JR NZ, pc_console_done
pc_string:
        LD A, (DE)
        CP 36
        JR Z, pc_console_done
        CALL pc_print
        INC DE
        JR pc_string
pc_character:
        LD A, E
        CALL pc_print
pc_console_done:
        POP DE
        POP AF
        RET
`;

const basicPrint = `pc_print:
        PUSH BC
        PUSH DE
        PUSH HL
        PUSH IX
        PUSH IY
        CALL 0257h
        POP IY
        POP IX
        POP HL
        POP DE
        POP BC
        RET
`;

// The original PC-8001 uses 120 bytes per text row, with 80 character bytes
// followed by 40 attribute bytes. Rows 0–18 are visible in both screen modes
// and leave Stage 1's progress row 19 alone.
const residentPrint = `pc_print:
        PUSH BC
        PUSH HL
        CP 10
        JR Z, pc_linefeed
        CP 13
        JR Z, pc_carriage_return
        CP 32
        JR C, pc_print_done
        LD B, A
        LD A, (pc_column)
        CP 80
        JR NZ, pc_column_ready
        PUSH BC
        CALL pc_advance_row
        POP BC
pc_column_ready:
        LD C, A
        LD HL, (pc_row)
        ADD A, L
        LD L, A
        JR NC, pc_write_character
        INC H
pc_write_character:
        LD (HL), B
        LD A, (0EA66h)
        AND 1
        LD A, C
        JR NZ, pc_advance_column
        INC A
pc_advance_column:
        INC A
        LD (pc_column), A
        JR pc_print_done
pc_linefeed:
        CALL pc_advance_row
        JR pc_print_done
pc_carriage_return:
        XOR A
        LD (pc_column), A
pc_print_done:
        POP HL
        POP BC
        RET
pc_advance_row:
        LD A, (pc_rows_left)
        DEC A
        JR Z, pc_wrap_rows
        LD HL, (pc_row)
        LD BC, 120
        ADD HL, BC
        JR pc_store_row
pc_wrap_rows:
        LD A, 19
        LD HL, 0F300h
pc_store_row:
        LD (pc_rows_left), A
        LD (pc_row), HL
        XOR A
        LD (pc_column), A
        RET
pc_row:
        DW 0
pc_rows_left:
        DB 0
pc_column:
        DB 0
`;

// 8888 can grow the native stack through recursive calls or nested operand
// evaluation. Check before each growing operation, leaving 64 bytes for
// fixed-depth runtime calls and the stack-error console and exit path.
const stackCheck = `pc_check_stack:
        EX AF, AF'
        EXX
        LD HL, 0
        ADD HL, SP
        LD DE, PC_STACK_FLOOR + 64
        OR A
        SBC HL, DE
        JP C, stack_error
        EXX
        EX AF, AF'
        RET
`;

export function linkPC8001(assembly, target, layout) {
  const isResident = target === residentTarget;
  const constants = [...layout.workspace];
  if (isResident) constants.push(['PC_STACK_TOP', layout.end], ['PC_STACK_FLOOR', layout.stackBottom]);
  const definitions = constants.map(([name, address])=>`${name} EQU ${hex(address)}\n`).join('');
  const entry = isResident ? residentEntry : basicEntry;
  const print = isResident ? residentPrint : basicPrint;
  const guard = layout.guardStack ? stackCheck : '';
  return definitions + assembly.replace(/\bPC_ORIGIN\b/, hex(layout.origin))
    .replace(/^\s+END\b/m, '\n'+entry+consoleAdapter+print+guard+'        END');
}

export function basicLoader(binary) {
  const hex = Array.from(binary, byte=>byte.toString(16).padStart(2,'0').toUpperCase()).join('');
  const chunks = hex.match(/.{1,56}/g);
  return [
    `10 CLEAR 256,${pc8001.origin-1}`,
    `20 P=${pc8001.origin}`,
    `30 FOR J=1 TO ${chunks.length}`,
    '40 READ H$',
    '50 FOR I=1 TO LEN(H$) STEP 2',
    '60 POKE P,VAL("&H"+MID$(H$,I,2)):P=P+1',
    '70 NEXT I',
    '80 NEXT J',
    '90 DEF USR=&HD800:A=USR(0):END',
    ...chunks.map((chunk,index)=>`${100+index*10} DATA "${chunk}"`),
    '',
  ].join('\r\n');
}
