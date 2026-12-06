import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { appUrl, supabase } from '../supabase';
import { errorText, timeAgo } from '../lib/format';
import { Modal, useFeedback } from './Feedback';
import Icon from './Icon';

interface Board {
  id: number;
  token: string;
  title: string;
  created_at: string;
  mode: 'open' | 'code';
  access_code: string | null;
  people: number;
  open_tasks: number;
  done_tasks: number;
}

const linkOf = (token: string) => `${appUrl()}#/t/${token}`;
const randomCode = () => String(Math.floor(100000 + Math.random() * 900000));

function AccessDialog({ board, onClose, onSaved }: { board: Board; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback();
  const [code, setCode] = useState(board.access_code ?? '');
  const [withCode, setWithCode] = useState(board.mode === 'code');
  async function save() {
    const { error } = await supabase.rpc('task_board_set_access', { p_id: board.id, p_mode: withCode ? 'code' : 'open', p_code: withCode ? code.trim() : null });
    if (error) return toast(errorText(error), 'error');
    toast('הכניסה עודכנה. מי שכבר בפנים נשאר.');
    onSaved();
    onClose();
  }
  return (
    <Modal title={`כניסה ל"${board.title}"`} onClose={onClose}>
      <label className="row gap"><input type="checkbox" checked={withCode} onChange={(e) => { setWithCode(e.target.checked); if (e.target.checked && !code) setCode(randomCode()); }} /> <span>לדרוש קוד לוח בכניסה</span></label>
      {withCode && <input className="side-name" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} placeholder="לפחות 4 תווים" />}
      <div className="dialog-actions">
        <button className="btn text" onClick={onClose}>ביטול</button>
        <button className="btn filled" onClick={save}>שמירה</button>
      </div>
    </Modal>
  );
}

/** Owner only: task boards by secret link (a standalone page; people join with a nickname and a personal code). */
export default function TaskBoardsAdmin() {
  const { toast, confirm } = useFeedback();
  const [list, setList] = useState<Board[] | null>(null);
  const [title, setTitle] = useState('');
  const [withCode, setWithCode] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Board | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('task_board_list');
    if (error) toast(errorText(error), 'error');
    setList((data as Board[]) ?? []);
  }, [toast]);
  useEffect(() => {
    load();
  }, [load]);

  async function copy(b: { token: string; mode: string; access_code: string | null }) {
    const text = b.mode === 'code' ? `${linkOf(b.token)}\nקוד הלוח: ${b.access_code}` : linkOf(b.token);
    await navigator.clipboard.writeText(text);
    toast(b.mode === 'code' ? 'הקישור והקוד הועתקו.' : 'הקישור הועתק.');
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { data, error } = await supabase.rpc('task_board_create', { p_title: title.trim(), p_mode: withCode ? 'code' : 'open', p_code: withCode ? code.trim() : null });
    setBusy(false);
    if (error) return toast(errorText(error), 'error');
    setTitle('');
    await load();
    copy({ token: data as string, mode: withCode ? 'code' : 'open', access_code: code.trim() });
    setWithCode(false);
    setCode('');
  }

  async function close(b: Board) {
    if (!(await confirm({ title: `סגירת "${b.title}"`, body: 'הלוח, כל המשימות, הצ\'אטים והמשתמשים בו יימחקו לצמיתות, והקישור יפסיק לעבוד.', confirmLabel: 'סגירה ומחיקה', danger: true }))) return;
    const { error } = await supabase.rpc('task_board_close', { p_id: b.id });
    if (error) return toast(errorText(error), 'error');
    load();
  }

  return (
    <section className="card-section">
      <div className="section-head"><h2>לוח משימות בקישור</h2></div>
      <p className="muted small">
        דף משימות עצמאי בקישור סודי, שלא מוביל לשום מקום אחר באתר ולא דורש חשבון. כל משתתף בוחר כינוי וקוד אישי. משימה שהוא לוקח עוברת
        לדף שלו, אפשר להזמין מישהו אחר לבצע משימה, לפתוח צ'אט פרטי, ולראות דף "מי אחראי על מה". כשאתה נכנס ללוח כשאתה מחובר כמנהל-העל,
        אתה מנהל הלוח (עריכה ומחיקה של כל משימה, הסרת משתתפים ומינוי מנהלים נוספים).
      </p>
      <form className="form-stack side-create" onSubmit={create}>
        <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="שם הלוח (למשל: הכנות לשבת ישיבה)" />
        <label className="row gap"><input type="checkbox" checked={withCode} onChange={(e) => { setWithCode(e.target.checked); if (e.target.checked && !code) setCode(randomCode()); }} /> <span>לדרוש גם קוד לוח (מומלץ לשלוח אותו בנפרד מהקישור)</span></label>
        {withCode && (
          <div className="row gap">
            <input className="grow" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} placeholder="קוד הלוח (לפחות 4 תווים)" />
            <button type="button" className="btn text small" onClick={() => setCode(randomCode())}>קוד חדש</button>
          </div>
        )}
        <div className="row"><button className="btn filled" disabled={busy || !title.trim()}>פתיחה והעתקת קישור</button></div>
      </form>
      {list === null ? (
        <div className="spinner" />
      ) : list.length === 0 ? (
        <div className="empty-inline small"><Icon name="checklist" /><span>אין לוחות משימות פתוחים.</span></div>
      ) : (
        <ul className="list">
          {list.map((b) => (
            <li key={b.id} className="list-row static">
              <div className="list-main">
                <div className="list-title">{b.title}</div>
                <div className="list-sub">
                  {b.mode === 'code' ? `קוד הלוח: ${b.access_code}` : 'קישור בלבד'} · {b.people} משתתפים · {b.open_tasks} פתוחות · {b.done_tasks} בוצעו · נפתח {timeAgo(b.created_at)}
                </div>
              </div>
              <div className="row gap wrap">
                <a className="btn text small" href={linkOf(b.token)} target="_blank" rel="noreferrer">פתיחה</a>
                <button className="btn text small" onClick={() => copy(b)}><Icon name="link" size={16} /> קישור</button>
                <button className="btn text small" onClick={() => setEditing(b)}><Icon name="lock" size={16} /> כניסה</button>
                <button className="btn text small danger" onClick={() => close(b)}>סגירה</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <AccessDialog board={editing} onClose={() => setEditing(null)} onSaved={load} />}
    </section>
  );
}
