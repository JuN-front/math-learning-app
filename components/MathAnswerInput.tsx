'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { HelpCircle, Sigma, Keyboard } from 'lucide-react';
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
  { label: '掛け算', text: '2x のように省略できます（× や * も可）' },
  { label: '答えが複数', text: 'カンマで区切ります（例：x=1, x=3）' },
  { label: '言葉の答え', text: '「収束しない」などは、そのまま文字で入力します' },
  { label: '全角・半角', text: 'どちらでも大丈夫です' },
];

function renderTex(tex: string): string {
  return katex.renderToString(tex, { throwOnError: false, displayMode: false, output: 'html' });
}

/** 数式を入力しようとしているのに式として読めない行か（言葉の答えは除く） */
function looksLikeBrokenMath(line: string): boolean {
  const n = normalizeText(line);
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

      {/* プレビュー */}
      {preview && previewLines.length > 0 && (
        <div style={{ background: '#f9fafb', border: '0.5px solid #e5e7eb', borderRadius: 8, padding: '6px 10px', fontSize: 15 }}>
          <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 2 }}>入力の読み取り結果（確認用）</div>
          {previewLines.map((l, i) =>
            l.ok ? (
              <div key={i} dangerouslySetInnerHTML={{ __html: l.html }} />
            ) : l.broken ? (
              <div key={i} style={{ fontSize: 11, color: '#9ca3af' }}>
                式として読み取れません（括弧の閉じ忘れなどはありませんか？ 言葉の答えならこのままで大丈夫です）
              </div>
            ) : null,
          )}
        </div>
      )}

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
        <ul style={{ margin: 0, padding: '8px 12px 8px 26px', background: '#fffbeb', border: '0.5px solid #fde68a', borderRadius: 8, fontSize: 12, color: '#78350f', lineHeight: 1.7 }}>
          {HINTS.map(h => (
            <li key={h.label}><b>{h.label}</b>：{h.text}</li>
          ))}
        </ul>
      )}
    </div>
  );
}