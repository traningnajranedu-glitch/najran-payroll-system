import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';

export async function GET(request: NextRequest) {
  const respond = (body: unknown, status = 200) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return respond({ error: 'يلزم تسجيل الدخول.' }, 401);
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
    SUPABASE_SERVICE_ROLE_KEY: secret } = process.env;
  if (!url || !key || !secret) return respond({ error: 'إعدادات الخدمة غير مكتملة.' }, 503);

  try {
    const auth = { persistSession: false, autoRefreshToken: false };
    const session = createClient(url, key, { auth });
    const { data: { user }, error: authError } = await session.auth.getUser(token);
    if (authError || !user) return respond({ error: 'جلسة الدخول غير صالحة.' }, 401);

    const db = createClient(url, secret, { auth });
    const { data: admin, error: roleError } = await db.from('admin_users').select('id')
      .eq('user_id', user.id).eq('is_active', true).maybeSingle();
    if (roleError) throw roleError;
    if (!admin) return respond({ error: 'الخدمة متاحة لمدير النظام فقط.' }, 403);

    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
    const since = new Date(Date.parse(date) - 89 * 86400000).toISOString().slice(0, 10);
    const [schools, indicators] = await Promise.all([
      db.from('schools').select('id,school_name').eq('is_active', true).eq('is_test', false),
      db.from('compliance_indicators').select('id,title'),
    ]);
    if (schools.error || indicators.error) throw schools.error || indicators.error;
    const schoolNames = new Map(schools.data!.map(s => [s.id, s.school_name as string]));
    const indicatorIds = indicators.data!.filter(i =>
      /^رصد حضور (?:الطلبة|الطلاب)(?: وغيابهم)?$/.test(
        String(i.title).replace(/[\u064b-\u065f\u0670ـ]/g, '').trim().replace(/\s+/g, ' '),
      ),
    ).map(i => i.id);
    const visits = [];
    for (let offset = 0; ; offset += 250) {
      const result = await db.from('compliance_visits')
        .select('id,school_id,visit_date,status,compliance_scores(indicator_id,score)')
        .in('status', ['approved', 'submitted']).gte('visit_date', since).lte('visit_date', date)
        .order('visit_date', { ascending: false }).order('created_at', { ascending: false })
        .order('id').range(offset, offset + 249);
      if (result.error) throw result.error;
      visits.push(...result.data);
      if (result.data.length < 250) break;
    }
    return respond({
      date, since, activeSchools: schoolNames.size,
      visits: visits.filter(v => schoolNames.has(v.school_id)).map(v => {
        const score = v.compliance_scores.find(s => indicatorIds.includes(s.indicator_id))?.score;
        return {
          school: schoolNames.get(v.school_id), schoolId: v.school_id, date: v.visit_date,
          status: v.status, score: score != null && Number(score) >= 0 && Number(score) <= 100
            ? Number(score) : null,
        };
      }),
    });
  } catch {
    return respond({ error: 'تعذر تحميل مؤشرات الالتزام والامتثال. حاول مجددًا.' }, 503);
  }
}
