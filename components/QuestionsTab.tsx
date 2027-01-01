'use client';
import { useEffect, useState, useCallback } from 'react';
import dynamic from 'next/dynamic';

const KaTeXRenderer = dynamic(() => import('@/components/KaTeXRenderer'), { ssr: false });

// ─── Types ───────────────────────────────────────────────────────────────────
interface Content { id: string; title: string; unit_id?: string; }

interface Question {
  id: string;
  content_id: string;
  order: number;
  phase: string;
  body: string;
  answer_mode: string;
  allow_comment?: boolean;
  accepted_answers: string[];
  allow_attachment: boolean;
  show_feedback: boolean;
  published: boolean;
  level: string | null;
  set_key: string | null;
  groups: string[];
  has_sub_questions?: boolean;
  has_explanation?: boolean;
  exp_understanding?: string | null;
  exp_extraction?: string | null;
  exp_equation?: string | null;
  exp_answer?: string | null;
  exp_check?: string | null;
  sub_questions?: {
    id: string; order: number; body: string; accepted_answers: string[];
    has_explanation: boolean;
    exp_understanding: string | null; exp_extraction: string | null; exp_equation: string | null;
    exp_answer: string | null; exp_check: string | null;
  }[];
}

interface QuestionsTabProps {
  contents: Content[];
}

// ─── Styles ──────────────────────────────────────────────────────────────────
const inputStyle: React.CSSProperties = { width: '100%', padding: '8px 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 13, outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' };
const labelStyle: React.CSSProperties = { display: 'block', fontSize: 12, fontWeight: 500, color: '#374151', marginBottom: 4 };
const btnPrimary: React.CSSProperties = { background: '#0f1c2e', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 500, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'inherit' };
const btnSecondary: React.CSSProperties = { background: '#f3f4f6', color: '#374151', border: '1px solid #e5e7eb', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 500, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'inherit' };

const GROUP_COLORS: Record<string, string> = { A: '#dbeafe', B: '#dcfce7', C: '#fef3c7' };
const GROUP_TEXT: Record<string, string> = { A: '#1d4ed8', B: '#16a34a', C: '#92400e' };

// Latin square: for set index i (0-based), group X gets level L[(offset[X]+i)%3]
// A=0, B=1, C=2  offset: A→0, B→1, C→2
const LEVELS = ['基礎', '標準', '発展'];
function latinLevel(group: 'A' | 'B' | 'C', setIndex: number): string {
  const offset = { A: 0, B: 1, C: 2 }[group];
  return LEVELS[(offset + setIndex) % 3];
}

// ─── Modal ───────────────────────────────────────────────────────────────────
function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.4)' }}>
      <div style={{ background: '#fff', borderRadius: 14, boxShadow: '0 8px 40px rgba(0,0,0,0.18)', width: '100%', maxWidth: wide ? 760 : 540, margin: '0 16px', maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px', borderBottom: '0.5px solid #e5e7eb', position: 'sticky', top: 0, background: '#fff', zIndex: 1 }}>
          <h3 style={{ fontWeight: 700, color: '#111827', fontSize: 15 }}>{title}</h3>
          <button onClick={onClose} style={{ color: '#9ca3af', background: 'none', border: 'none', cursor: 'pointer', fontSize: 20, lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ padding: 24 }}>{children}</div>
      </div>
    </div>
  );
}

// ─── SubQuestion editor ───────────────────────────────────────────────────────
interface SubQDraft {
  id?: string; // 既存の小問（編集時）
  body: string;
  acceptedAnswers: string;
  hasExplanation: boolean;
  expUnderstanding: string;
  expExtraction: string;
  expEquation: string;
  expAnswer: string;
  expCheck: string;
}
const emptySubQ = (): SubQDraft => ({ body: '', acceptedAnswers: '', hasExplanation: false, expUnderstanding: '', expExtraction: '', expEquation: '', expAnswer: '', expCheck: '' });

