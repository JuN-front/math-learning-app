/**
 * POST /api/admin/questions/publish
 *   body: { contentId, phase, published }        … そのコンテンツの phase の問題をまとめて切り替え
 *   body: { contentId, ids: string[], published } … 指定した問題だけ切り替え（テストのセット単位など）
 */
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let body: Record<string, any>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const { contentId, phase, ids, published } = body;
  if (!contentId || typeof published !== 'boolean') {
    return NextResponse.json({ error: 'contentId, published required' }, { status: 400 });
  }

  const where: Record<string, unknown> = { content_id: contentId };
  if (Array.isArray(ids)) {
    if (ids.length === 0) return NextResponse.json({ error: 'ids is empty' }, { status: 400 });
    where.id = { in: ids.map(String) };
  } else if (phase) {
    where.phase = phase;
  } else {
    return NextResponse.json({ error: 'phase or ids required' }, { status: 400 });
  }

  const result = await prisma.question.updateMany({ where, data: { published } });
  return NextResponse.json({ ok: true, count: result.count });
}