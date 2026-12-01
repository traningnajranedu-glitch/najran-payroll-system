'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bell, ChartNoAxesCombined, ClipboardCheck, FlaskConical, MessageCircle, Mic, RefreshCw, Send, Volume2, VolumeX } from 'lucide-react';
import { supabaseBrowser } from '../../../lib/supabase';
import { answerQuestion, services, type Answer, type Snapshot } from '../../../lib/decision-assistant';

import robot from './robot.module.css';
import workspace from './workspace.module.css';

const serviceIcons = { data: MessageCircle, alerts: Bell, risk: ChartNoAxesCombined, scenario: FlaskConical, actions: ClipboardCheck };

type SpeechInput = {
  lang: string;
  start: () => void;
  abort: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};
type Exchange = { question: string; answer: Answer };

export default function DecisionAssistant() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [question, setQuestion] = useState('');
  const [target, setTarget] = useState('95');
  const [history, setHistory] = useState<Exchange[]>([]);
  const [listening, setListening] = useState(false);
  const [speechNotice, setSpeechNotice] = useState('');
  const [reading, setReading] = useState<number | null>(null);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const microphone = useRef<SpeechInput | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const { data: { session } } = await supabaseBrowser().auth.getSession();
        if (!session) throw Error('يلزم تسجيل الدخول بحساب مدير النظام.');
        const response = await fetch('/api/admin/decision-assistant', {
          signal: controller.signal, headers: { Authorization: 'Bearer ' + session.access_token },
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error);
        if (!controller.signal.aborted) setSnapshot(data);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'تعذر تحميل بيانات المساعد.');
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  useEffect(() => () => {
    microphone.current?.abort();
    if (utterance.current) {
      utterance.current = null;
      window.speechSynthesis.cancel();
    }
  }, []);
  useEffect(() => { if (history.length && log.current) log.current.scrollTop = log.current.scrollHeight; }, [history]);

  useEffect(() => {
    if (listening || reading !== null) stage.current?.scrollIntoView({ block: 'nearest' });
  }, [listening, reading]);

  function ask(value: string, service?: typeof services[number]['id']) {
    const text = value.trim();
    if (!snapshot || !text || text.length > 500) return;
    const threshold = Number(target);
    if (!target || threshold < 1 || threshold > 100) {
      setSpeechNotice('أدخل مستهدف حضور بين ١ و١٠٠.');
      return;
    }
    stopReading();
    microphone.current?.abort();
    const answer = answerQuestion(snapshot, text, threshold, service, history.at(-1)?.answer);
    setHistory(previous => [...previous, { question: text, answer }]);
    setQuestion('');
    setSpeechNotice('');
  }

  function stopReading() {
    if (!utterance.current) return;
    utterance.current = null;
    window.speechSynthesis.cancel();
    setReading(null);
  }

  function readAnswer(index: number, text: string) {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      setSpeechNotice('قراءة الإجابات صوتيًا غير متاحة في هذا المتصفح.');
      return;
    }
    stopReading();
    if (reading === index) return;
    microphone.current?.abort();
    const speech = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const arabic = voices.find(voice => voice.lang.toLowerCase() === 'ar-sa') ??
      voices.find(voice => voice.lang.toLowerCase().startsWith('ar'));
    if (arabic) speech.voice = arabic;
    speech.lang = arabic?.lang ?? 'ar-SA';
    function finish(failed = false) {
      if (utterance.current !== speech) return;
      utterance.current = null;
      setReading(null);
      if (failed) setSpeechNotice('تعذرت القراءة الصوتية. تحقق من توفر صوت عربي على الجهاز.');
    }
    speech.onend = () => finish();
    speech.onerror = () => finish(true);
    utterance.current = speech;
    setSpeechNotice('');
    setReading(index);
    try {
      window.speechSynthesis.speak(speech);
    } catch {
      finish(true);
    }
  }

  function dictate() {
    if (microphone.current) {
      microphone.current.abort();
      return;
    }
    const browser = window as Window & { SpeechRecognition?: new () => SpeechInput; webkitSpeechRecognition?: new () => SpeechInput };
    const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechNotice('الإملاء الصوتي غير متاح في هذا المتصفح. يمكنك كتابة السؤال.');
      return;
    }
    stopReading();
    const speech = new SpeechRecognition();
    speech.lang = 'ar-SA';
    speech.onresult = event => {
      setQuestion((event.results[0]?.[0]?.transcript ?? '').slice(0, 500));
      input.current?.focus();
    };
    speech.onerror = () => setSpeechNotice('توقف الإملاء الصوتي. يمكنك كتابة السؤال أو محاولة استخدام الميكروفون مجددًا.');
    speech.onend = () => { microphone.current = null; setListening(false); };
    setSpeechNotice('');
    try {
      microphone.current = speech;
      speech.start();
      setListening(true);
    } catch {
      microphone.current = null;
      setSpeechNotice('تعذر تشغيل الميكروفون.');
    }
  }

  return <main dir="rtl" className={workspace.page}>
    <a href="#question" className="sr-only focus:not-sr-only focus:inline-block focus:m-3 focus:rounded-lg focus:bg-white focus:p-3">انتقل إلى كتابة السؤال</a>
    <header className={`${workspace.header} px-4 py-4 sm:px-6`}>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
        <h1 className="flex items-center gap-3 text-xl font-black sm:text-2xl"><Image src="/portal-brand.svg" alt="" width={38} height={38} className="rounded-lg" /> مساعد القرار الذكي</h1>
        <Link href="/admin" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-bold text-[#15395e] hover:bg-slate-50"><ArrowRight size={16} /> لوحة مدير النظام</Link>
      </div>
    </header>
    {!snapshot ? <div className="mx-auto mt-8 max-w-xl rounded-2xl bg-white p-6" role="status">
      {error || 'جارٍ التحقق من الصلاحية وتحميل المؤشرات…'}
      {error && <button className="mr-3 underline" onClick={() => { setError(''); setRevision(x => x + 1); }}>إعادة المحاولة</button>}
    </div> : <div className={`${workspace.layout} mx-auto max-w-7xl p-3 sm:p-5`}>
      <section className={`${workspace.panel} p-3 sm:p-5`} aria-label="المحادثة">
        <div ref={stage} className={robot.stage}
          data-state={reading !== null ? 'speaking' : listening ? 'listening' : history.length ? 'compact' : 'welcome'}>
          <div className={robot.scene} aria-hidden="true">
            <div className={robot.platform} />
            <div className={robot.avatar}>
              <div className={robot.head}>
                <div className={robot.visor}>
                  <div className={robot.eyes}><span /><span /></div>
                  <div className={robot.mouth}><span /><span /><span /><span /><span /></div>
                </div>
              </div>
              <div className={robot.lower}>
                <div className={robot.body}>
                  <Image src="/portal-brand.svg" alt="" width={44} height={44} className={robot.badge} />
                </div>
                <div className={robot.feet}><span /><span /></div>
              </div>
            </div>
          </div>
          <div className={robot.info}>
            <h2 className="text-xl font-black">روبوت رفاد</h2>
            <p className="mt-1 text-sm text-blue-100" role="status">
              {reading !== null ? 'أقرأ ملخص الإجابة…' : listening ? 'أستمع إلى سؤالك…' : history.length ? 'جاهز لسؤالك التالي' : 'اسألني عن الحضور والزيارات الإشرافية'}
            </p>
            <button type="button" className={robot.voiceButton} onClick={reading !== null ? stopReading : dictate}>
              {reading !== null ? <VolumeX size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
              {reading !== null ? 'إيقاف القراءة' : listening ? 'إيقاف الاستماع' : 'اسأل بالصوت'}
            </button>
          </div>
        </div>
        {!history.length && <button type="button" className="mb-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 text-start text-sm font-bold text-[#16477a]"
          onClick={() => ask(services[0].question)}><MessageCircle size={16} aria-hidden />{services[0].question}</button>}
        <div ref={log} role="log" tabIndex={history.length ? 0 : undefined} aria-label="الأسئلة والإجابات" className="max-h-[52vh] space-y-4 overflow-y-auto rounded-lg">
          {history.map(({ question: asked, answer }, index) => <article key={index} className="space-y-3">
            <p className="ms-auto w-fit max-w-full break-words rounded-xl bg-[#e6f0fb] px-4 py-3 font-semibold"><span className="sr-only">سؤالك </span>{asked}</p>
            <div className="rounded-xl border border-slate-200 p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-[#112d51]">روبوت رفاد</span>
                <button type="button" onClick={() => readAnswer(index, answer.text)}
                  className="flex min-h-11 items-center gap-1.5 rounded-lg bg-blue-50 px-2.5 py-2 text-sm font-bold text-[#112d51]"
                  aria-pressed={reading === index}>
                  {reading === index ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
                  {reading === index ? 'إيقاف القراءة' : 'استمع للملخص'}
                </button>
              </div>
              <p>{answer.text}</p>
              {!!answer.rows?.length && <div className={`${workspace.table} mt-3`} tabIndex={0} role="region" aria-label="جدول النتائج"><table className="w-full text-start text-sm">
                <thead className="bg-slate-100"><tr>{answer.headers?.map(label => <th scope="col" className="p-2" key={label}>{label}</th>)}</tr></thead>
                <tbody>{answer.rows.map((row, i) => <tr className="border-b border-slate-100" key={i}>
                  {row.map((cell, j) => <td className="p-2" key={j}>{cell}</td>)}</tr>)}</tbody>
              </table></div>}
              {answer.manage && <Link href="/admin/compliance/manage" className="mt-3 inline-block font-bold text-teal-800 underline">فتح إدارة الالتزام والامتثال</Link>}
              <p className="mt-3 text-xs text-slate-600">المصدر: الالتزام والامتثال · البيانات المتاحة من {snapshot.since} إلى {snapshot.date}</p>
            </div>
          </article>)}
        </div>
        <form className={`${workspace.composer} mt-4`} onSubmit={event => {
          event.preventDefault();
          ask(question);
          input.current?.focus();
        }}>
          <label htmlFor="question" className="text-sm font-bold">سؤالك لروبوت رفاد</label>
          <textarea ref={input} id="question" rows={2} placeholder="اكتب سؤالًا عن الحضور أو الزيارات…" maxLength={500} value={question}
            onChange={event => setQuestion(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" aria-pressed={listening} onClick={dictate}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-bold text-[#15395e]">
              <Mic size={18} aria-hidden />{listening ? 'إيقاف الإملاء' : 'إملاء صوتي'}
            </button>
            <button type="submit" disabled={!question.trim()}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#124e89] px-4 text-sm font-bold text-white hover:bg-[#0c3967] disabled:opacity-50">
              <Send size={17} aria-hidden /> إرسال السؤال
            </button>
          </div>
          {speechNotice && <p role="status" className="text-sm text-slate-700">{speechNotice}</p>}
        </form>
      </section>
      <aside className={`${workspace.panel} ${workspace.sidebar} p-4`}>
        <h2 className="mb-3 font-black">خدمات المساعد</h2>
        <nav aria-label="خدمات مساعد القرار" className={workspace.shortcuts}>
          {services.map(service => {
            const Icon = serviceIcons[service.id];
            return <button type="button" key={service.id} className={workspace.shortcut} onClick={() => {
              ask(service.question, service.id);
              input.current?.focus();
            }}><Icon size={18} aria-hidden />{service.label}</button>;
          })}
        </nav>
        <div className="mt-5 border-t border-slate-200 pt-4">
          <label htmlFor="attendance-target" className="block text-sm font-bold">مستهدف الحضور (%)</label>
          <input id="attendance-target" type="number" min="1" max="100" value={target} onChange={e => setTarget(e.target.value)}
            className="mt-2 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900" />
          <button type="button" className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-bold text-[#15568f] hover:bg-blue-50"
            onClick={() => { stopReading(); microphone.current?.abort(); setSnapshot(undefined); setHistory([]); setRevision(x => x + 1); }}>
            <RefreshCw size={16} aria-hidden /> تحديث البيانات
          </button>
        </div>
      </aside>
    </div>}
  </main>;
}
