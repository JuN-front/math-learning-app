/**
 * 数式の正規化・解析・同値判定（サーバー／クライアント共用・外部依存なし）
 *
 * 目的
 *  - 全角/半角、上付き文字(x²)、√、×÷、LaTeX など表記ゆれを吸収する
 *  - 「2x+1」と「1+2x」、「1/2」と「0.5」のように、書き方が違っても数学的に等しければ同値とみなす
 *
 * 方針
 *  - 生徒の入力を eval / 外部の数式エンジンに渡さない。自前の再帰下降パーサで AST にして、
 *    数値でだけ評価する（任意コードが実行される余地がない）。
 *  - 同値判定は「複数の標本点での数値評価が一致するか」で行う。
 *  - SECURITY: accepted_answers を扱うのはサーバー側のみ。この関数群をクライアントで使う場合は
 *    「プレビュー表示（toLatexPreview）」だけで、正誤判定（isAnswerCorrect）は呼ばない。
 */

// ─── 型 ──────────────────────────────────────────────────────────────────────
type FnName = 'sqrt' | 'abs' | 'sin' | 'cos' | 'tan' | 'exp' | 'log';

type Tok =
  | { t: 'num'; v: number; s: string }
  | { t: 'id'; s: string }
  | { t: 'const'; s: 'pi' | 'e' }
  | { t: 'fn'; s: FnName }
  | { t: 'op'; s: '+' | '-' | '*' | '/' | '^' | 'i*' } // 'i*' = 省略された掛け算
  | { t: 'lp' }
  | { t: 'rp' }
  | { t: 'eq' }
  | { t: 'comma' };

export type Node =
  | { k: 'num'; v: number; s: string }
  | { k: 'var'; n: string }
  | { k: 'const'; n: 'pi' | 'e' }
  | { k: 'neg'; a: Node }
  | { k: 'bin'; op: '+' | '-' | '*' | '/'; a: Node; b: Node; imp?: boolean }
  | { k: 'pow'; a: Node; b: Node }
  | { k: 'call'; f: FnName; a: Node };

export type Elem =
  | { kind: 'expr'; e: Node }
  | { kind: 'eq'; l: Node; r: Node };

const MAX_LEN = 200;
const MAX_TOKENS = 160;
const MAX_ELEMS = 12;

/** 管理者が accepted_answers に付けると、数式同値判定を使わず文字列一致のみで判定する印 */
export const TEXT_ONLY_PREFIX = 'text:';

// ─── テキスト正規化（改善案1） ───────────────────────────────────────────────
const SUP_MAP: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
  '⁺': '+', '⁻': '-',
};
const SUP_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g;

/** 上付き文字は NFKC で「2」に潰れてしまうので、先に ^(2) に直す */
function expandSuperscripts(s: string): string {
  return s.replace(SUP_RE, m => '^(' + [...m].map(c => SUP_MAP[c] ?? '').join('') + ')');
}

/** $...$ の囲み、\text{言葉} の囲みを外す（言葉の答えを LaTeX 風に書いた場合の対策）。\( \) は数式エディタの印なので残す */
function stripLatexWrappers(s: string): string {
  return s
    .replace(/\$/g, '')
    .replace(/\\(?:text|textrm|textbf|mathrm|mbox)\s*\{([^{}]*)\}/g, '$1');
}

/**
 * 文字列としての比較用の正規化。
 * 全角半角の統一(NFKC)・各種マイナスや掛け算記号の統一・空白除去・小文字化。
 */
export function normalizeText(s: string): string {
  return expandSuperscripts(stripLatexWrappers(s))
    .normalize('NFKC')
    .replace(/[−﹣‐‑–—]/g, '-')
    .replace(/[×⋅·∙]/g, '*')
    .replace(/÷/g, '/')
    .replace(/\s+/g, '')
    .toLowerCase();
}

// ─── LaTeX → 平文（改善案3のエディタ出力を解釈する） ─────────────────────────
function readGroup(s: string, i: number): [string, number] | null {
  if (s[i] !== '{') return null;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++;
    else if (s[j] === '}') {
      depth--;
      if (depth === 0) return [s.slice(i + 1, j), j + 1];
    }
  }
  return null;
}

