# YanbaruKuina Playground — hosted browser edition

Static, browser-local YanbaruKuina playground. No code execution endpoint, credentials, user database or code upload is required. The editor runs each program in a fresh Web Worker. A watchdog terminates runs exceeding 15 seconds.

YanbaruKuina, CHUKEI, and 8888 compile to Z80 for either CP/M or the original NEC PC-8001. Choose **出力先** before running, then open **生成コード** to save the target executable or the assembly. The browser previews the generated machine code with the selected target's console calls.

For CP/M, choose **CP/M .COM を保存**. CP/M loads the executable at `0100h`. CHUKEI and 8888 use RAM at `8000h` and require a CP/M transient program area extending to at least `8900h`. 8888 encodes string output as UTF-8, so the terminal needs UTF-8 support to display Japanese.

## 初代 NEC PC-8001 と Zig_80 常駐ローダ

Zig_80 の Stage 1 を導入した初代 PC-8001 では、出力先に **NEC PC-8001 (Zig_80 常駐ローダ)** を選びます。実行後、**生成コード → 常駐ローダ .bin を保存**で、ヘッダーなしの機械語を保存できます。通常の N-BASIC から起動する場合は、下記の **NEC PC-8001 (N-BASIC)** と `.BAS` を使います。

初回導入は Zig_80 の bootstrap 手順に従い、`CLEAR 300,&HCFFF` で RAM を予約して Stage 1 を起動します。常駐状態で、接続済みの対応シリアルブリッジのポートを指定して `.bin` を送ります。[Zig_80 の導入手順](https://github.com/moribit/Zig_80/blob/62200eeb7860777ab78e8fbdc72b711fad7094da/docs/pc8001-bootstrap.md)

```sh
zig80 deploy queena.bin --target pc8001 --loader stage1 --port /dev/ttyACM0 \
  --load-address 0xd000 --entry 0xd000 --enable-tx --voltage-confirmed --wait-return
```

ファイル名は言語に応じて `queena.bin`、`chukei.bin`、`8888.bin` になります。ホストは RAM 上の CRC を照合してから実行します。アプリは割り込み禁止のまま専用スタックに切り替え、終了時に `JP D803h` で復帰します。ホストの復帰通知後は続けて別の `.bin` を送れます。

対象は Zig_80 の Stage 1、シリアルプロトコル v1、メモリプロファイル v1 です。転送可能な範囲は `D000h–D7FFh` で、その中に全作業域を確保します。`D800h–DCFFh` の Stage 1、`DD00h–E8FFh` のブートストラップ・バッファ・スタックなどの予約域、`CFFFh` 以下の BASIC 領域はアプリの書き込み先に使いません。[Zig_80 のメモリマップとアプリ ABI](https://github.com/moribit/Zig_80/blob/62200eeb7860777ab78e8fbdc72b711fad7094da/docs/pc8001-memory-map.md)

| 言語 | コード・データの上限（両端含む） | 作業領域 | CPU スタック（下降） |
| --- | --- | --- | --- |
| YanbaruKuina | `D000h–D63Fh`（1600 B） | 変数 `D640h–D67Fh`、式のスタック `D680h–D6FFh` | `D700h–D7FFh` |
| CHUKEI | `D000h–D5FFh`（1536 B） | セル `D600h–D6FFh` | `D700h–D7FFh` |
| 8888 | `D000h–D4FFh`（1280 B） | セル `D500h–D5FFh`、保存スタック `D600h–D6FFh`、状態 `D700h–D703h` | `D710h–D7FFh` |

コードとデータが作業領域に達するビルドは拒否します。YanbaruKuina はコンパイル時に式スタックの最大使用量を検査します。YanbaruKuina と CHUKEI の CPU スタックには固定の深さのランタイム呼び出しだけが入り、8888 は関数呼び出しと式の評価でスタックが伸びる前に空きを検査します。

画面出力は `EA66h` の既存の幅設定に合わせて、VRAM `F300h` から19行の文字セルへ書きます。行末で折り返し、19行を使い切ると先頭行へ戻ります。画面属性と Stage 1 の転送進捗行を保持します。8888 の非 ASCII 出力は PC-8001 の文字セットで表示されます。

## 初代 NEC PC-8001 (N-BASIC)

1. 出力先に **NEC PC-8001 (N-BASIC)** を選んで実行し、**生成コード → N-BASIC .BAS を保存**を押します。
2. 初代 PC-8001 の N-BASIC を起動し、現在のプログラムを必要に応じて保存してから `WIDTH 80` と `NEW` を実行します。テキストの `.BAS` ファイルを開き、行番号ごと全行を入力します。エミュレーターでテキスト貼り付けが使える場合は、まとめて入力できます。
3. `RUN` を実行します。初期サンプルの出力は YanbaruKuina が `42` と次の行に `33`、CHUKEI が `HELLO, I AM CHUKEI!`、8888 が `5` です。終了すると N-BASIC の `Ok` に戻ります。繰り返し実行する場合は `RUN` で再ロードできます。

`.BAS` は機械語の16進データを持つ ASCII テキストです。ローダーは `CLEAR` で RAM を確保し、`POKE` で `D800h` から配置して `DEF USR` と `USR(0)` で起動します。機械語は最大2 KiB（`D800h–DFFFh`）で、作業領域と専用スタックは `E000h–E9EFh` です。出力は N-BASIC ROM の1文字出力 `0257h` を通り、終了時は元のスタックを復元して `RET` します。8888のUTF-8出力はバイト列のまま渡すため、PC-8001の文字セットで日本語はブラウザプレビューと同じ表示になりません。[NEC PC-8001B User's Manual, Appendix B–C](https://oldcrap.org/wp-content/uploads/2024/07/nec-pc8001b-users-manual.pdf)

3言語の初期サンプルは MAME 0.264 の初代 PC-8001（16 KiB、`v101` N-BASIC ROM）で確認しました。実機での確認は未実施です。ブラウザ側の回帰は `cd playground/runtime-source && node --test *.mjs` で確認できます。

MAMEで再現するには、PC-8001のROMを用意して同じディレクトリから次を実行します。各言語に合わせてファイルと期待値を変更してください。複数行の出力は `|` で区切ります。

```sh
PC8001_LOADER=/path/to/queena.bas PC8001_EXPECT='42|33' \
  mame pc8001 -bios v101 -ram 16K -nothrottle -skip_gameinfo \
  -autoboot_script pc8001-mame.lua -seconds_to_run 480
```

Source code entered by visitors is not persisted or sent to an execution server. Hosting access logs are outside this application's control.

GitHub Pages publishes the generated static files from the `gh-pages` branch root. Source and tests live on `feat/queena-chukei-playground` under `playground/`. Sites is retained during migration. The deployment contains no server or secrets. Relative asset URLs support both the repository URL and a custom domain.

## Illustrated guide and syntax tree
Two requested illustrations are served locally under `dist/images/`; tapping opens the original resolution. The responsive guide follows the editor, without changing the runtime privacy model. The AST panel renders structured compiler output as safe text and collapsible branches, not HTML, and marks earlier results stale when source changes.

The lexical analysis panel uses the compiler's real lexer tokens in source order, including EOF. Whitespace/comments are omitted by the lexer, and column values use UTF-8 byte positions. Token strings are rendered with textContent, not HTML; parse errors can still show their lexical stream.

## CHUKEI educational language
Separate selectable language with six case-sensitive commands with no required spaces: C increment, CH decrement, CHU move right, CHUK output, CHUKE begin loop, CHUKEI end loop. Every command starts with C and contains no other C, so the next C separates commands. Existing whitespace/newline-separated code remains valid. Whitespace does not join fragments inside a command; unknown chunks and unmatched loops remain errors. The compiler lowers its instruction stream to Z80. Its 256 uint8 cells and pointer wrap. The UI shows tokens, nested structure, generated assembly, and bounded source-level execution history when debugging.

CHUKEI uses ASCII output only. CHUK emits one character without an automatic newline; 0–127 only, with 10 for newline and 32 for space. Values above 127 report an error. UI examples include ABC, AZaz, multiple cells and newlines.

YanbaruKuina, CHUKEI, and 8888 share one editor and output panel. The language tabs update only the `lang` query parameter and keep drafts in the same tab. Source files download as `.🐧`, `.🔴`, and `.👏`, respectively; the old extensions still open. The shared debugger replays up to 4,096 steps: cell values and source instructions for CHUKEI and 8888, and actual Z80 instructions, register and memory states for YanbaruKuina.

## Compact CHUKEI source
The default HELLO greeting and all CHUKEI examples now contain no whitespace. Whitespace-separated source still works, but all output uses ASCII characters rather than decimal cell values. See `runtime-source/chukei-README.md` for the scanner, build and regression checks.

## Visual syntax tree
The AST panel presents the actual returned AST as connected, keyboard-expandable cards. Roles (condition/body/left/right) and source locations are used only when provided by the compiler. CHUKEI loops remain one real loop node with their real body children; no synthetic condition nodes or execution counts are invented. Consecutive identical CHUKEI leaf commands can be grouped for display, with an explicit count and a switch to show individual nodes. This does not alter the AST, VM or execution.

Cards are limited to 400 and depth 24 with an explicit truncation notice; counts inspect at most 20,000 nodes. Native details and nested lists provide keyboard and screen-reader semantics. The scroll region contains wide/deep trees on mobile. Parse failures clear the previous tree; runtime failures retain a successfully parsed tree. Edited source is marked stale.

Run `node runtime-source/ast-view-test.mjs` for presentation and DOM-adapter unit tests, and the existing runtime AST/CHUKEI tests for compiler semantics. The DOM adapter is not browser/layout verification.


## 8888：引数と戻り値
```
マジ足す神x,y神{88৪神x,y神}
৪৪৪神めっちゃ足す神2,3神神
```
関数の本体は1つの式です。本体は `{…}` で囲み、引数や式の `(…)` は `神…神` で書けます。神を使う形式は関数定義から始め、名前に神は使いません。旧来の丸括弧形式（本体を波括弧または三連の神で囲む形式）も、従来どおり使えます。引数を読み、値を返し、共有メモリを変えません。式の結果は別の呼び出しにも渡せます。出力は関数の外に書きます。数値は0〜255で加減算は一周します。旧形式（共有メモリ操作）と新形式は、別々のプログラムとして実行できます。

### 旧形式（互換）
数字の `8` を1〜8個並べて1命令を書き、命令は空白か改行で区切ります。ベンガル数字の `৪` とオリヤー数字の `୪` も `8` と同じ1文字として数え、同じ命令内で混ぜられます。ASCIIの `4` は単独では命令になりません（`set 4` は値の指定として有効）。`👏 メモ 👏` はコメントです。行をまたげますが入れ子にはできません。コメントは命令の区切りとして扱い、閉じ忘れはエラーになります。`8` が現在のセルを1増やし、`88888` が値を出力します。例：`8 8 8 8 8 88888` → `5`。初期形式も互換用として実行できます。

- [ブラウザで動かす](https://yanbarukuina.chukei.online/?lang=8888)
- `dist/8888/engine.mjs` が3バイトの中間命令列を作ります。`runtime-source/z80-targets.js` がこの命令列をZ80アセンブリに変換します。デバッグ実行では中間命令を1つずつ追えます。
- `playground/` 直下で `node --test runtime-source/8888.test.mjs`。ローカル表示は `python3 -m http.server 8000 --bind 127.0.0.1 --directory dist` のあと `http://127.0.0.1:8000/?lang=8888`。
- 8888は同じPlayground内で切り替えます。旧 `/8888/` URLは引き続き使えます。外部ライブラリ・実行サーバーは不要です。

- `set 2 push set 3 add 88888` は `5` を表示します。 `sub` は左の保存値から現在値を引きます。結果は8ビットで循環します。
- `set 65 char` は `A` を出力します。文字出力は表示可能な ASCII と改行に対応します。
- `マジ 名前 ... 神` で宣言、`めっちゃ 名前` で実行します。`fn`、`end`、`call` は互換の別名です。宣言はトップレベルに限り、前方参照と別の関数の呼び出しが可能です。セルと保存値は共有し、引数や戻り値はありません。

公開エディターの全サンプルは、日本語キーワードで関数を宣言して呼び出す形で掲載しています。

## 試作 v0.3: つなげて書く
`マジ"名前"` か `めっちゃ"名前"` から始めると、命令を3文字ずつ読む新形式になります。8、৪、୪ は区別されます。全サンプルに空白は不要です。`神` は関数の終端です。空白・改行は命令の間に任意で挿入でき、文字列内部では値の一部です。

例：`マジ"五"8୪৪"2""3"8৪୪神めっちゃ"五"` は 5 を表示します。`8৪୪"こんにちは"` は文字列を表示。命令表はエンジンの定義から生成します。旧形式は従来どおり実行できます。

## 試作 v0.4: 関数は波括弧、値は神
`マジ名前{…}` で宣言し、`めっちゃ{名前}` で呼びます。`神` で値を区切り、複数の値の間では境界を共有します。例：`マジ五{8୪৪神2神3神8৪୪}めっちゃ{五}` → 5。`8৪୪神こんにちは神` は文字列を表示。数を受け取る命令では `神8神` の中の8は数であり、3文字の命令とは区別されます。表示する文字に神を含めるには `\神`、バックスラッシュは `\\` と書きます。旧形式とv0.3は互換のままです。

## 試作 v0.5: 先頭の文字で命令を分類
`8` は計算、`৪` は値、`୪` は移動・ループ。計算は `88৪`（足す）と `88୪`（引く）、`8৪8`（+1）と `8୪8`（−1）。移動は `୪৪৪` と `୪৪୪`、ループは `୪୪৪` と `୪୪୪`。命令表とサンプルはこの並びを使います。v0.3 / v0.4 の旧命令も同じ意味で受け付けます。

「デバッグ実行」で、VMの先頭4,096ステップまでセルの値を進めたり戻したりして確認できます。全256セルを16個ずつ表示し、現在のセルと更新された値を強調します。

デバッグでは、実行した命令のソース位置を行・列と ▶ で示します。一つのソース命令を複数のVM命令に変換した場合は、複数ステップで同じ箇所を指します。
