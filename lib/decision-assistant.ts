export const services = [
  { id: 'data', label: 'اسأل بياناتك', question: 'أي المدارس تحتاج متابعة الحضور؟' },
  { id: 'alerts', label: 'التنبيهات', question: 'وش التنبيهات اللي تحتاج متابعة؟' },
  { id: 'risk', label: 'التنبؤ بالمخاطر', question: 'أي المدارس معرضة لعدم بلوغ مستهدف الحضور؟' },
  { id: 'scenario', label: 'محاكاة ماذا لو؟', question: 'ماذا لو خصصنا ٥ زيارات إشرافية؟' },
  { id: 'actions', label: 'متابعة الإجراءات', question: 'وش الزيارات بانتظار الاعتماد؟' },
] as const;

type Service = typeof services[number]['id'];
type Visit = { school: string; schoolId: string; date: string; status: string; score: number | null };
export type Snapshot = { date: string; since: string; activeSchools: number; visits: Visit[] };
export type Answer = { text: string; headers?: string[]; rows?: string[][]; manage?: boolean; schools?: string[] };

const normalize = (text: string) => text.replace(/[\u064b-\u065f\u0670ـ]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/[ى]/g, 'ي')
  .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
const percent = (n: number) => `${Number(n.toFixed(1))}%`;

export function answerQuestion(snapshot: Snapshot, question: string, target: number, service?: Service, previous?: Answer): Answer {
  const q = normalize(question);
  const known = /حضور|غياب|التزام|امتثال|مدارس|مدرسة|زيار|تنبيه|مخاطر|مستهدف|ماذا لو|اعتماد|اجراء|تدخل|قارن|تغير|متوقع/.test(q);
  if (/نافس|رواتب|مسير|تحصيل|مدرستي|نشاط|معلمين|موظفين/.test(q) || (!service && !known)) {
    return { text: 'المصادر المربوطة حاليًا هي مؤشر حضور الطلبة والزيارات في الالتزام والامتثال. اسأل عن أحدهما أو اختر سؤالًا مقترحًا.' };
  }
  const mode = service ?? (
    /ماذا لو|خصص|قارن|سيناريو|وزع/.test(q) ? 'scenario' :
    /اعتماد|اجراء|اسناد|معلقة/.test(q) ? 'actions' :
    /متوقع|مخاطر|معرض|تنبؤ|الشهر القادم/.test(q) ? 'risk' :
    /تنبيه|تغير/.test(q) ? 'alerts' : 'data'
  );
  const ordinal = q.match(/المدرسة (الاولي|الاول|الثانية|الثالثة)/)?.[1];
  const priorSchool = ordinal ? previous?.schools?.[ordinal === 'الثانية' ? 1 : ordinal === 'الثالثة' ? 2 : 0] : undefined;
  if (ordinal && !priorSchool) return { text: 'حدد اسم المدرسة أو اخترها من نتيجة سابقة تعرض المدارس.' };
  const matches = snapshot.visits.filter(v => priorSchool ? v.school === priorSchool : q.includes(normalize(v.school)));
  const schoolIds = new Set(matches.map(v => v.schoolId));
  const scoped = schoolIds.size ? snapshot.visits.filter(v => schoolIds.has(v.schoolId)) : snapshot.visits;
  const week = new Date(snapshot.date + 'T00:00:00Z');
  week.setUTCDate(week.getUTCDate() - week.getUTCDay());
  const startOfWeek = week.toISOString().slice(0, 10);
  const thisWeek = /هذا الاسبوع|هالاسبوع/.test(q);
  const dated = thisWeek ? scoped.filter(v => v.date >= startOfWeek) : scoped;
  if (mode === 'actions') {
    const pending = dated.filter(v => v.status === 'submitted');
    return {
      text: `زيارات المشرفين بانتظار الاعتماد: ${pending.length}. تقدر تراجعها وتتابع إسناد المدارس في إدارة الالتزام والامتثال.`,
      headers: ['المدرسة', 'تاريخ الزيارة'],
      rows: pending.slice(0, 20).map(v => [v.school, v.date]), manage: true,
    };
  }
  const history = new Map<string, (Visit & { score: number })[]>();
  for (const v of scoped) {
    if (v.status !== 'approved' || v.score === null) continue;
    const records = history.get(v.schoolId) ?? [];
    if (records[0]?.date === v.date || records.length === 3) continue;
    records.push({ ...v, score: v.score });
    history.set(v.schoolId, records);
  }
  const rows = [...history.values()].map(([current, previous, older]) => ({
    ...current,
    change: previous ? current.score - previous.score : null,
    declining: !!(previous && older && older.score > previous.score && previous.score > current.score),
  })).filter(v => !thisWeek || v.date >= startOfWeek).sort((a, b) => a.score - b.score);
  if (!rows.length) return { text: 'لا توجد قراءات حضور معتمدة في الفترة المطلوبة.' };
  const below = rows.filter(v => v.score < target);
  const format = (v: typeof rows[number]) => [v.school, percent(v.score), v.change === null ? '—' : `${Number(v.change.toFixed(1))} نقطة`, v.date];
  const headers = ['المدرسة', 'آخر قراءة', 'التغير عن القراءة السابقة', 'تاريخ القراءة'];
  if (mode === 'scenario') {
    const count = Number(q.match(/([0-9]{1,3})\s*(?:زيار|مدارس)/)?.[1] ?? 5);
    if (count < 1) return { text: 'أدخل عدد زيارات أكبر من صفر.' };
    const priority = below.slice(0, count);
    const size = Math.min(rows.length, count);
    const wide = Array.from({ length: size }, (_, i) =>
      rows[size === 1 ? Math.floor(rows.length / 2) : Math.round(i * (rows.length - 1) / (size - 1))],
    );
    return {
      text: `مقارنة توزيع ${count} زيارات على المدارس ذات القراءات المتاحة. تفترض المقارنة زيارة واحدة لكل مدرسة، وتعرض التغطية حسب آخر قراءة.`,
      headers: ['التوزيع', 'عدد المدارس المغطاة', 'دون المستهدف', 'المدارس'],
      rows: [
        ['الأولوية للأدنى حضورًا', String(priority.length), String(priority.length), priority.map(v => v.school).join('، ') || '—'],
        ['عينة موزعة على مستويات الحضور', String(wide.length), String(wide.filter(v => v.score < target).length), wide.map(v => v.school).join('، ')],
      ],
    };
  }
  const selected = mode === 'risk' ? rows.filter(v => v.declining && v.score < target)
    : mode === 'alerts' ? rows.filter(v => v.score < target || (v.change !== null && v.change <= -3))
      : /انخفض/.test(q) ? rows.filter(v => v.change !== null && v.change < 0)
      : /تحتاج|اقل|متابعة/.test(q) ? below : rows;
  const description = mode === 'risk'
    ? 'فرز استباقي يعتمد على ثلاث زيارات معتمدة بتواريخ مختلفة واتجاه هابط متتالٍ دون المستهدف.'
    : mode === 'alerts' ? 'يظهر التنبيه عند انخفاض القراءة دون المستهدف أو تراجعها ٣ نقاط مئوية فأكثر.'
      : 'تستند الإجابة إلى آخر قراءة حضور في زيارة معتمدة لكل مدرسة.';
  return {
    text: `${description} المطابق: ${selected.length} من ${rows.length} مدرسة لديها قراءة في النطاق. المستهدف المختار ${target}%.`,
    headers, rows: selected.slice(0, 20).map(format), schools: selected.slice(0, 20).map(v => v.school), manage: selected.length > 0,
  };
}