const UNSUPPORTED = '§'; // トークナイザで必ず弾かれる文字

function skipSpaces(s: string, i: number): number {
  while (i < s.length && s[i] === ' ') i++;
  return i;
}

/**
 * LaTeX の引数を1つ読む。`{...}` のほか、波括弧なしの1文字（\frac12 の 1 と 2、x^2 の 2）や
 * 1つのコマンド（\frac\pi2 の \pi）も引数になる。
 */
function readArg(s: string, i: number): [string, number] | null {
  const j = skipSpaces(s, i);
  if (j >= s.length) return null;
  if (s[j] === '{') return readGroup(s, j);
  if (s[j] === '\\') {
    const m = /^\\[A-Za-z]+/.exec(s.slice(j));
    return m ? [m[0], j + m[0].length] : null;
  }
  if (s[j] === '}' || s[j] === '^' || s[j] === '_') return null;
  return [s[j], j + 1];
}

export function latexToText(src: string, depth = 0): string {
  if (depth > 20) return UNSUPPORTED;
  const s = src
    .replace(/\\[()]/g, '') // \( ... \) の囲み
    .replace(/\\left|\\right/g, '')
    .replace(/\\displaystyle/g, '')
    .replace(/\\[dt]frac/g, '\\frac')
    .replace(/\\[,;:! ]/g, ' ');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (s.startsWith('\\frac', i)) {
      const a = readArg(s, i + 5);
      if (!a) return UNSUPPORTED;
      const b = readArg(s, a[1]);
      if (!b) return UNSUPPORTED;
      out += `((${latexToText(a[0], depth + 1)})/(${latexToText(b[0], depth + 1)}))`;
      i = b[1];
    } else if (s.startsWith('\\sqrt', i)) {
      let j = skipSpaces(s, i + 5);
      let nth: string | null = null;
      if (s[j] === '[') {
        const close = s.indexOf(']', j);
        if (close < 0) return UNSUPPORTED;
        nth = s.slice(j + 1, close);
        j = close + 1;
      }
      const a = readArg(s, j);
      if (!a) return UNSUPPORTED;
      const inner = latexToText(a[0], depth + 1);
      out += nth === null
        ? `sqrt(${inner})`
        : `((${inner})^(1/(${latexToText(nth, depth + 1)})))`;
      i = a[1];
    } else if (c === '^') {
      const a = readArg(s, i + 1);
      if (!a) return UNSUPPORTED;
      out += `^(${latexToText(a[0], depth + 1)})`;
      i = a[1];
    } else if (c === '_') {
      // 添字：a_n, a_{n+1}。トークナイザが「1つの変数」として読む
      const a = readArg(s, i + 1);
      if (!a) return UNSUPPORTED;
      out += `_(${latexToText(a[0], depth + 1)})`;
      i = a[1];
    } else if (c === '{') {
      out += '('; i++;
    } else if (c === '}') {
      out += ')'; i++;
    } else if (c === '\\') {
      const m = /^\\([A-Za-z]+)/.exec(s.slice(i));
      if (!m) { out += UNSUPPORTED; i++; continue; }
      const cmd = m[1];
      i += m[0].length;
      if (cmd === 'cdot' || cmd === 'times') out += '*';
      else if (cmd === 'div') out += '/';
      else if (cmd === 'pi') out += 'pi';
      else if (['sin', 'cos', 'tan', 'exp', 'log'].includes(cmd)) out += cmd;
      else if (cmd === 'ln') out += 'log';
      else if (['text', 'textrm', 'textbf', 'mathrm', 'mbox', 'operatorname'].includes(cmd)) {
        const a = readArg(s, i);
        if (!a) return UNSUPPORTED;
        out += a[0];
        i = a[1];
      }
      else return UNSUPPORTED; // \placeholder（未入力の枠）や \alpha などは読み取らない
    } else {
      out += c; i++;
    }
  }
  return out;
}

/**
 * 数式エディタ(LaTeX)から通常のテキスト入力へ戻すときの表示用変換。
 * 変換できない（未対応のコマンドを含む）ときは null。
 */
