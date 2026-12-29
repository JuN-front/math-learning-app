'use client';
import { useRef, useState, useEffect, useCallback } from 'react';
import { ChevronDown, ChevronUp, CheckCircle, XCircle, Loader2, MessageSquare } from 'lucide-react';
import MathAnswerInput from '@/components/MathAnswerInput';

// ─── Types ───────────────────────────────────────────────────────────────────
interface SubQuestionData {
  id: string;
  order: number;
  body: string;
  has_explanation: boolean;
}

interface QuestionData {
  id: string;
  phase: 'practice' | 'pre' | 'post';
  body: string;
  answer_mode: 'staged' | 'direct_answer' | 'direct_text';
  allow_comment: boolean;
  allow_attachment: boolean;
  show_feedback: boolean;
  has_explanation: boolean;
  has_sub_questions: boolean;
  variant?: string | null;    // 'P1' | 'P2' | null
  sub_questions?: SubQuestionData[];
}

interface QuestionCardProps {
  question: QuestionData;
  contentId: string;
  isActive: boolean;
}

// ─── Logging helpers ─────────────────────────────────────────────────────────
function sendLog(event: string, payload: Record<string, unknown>, contentId?: string) {
  const body = JSON.stringify({
    event,
    payload,
    content_id: contentId,
    client_time: new Date().toISOString(),
  });
  if (navigator.sendBeacon) {
    navigator.sendBeacon('/api/logs', new Blob([body], { type: 'application/json' }));
  } else {
    fetch('/api/logs', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true });
  }
}

// ─── Focus tracking hook ──────────────────────────────────────────────────────
function useFocusTracking(questionId: string, contentId: string, isActive: boolean) {
  const blurCount = useRef(0);
  const blurStart = useRef<number | null>(null);
  const totalBlurMs = useRef(0);
  const activeStart = useRef<number>(Date.now());

  useEffect(() => {
    if (!isActive) return;
    activeStart.current = Date.now();
    blurCount.current = 0;
    totalBlurMs.current = 0;

    const onBlur = () => {
      blurCount.current++;
      blurStart.current = Date.now();
      sendLog('focus_blur', { question_id: questionId, blur_count: blurCount.current }, contentId);
    };
    const onFocus = () => {
      const dur = blurStart.current ? Date.now() - blurStart.current : 0;
      totalBlurMs.current += dur;
      blurStart.current = null;
      sendLog('focus_return', { question_id: questionId, duration_ms: dur, total_blur_ms: totalBlurMs.current }, contentId);
    };
    const onVisChange = () => {
      if (document.hidden) onBlur(); else onFocus();
    };

    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [isActive, questionId, contentId]);
}

// ─── Shared styles ────────────────────────────────────────────────────────────
const textareaStyle: React.CSSProperties = {
  width: '100%', padding: '8px 12px', border: '1px solid #d1d5db',
  borderRadius: 8, fontSize: 13, fontFamily: 'inherit', resize: 'vertical',
  outline: 'none', boxSizing: 'border-box', minHeight: 60,
};
const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 4,
};
const submitBtn = (disabled: boolean): React.CSSProperties => ({
  background: disabled ? '#9ca3af' : '#0f1c2e', color: '#fff', border: 'none',
  borderRadius: 8, padding: '9px 20px', fontSize: 13, fontWeight: 500,
  cursor: disabled ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
});

// ─── Paste detection ──────────────────────────────────────────────────────────
// field: どの欄への貼り付けか / len: 貼り付けた文字数
function usePasteDetect(questionId: string, contentId: string) {
  return useCallback((field: string, len: number) => {
    sendLog('paste_detected', { question_id: questionId, field, pasted_length: len }, contentId);
  }, [questionId, contentId]);
}

const pastedLength = (e: React.ClipboardEvent) => e.clipboardData?.getData('text')?.length ?? 0;

// ─── Staged form (C-C model: pre / post) ─────────────────────────────────────
type StageKey = 'understanding' | 'extraction' | 'equation' | 'answer' | 'check';
const EMPTY_FIELDS: Record<StageKey, string> = { understanding: '', extraction: '', equation: '', answer: '', check: '' };

