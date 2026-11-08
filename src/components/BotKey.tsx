import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../supabase';
import { errorText } from '../lib/format';
import { Modal, useFeedback } from './Feedback';
import Icon from './Icon';

export interface BotQuota {
  free_left: number;
  has_key: boolean;
  masked: string | null;
  used_today: number | null;
  daily_limit: number | null;
  key_error: string | null;
  resting: boolean | null;
}

/** Free messages left today on the shared keys, and my own key's state (bot_my_quota). */
export function useBotQuota() {
  const [quota, setQuota] = useState<BotQuota | null>(null);
  const reloadQuota = useCallback(async () => {
    const { data } = await supabase.rpc('bot_my_quota');
    setQuota(((Array.isArray(data) ? data[0] : data) as BotQuota | null) ?? null);
  }, []);
  useEffect(() => {
    reloadQuota();
  }, [reloadQuota]);
  return { quota, reloadQuota };
}

const AI_STUDIO = 'https://aistudio.google.com/apikey';

/** Asks Google itself whether the key works. 'unknown' when the check can't be made (blocked, offline): saving still goes on. */
async function checkKey(key: string): Promise<'ok' | 'bad' | 'unknown'> {
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(key)}`);
    if (r.ok) return 'ok';
    return r.status === 400 || r.status === 403 || r.status === 401 ? 'bad' : 'unknown';
  } catch {
    return 'unknown';
  }
}

const STEP_TITLES = ['מה זה ולמה', 'פותחים את האתר של Google', 'יוצרים מפתח', 'מדביקים כאן'];

/** A four-step wizard to a free Google AI Studio key: what it is, where to go, what to press, where to paste (with a check). */
export function KeyGuide({ onSaved, compact }: { onSaved: () => void; compact?: boolean }) {
  const { toast } = useFeedback();
  const [step, setStep] = useState(0);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // Keys start with AIza or (newer ones) AQ. so only the length and characters are checked here; Google decides.
  const looksRight = /^[0-9A-Za-z._-]{30,}$/.test(key.trim());

  async function save(e: FormEvent) {
    e.preventDefault();
    setProblem('');
    setBusy(true);
    const verdict = await checkKey(key.trim());
    if (verdict === 'bad') {
      setBusy(false);
      return setProblem('Google לא קיבלה את המפתח הזה. בדוק שהעתקת את כולו, בלי רווחים בהתחלה או בסוף, או צור מפתח חדש.');
    }
    const { error } = await supabase.rpc('ai_my_key_set', { p_key: key.trim() });
    setBusy(false);
    if (error) return toast(errorText(error), 'error');
    setKey('');
    toast(verdict === 'ok' ? 'המפתח נבדק ונשמר. אפשר להמשיך לכתוב לבוט.' : 'המפתח נשמר (לא הצלחנו לבדוק אותו מול Google). אפשר להמשיך לכתוב לבוט.');
    onSaved();
  }

  return (
    <form className={`key-guide ${compact ? 'compact' : ''}`} onSubmit={save}>
      {!compact && (
        <>
          <strong><Icon name="lock" size={18} /> נגמרו ההודעות החינמיות של היום</strong>
          <p className="muted small">כדי להמשיך עם בוט צריך מפתח AI משלך. זה בחינם ולוקח שתי דקות. נעבור על זה יחד.</p>
        </>
      )}
      <p className="muted small" style={{ margin: '4px 0' }}>
        שלב {step + 1} מתוך {STEP_TITLES.length}: <b>{STEP_TITLES[step]}</b>
      </p>
      <div style={{ display: 'flex', gap: 4, margin: '0 0 10px' }} aria-hidden>
        {STEP_TITLES.map((_, i) => (
          <span key={i} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= step ? 'var(--primary)' : 'var(--divider)' }} />
        ))}
      </div>

      {step === 0 && (
        <div>
          <ul>
            <li><b>מה זה מפתח?</b> סיסמה קטנה שנותנת לבוט לדבר עם הבינה המלאכותית של Google בשמך. בלעדיה הבוט לא יכול לענות לך אחרי ההודעות החינמיות של היום.</li>
            <li><b>כמה זה עולה:</b> כלום. בלי כרטיס אשראי ובלי תשלום.</li>
            <li><b>למה לא סתם לתת לך:</b> לכל מפתח חינמי יש מכסה יומית, והמפתחות של האתר משותפים לכל הוועד. עם מפתח משלך, כל המכסה החינמית שלו נשמרת רק לך.</li>
            <li><b>מה עושים איתו:</b> שומרים אותו בשרת של האתר ומשתמשים בו רק כדי שהבוט יענה לך. לא לשום דבר אחר.</li>
            <li><b>מי רואה אותו:</b> חברים אחרים לא. מנהל-העל יכול לראות ולנהל אותו כדי לעזור אם משהו לא עובד (אפשר גם לשלוח לו את המפתח והוא יגדיר אותו בשבילך). אפשר למחוק אותו בכל רגע מהכפתור "המפתח שלי".</li>
            <li><b>מה Google יודעת עליך:</b> רק שחשבון Google שלך יצר מפתח. אין בזה כניסה לתיבת המייל או לקבצים שלך.</li>
          </ul>
        </div>
      )}

      {step === 1 && (
        <div>
          <p>לוחצים על הכפתור, והאתר של Google נפתח בלשונית חדשה. אם נתבקשים להתחבר, מתחברים עם חשבון Google, וכל חשבון רגיל מתאים (Gmail).</p>
          <p style={{ textAlign: 'center' }}>
            <a className="btn filled" href={AI_STUDIO} target="_blank" rel="noreferrer">פתיחת האתר של Google</a>
          </p>
          <p className="muted small">
            ייתכן ש-Google תבקש לאשר תנאי שימוש בפעם הראשונה: מאשרים ולוחצים Continue. אם האתר לא נפתח כי הוא חסום אצלך, אפשר לבקש ממי שיש לו
            מחשב פתוח להוציא את המפתח ולשלוח לך (או למנהל-העל).
          </p>
        </div>
      )}

      {step === 2 && (
        <div>
          <ol>
            <li>באתר של Google לוחצים על הכפתור <b dir="ltr">Create API key</b> (הכפתור הכחול, בדרך כלל למעלה בצד).</li>
            <li>אם שואלים באיזה פרויקט, בוחרים <b>"Create API key in new project"</b>, או הפרויקט שמוצע. לא משנה איזה.</li>
            <li>מופיע מפתח ארוך, שמתחיל בדרך כלל ב-<b dir="ltr">AIza</b> או ב-<b dir="ltr">AQ.</b> לוחצים על סמל ההעתקה לידו (שני ריבועים), או מסמנים אותו ומעתיקים.</li>
          </ol>
          <details className="key-why">
            <summary>אין לי את הכפתור, או משהו לא עובד</summary>
            <ul>
              <li>צריך חשבון Google רגיל של מי שמעל גיל 18. אם זה חשבון של בית ספר או ארגון, ייתכן שהוא חסום: נסה חשבון Gmail אחר.</li>
              <li>
                אם כתוב <b>"צריך לאשר תחילה את תנאי השימוש של Google Cloud"</b>: זה קורה בחשבון חדש. נכנסים ל-
                <a href="https://console.cloud.google.com" target="_blank" rel="noreferrer" dir="ltr">console.cloud.google.com</a>, מאשרים את התנאים,
                וחוזרים ל-AI Studio ולוחצים שוב Create API key.
              </li>
              <li>אם מבקשים ליצור פרויקט ב-Google Cloud, יוצרים אחד (שם חופשי, בלי כרטיס אשראי) וחוזרים.</li>
              <li>כבר יש מפתח ברשימה? אפשר להשתמש בו, ללחוץ על המפתח ולהעתיק.</li>
            </ul>
          </details>
        </div>
      )}

      {step === 3 && (
        <div>
          <p>מדביקים כאן את המפתח שהעתקת. אנחנו נבדוק מול Google שהוא עובד, ואז נשמור אותו.</p>
          <div className="row gap">
            <input className="grow" dir="ltr" value={key} onChange={(e) => { setKey(e.target.value); setProblem(''); }} placeholder="AIza… / AQ.…" aria-label="המפתח" autoFocus />
            <button className="btn filled" disabled={busy || key.trim().length < 20}>{busy ? 'בודק…' : 'בדיקה ושמירה'}</button>
          </div>
          {key.trim() && !looksRight && <p className="muted small">המפתח ארוך (כ-39 תווים ומעלה), בלי רווחים. בדוק שהעתקת את כולו.</p>}
          {problem && <p className="small" style={{ color: 'var(--danger)' }} dir="auto">{problem}</p>}
        </div>
      )}

      <div className="dialog-actions" style={{ marginTop: 12 }}>
        {step > 0 && <button type="button" className="btn text" onClick={() => setStep(step - 1)}>הקודם</button>}
        {step < STEP_TITLES.length - 1 && <button type="button" className="btn filled" onClick={() => setStep(step + 1)}>{step === 0 ? 'הבנתי, מתחילים' : 'הבא'}</button>}
      </div>
    </form>
  );
}

/** My own key: usage today, last error, replace or remove. */
export function MyKeyDialog({ quota, onClose, onChanged }: { quota: BotQuota; onClose: () => void; onChanged: () => void }) {
  const { toast, confirm } = useFeedback();
  const [replacing, setReplacing] = useState(false);

  async function remove() {
    if (!(await confirm({ title: 'מחיקת המפתח שלך', body: 'אחרי המחיקה תחזור למכסה החינמית של היום.', confirmLabel: 'מחיקה', danger: true }))) return;
    const { error } = await supabase.rpc('ai_my_key_remove');
    if (error) return toast(errorText(error), 'error');
    onChanged();
    onClose();
  }

  return (
    <Modal title="המפתח שלי לבוט" onClose={onClose}>
      {quota.has_key && !replacing ? (
        <div className="form-stack">
          <p>
            המפתח <span dir="ltr">{quota.masked}</span> משמש לשיחות שלך עם בוט. היום: {quota.used_today ?? 0} מתוך {quota.daily_limit}.
          </p>
          {quota.resting && <p className="muted small">המפתח נח כרגע אחרי שגיאה או עומס, ויחזור לעבוד לבד.</p>}
          {quota.key_error && <p className="small" style={{ color: 'var(--danger)' }} dir="auto">שגיאה אחרונה מ-Google: {quota.key_error}</p>}
          <div className="dialog-actions">
            <button className="btn text danger" onClick={remove}>מחיקה</button>
            <button className="btn tonal" onClick={() => setReplacing(true)}>החלפת מפתח</button>
          </div>
        </div>
      ) : (
        <>
          {!quota.has_key && (
            <p className="muted">
              נשארו לך היום {quota.free_left} הודעות חינם לבוט. עם מפתח משלך (חינם) אפשר לכתוב לו בלי המגבלה הזו.
            </p>
          )}
          <KeyGuide compact onSaved={() => { onChanged(); onClose(); }} />
        </>
      )}
    </Modal>
  );
}