function SubQuestionEditor({ subs, onChange }: { subs: SubQDraft[]; onChange: (subs: SubQDraft[]) => void }) {
  const add = () => onChange([...subs, emptySubQ()]);
  const remove = (i: number) => onChange(subs.filter((_, idx) => idx !== i));
  const update = (i: number, field: keyof SubQDraft, val: string | boolean) =>
    onChange(subs.map((s, idx) => idx === i ? { ...s, [field]: val } : s));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {subs.map((s, i) => (
        <div key={i} style={{ border: '1px solid #e5e7eb', borderRadius: 10, padding: 14, background: '#f9fafb' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#374151' }}>({i + 1})</span>
            <button onClick={() => remove(i)} style={{ fontSize: 11, color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>削除</button>
          </div>
          <div style={{ marginBottom: 8 }}>
            <label style={labelStyle}>小問文（KaTeX使用可）</label>
            <textarea value={s.body} onChange={e => update(i, 'body', e.target.value)} rows={3} style={{ ...inputStyle, resize: 'vertical' }} placeholder="例: (1) $x$ の値を求めよ。" />
            {s.body && (
              <div style={{ marginTop: 6, padding: '6px 10px', background: '#fff', borderRadius: 6, fontSize: 13, border: '0.5px solid #e5e7eb' }}>
                <KaTeXRenderer content={s.body} />
              </div>
            )}
          </div>
          <div style={{ marginBottom: 8 }}>
            <label style={labelStyle}>正解（1行1パターン）</label>
            <textarea value={s.acceptedAnswers} onChange={e => update(i, 'acceptedAnswers', e.target.value)} rows={2} style={{ ...inputStyle, resize: 'vertical' }} placeholder={'x=1\n1'} />
          </div>
          {/* 解説 */}
          <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: '#374151', fontWeight: 500 }}>
            <input type="checkbox" checked={s.hasExplanation} onChange={e => update(i, 'hasExplanation', e.target.checked)} />
            解説を設定する
          </label>
          {s.hasExplanation && (
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8, padding: '12px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginBottom: 2 }}>解説（記入例）</div>
              {[
                { field: 'expUnderstanding' as const, label: '① 問題の理解（任意）', placeholder: '例：xの値を求める' },
                { field: 'expExtraction' as const, label: '② 情報の整理（任意）', placeholder: '例：a=2, b=3' },
                { field: 'expEquation' as const, label: '③ 立式（任意）', placeholder: '例：2x + 3 = 7' },
                { field: 'expAnswer' as const, label: '④ 答え（必須）', placeholder: '例：x = 2' },
                { field: 'expCheck' as const, label: '⑤ 検算（任意）', placeholder: '例：2×2+3=7 ✓' },
              ].map(({ field, label, placeholder }) => (
                <div key={field}>
                  <label style={{ ...labelStyle, fontSize: 11 }}>{label}</label>
                  <textarea value={s[field] as string} onChange={e => update(i, field, e.target.value)} rows={2} style={{ ...inputStyle, resize: 'vertical', fontSize: 12 }} placeholder={placeholder} />
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      <button onClick={add} style={{ ...btnSecondary, fontSize: 12, padding: '6px 12px', alignSelf: 'flex-start' }}>
        ＋ 小問を追加
      </button>
    </div>
  );
}

// ─── Edit Question Form ───────────────────────────────────────────────────────
function EditQuestionForm({ q, onSaved, onClose }: { q: Question; onSaved: () => void; onClose: () => void }) {
  const isPractice = q.phase === 'practice';
  const hasSub = !!q.has_sub_questions;
  const [body, setBody] = useState(q.body);
  const [answerMode, setAnswerMode] = useState<'direct_answer' | 'direct_text'>(q.answer_mode === 'direct_text' ? 'direct_text' : 'direct_answer');
  const [allowComment, setAllowComment] = useState(!!q.allow_comment);
  const [acceptedAnswers, setAcceptedAnswers] = useState((q.accepted_answers ?? []).join('\n'));
  const [allowAttachment, setAllowAttachment] = useState(q.allow_attachment);
  const [showFeedback, setShowFeedback] = useState(q.show_feedback);
  const [hasExplanation, setHasExplanation] = useState(!!q.has_explanation);
  const [exp, setExp] = useState({
    understanding: q.exp_understanding ?? '', extraction: q.exp_extraction ?? '', equation: q.exp_equation ?? '',
    answer: q.exp_answer ?? '', check: q.exp_check ?? '',
  });
  const [subs, setSubs] = useState<SubQDraft[]>((q.sub_questions ?? []).map(s => ({
    id: s.id, body: s.body, acceptedAnswers: (s.accepted_answers ?? []).join('\n'), hasExplanation: s.has_explanation,
    expUnderstanding: s.exp_understanding ?? '', expExtraction: s.exp_extraction ?? '', expEquation: s.exp_equation ?? '',
    expAnswer: s.exp_answer ?? '', expCheck: s.exp_check ?? '',
  })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const lines = (v: string) => v.split('\n').map(x => x.trim()).filter(Boolean);

  async function handleSave() {
    if (!body.trim()) { setError('問題文を入力してください'); return; }
    if (hasSub) {
      if (subs.length < 2) { setError('小問は2問以上必要です'); return; }
      for (let i = 0; i < subs.length; i++) {
        if (!subs[i].body.trim()) { setError(`小問(${i + 1})の問題文を入力してください`); return; }
      }
    } else if (isPractice && answerMode === 'direct_answer' && lines(acceptedAnswers).length === 0) {
      setError('正解を入力してください'); return;
    }
    setSaving(true);
    setError('');
    const payload: Record<string, unknown> = {
      body: body.trim(),
      allow_attachment: allowAttachment,
      show_feedback: showFeedback,
    };
    if (isPractice) { payload.answer_mode = answerMode; payload.allow_comment = allowComment; }
    if (hasSub) {
      payload.sub_questions = subs.map(s => ({
        id: s.id,
        body: s.body.trim(),
        accepted_answers: lines(s.acceptedAnswers),
        has_explanation: s.hasExplanation,
        exp_understanding: s.expUnderstanding, exp_extraction: s.expExtraction, exp_equation: s.expEquation,
        exp_answer: s.expAnswer, exp_check: s.expCheck,
      }));
    } else {
      payload.accepted_answers = lines(acceptedAnswers);
      payload.has_explanation = hasExplanation;
      payload.exp_understanding = exp.understanding; payload.exp_extraction = exp.extraction; payload.exp_equation = exp.equation;
      payload.exp_answer = exp.answer; payload.exp_check = exp.check;
    }
    const res = await fetch(`/api/admin/questions/${q.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    setSaving(false);
    if (!res.ok) { const d = await res.json().catch(() => ({})); setError(d.error || 'エラーが発生しました'); return; }
    onSaved();
    onClose();
  }

  const expRows = [
    { key: 'understanding' as const, label: '① 問題の理解（任意）' },
    { key: 'extraction' as const, label: '② 情報の整理（任意）' },
    { key: 'equation' as const, label: '③ 立式（任意）' },
    { key: 'answer' as const, label: '④ 答え（必須）' },
    { key: 'check' as const, label: '⑤ 検算（任意）' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {q.published && (
        <div style={{ fontSize: 12, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '8px 12px', lineHeight: 1.6 }}>
          この問題は公開中です。問題文や正解を変えると、これ以降の回答の判定が変わります（すでにある回答の正誤は、そのままです）。
        </div>
      )}
      <div style={{ fontSize: 12, color: '#6b7280' }}>
        {q.phase === 'practice' ? '練習問題' : q.phase === 'pre' ? '事前テスト' : '事後テスト'}
        {q.groups?.[0] && ` ／ グループ${q.groups[0]}`}{q.level && ` ／ ${q.level}`}
        {hasSub && ' ／ 小問あり'}
      </div>
      <div>
        <label style={labelStyle}>問題文（KaTeX使用可）</label>
        <textarea value={body} onChange={e => setBody(e.target.value)} rows={5} style={{ ...inputStyle, resize: 'vertical' }} />
        {body && (
          <div style={{ marginTop: 8, padding: '8px 12px', background: '#f9fafb', borderRadius: 6, fontSize: 13 }}>
            <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 4 }}>プレビュー</div>
            <KaTeXRenderer content={body} />
          </div>
        )}
      </div>

      {hasSub ? (
        <div>
          <label style={{ ...labelStyle, marginBottom: 8 }}>小問の設定</label>
          <SubQuestionEditor subs={subs} onChange={setSubs} />
          <div style={{ fontSize: 11, color: '#6b7280', marginTop: 6 }}>回答がある小問は削除できません。</div>
        </div>
      ) : (
        <>
          <div>
            <label style={labelStyle}>
              {isPractice && answerMode === 'direct_text' ? '正解（任意：空欄なら回答の記録のみ）' : '正解（1行1パターン）'}
            </label>
            <textarea value={acceptedAnswers} onChange={e => setAcceptedAnswers(e.target.value)} rows={3} style={{ ...inputStyle, resize: 'vertical' }} />
          </div>
          <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 500, color: '#374151' }}>
            <input type="checkbox" checked={hasExplanation} onChange={e => setHasExplanation(e.target.checked)} />
            解説を設定する
          </label>
          {hasExplanation && (
            <div style={{ padding: 14, background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {expRows.map(({ key, label }) => (
                <div key={key}>
                  <label style={{ ...labelStyle, fontSize: 11 }}>{label}</label>
                  <textarea value={exp[key]} onChange={e => setExp(p => ({ ...p, [key]: e.target.value }))} rows={2} style={{ ...inputStyle, resize: 'vertical', fontSize: 12 }} />
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {isPractice && (
        <div>
          <label style={labelStyle}>解答の形式</label>
          <select value={answerMode} onChange={e => setAnswerMode(e.target.value as 'direct_answer' | 'direct_text')} style={inputStyle}>
            <option value="direct_answer">答えのみ（数式・数値を入力）</option>
            <option value="direct_text">記述式（文章で説明を書く）</option>
          </select>
        </div>
      )}
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
        {isPractice && (
          <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={allowComment} onChange={e => setAllowComment(e.target.checked)} /> 任意コメント欄を表示
          </label>
        )}
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={allowAttachment} onChange={e => setAllowAttachment(e.target.checked)} /> 添付ファイル許可
        </label>
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={showFeedback} onChange={e => setShowFeedback(e.target.checked)} /> 正誤フィードバック表示
        </label>
      </div>
      {error && <div style={{ color: '#dc2626', fontSize: 13 }}>{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
        <button onClick={onClose} style={btnSecondary}>キャンセル</button>
        <button onClick={handleSave} disabled={saving} style={{ ...btnPrimary, opacity: saving ? 0.6 : 1 }}>
          {saving ? '保存中...' : '変更を保存'}
        </button>
      </div>
    </div>
  );
}

// ─── Practice Question Form ───────────────────────────────────────────────────
function PracticeForm({ contentId, onSaved, onClose }: { contentId: string; onSaved: () => void; onClose: () => void }) {
  const [body, setBody] = useState('');
  const [hasSubQuestions, setHasSubQuestions] = useState(false);
  const [subQuestions, setSubQuestions] = useState<SubQDraft[]>([emptySubQ()]);
  // 練習問題は C-C 形式にしない：答えのみ(direct_answer) / 記述式(direct_text)
  const [answerMode, setAnswerMode] = useState<'direct_answer' | 'direct_text'>('direct_answer');
  const [allowComment, setAllowComment] = useState(false);
  const [acceptedAnswers, setAcceptedAnswers] = useState('');
  const [allowAttachment, setAllowAttachment] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  // 解説（大問の場合）
  const [hasExplanation, setHasExplanation] = useState(false);
  const [expUnderstanding, setExpUnderstanding] = useState('');
  const [expExtraction, setExpExtraction] = useState('');
  const [expEquation, setExpEquation] = useState('');
  const [expAnswer, setExpAnswer] = useState('');
  const [expCheck, setExpCheck] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSave() {
    if (!body.trim()) { setError('問題文を入力してください'); return; }
    if (hasSubQuestions) {
      if (subQuestions.length < 2) { setError('小問は2問以上必要です'); return; }
      for (let i = 0; i < subQuestions.length; i++) {
        if (!subQuestions[i].body.trim()) { setError(`小問(${i + 1})の問題文を入力してください`); return; }
      }
    } else {
      // 記述式は正解なし（回答の記録のみ）でもよい
      if (answerMode === 'direct_answer' && !acceptedAnswers.trim()) { setError('正解を入力してください'); return; }
    }
    setSaving(true);
    setError('');
    const res = await fetch('/api/admin/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'practice',
        content_id: contentId,
        body: body.trim(),
        answer_mode: answerMode,
        allow_comment: allowComment,
        has_sub_questions: hasSubQuestions,
        accepted_answers: hasSubQuestions ? [] : acceptedAnswers.split('\n').map(s => s.trim()).filter(Boolean),
        sub_questions: hasSubQuestions ? subQuestions.map((s, i) => ({
          order: i,
          body: s.body.trim(),
          accepted_answers: s.acceptedAnswers.split('\n').map(x => x.trim()).filter(Boolean),
          has_explanation: s.hasExplanation,
          exp_understanding: s.expUnderstanding || null,
          exp_extraction: s.expExtraction || null,
          exp_equation: s.expEquation || null,
          exp_answer: s.expAnswer || null,
          exp_check: s.expCheck || null,
        })) : [],
        allow_attachment: allowAttachment,
        show_feedback: showFeedback,
        has_explanation: !hasSubQuestions && hasExplanation,
        exp_understanding: expUnderstanding || null,
        exp_extraction: expExtraction || null,
        exp_equation: expEquation || null,
        exp_answer: expAnswer || null,
        exp_check: expCheck || null,
      }),
    });
    setSaving(false);
    if (!res.ok) { const d = await res.json(); setError(d.error || 'エラーが発生しました'); return; }
    onSaved();
    onClose();
  }

  const expFields = [
    { state: expUnderstanding, set: setExpUnderstanding, label: '① 問題の理解（任意）', placeholder: '例：xの値を求める' },
    { state: expExtraction, set: setExpExtraction, label: '② 情報の整理（任意）', placeholder: '例：a=2, b=3' },
    { state: expEquation, set: setExpEquation, label: '③ 立式（任意）', placeholder: '例：2x + 3 = 7' },
    { state: expAnswer, set: setExpAnswer, label: '④ 答え（必須）', placeholder: '例：x = 2' },
    { state: expCheck, set: setExpCheck, label: '⑤ 検算（任意）', placeholder: '例：2×2+3=7 ✓' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <label style={labelStyle}>問題文（KaTeX使用可: $...$ / $$...$$）</label>
        <textarea value={body} onChange={e => setBody(e.target.value)} rows={5} style={{ ...inputStyle, resize: 'vertical' }} placeholder="例: $x^2 + 2x + 1 = 0$ を解け。" />
        {body && (
          <div style={{ marginTop: 8, padding: '8px 12px', background: '#f9fafb', borderRadius: 6, fontSize: 13 }}>
            <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 4 }}>プレビュー</div>
            <KaTeXRenderer content={body} />
          </div>
        )}
      </div>

      {/* 大問 / 小問切り替え */}
      <div style={{ display: 'flex', gap: 0, border: '1px solid #e5e7eb', borderRadius: 8, overflow: 'hidden', alignSelf: 'flex-start' }}>
        {[{ v: false, l: '大問（1問）' }, { v: true, l: '小問あり' }].map(({ v, l }) => (
          <button key={String(v)} onClick={() => setHasSubQuestions(v)} style={{ padding: '7px 18px', fontSize: 13, fontWeight: 500, border: 'none', cursor: 'pointer', fontFamily: 'inherit', background: hasSubQuestions === v ? '#0f1c2e' : '#f9fafb', color: hasSubQuestions === v ? '#fff' : '#6b7280' }}>
            {l}
          </button>
        ))}
      </div>

      {hasSubQuestions ? (
        <div>
          <label style={{ ...labelStyle, marginBottom: 8 }}>小問の設定</label>
          <SubQuestionEditor subs={subQuestions} onChange={setSubQuestions} />
        </div>
      ) : (
        <>
          <div>
            <label style={labelStyle}>
              {answerMode === 'direct_text' ? '正解（任意：空欄なら回答の記録のみで、正誤は判定しません）' : '正解（1行1パターン）'}
            </label>
            <textarea value={acceptedAnswers} onChange={e => setAcceptedAnswers(e.target.value)} rows={3} style={{ ...inputStyle, resize: 'vertical' }} placeholder={'x=-1\n-1'} />
            {answerMode === 'direct_answer' && (
              <div style={{ fontSize: 11, color: '#6b7280', marginTop: 4, lineHeight: 1.6 }}>
                数式は同じ値になる書き方も正解になります（例：<code>3n-2</code> と <code>-2+3n</code>）。<br />
                添字つきの答え（例：<code>a_n=3n-2</code>）は文字列の一致で判定するので、<code>3n-2</code> と <code>a_n=3n-2</code> の両方を書いてください。<br />
                書いたとおりの文字列だけを正解にしたいときは、行の先頭に <code>text:</code> を付けます。
              </div>
            )}
          </div>
          {/* 解説 */}
          <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 500, color: '#374151' }}>
            <input type="checkbox" checked={hasExplanation} onChange={e => setHasExplanation(e.target.checked)} />
            解説を設定する（正解時に自動表示）
          </label>
          {hasExplanation && (
            <div style={{ padding: 14, background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#0369a1' }}>解説（記入例）</div>
              {expFields.map(({ state, set, label, placeholder }) => (
                <div key={label}>
                  <label style={{ ...labelStyle, fontSize: 11 }}>{label}</label>
                  <textarea value={state} onChange={e => set(e.target.value)} rows={2} style={{ ...inputStyle, resize: 'vertical', fontSize: 12 }} placeholder={placeholder} />
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div>
        <label style={labelStyle}>解答の形式</label>
        <select value={answerMode} onChange={e => setAnswerMode(e.target.value as 'direct_answer' | 'direct_text')} style={inputStyle}>
          <option value="direct_answer">答えのみ（数式・数値を入力）</option>
          <option value="direct_text">記述式（文章で説明を書く）</option>
        </select>
      </div>
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={allowComment} onChange={e => setAllowComment(e.target.checked)} /> 任意コメント欄を表示
        </label>
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={allowAttachment} onChange={e => setAllowAttachment(e.target.checked)} /> 添付ファイル許可
        </label>
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={showFeedback} onChange={e => setShowFeedback(e.target.checked)} /> 正誤フィードバック表示
        </label>
      </div>
      {error && <div style={{ color: '#dc2626', fontSize: 13 }}>{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
        <button onClick={onClose} style={btnSecondary}>キャンセル</button>
        <button onClick={handleSave} disabled={saving} style={{ ...btnPrimary, opacity: saving ? 0.6 : 1 }}>
          {saving ? '保存中...' : '保存'}
        </button>
      </div>
    </div>
  );
}

// ─── Test Set Form ────────────────────────────────────────────────────────────
function TestSetForm({ contentId, setIndex, phase, onSaved, onClose }: { contentId: string; setIndex: number; phase: 'pre' | 'post'; onSaved: () => void; onClose: () => void }) {
  const [bodies, setBodies] = useState<Record<string, string>>({ A: '', B: '', C: '' });
  const [acceptedAnswers, setAcceptedAnswers] = useState<Record<string, string>>({ A: '', B: '', C: '' });
  // 小問設定: グループごとに独立
  const [hasSubQMap, setHasSubQMap] = useState<Record<string, boolean>>({ A: false, B: false, C: false });
  const [subQMap, setSubQMap] = useState<Record<string, SubQDraft[]>>({ A: [emptySubQ()], B: [emptySubQ()], C: [emptySubQ()] });
  const [allowAttachment, setAllowAttachment] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [activeGroup, setActiveGroup] = useState<'A' | 'B' | 'C'>('A');

  async function handleSave() {
    for (const g of ['A', 'B', 'C'] as const) {
      if (!bodies[g].trim()) { setError(`グループ${g}の問題文を入力してください`); return; }
      if (hasSubQMap[g]) {
        if (subQMap[g].length < 2) { setError(`グループ${g}の小問は2問以上必要です`); return; }
        for (let i = 0; i < subQMap[g].length; i++) {
          if (!subQMap[g][i].body.trim()) { setError(`グループ${g} 小問(${i + 1})の問題文を入力してください`); return; }
        }
      }
    }
    setSaving(true);
    setError('');
    const res = await fetch('/api/admin/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'test_set',
        content_id: contentId,
        phase,
        set_index: setIndex,
        questions: (['A', 'B', 'C'] as const).map(g => ({
          group: g,
          level: latinLevel(g, setIndex),
          body: bodies[g].trim(),
          has_sub_questions: hasSubQMap[g],
          accepted_answers: hasSubQMap[g] ? [] : acceptedAnswers[g].split('\n').map((s: string) => s.trim()).filter(Boolean),
          sub_questions: hasSubQMap[g] ? subQMap[g].map((s, i) => ({
            order: i,
            body: s.body.trim(),
            accepted_answers: s.acceptedAnswers.split('\n').map((x: string) => x.trim()).filter(Boolean),
            has_explanation: s.hasExplanation,
            exp_understanding: s.expUnderstanding || null,
            exp_extraction: s.expExtraction || null,
            exp_equation: s.expEquation || null,
            exp_answer: s.expAnswer || null,
            exp_check: s.expCheck || null,
          })) : [],
        })),
        answer_mode: 'staged', // 事前・事後テストは C-C 形式で固定
        allow_attachment: allowAttachment,
        show_feedback: showFeedback,
      }),
    });
    setSaving(false);
    if (!res.ok) { const d = await res.json(); setError(d.error || 'エラーが発生しました'); return; }
    onSaved();
    onClose();
  }

  const g = activeGroup;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Latin square preview */}
      <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 10, padding: 16 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#6b7280', marginBottom: 10 }}>ラテン方格（セット{setIndex + 1}）</div>
        <div style={{ display: 'flex', gap: 8 }}>
          {(['A', 'B', 'C'] as const).map(grp => (
            <div key={grp} style={{ flex: 1, background: GROUP_COLORS[grp], borderRadius: 8, padding: '8px 12px', textAlign: 'center' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: GROUP_TEXT[grp] }}>グループ{grp}</div>
              <div style={{ fontSize: 13, fontWeight: 600, color: GROUP_TEXT[grp], marginTop: 2 }}>{latinLevel(grp, setIndex)}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Tabs per group */}
      <div>
        <div style={{ display: 'flex', gap: 0, borderBottom: '1px solid #e5e7eb', marginBottom: 16 }}>
          {(['A', 'B', 'C'] as const).map(grp => (
            <button key={grp} onClick={() => setActiveGroup(grp)} style={{ padding: '8px 20px', fontSize: 13, fontWeight: 500, background: 'none', border: 'none', borderBottom: activeGroup === grp ? '2px solid #0f1c2e' : '2px solid transparent', color: activeGroup === grp ? '#0f1c2e' : '#6b7280', cursor: 'pointer', fontFamily: 'inherit', marginBottom: -1 }}>
              グループ{grp}
            </button>
          ))}
        </div>
        <div>
          {/* 問題文 */}
          <label style={labelStyle}>問題文（KaTeX使用可）</label>
          <textarea value={bodies[g]} onChange={e => setBodies(p => ({ ...p, [g]: e.target.value }))} rows={5} style={{ ...inputStyle, resize: 'vertical' }} placeholder={`グループ${g}向けの問題文`} />
          {bodies[g] && (
            <div style={{ marginTop: 8, padding: '8px 12px', background: '#f9fafb', borderRadius: 6, fontSize: 13 }}>
              <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 4 }}>プレビュー</div>
              <KaTeXRenderer content={bodies[g]} />
            </div>
          )}

          {/* 大問 / 小問切り替え */}
          <div style={{ display: 'flex', gap: 0, border: '1px solid #e5e7eb', borderRadius: 8, overflow: 'hidden', alignSelf: 'flex-start', marginTop: 14 }}>
            {[{ v: false, l: '大問（1問）' }, { v: true, l: '小問あり' }].map(({ v, l }) => (
              <button key={String(v)} onClick={() => setHasSubQMap(p => ({ ...p, [g]: v }))} style={{ padding: '7px 18px', fontSize: 13, fontWeight: 500, border: 'none', cursor: 'pointer', fontFamily: 'inherit', background: hasSubQMap[g] === v ? '#0f1c2e' : '#f9fafb', color: hasSubQMap[g] === v ? '#fff' : '#6b7280' }}>
                {l}
              </button>
            ))}
          </div>

          {hasSubQMap[g] ? (
            <div style={{ marginTop: 12 }}>
              <label style={{ ...labelStyle, marginBottom: 8 }}>小問の設定</label>
              <SubQuestionEditor subs={subQMap[g]} onChange={subs => setSubQMap(p => ({ ...p, [g]: subs }))} />
            </div>
          ) : (
            <div style={{ marginTop: 12 }}>
              <label style={labelStyle}>正解（1行1パターン）</label>
              <textarea value={acceptedAnswers[g]} onChange={e => setAcceptedAnswers(p => ({ ...p, [g]: e.target.value }))} rows={3} style={{ ...inputStyle, resize: 'vertical' }} />
            </div>
          )}
        </div>
      </div>

      {/* Common settings */}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 200px' }}>
          <label style={labelStyle}>解答の形式</label>
          <div style={{ fontSize: 12, color: '#6b7280', padding: '8px 12px', background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 8 }}>
            C-C モデル（理解・抽出・式化・答え・検算）固定
          </div>
        </div>
        <div style={{ display: 'flex', gap: 20, alignItems: 'flex-end', paddingBottom: 2 }}>
          <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={allowAttachment} onChange={e => setAllowAttachment(e.target.checked)} /> 添付許可
          </label>
          <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={showFeedback} onChange={e => setShowFeedback(e.target.checked)} /> フィードバック
          </label>
        </div>
      </div>

      {error && <div style={{ color: '#dc2626', fontSize: 13 }}>{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button onClick={onClose} style={btnSecondary}>キャンセル</button>
        <button onClick={handleSave} disabled={saving} style={{ ...btnPrimary, opacity: saving ? 0.6 : 1 }}>
          {saving ? '保存中...' : '3問まとめて保存'}
        </button>
      </div>
    </div>
  );
}

// ─── Main QuestionsTab ────────────────────────────────────────────────────────
export default function QuestionsTab({ contents }: QuestionsTabProps) {
  const [selectedContentId, setSelectedContentId] = useState(contents[0]?.id ?? '');
  const [subTab, setSubTab] = useState<'list' | 'responses'>('list');
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [editQ, setEditQ] = useState<Question | null>(null);

  // Modals
  const [showPracticeModal, setShowPracticeModal] = useState(false);
  const [showTestModal, setShowTestModal] = useState<{ phase: 'pre' | 'post'; setIndex: number } | null>(null);

  // Responses
  const [responses, setResponses] = useState<any[]>([]);
  const [respLoading, setRespLoading] = useState(false);
  const [respPhase, setRespPhase] = useState('');
  const [previewGroup, setPreviewGroup] = useState<'A' | 'B' | 'C' | ''>('');

  // Delete confirm
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const loadQuestions = useCallback(async () => {
    if (!selectedContentId) return;
    setLoading(true);
    const res = await fetch(`/api/admin/questions?contentId=${selectedContentId}`);
    const data = await res.json();
    setQuestions(data.questions ?? []);
    setLoading(false);
  }, [selectedContentId]);

  useEffect(() => { loadQuestions(); }, [loadQuestions]);

  // phase を渡すと、その種別をまとめて切り替え。ids を渡すと、指定した問題だけ切り替え
  async function handlePublish(target: { phase?: string; ids?: string[] }, published: boolean) {
    setPublishing(true);
    setPublishError('');
    const res = await fetch('/api/admin/questions/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contentId: selectedContentId, ...target, published }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setPublishError(d.error || '公開状態の切り替えに失敗しました');
    }
    await loadQuestions();
    setPublishing(false);
  }

  async function handleDelete(id: string) {
    await fetch(`/api/admin/questions/${id}`, { method: 'DELETE' });
    setDeleteId(null);
    await loadQuestions();
  }

  async function loadResponses() {
    setRespLoading(true);
    const params = new URLSearchParams({ contentId: selectedContentId });
    if (respPhase) params.set('phase', respPhase);
    const res = await fetch(`/api/admin/responses?${params}`);
    const data = await res.json();
    setResponses(data.responses ?? []);
    setRespLoading(false);
  }

  useEffect(() => {
    if (subTab === 'responses') loadResponses();
  }, [subTab, selectedContentId, respPhase]);

  async function exportResponses() {
    const params = new URLSearchParams({ contentId: selectedContentId });
    if (respPhase) params.set('phase', respPhase);
    const res = await fetch(`/api/admin/responses/export?${params}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `responses_${selectedContentId}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const practice = questions.filter(q => q.phase === 'practice').sort((a, b) => a.order - b.order);
  const pre = questions.filter(q => q.phase === 'pre').sort((a, b) => a.order - b.order);
  const post = questions.filter(q => q.phase === 'post').sort((a, b) => a.order - b.order);

  // Group test questions by set_key
  const groupBySet = (qs: Question[]) => {
    const map = new Map<string, Question[]>();
    for (const q of qs) {
      const k = q.set_key ?? q.id;
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(q);
    }
    return Array.from(map.entries());
  };

  const previewQs = previewGroup
    ? questions.filter(q => q.groups.includes(previewGroup) || q.phase === 'practice')
    : [];

  return (
    <div>
      {/* Content selector */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, flexWrap: 'wrap' }}>
        <div>
          <label style={{ ...labelStyle, marginBottom: 0, marginRight: 8, display: 'inline' }}>コンテンツ：</label>
          <select value={selectedContentId} onChange={e => setSelectedContentId(e.target.value)} style={{ ...inputStyle, width: 'auto', minWidth: 240 }}>
            {contents.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', gap: 0, borderBottom: 'none', marginLeft: 'auto' }}>
          {(['list', 'responses'] as const).map(k => (
            <button key={k} onClick={() => setSubTab(k)} style={{ padding: '7px 16px', fontSize: 13, fontWeight: 500, background: subTab === k ? '#0f1c2e' : '#f3f4f6', color: subTab === k ? '#fff' : '#6b7280', border: '1px solid #e5e7eb', borderRadius: k === 'list' ? '8px 0 0 8px' : '0 8px 8px 0', cursor: 'pointer', fontFamily: 'inherit' }}>
              {k === 'list' ? '問題一覧' : '回答一覧'}
            </button>
          ))}
        </div>
      </div>

      {/* ── LIST SUB-TAB ── */}
      {subTab === 'list' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {publishError && <div style={{ color: '#dc2626', fontSize: 13 }}>{publishError}</div>}

          {/* PRACTICE section */}
          <section>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: '#111827', margin: 0 }}>練習問題</h3>
                <PublishToggle published={practice.every(q => q.published) && practice.length > 0} loading={publishing} onToggle={p => handlePublish({ phase: 'practice' }, p)} />
              </div>
              <button onClick={() => setShowPracticeModal(true)} style={{ ...btnPrimary, fontSize: 12, padding: '6px 12px' }}>＋ 追加</button>
            </div>
            {loading ? <Spinner /> : practice.length === 0 ? (
              <EmptyState text="練習問題がありません" />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {practice.map(q => (
                  <QuestionRow key={q.id} q={q} onDelete={() => setDeleteId(q.id)} onEdit={() => setEditQ(q)} onLoadQuestions={loadQuestions} />
                ))}
              </div>
            )}
          </section>

          {/* PRE section */}
          <TestSection
            label="事前テスト"
            phase="pre"
            groups={groupBySet(pre)}
            loading={loading}
            publishing={publishing}
            allPublished={pre.every(q => q.published) && pre.length > 0}
            onPublish={p => handlePublish({ phase: 'pre' }, p)}
            onPublishSet={(ids, p) => handlePublish({ ids }, p)}
            onEdit={q => setEditQ(q)}
            onAdd={setIndex => setShowTestModal({ phase: 'pre', setIndex })}
            onDelete={id => setDeleteId(id)}
            onLoadQuestions={loadQuestions}
          />

          {/* POST section */}
          <TestSection
            label="事後テスト"
            phase="post"
            groups={groupBySet(post)}
            loading={loading}
            publishing={publishing}
            allPublished={post.every(q => q.published) && post.length > 0}
            onPublish={p => handlePublish({ phase: 'post' }, p)}
            onPublishSet={(ids, p) => handlePublish({ ids }, p)}
            onEdit={q => setEditQ(q)}
            onAdd={setIndex => setShowTestModal({ phase: 'post', setIndex })}
            onDelete={id => setDeleteId(id)}
            onLoadQuestions={loadQuestions}
          />

          {/* Admin preview */}
          <section style={{ borderTop: '1px solid #f3f4f6', paddingTop: 20 }}>
            <h3 style={{ fontSize: 14, fontWeight: 700, color: '#6b7280', marginBottom: 12 }}>管理者プレビュー</h3>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              {(['', 'A', 'B', 'C'] as const).map(g => (
                <button key={g} onClick={() => setPreviewGroup(g as any)} style={{ padding: '5px 14px', fontSize: 12, borderRadius: 20, border: '1px solid #e5e7eb', background: previewGroup === g ? '#0f1c2e' : '#f9fafb', color: previewGroup === g ? '#fff' : '#374151', cursor: 'pointer', fontFamily: 'inherit' }}>
                  {g === '' ? '非選択' : `グループ${g}`}
                </button>
              ))}
            </div>
            {previewGroup && previewQs.length > 0 && (
              <div style={{ background: '#f9fafb', borderRadius: 10, padding: 16, fontSize: 13, color: '#374151' }}>
                <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 8 }}>グループ {previewGroup} に表示される問題（{previewQs.length}件）</div>
                {previewQs.map(q => (
                  <div key={q.id} style={{ marginBottom: 10, padding: '8px 12px', background: '#fff', borderRadius: 8, border: '1px solid #e5e7eb' }}>
                    <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4 }}>
                      {q.phase === 'practice' ? '練習' : q.phase === 'pre' ? '事前' : '事後'}
                      {q.groups[0] && ` / グループ${q.groups[0]}`}
                    </div>
                    <KaTeXRenderer content={q.body} />
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ── RESPONSES SUB-TAB ── */}
      {subTab === 'responses' && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
            <div>
              <label style={{ ...labelStyle, marginBottom: 0, display: 'inline', marginRight: 8 }}>フェーズ：</label>
              <select value={respPhase} onChange={e => setRespPhase(e.target.value)} style={{ ...inputStyle, width: 'auto' }}>
                <option value="">すべて</option>
                <option value="practice">練習</option>
                <option value="pre">事前</option>
                <option value="post">事後</option>
              </select>
            </div>
            <button onClick={loadResponses} style={btnSecondary}>更新</button>
            <button onClick={exportResponses} style={{ ...btnPrimary, marginLeft: 'auto', fontSize: 12, padding: '6px 12px' }}>CSVエクスポート</button>
          </div>
          {respLoading ? <Spinner /> : (
            <div style={{ background: '#fff', border: '0.5px solid #e5e7eb', borderRadius: 12, overflow: 'auto' }}>
              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse', minWidth: 700 }}>
                <thead>
                  <tr style={{ background: '#f9fafb', borderBottom: '0.5px solid #e5e7eb' }}>
                    {['ユーザー', 'グループ', 'フェーズ', 'レベル', '解答', '正誤', '提出日時'].map(h => (
                      <th key={h} style={{ textAlign: 'left', padding: '10px 14px', color: '#6b7280', fontWeight: 500 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {responses.map(r => (
                    <tr key={r.id} style={{ borderBottom: '0.5px solid #f3f4f6' }}>
                      <td style={{ padding: '10px 14px', fontWeight: 500 }}>{r.user?.username ?? r.user_id}</td>
                      <td style={{ padding: '10px 14px' }}>
                        {r.group ? <span style={{ background: GROUP_COLORS[r.group] ?? '#f3f4f6', color: GROUP_TEXT[r.group] ?? '#374151', fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 99 }}>{r.group}</span> : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: '#6b7280' }}>{r.question?.phase ?? '—'}</td>
                      <td style={{ padding: '10px 14px', color: '#6b7280' }}>{r.question?.level ?? '—'}</td>
                      <td style={{ padding: '10px 14px', fontFamily: 'monospace' }}>{r.answer}</td>
                      <td style={{ padding: '10px 14px' }}>
                        <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 99, background: r.is_correct === null ? '#f3f4f6' : r.is_correct ? '#dcfce7' : '#fee2e2', color: r.is_correct === null ? '#6b7280' : r.is_correct ? '#16a34a' : '#dc2626' }}>
                          {r.is_correct === null ? '判定なし' : r.is_correct ? '正解' : '不正解'}
                        </span>
                      </td>
                      <td style={{ padding: '10px 14px', color: '#9ca3af' }}>{r.submitted_at ? new Date(r.submitted_at).toLocaleString('ja-JP') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {responses.length === 0 && <div style={{ textAlign: 'center', padding: 32, color: '#9ca3af', fontSize: 13 }}>回答がありません</div>}
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      {showPracticeModal && (
        <Modal title="練習問題を追加" onClose={() => setShowPracticeModal(false)}>
          <PracticeForm contentId={selectedContentId} onSaved={loadQuestions} onClose={() => setShowPracticeModal(false)} />
        </Modal>
      )}
      {showTestModal && (
        <Modal title={`${showTestModal.phase === 'pre' ? '事前' : '事後'}テスト セット${showTestModal.setIndex + 1} を追加`} onClose={() => setShowTestModal(null)} wide>
          <TestSetForm contentId={selectedContentId} setIndex={showTestModal.setIndex} phase={showTestModal.phase} onSaved={loadQuestions} onClose={() => setShowTestModal(null)} />
        </Modal>
      )}
      {editQ && (
        <Modal title="問題を編集" onClose={() => setEditQ(null)} wide>
          <EditQuestionForm key={editQ.id} q={editQ} onSaved={loadQuestions} onClose={() => setEditQ(null)} />
        </Modal>
      )}
      {deleteId && (
        <Modal title="削除の確認" onClose={() => setDeleteId(null)}>
          <p style={{ fontSize: 14, color: '#374151', marginBottom: 20 }}>この問題を削除しますか？回答データも含めて削除されます。</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button onClick={() => setDeleteId(null)} style={btnSecondary}>キャンセル</button>
            <button onClick={() => handleDelete(deleteId)} style={{ ...btnPrimary, background: '#dc2626' }}>削除</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────
function Spinner() {
  return <div style={{ textAlign: 'center', padding: 32, color: '#9ca3af', fontSize: 13 }}>読み込み中...</div>;
}

function EmptyState({ text }: { text: string }) {
  return <div style={{ textAlign: 'center', padding: 24, color: '#9ca3af', fontSize: 13, background: '#f9fafb', borderRadius: 10 }}>{text}</div>;
}

function PublishToggle({ published, loading, onToggle }: { published: boolean; loading: boolean; onToggle: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onToggle(!published)}
      disabled={loading}
      style={{ fontSize: 11, fontWeight: 600, padding: '3px 10px', borderRadius: 20, border: 'none', cursor: 'pointer', fontFamily: 'inherit', opacity: loading ? 0.6 : 1, background: published ? '#dcfce7' : '#f3f4f6', color: published ? '#16a34a' : '#6b7280' }}
    >
      {published ? '公開中' : '未公開'}
    </button>
  );
}

function QuestionRow({ q, onDelete, onEdit, onLoadQuestions }: { q: Question; onDelete: () => void; onEdit: () => void; onLoadQuestions: () => void }) {
  const [toggling, setToggling] = useState(false);

  async function togglePublish() {
    setToggling(true);
    await fetch(`/api/admin/questions/${q.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ published: !q.published }),
    });
    await onLoadQuestions();
    setToggling(false);
  }

  return (
    <div style={{ background: '#fff', border: '0.5px solid #e5e7eb', borderRadius: 10, padding: '12px 16px', display: 'flex', alignItems: 'flex-start', gap: 12 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, color: '#111827', marginBottom: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          <KaTeXRenderer content={q.body.slice(0, 100) + (q.body.length > 100 ? '…' : '')} />
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {q.level && <span style={{ fontSize: 11, background: '#eff6ff', color: '#2563eb', padding: '1px 8px', borderRadius: 99, fontWeight: 500 }}>{q.level}</span>}
          {q.groups.map(g => <span key={g} style={{ fontSize: 11, background: GROUP_COLORS[g] ?? '#f3f4f6', color: GROUP_TEXT[g] ?? '#374151', padding: '1px 8px', borderRadius: 99, fontWeight: 600 }}>G{g}</span>)}
          <span style={{ fontSize: 11, color: '#9ca3af' }}>{q.answer_mode === 'staged' ? 'C-C形式' : q.answer_mode === 'direct_text' ? '記述式' : '答えのみ'}</span>
          {q.allow_comment && <span style={{ fontSize: 11, color: '#9ca3af' }}>コメント欄あり</span>}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <button onClick={togglePublish} disabled={toggling} style={{ fontSize: 11, fontWeight: 600, padding: '3px 10px', borderRadius: 20, border: 'none', cursor: 'pointer', fontFamily: 'inherit', opacity: toggling ? 0.6 : 1, background: q.published ? '#dcfce7' : '#f3f4f6', color: q.published ? '#16a34a' : '#6b7280' }}>
          {q.published ? '公開中' : '未公開'}
        </button>
        <button onClick={onEdit} style={{ fontSize: 12, color: '#378ADD', background: '#eff6ff', border: 'none', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontFamily: 'inherit' }}>編集</button>
        <button onClick={onDelete} style={{ color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}>🗑</button>
      </div>
    </div>
  );
}

function TestSection({ label, phase, groups, loading, publishing, allPublished, onPublish, onPublishSet, onEdit, onAdd, onDelete, onLoadQuestions }: {
  label: string; phase: 'pre' | 'post';
  groups: [string, Question[]][];
  loading: boolean; publishing: boolean; allPublished: boolean;
  onPublish: (v: boolean) => void;
  onPublishSet: (ids: string[], v: boolean) => void;
  onEdit: (q: Question) => void;
  onAdd: (setIndex: number) => void;
  onDelete: (id: string) => void;
  onLoadQuestions: () => void;
}) {
  const nextSetIndex = groups.length;

  return (
    <section>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: '#111827', margin: 0 }}>{label}</h3>
          <PublishToggle published={allPublished} loading={publishing} onToggle={onPublish} />
        </div>
        <button onClick={() => onAdd(nextSetIndex)} style={{ ...btnPrimary, fontSize: 12, padding: '6px 12px' }}>＋ セット追加</button>
      </div>
      {loading ? <Spinner /> : groups.length === 0 ? (
        <EmptyState text={`${label}がありません`} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {groups.map(([setKey, qs], si) => (
            <div key={setKey} style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 10, padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#6b7280' }}>セット {si + 1}</span>
                <PublishToggle published={qs.every(x => x.published)} loading={publishing} onToggle={p => onPublishSet(qs.map(x => x.id), p)} />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {qs.sort((a, b) => (a.groups[0] ?? '').localeCompare(b.groups[0] ?? '')).map(q => (
                  <div key={q.id} style={{ flex: 1, background: GROUP_COLORS[q.groups[0]] ?? '#fff', border: `1px solid ${q.groups[0] ? '#e5e7eb' : '#e5e7eb'}`, borderRadius: 8, padding: '10px 12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {q.groups[0] && <span style={{ fontSize: 11, fontWeight: 700, color: GROUP_TEXT[q.groups[0]] }}>グループ{q.groups[0]}</span>}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <button onClick={() => onEdit(q)} style={{ fontSize: 11, color: '#378ADD', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>編集</button>
                        <button onClick={() => onDelete(q.id)} style={{ color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: 0 }}>🗑</button>
                      </div>
                    </div>
                    <div style={{ fontSize: 12, color: '#374151', overflow: 'hidden', maxHeight: 60 }}>
                      <KaTeXRenderer content={q.body.slice(0, 80) + (q.body.length > 80 ? '…' : '')} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}