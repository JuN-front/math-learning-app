'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { HelpCircle, Sigma, Keyboard, Eye, AlertTriangle } from 'lucide-react';
import { latexToPlain, normalizeText, toLatexPreview, unwrapLatex, wrapLatex } from '@/lib/mathExpr';

/**
 * 数式を答えとして入力するための欄。
 *  - 入力のヒント（開閉）
 *  - 入力中の式を KaTeX で表示するプレビュー（「システムがどう読み取ったか」の確認用）
 *  - 数式エディタ（MathLive）への切り替え。エディタの出力は LaTeX 文字列で、そのまま answer として送る
 *
 * 正誤判定はここでは一切しない（サーバー側のみ）。accepted_answers もここには渡さない。
 */

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** 貼り付けを検知したとき（コピペ検知ログ用）。引数は貼り付けた文字数 */
  onPasteDetected?: (length: number) => void;
  placeholder?: string;
  /** 複数行（textarea）にするか */
  multiline?: boolean;
  /** 数式エディタへの切り替えボタンを出すか */
  allowEditor?: boolean;
  /** プレビューを出すか（文章で答える欄では false） */
  preview?: boolean;
  /** 入力のヒントを出すか */
  hint?: boolean;
}

const baseField: React.CSSProperties = {
  width: '100%', padding: '8px 12px', border: '1px solid #d1d5db', borderRadius: 8,
  fontSize: 13, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box',
};

const smallBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#378ADD',
  background: '#eff6ff', border: '0.5px solid #bfdbfe', borderRadius: 6, padding: '3px 8px',
  cursor: 'pointer', fontFamily: 'inherit',
};

const HINTS: { label: string; text: string }[] = [
  { label: '累乗', text: 'x^2 または x²（例：x^2+3x+2）' },
  { label: '分数', text: '/ を使います。分子・分母が式のときは ( ) で囲みます（例：(x+1)/2）' },
  { label: '平方根', text: '√2 または sqrt(2)' },
  { label: '円周率', text: 'π または pi' },
  { label: '添字', text: 'a_n または a_{n}（例：a_n=3n-2）。a_(n+1) のように ( ) も使えます' },
  { label: '掛け算', text: '2x のように省略できます（× や * も可）' },
  { label: '答えが複数', text: 'カンマで区切ります（例：x=1, x=3）' },
  { label: '言葉の答え', text: '「収束しない」などは、そのまま文字で入力します' },
  { label: '全角・半角', text: 'どちらでも大丈夫です' },
];

// KaTeX（LaTeX）風の書き方。「書き方」と「表示」を並べて見せる
const TEX_HINTS: { label: string; code: string; tex: string }[] = [
  { label: '分数', code: '\\frac{1}{2}', tex: '\\frac{1}{2}' },
  { label: '累乗', code: 'x^{2}', tex: 'x^{2}' },
  { label: '添字', code: 'a_{n}', tex: 'a_{n}' },
  { label: '平方根', code: '\\sqrt{2}', tex: '\\sqrt{2}' },
  { label: '掛け算', code: '3 \\times 2^{n-1}', tex: '3 \\times 2^{n-1}' },
  { label: '掛け算（点）', code: '3 \\cdot 2', tex: '3 \\cdot 2' },
  { label: '円周率', code: '\\pi', tex: '\\pi' },
];

function renderTex(tex: string): string {
  return katex.renderToString(tex, { throwOnError: false, displayMode: false, output: 'html' });
}

/** 数式を入力しようとしているのに式として読めない行か（言葉の答えは除く） */
function looksLikeBrokenMath(line: string): boolean {
  const n = normalizeText(line);
  // 「a_n=」「2x+」のように、まだ入力の途中と思われる行は、読み取れない扱いにしない
  if (/[+\-*/^=,_]$/.test(n)) return false;
  return /[0-9+\-*/^=()]/.test(n) && !/[\u3040-\u30ff\u3400-\u9fff]/.test(n);
}