export function latexToPlain(latex: string): string | null {
  const t = latexToText(latex);
  if (t.includes(UNSUPPORTED)) return null;
  let s = t;
  for (let i = 0; i < 3; i++) {
    // 関数名や ^ の直後以外の (2) → 2
    s = s.replace(/(^|[^A-Za-z^])\(([A-Za-z0-9.]+)\)/g, '$1$2');
    // x^(2)+1 → x^2+1。ただし x^(2)3 のように直後に項が続くときは括弧を残す（x^23 と区別するため）
    s = s.replace(/\^\(([A-Za-z0-9.]+)\)(?![A-Za-z0-9.(])/g, '^$1');
    // ((x+1)) → (x+1)  （中に括弧を含まない二重括弧は意味が変わらない）
    s = s.replace(/\(\(([^()]*)\)\)/g, '($1)');
  }
  return stripOuterParens(s);
}

/** 全体が1組の括弧で包まれているだけなら外す：((x+1)/2) → (x+1)/2 */
function stripOuterParens(s: string): string {
  let cur = s;
  while (cur.startsWith('(') && cur.endsWith(')')) {
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < cur.length; i++) {
      if (cur[i] === '(') depth++;
      else if (cur[i] === ')') {
        depth--;
        if (depth === 0 && i < cur.length - 1) { wrapsAll = false; break; }
      }
    }
    if (!wrapsAll) break;
    cur = cur.slice(1, -1);
  }
  return cur;
}

/** 数式エディタの値であることを示す囲み。値そのものが「LaTeX である」と分かるようにする */
export const LATEX_OPEN = '\\(';
export const LATEX_CLOSE = '\\)';

export function wrapLatex(latex: string): string {
  return latex.trim() === '' ? '' : `${LATEX_OPEN}${latex}${LATEX_CLOSE}`;
}

export function unwrapLatex(value: string): string {
  const v = value.trim();
  return v.startsWith(LATEX_OPEN) && v.endsWith(LATEX_CLOSE)
    ? v.slice(LATEX_OPEN.length, v.length - LATEX_CLOSE.length)
    : value;
}

// ─── 前処理（表記ゆれの吸収） ────────────────────────────────────────────────
function preprocess(raw: string): string {
  let s = raw.replace(/\$/g, '');
  if (s.includes('\\')) s = latexToText(s);
  s = expandSuperscripts(s).normalize('NFKC');
  return s
    .replace(/[−﹣‐‑–—]/g, '-')
    .replace(/[×⋅·∙]/g, '*')
    .replace(/÷/g, '/')
    .replace(/π/g, 'pi')
    .replace(/\*\*/g, '^')
    .replace(/[[{]/g, '(')
    .replace(/[\]}]/g, ')')
    .replace(/\|([^|]*)\|/g, 'abs($1)') // |x| （入れ子は未対応）
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/√\s*(\d+(?:\.\d+)?|[A-Za-z])/g, 'sqrt($1)')
    .toLowerCase();
}

// ─── トークナイザ（暗黙の掛け算の補完もここで行う） ─────────────────────────
const FN_NAMES: FnName[] = ['sqrt', 'abs', 'sin', 'cos', 'tan', 'exp', 'log'];

function splitLetters(run: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  while (i < run.length) {
    if (run.startsWith('ln', i)) { out.push({ t: 'fn', s: 'log' }); i += 2; continue; }
    const f = FN_NAMES.find(n => run.startsWith(n, i));
    if (f) { out.push({ t: 'fn', s: f }); i += f.length; continue; }
    if (run.startsWith('pi', i)) { out.push({ t: 'const', s: 'pi' }); i += 2; continue; }
    const ch = run[i];
    if (ch === 'e') out.push({ t: 'const', s: 'e' });
    else out.push({ t: 'id', s: ch });
    i++;
  }
  return out;
}

/**
 * 添字を読む。(…) で囲まれていればその中身（英数字と + - のみ）、
 * そうでなければ数字の連続か、英字1文字。戻り値は [変数名に付ける添字, 次の位置]
 */
