export const pc8001 = {
  origin: 0xd800,
  end: 0xe000,
  basicStack: 0xd700,
  characterOutput: 0x0257,
};

// USR supplies the return address. Save the BASIC stack before switching to
// private RAM, and preserve the argument registers for the return to USR.
const runtime = `pc_enter:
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

; Adapter for the shared console routines: C=2 outputs E, C=9 outputs the
; dollar-terminated string at DE. N-BASIC's console expects a byte in A.
pc_console:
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
pc_print:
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

export function linkPC8001(assembly) {
  return assembly.replace(/^\s+END\b/m, '\n'+runtime+'        END');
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