export default function MathAnswerInput({
  value, onChange, onPasteDetected, placeholder, multiline = false,
  allowEditor = false, preview = true, hint = true,
}: Props) {
  const [showHint, setShowHint] = useState(false);
  const [editor, setEditor] = useState(false);
  const [editorError, setEditorError] = useState(false);
  const [debounced, setDebounced] = useState(value);
  const hostRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  const onPasteRef = useRef(onPasteDetected);
  onChangeRef.current = onChange;
  onPasteRef.current = onPasteDetected;

  // プレビューは入力が落ち着いてから更新する
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), 250);
    return () => clearTimeout(t);
  }, [value]);

  const previewLines = useMemo(() => {
    if (!preview) return [];
    const lines = debounced.split('\n').filter(l => l.trim() !== '');
    return lines.map(l => {
      const tex = toLatexPreview(l);
      if (tex !== null) return { ok: true as const, html: renderTex(tex) };
      return { ok: false as const, broken: looksLikeBrokenMath(l) };
    });
  }, [debounced, preview]);

  // ── 数式エディタ（MathLive）：必要になったときだけ読み込む ──────────────────
  useEffect(() => {
    if (!editor) return;
    let disposed = false;
    let el: HTMLElement | null = null;

    (async () => {
      try {
        const { MathfieldElement } = await import('mathlive');
        if (disposed || !hostRef.current) return;
        // フォントは katex の CSS で読み込み済み。外部URLには取りに行かない
        MathfieldElement.fontsDirectory = null;
        MathfieldElement.soundsDirectory = null;

        const mf = new MathfieldElement();
        mf.smartMode = false;
        mf.style.cssText =
          'display:block;width:100%;box-sizing:border-box;font-size:18px;padding:6px 10px;' +
          'border:1px solid #378ADD;border-radius:8px;background:#fff;';

        // 切り替え時の初期値：テキスト入力中の式は、読み取れていれば LaTeX にして渡す
        const initial = value.includes('\\') ? unwrapLatex(value) : (toLatexPreview(value) ?? value);
        mf.setValue(initial);

        mf.addEventListener('input', () => {
          // 「LaTeX である」と分かるよう \( ... \) で包んで親に渡す（判定側が曖昧さなく読める）
          onChangeRef.current(wrapLatex(mf.getValue('latex')));
        });
        mf.addEventListener('paste', (e) => {
          const len = (e as ClipboardEvent).clipboardData?.getData('text')?.length ?? 0;
          onPasteRef.current?.(len);
        }, true);

        hostRef.current.appendChild(mf);
        el = mf;
        mf.focus();
      } catch {
        if (!disposed) { setEditorError(true); setEditor(false); }
      }
    })();

    return () => {
      disposed = true;
      el?.remove();
    };
    // value は初期化にだけ使う（入力のたびに作り直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  const switchToEditor = () => { setEditorError(false); setEditor(true); };

  const switchToKeyboard = () => {
    // エディタの LaTeX を、読める形のテキストに戻してから通常入力へ
    const plain = value.includes('\\') ? latexToPlain(value) : null;
    if (plain !== null) onChange(plain);
    setEditor(false);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    onPasteDetected?.(e.clipboardData?.getData('text')?.length ?? 0);
  };

  const Field = multiline ? 'textarea' : 'input';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {editor ? (
        <div ref={hostRef} />
      ) : (
        <Field
          style={multiline ? { ...baseField, resize: 'vertical', minHeight: 60 } : baseField}
          value={value}
          onChange={(e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => onChange(e.target.value)}
          placeholder={placeholder}
          onPaste={handlePaste}
          autoComplete="off"
          spellCheck={false}
        />
      )}

      {/* プレビュー：システムがどう読み取ったか。目立つ見た目にして、提出前の確認を促す */}
      {preview && previewLines.length > 0 && (() => {
        const okLines = previewLines.filter(l => l.ok);
        const brokenLines = previewLines.filter(l => !l.ok && l.broken);
        if (okLines.length === 0 && brokenLines.length === 0) return null;
        const hasBroken = brokenLines.length > 0;
        return (
          <div role="status" aria-live="polite" style={{
            background: hasBroken ? '#fef2f2' : '#eff6ff',
            border: `1.5px solid ${hasBroken ? '#f87171' : '#60a5fa'}`,
            borderRadius: 10, padding: '10px 14px',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: hasBroken ? '#b91c1c' : '#1d4ed8', marginBottom: 6 }}>
              {hasBroken ? <AlertTriangle size={14} /> : <Eye size={14} />}
              {hasBroken ? '式として読み取れない行があります' : 'あなたの答えは、こう読み取られます'}
            </div>
            {previewLines.map((l, i) =>
              l.ok ? (
                <div key={i} style={{ fontSize: 21, lineHeight: 1.6, color: '#0f172a', overflowX: 'auto' }} dangerouslySetInnerHTML={{ __html: l.html }} />
              ) : l.broken ? (
                <div key={i} style={{ fontSize: 13, color: '#b91c1c', lineHeight: 1.6 }}>
                  読み取れない行があります。括弧の閉じ忘れなどはありませんか？（言葉で答える場合は、このままで大丈夫です）
                </div>
              ) : null,
            )}
            {!hasBroken && (
              <div style={{ fontSize: 12, color: '#1e40af', marginTop: 6 }}>
                書こうとした式と同じ見た目か、確認してから送信してください。
              </div>
            )}
          </div>
        );
      })()}

      {editorError && (
        <div style={{ fontSize: 11, color: '#dc2626' }}>数式エディタを読み込めませんでした。キーボードで入力してください。</div>
      )}

      {/* ボタン類 */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {allowEditor && (editor ? (
          <button type="button" onClick={switchToKeyboard} style={smallBtn}>
            <Keyboard size={12} /> キーボードで入力に戻す
          </button>
        ) : (
          <button type="button" onClick={switchToEditor} style={smallBtn}>
            <Sigma size={12} /> 数式エディタで入力
          </button>
        ))}
        {hint && !editor && (
          <button type="button" onClick={() => setShowHint(p => !p)}
            style={{ ...smallBtn, color: '#6b7280', background: '#f9fafb', border: '0.5px solid #e5e7eb' }}>
            <HelpCircle size={12} /> 入力のしかた {showHint ? '▲' : '▼'}
          </button>
        )}
      </div>

      {hint && !editor && showHint && (
        <div style={{ background: '#fffbeb', border: '0.5px solid #fde68a', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#78350f', lineHeight: 1.7 }}>
          <ul style={{ margin: 0, paddingLeft: 16 }}>
            {HINTS.map(h => (
              <li key={h.label}><b>{h.label}</b>：{h.text}</li>
            ))}
          </ul>
          <div style={{ marginTop: 8, paddingTop: 8, borderTop: '0.5px dashed #fcd34d' }}>
            <div style={{ fontWeight: 700, marginBottom: 2 }}>（任意）KaTeX（LaTeX）の書き方でも入力できます</div>
            <div style={{ fontSize: 11, color: '#92400e', marginBottom: 6 }}>
              使い慣れている人向けです。普通の書き方と同じように判定されます。$ で囲んでも囲まなくても大丈夫です。
            </div>
            <table style={{ borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ color: '#92400e', textAlign: 'left' }}>
                  <th style={{ padding: '2px 10px 2px 0', fontWeight: 600 }}>内容</th>
                  <th style={{ padding: '2px 10px', fontWeight: 600 }}>入力する文字</th>
                  <th style={{ padding: '2px 0 2px 10px', fontWeight: 600 }}>表示</th>
                </tr>
              </thead>
              <tbody>
                {TEX_HINTS.map(h => (
                  <tr key={h.label}>
                    <td style={{ padding: '2px 10px 2px 0' }}>{h.label}</td>
                    <td style={{ padding: '2px 10px' }}><code style={{ background: '#fef3c7', padding: '1px 6px', borderRadius: 4 }}>{h.code}</code></td>
                    <td style={{ padding: '2px 0 2px 10px', fontSize: 15 }} dangerouslySetInnerHTML={{ __html: renderTex(h.tex) }} />
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ fontSize: 11, color: '#92400e', marginTop: 6 }}>
              例：<code style={{ background: '#fef3c7', padding: '1px 6px', borderRadius: 4 }}>a_{'{n}'} = 3 \times 2^{'{n-1}'}</code>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}