function readSubscript(s: string, j: number): [string, number] | null {
  if (s[j] === '(') {
    const k = s.indexOf(')', j);
    if (k < 0) return null;
    const inner = s.slice(j + 1, k);
    if (!/^[a-z0-9+\-]{1,12}$/.test(inner)) return null;
    return [/^[a-z0-9]+$/.test(inner) ? inner : `(${inner})`, k + 1];
  }
  const num = /^\d+/.exec(s.slice(j));
  if (num) return [num[0], j + num[0].length];
  if (/[a-z]/.test(s[j] ?? '')) return [s[j], j + 1];
  return null;
}

function tokenize(s: string): Tok[] | null {
  const raw: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+(\.\d+)?|\.\d+)/.exec(s.slice(i));
    if (num) {
      raw.push({ t: 'num', v: parseFloat(num[0]), s: num[0] });
      i += num[0].length;
      continue;
    }
    const letters = /^[a-z]+/.exec(s.slice(i));
    if (letters) {
      const parts = splitLetters(letters[0]);
      if (!parts) return null;
      i += letters[0].length;
      if (s[i] === '_') {
        // 添字つきの変数（a_n, a_1, a_(n+1)）。直前の1文字だけが対象
        const last = parts[parts.length - 1];
        if (!last || last.t !== 'id') return null;
        const sub = readSubscript(s, i + 1);
        if (!sub) return null;
        parts[parts.length - 1] = { t: 'id', s: `${last.s}_${sub[0]}` };
        i = sub[1];
      }
      raw.push(...parts);
      continue;
    }
    if ('+-*/^'.includes(c)) raw.push({ t: 'op', s: c as '+' | '-' | '*' | '/' | '^' });
    else if (c === '(') raw.push({ t: 'lp' });
    else if (c === ')') raw.push({ t: 'rp' });
    else if (c === '=') raw.push({ t: 'eq' });
    else if (c === ',') raw.push({ t: 'comma' });
    else return null; // 未対応の文字（日本語・単位記号など）→ 数式ではないとみなす
    i++;
    if (raw.length > MAX_TOKENS) return null;
  }

  // 暗黙の掛け算を '*' として補い、「sin x」のような括弧なしの関数引数を括弧で包む
  const out: Tok[] = [];
  const operandEnd = (t: Tok | undefined) => !!t && (t.t === 'num' || t.t === 'id' || t.t === 'const' || t.t === 'rp');
  for (let k = 0; k < raw.length; k++) {
    const tok = raw[k];
    const prev = out[out.length - 1];
    if (prev && prev.t === 'fn') {
      if (tok.t === 'lp') { out.push(tok); continue; }
      if (tok.t === 'num' || tok.t === 'id' || tok.t === 'const') {
        out.push({ t: 'lp' }, tok, { t: 'rp' });
        continue;
      }
      return null;
    }
    const startsOperand =
      tok.t === 'id' || tok.t === 'const' || tok.t === 'fn' || tok.t === 'lp' ||
      (tok.t === 'num' && prev?.t === 'rp');
    if (operandEnd(prev) && startsOperand) out.push({ t: 'op', s: 'i*' });
    out.push(tok);
  }
  if (out.length > MAX_TOKENS) return null;
  return out;
}

// ─── パーサ（再帰下降） ──────────────────────────────────────────────────────
class Parser {
  private p = 0;
  constructor(private toks: Tok[]) {}

  parseAll(): Node | null {
    try {
      const n = this.expr(0);
      return this.p === this.toks.length ? n : null;
    } catch {
      return null;
    }
  }

  private peek(): Tok | undefined { return this.toks[this.p]; }

  private expr(depth: number): Node {
    if (depth > 40) throw new Error('too deep');
    let left = this.term(depth);
    for (;;) {
      const t = this.peek();
      if (t && t.t === 'op' && (t.s === '+' || t.s === '-')) {
        this.p++;
        const right = this.term(depth);
        left = { k: 'bin', op: t.s, a: left, b: right };
      } else return left;
    }
  }

