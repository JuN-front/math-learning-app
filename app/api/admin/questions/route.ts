/**
 * GET  /api/admin/questions?contentId=...
 *   → content に紐づく問題一覧を返す（accepted_answers も含む ※管理者のみ）
 *
 * POST /api/admin/questions
 *   body: { type: 'question', ...fields }
 *     → 問題を新規作成
 *   body: { type: 'variant_pair', ...fields }
 *     → P1/P2 ペアをまとめて新規作成
 *
 * PUT  /api/admin/questions/[id]  ← 別ファイル（[id]/route.ts）で管理
 */

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';

// ── バリデーション helper ───────────────────────────────────────────────────
function validateMode(answer_mode: string, phase: string): string | null {
  const validModes = ['staged', 'direct_answer', 'direct_text'];
  if (!validModes.includes(answer_mode)) return 'Invalid answer_mode';
  // 事前/事後テストは staged のみ
  if (phase !== 'practice' && answer_mode !== 'staged') {
    return 'pre/post phase must use staged answer_mode';
  }
  // 介入（練習）は staged 禁止
  if (phase === 'practice' && answer_mode === 'staged') {
    return 'practice phase cannot use staged answer_mode';
  }
  return null;
}

// ── GET ────────────────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const contentId = request.nextUrl.searchParams.get('contentId');
  if (!contentId) return NextResponse.json({ error: 'contentId required' }, { status: 400 });

  const questions = await prisma.question.findMany({
    where: { content_id: contentId },
    orderBy: { order: 'asc' },
    select: {
      id: true,
      content_id: true,
      order: true,
      phase: true,
      body: true,
      answer_mode: true,
      allow_comment: true,
      accepted_answers: true, // 管理者のみ取得可
      allow_attachment: true,
      show_feedback: true,
      published: true,
      level: true,
      set_key: true,
      groups: true,
      variant: true,
      pair_key: true,
      has_explanation: true,
      exp_understanding: true,
      exp_extraction: true,
      exp_equation: true,
      exp_answer: true,
      exp_check: true,
      has_sub_questions: true,
      created_at: true,
      updated_at: true,
    },
  });

  return NextResponse.json(questions);
}

// ── POST ───────────────────────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let body: Record<string, any>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // ── P1/P2 ペア作成 ──────────────────────────────────────────────────────
  if (body.type === 'variant_pair') {
    /*
     * 必須: content_id, phase, p1_body, p2_body, accepted_answers,
     *        order?, level?, set_key?, groups?,
     *        has_explanation?, exp_understanding?, exp_extraction?,
     *        exp_equation?, exp_answer?, exp_check?
     */
    const {
      content_id, phase, p1_body, p2_body, accepted_answers,
      order, level, set_key, groups,
      has_explanation, exp_understanding, exp_extraction,
      exp_equation, exp_answer, exp_check,
      show_feedback, published,
    } = body;

    if (!content_id || !phase || !p1_body || !p2_body) {
      return NextResponse.json({ error: 'content_id, phase, p1_body, p2_body required' }, { status: 400 });
    }
    if (phase === 'practice') {
      return NextResponse.json({ error: 'variant_pair is only for pre/post phase' }, { status: 400 });
    }

    // pair_key: ユニークなキーを生成（タイムスタンプベース）
    const pair_key = `${content_id}_${Date.now()}`;

    // 現在の最大 order を取得
    const maxOrder = await prisma.question.aggregate({
      where: { content_id },
      _max: { order: true },
    });
    const baseOrder = order ?? (maxOrder._max.order ?? -1) + 1;

    const sharedFields = {
      content_id,
      phase,
      answer_mode: 'staged' as const,
      accepted_answers: accepted_answers ?? [],
      show_feedback: show_feedback ?? false,
      published: published ?? false,
      level: level ?? null,
      set_key: set_key ?? null,
      groups: groups ?? [],
      pair_key,
      has_explanation: has_explanation ?? false,
      exp_understanding: exp_understanding ?? null,
      exp_extraction: exp_extraction ?? null,
      exp_equation: exp_equation ?? null,
      exp_answer: exp_answer ?? null,
      exp_check: exp_check ?? null,
    };

    const [p1, p2] = await prisma.$transaction([
      prisma.question.create({
        data: { ...sharedFields, body: p1_body, variant: 'P1', order: baseOrder },
      }),
      prisma.question.create({
        data: { ...sharedFields, body: p2_body, variant: 'P2', order: baseOrder + 1 },
      }),
    ]);

    return NextResponse.json({ ok: true, pair_key, p1: { id: p1.id }, p2: { id: p2.id } });
  }

  // ── 通常問題作成 ────────────────────────────────────────────────────────
  const {
    content_id, phase, body: questionBody,
    answer_mode = phase === 'practice' ? 'direct_answer' : 'staged',
    allow_comment = false,
    accepted_answers,
    allow_attachment = false,
    show_feedback = false,
    published = false,
    level, set_key, groups,
    variant, pair_key,
    has_explanation = false,
    exp_understanding, exp_extraction, exp_equation, exp_answer, exp_check,
    has_sub_questions = false,
    order,
  } = body;

  if (!content_id || !phase || !questionBody) {
    return NextResponse.json({ error: 'content_id, phase, body required' }, { status: 400 });
  }

  const modeError = validateMode(answer_mode, phase);
  if (modeError) return NextResponse.json({ error: modeError }, { status: 400 });

  const maxOrder = await prisma.question.aggregate({
    where: { content_id },
    _max: { order: true },
  });
  const finalOrder = order ?? (maxOrder._max.order ?? -1) + 1;

  const question = await prisma.question.create({
    data: {
      content_id,
      phase,
      body: questionBody,
      answer_mode,
      allow_comment,
      accepted_answers: accepted_answers ?? [],
      allow_attachment,
      show_feedback,
      published,
      level: level ?? null,
      set_key: set_key ?? null,
      groups: groups ?? [],
      variant: variant ?? null,
      pair_key: pair_key ?? null,
      has_explanation,
      exp_understanding: exp_understanding ?? null,
      exp_extraction: exp_extraction ?? null,
      exp_equation: exp_equation ?? null,
      exp_answer: exp_answer ?? null,
      exp_check: exp_check ?? null,
      has_sub_questions,
      order: finalOrder,
    },
  });

  return NextResponse.json({ ok: true, id: question.id });
}