function StagedForm({
  question, contentId, onSubmitted,
}: {
  question: QuestionData; contentId: string; onSubmitted: () => void;
}) {
  const [fields, setFields] = useState<Record<StageKey, string>>(EMPTY_FIELDS);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ is_correct: boolean; explanation?: Record<string, string | null> } | null>(null);
  const startedAt = useRef<string | null>(null);
  const onPaste = usePasteDetect(question.id, contentId);

  const update = (k: StageKey) => (value: string) => {
    if (!startedAt.current) startedAt.current = new Date().toISOString();
    setFields(p => ({ ...p, [k]: value }));
  };

  const handleSubmit = async () => {
    if (!fields.answer.trim()) return;
    setSubmitting(true);
    const res = await fetch(`/api/questions/${question.id}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...fields,
        started_at: startedAt.current,
        assigned_variant: question.variant ?? undefined,
      }),
    });
    const data = await res.json();
    setResult(data);
    setSubmitting(false);
    if (data.is_correct) onSubmitted();
  };

  const stages: { key: StageKey; label: string; placeholder: string; required?: boolean }[] = [
    { key: 'understanding', label: '① 理解（問題を自分の言葉で）', placeholder: '問題文を自分の言葉で言い換えてみよう' },
    { key: 'extraction',    label: '② 抽出（わかっていることと求めること）', placeholder: '既知の値と未知の値を整理しよう' },
    { key: 'equation',      label: '③ 式化（立式）', placeholder: '解くための式を立ててみよう' },
    { key: 'answer',        label: '④ 答え', placeholder: '答えを入力', required: true },
    { key: 'check',         label: '⑤ 検算', placeholder: '答えを確かめよう（任意）' },
  ];

  if (result) {
    return (
      <div>
        <FeedbackBanner isCorrect={result.is_correct} />
        {result.explanation && <ExplanationPanel exp={result.explanation} stages={stages.map(s => s.key)} />}
        {!result.is_correct && (
          <button onClick={() => { setResult(null); setFields(EMPTY_FIELDS); }}
            style={{ marginTop: 12, fontSize: 12, color: '#378ADD', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>
            もう一度挑戦する
          </button>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {stages.map(s => (
        <div key={s.key}>
          <label style={labelStyle}>{s.label}{s.required && <span style={{ color: '#ef4444' }}> *</span>}</label>
          {s.key === 'understanding' || s.key === 'extraction' ? (
            // 文章で書く段階：数式の変換・プレビューは使わない
            <textarea
              style={textareaStyle} value={fields[s.key]}
              onChange={e => update(s.key)(e.target.value)} placeholder={s.placeholder}
              onPaste={e => onPaste(s.key, pastedLength(e))}
            />
          ) : (
            <MathAnswerInput
              value={fields[s.key]}
              onChange={update(s.key)}
              onPasteDetected={len => onPaste(s.key, len)}
              placeholder={s.placeholder}
              multiline={s.key !== 'answer'}
              allowEditor={s.key === 'answer' || s.key === 'equation'}
              hint={s.key === 'answer'}
            />
          )}
        </div>
      ))}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
        <button onClick={handleSubmit} disabled={submitting || !fields.answer.trim()} style={submitBtn(submitting || !fields.answer.trim())}>
          {submitting ? <Loader2 size={14} style={{ display: 'inline', animation: 'spin 1s linear infinite' }} /> : '提出する'}
        </button>
      </div>
    </div>
  );
}

// ─── Direct answer form (practice: 答えのみ or 記述式) ───────────────────────
function DirectForm({
  question, contentId, onSubmitted,
}: {
  question: QuestionData; contentId: string; onSubmitted: () => void;
}) {
  const isTextMode = question.answer_mode === 'direct_text';
  const [answer, setAnswer] = useState('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ is_correct: boolean | null } | null>(null);
  const startedAt = useRef<string | null>(null);
  const onPaste = usePasteDetect(question.id, contentId);

  const markStarted = () => { if (!startedAt.current) startedAt.current = new Date().toISOString(); };

  const handleSubmit = async () => {
    if (!answer.trim()) return;
    setSubmitting(true);
    const res = await fetch(`/api/questions/${question.id}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        answer,
        comment: comment || undefined,
        started_at: startedAt.current,
      }),
    });
    const data = await res.json();
    setResult(data);
    setSubmitting(false);
    // direct_text は常に記録のみ（再挑戦なし）
    // direct_answer は正解時のみ onSubmitted
    if (data.is_correct === true) onSubmitted();
  };

  if (result) {
    if (isTextMode) {
      // 記述式 → フィードバックなし・送信完了のみ
      return (
        <div style={{ padding: '12px 0', display: 'flex', alignItems: 'center', gap: 8, color: '#16a34a', fontSize: 13 }}>
          <CheckCircle size={16} /> 回答を送信しました
        </div>
      );
    }
    return (
      <div>
        <FeedbackBanner isCorrect={result.is_correct === true} />
        {result.is_correct === false && (
          <button onClick={() => { setResult(null); setAnswer(''); setComment(''); }}
            style={{ marginTop: 12, fontSize: 12, color: '#378ADD', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>
            もう一度挑戦する
          </button>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div>
        <label style={labelStyle}>
          {isTextMode ? '記述（自由記述）' : '答え'}<span style={{ color: '#ef4444' }}> *</span>
        </label>
        {isTextMode ? (
          // 記述式：文章なので数式の変換・プレビューは使わない
          <textarea
            style={{ ...textareaStyle, minHeight: 100 }}
            value={answer}
            onChange={e => { markStarted(); setAnswer(e.target.value); }}
            placeholder="解答を記述してください"
            onPaste={e => onPaste('answer', pastedLength(e))}
          />
        ) : (
          <MathAnswerInput
            value={answer}
            onChange={v => { markStarted(); setAnswer(v); }}
            onPasteDetected={len => onPaste('answer', len)}
            placeholder="答えを入力"
            allowEditor
          />
        )}
      </div>

      {/* 任意コメント欄 */}
      {question.allow_comment && (
        <div>
          <label style={{ ...labelStyle, fontWeight: 400, color: '#6b7280', display: 'flex', alignItems: 'center', gap: 4 }}>
            <MessageSquare size={12} /> コメント（任意）
          </label>
          <textarea
            style={{ ...textareaStyle, minHeight: 60, borderColor: '#e5e7eb' }}
            value={comment} onChange={e => setComment(e.target.value)}
            placeholder="解き方や気づきをメモしてもOK"
            onPaste={e => onPaste('comment', pastedLength(e))}
          />
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
        <button onClick={handleSubmit} disabled={submitting || !answer.trim()} style={submitBtn(submitting || !answer.trim())}>
          {submitting ? <Loader2 size={14} style={{ display: 'inline', animation: 'spin 1s linear infinite' }} /> : '提出する'}
        </button>
      </div>
    </div>
  );
}

// ─── Sub-question block ───────────────────────────────────────────────────────
function SubQuestionBlock({
  subQ, parentId, contentId,
}: {
  subQ: SubQuestionData; parentId: string; contentId: string;
}) {
  const [answer, setAnswer] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ is_correct: boolean } | null>(null);
  const startedAt = useRef<string | null>(null);
  const onPaste = usePasteDetect(parentId, contentId);

  const handleSubmit = async () => {
    if (!answer.trim()) return;
    setSubmitting(true);
    const res = await fetch(`/api/questions/${parentId}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sub_question_id: subQ.id, answer, started_at: startedAt.current }),
    });
    setResult(await res.json());
    setSubmitting(false);
  };

  return (
    <div style={{ background: '#f9fafb', border: '0.5px solid #e5e7eb', borderRadius: 8, padding: '12px 14px', marginBottom: 8 }}>
      <p style={{ fontSize: 13, color: '#374151', marginBottom: 8 }}>
        <span style={{ fontWeight: 600, color: '#6b7280', marginRight: 6 }}>({subQ.order})</span>
        {subQ.body}
      </p>
      {result ? (
        <FeedbackBanner isCorrect={result.is_correct} compact />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <MathAnswerInput
            value={answer}
            onChange={v => { if (!startedAt.current) startedAt.current = new Date().toISOString(); setAnswer(v); }}
            onPasteDetected={len => onPaste(`sub_${subQ.id}`, len)}
            placeholder="答えを入力"
            allowEditor
            hint={false}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button onClick={handleSubmit} disabled={submitting || !answer.trim()} style={submitBtn(submitting || !answer.trim())}>
              {submitting ? '…' : '提出'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Feedback banner ──────────────────────────────────────────────────────────
function FeedbackBanner({ isCorrect, compact }: { isCorrect: boolean; compact?: boolean }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8,
      padding: compact ? '6px 10px' : '10px 14px',
      borderRadius: 8, fontSize: compact ? 12 : 13, fontWeight: 500,
      background: isCorrect ? '#f0fdf4' : '#fef2f2',
      color: isCorrect ? '#16a34a' : '#dc2626',
      border: `0.5px solid ${isCorrect ? '#bbf7d0' : '#fecaca'}`,
    }}>
      {isCorrect ? <CheckCircle size={compact ? 14 : 16} /> : <XCircle size={compact ? 14 : 16} />}
      {isCorrect ? '正解です！' : '不正解です。もう一度考えてみましょう。'}
    </div>
  );
}

// ─── Explanation panel ────────────────────────────────────────────────────────
function ExplanationPanel({
  exp, stages,
}: {
  exp: Record<string, string | null>;
  stages: string[];
}) {
  const labels: Record<string, string> = {
    understanding: '① 理解', extraction: '② 抽出', equation: '③ 式化', answer: '④ 答え', check: '⑤ 検算',
  };
  const items = stages.map(k => ({ key: k, label: labels[k], val: exp[`exp_${k}`] })).filter(x => x.val);
  if (items.length === 0) return null;
  return (
    <div style={{ marginTop: 12, padding: '12px 14px', background: '#eff6ff', borderRadius: 8, border: '0.5px solid #bfdbfe' }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: '#1d4ed8', marginBottom: 8 }}>模範解答</div>
      {items.map(({ key, label, val }) => (
        <div key={key} style={{ marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: '#3b82f6' }}>{label}</span>
          <p style={{ fontSize: 13, color: '#1e3a5f', margin: '2px 0 0' }}>{val}</p>
        </div>
      ))}
    </div>
  );
}

// ─── Main QuestionCard ────────────────────────────────────────────────────────
export default function QuestionCard({ question, contentId, isActive }: QuestionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useFocusTracking(question.id, contentId, isActive && expanded);

  // フェーズバッジ
  const phaseBadge = {
    pre:      { label: '事前テスト', bg: '#eff6ff', color: '#2563eb' },
    post:     { label: '事後テスト', bg: '#f0fdf4', color: '#16a34a' },
    practice: { label: '練習問題',   bg: '#faf5ff', color: '#7c3aed' },
  }[question.phase];

  // バリアントバッジ（事前/事後のみ）
  const variantBadge = question.variant
    ? { label: question.variant === 'P1' ? '標準表現' : '操作表現', color: question.variant === 'P1' ? '#d97706' : '#db2777' }
    : null;

  return (
    <div style={{ background: '#fff', border: `0.5px solid ${submitted ? '#bbf7d0' : '#e5e7eb'}`, borderRadius: 12, overflow: 'hidden', marginBottom: 10 }}>
      {/* Header */}
      <div
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', cursor: 'pointer' }}
        onClick={() => setExpanded(p => !p)}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
          {submitted && <CheckCircle size={16} color="#16a34a" style={{ flexShrink: 0 }} />}
          <span style={{ background: phaseBadge.bg, color: phaseBadge.color, fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 99, flexShrink: 0 }}>
            {phaseBadge.label}
          </span>
          {variantBadge && (
            <span style={{ fontSize: 10, fontWeight: 600, color: variantBadge.color, flexShrink: 0 }}>
              [{variantBadge.label}]
            </span>
          )}
          <p style={{ fontSize: 13, color: '#374151', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {question.body}
          </p>
        </div>
        {expanded ? <ChevronUp size={16} color="#9ca3af" /> : <ChevronDown size={16} color="#9ca3af" />}
      </div>

      {/* Body */}
      {expanded && (
        <div style={{ padding: '0 16px 16px', borderTop: '0.5px solid #f3f4f6' }}>
          <p style={{ fontSize: 14, color: '#1f2937', lineHeight: 1.7, margin: '12px 0 14px', whiteSpace: 'pre-wrap' }}>
            {question.body}
          </p>

          {/* Sub-questions */}
          {question.has_sub_questions && (question.sub_questions ?? []).length > 0 && (
            <div style={{ marginBottom: 12 }}>
              {question.sub_questions!.map(sq => (
                <SubQuestionBlock key={sq.id} subQ={sq} parentId={question.id} contentId={contentId} />
              ))}
            </div>
          )}

          {/* Answer form: phase によって切り替え */}
          {question.phase === 'practice' ? (
            // 介入（練習問題）→ direct_answer or direct_text
            <DirectForm question={question} contentId={contentId} onSubmitted={() => setSubmitted(true)} />
          ) : (
            // 事前/事後テスト → staged (C-Cモデル)
            <StagedForm question={question} contentId={contentId} onSubmitted={() => setSubmitted(true)} />
          )}
        </div>
      )}
    </div>
  );
}