  private term(depth: number): Node {
    let left = this.unary(depth);
    for (;;) {
      const t = this.peek();
      if (t && t.t === 'op' && (t.s === '*' || t.s === '/' || t.s === 'i*')) {
        this.p++;
        const right = this.unary(depth);
        left = t.s === '/'
          ? { k: 'bin', op: '/', a: left, b: right }
          : { k: 'bin', op: '*', a: left, b: right, imp: t.s === 'i*' };
      } else return left;
    }
  }

  private unary(depth: number): Node {
    const t = this.peek();
    if (t && t.t === 'op' && (t.s === '-' || t.s === '+')) {
      this.p++;
      const a = this.unary(depth + 1);
      return t.s === '-' ? { k: 'neg', a } : a;
    }
    return this.power(depth);
  }

  private power(depth: number): Node {
    const base = this.atom(depth);
    const t = this.peek();
    if (t && t.t === 'op' && t.s === '^') {
      this.p++;
      const exp = this.exponent(depth + 1); // 右結合
      return { k: 'pow', a: base, b: exp };
    }
    return base;
  }

  private exponent(depth: number): Node {
    if (depth > 40) throw new Error('too deep');
    const t = this.peek();
    if (t && t.t === 'op' && (t.s === '-' || t.s === '+')) {
      this.p++;
      const a = this.exponent(depth + 1);
      return t.s === '-' ? { k: 'neg', a } : a;
    }
    return this.power(depth);
  }

  private atom(depth: number): Node {
    const t = this.toks[this.p++];
    if (!t) throw new Error('unexpected end');
    switch (t.t) {
      case 'num': return { k: 'num', v: t.v, s: t.s };
      case 'id': return { k: 'var', n: t.s };
      case 'const': return { k: 'const', n: t.s };
      case 'fn': {
        const lp = this.toks[this.p++];
        if (!lp || lp.t !== 'lp') throw new Error('fn needs (');
        const a = this.expr(depth + 1);
        const rp = this.toks[this.p++];
        if (!rp || rp.t !== 'rp') throw new Error('missing )');
        return { k: 'call', f: t.s, a };
      }
      case 'lp': {
        const a = this.expr(depth + 1);
        const rp = this.toks[this.p++];
        if (!rp || rp.t !== 'rp') throw new Error('missing )');
        return a;
      }
      default: throw new Error('unexpected token');
    }
  }
}

function parseExpr(tokens: Tok[]): Node | null {
  if (tokens.length === 0) return null;
  return new Parser(tokens).parseAll();
}

function splitTop(tokens: Tok[], sep: 'comma' | 'eq'): Tok[][] {
  const parts: Tok[][] = [[]];
  let depth = 0;
  for (const t of tokens) {
    if (t.t === 'lp') depth++;
    else if (t.t === 'rp') depth--;
    if (depth === 0 && t.t === sep) parts.push([]);
    else parts[parts.length - 1].push(t);
  }
  return parts;
}

/** 入力文字列を「式 または 等式」の並び（カンマ区切り）に解析する。数式として読めなければ null */
export function parseAnswer(raw: string): Elem[] | null {
  if (!raw || raw.length > MAX_LEN) return null;
  const toks = tokenize(preprocess(raw));
  if (!toks || toks.length === 0) return null;
  const items = splitTop(toks, 'comma');
  if (items.length > MAX_ELEMS) return null;
  const elems: Elem[] = [];
  for (const item of items) {
    const sides = splitTop(item, 'eq');
    if (sides.length === 1) {
      const e = parseExpr(sides[0]);
      if (!e) return null;
      elems.push({ kind: 'expr', e });
    } else if (sides.length === 2) {
      const l = parseExpr(sides[0]);
      const r = parseExpr(sides[1]);
      if (!l || !r) return null;
      elems.push({ kind: 'eq', l, r });
    } else return null; // a=b=c は未対応
  }
  return elems;
}

// ─── 評価 ────────────────────────────────────────────────────────────────────
function evalNode(n: Node, scope: Record<string, number>): number {
  switch (n.k) {
    case 'num': return n.v;
    case 'var': return scope[n.n] ?? NaN;
    case 'const': return n.n === 'pi' ? Math.PI : Math.E;
    case 'neg': return -evalNode(n.a, scope);
    case 'pow': return Math.pow(evalNode(n.a, scope), evalNode(n.b, scope));
    case 'bin': {
      const a = evalNode(n.a, scope);
      const b = evalNode(n.b, scope);
      if (n.op === '+') return a + b;
      if (n.op === '-') return a - b;
      if (n.op === '*') return a * b;
      return b === 0 ? NaN : a / b;
    }
    case 'call': {
      const x = evalNode(n.a, scope);
      switch (n.f) {
        case 'sqrt': return Math.sqrt(x);
        case 'abs': return Math.abs(x);
        case 'sin': return Math.sin(x);
        case 'cos': return Math.cos(x);
        case 'tan': return Math.tan(x);
        case 'exp': return Math.exp(x);
        case 'log': return Math.log(x);
      }
    }
  }
}

function collectVars(n: Node, into: Set<string>): void {
  switch (n.k) {
    case 'var': into.add(n.n); break;
    case 'neg': case 'call': collectVars(n.a, into); break;
    case 'bin': case 'pow': collectVars(n.a, into); collectVars(n.b, into); break;
    default: break;
  }
}

const BASE = [0.7, 1.3, 2.1, 2.9, 3.7, 1.9, 4.3, 0.45, 2.6, 3.1, 1.1, 5.2];
const POINTS = 16;

function makeScope(vars: string[], p: number): Record<string, number> {
  const scope: Record<string, number> = {};
  vars.forEach((v, j) => {
    const base = BASE[(p * 5 + j * 7) % BASE.length];
    scope[v] = p % 3 === 2 ? -base : base;
  });
  return scope;
}

const close = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** 2つの「値を返す関数」が標本点で一致するか。proportional=true なら定数倍(≠0)の違いを許す（等式用） */
function sameOnSamples(
  f: Node, g: Node, vars: string[], proportional: boolean,
): boolean {
  const pts = vars.length === 0 ? 1 : POINTS;
  let valid = 0;
  let ratio: number | null = null;
  const need = vars.length === 0 ? 1 : 4;
  for (let p = 0; p < pts; p++) {
    const sc = makeScope(vars, p);
    const a = evalNode(f, sc);
    const b = evalNode(g, sc);
    const fa = Number.isFinite(a);
    const fb = Number.isFinite(b);
    if (!fa && !fb) continue;     // 両方定義外 → この点は無視
    if (fa !== fb) return false;  // 片方だけ定義外 → 別の式
    valid++;
    if (!proportional) {
      if (!close(a, b)) return false;
    } else {
      if (ratio === null && Math.abs(a) > 1e-9) {
        ratio = b / a;
        if (Math.abs(ratio) < 1e-12) return false;
      }
      if (ratio === null) { if (!close(b, 0)) return false; }
      else if (!close(b, ratio * a)) return false;
    }
  }
  return valid >= need;
}

function varsOf(...nodes: Node[]): string[] {
  const s = new Set<string>();
  nodes.forEach(n => collectVars(n, s));
  return [...s].sort();
}

const diff = (l: Node, r: Node): Node => ({ k: 'bin', op: '-', a: l, b: r });

/** 「y」や「f(x)」のような単純な左辺か（「y=2x+1」を「2x+1」と同じ扱いにするため） */
function isSimpleLhs(n: Node): boolean {
  return n.k === 'var';
}

function elemEquivalent(a: Elem, b: Elem): boolean {
  if (a.kind === 'expr' && b.kind === 'expr') {
    return sameOnSamples(a.e, b.e, varsOf(a.e, b.e), false);
  }
  if (a.kind === 'eq' && b.kind === 'eq') {
    const da = diff(a.l, a.r);
    const db = diff(b.l, b.r);
    return sameOnSamples(da, db, varsOf(da, db), true);
  }
  // 片方だけ等式：「y=2x+1」と「2x+1」「x=2」と「2」など
  const eq = (a.kind === 'eq' ? a : b) as Extract<Elem, { kind: 'eq' }>;
  const ex = (a.kind === 'expr' ? a : b) as Extract<Elem, { kind: 'expr' }>;
  if (isSimpleLhs(eq.l)) return sameOnSamples(eq.r, ex.e, varsOf(eq.r, ex.e), false);
  if (isSimpleLhs(eq.r)) return sameOnSamples(eq.l, ex.e, varsOf(eq.l, ex.e), false);
  return false;
}

/** 数式として同値か（どちらかが数式として読めなければ false） */
export function mathEquivalent(studentRaw: string, acceptedRaw: string): boolean {
  try {
    const a = parseAnswer(studentRaw);
    const b = parseAnswer(acceptedRaw);
    if (!a || !b || a.length !== b.length) return false;
    const used = new Array<boolean>(b.length).fill(false);
    for (const ea of a) {
      const idx = b.findIndex((eb, i) => !used[i] && elemEquivalent(ea, eb));
      if (idx < 0) return false;
      used[idx] = true;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 正誤判定（サーバー専用で使うこと）。
 *  1) 正規化後の文字列が一致すれば正解（「収束しない」などの言葉の答えもここで判定）
 *  2) 数式として同値なら正解
 *  accepted に `text:` を付けた答えは 1) のみで判定する（約分済みの分数だけを正解にしたい場合など）。
 */
export function isAnswerCorrect(student: string, accepted: string[]): boolean {
  const ns = normalizeText(student);
  for (const raw of accepted) {
    const textOnly = raw.startsWith(TEXT_ONLY_PREFIX);
    const a = textOnly ? raw.slice(TEXT_ONLY_PREFIX.length) : raw;
    if (normalizeText(a) === ns) return true;
    if (!textOnly && mathEquivalent(student, a)) return true;
  }
  return false;
}

// ─── プレビュー用 LaTeX 生成（改善案2） ─────────────────────────────────────
function prec(n: Node): number {
  switch (n.k) {
    case 'bin':
      if (n.op === '+' || n.op === '-') return 1;
      return n.op === '/' ? 3 : 2;
    case 'neg': return 2.5;
    case 'pow': return 4;
    default: return 5;
  }
}

function wrap(n: Node, minPrec: number): string {
  const s = toLatex(n);
  return prec(n) < minPrec ? `\\left(${s}\\right)` : s;
}

function toLatex(n: Node): string {
  switch (n.k) {
    case 'num': return n.s;
    case 'var': {
      const m = /^([a-z])_(.+)$/.exec(n.n);
      return m ? `${m[1]}_{${m[2].replace(/^\((.*)\)$/, '$1')}}` : n.n;
    }
    case 'const': return n.n === 'pi' ? '\\pi ' : 'e'; // 後ろの文字とくっつかないよう空白を付ける
    case 'neg': return `-${wrap(n.a, 2.5)}`;
    case 'pow': return `${wrap(n.a, 5)}^{${toLatex(n.b)}}`;
    case 'bin':
      if (n.op === '+') return `${wrap(n.a, 1)}+${wrap(n.b, 1)}`;
      if (n.op === '-') return `${wrap(n.a, 1)}-${wrap(n.b, 2)}`;
      if (n.op === '/') return `\\frac{${toLatex(n.a)}}{${toLatex(n.b)}}`;
      return n.imp
        ? `${wrap(n.a, 2)}${n.b.k === 'num' ? '\\cdot ' : ''}${wrap(n.b, 2)}`
        : `${wrap(n.a, 2)}\\cdot ${wrap(n.b, 2)}`;
    case 'call':
      if (n.f === 'sqrt') return `\\sqrt{${toLatex(n.a)}}`;
      if (n.f === 'abs') return `\\left|${toLatex(n.a)}\\right|`;
      if (n.f === 'log') return `\\ln\\left(${toLatex(n.a)}\\right)`;
      return `\\${n.f}\\left(${toLatex(n.a)}\\right)`;
  }
}

/** 入力中の式をどう解釈したかを LaTeX で返す。数式として読めなければ null */
export function toLatexPreview(raw: string): string | null {
  const elems = parseAnswer(raw);
  if (!elems) return null;
  return elems
    .map(e => (e.kind === 'expr' ? toLatex(e.e) : `${toLatex(e.l)}=${toLatex(e.r)}`))
    .join(',\\ ');
}