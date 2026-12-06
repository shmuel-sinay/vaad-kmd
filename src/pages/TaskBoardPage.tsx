import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { supabase } from '../supabase';
import { clockTime, colorFor, dayLabel, errorText, initials, timeAgo } from '../lib/format';
import Icon from '../components/Icon';
import { Modal, useFeedback } from '../components/Feedback';
import { askPermission, beep, getMode, getSound, notifySupported, permission, setMode, setSound, systemNotify, type NotifyMode } from '../lib/taskNotify';

interface Info {
  title: string;
  mode: 'open' | 'code';
  people: number;
  my_id: number | null;
  my_nick: string | null;
  is_manager: boolean;
}
interface Person {
  id: number;
  nick: string;
  is_manager: boolean;
  seen_at: string;
  created_at: string;
  done: number;
  active: number;
  created: number;
}
interface Task {
  id: number;
  title: string;
  body: string;
  priority: 'normal' | 'urgent';
  due_date: string | null;
  created_by: number | null;
  creator_nick: string;
  assignee_id: number | null;
  status: 'open' | 'taken' | 'done';
  created_at: string;
  taken_at: string | null;
  done_at: string | null;
  comments: number;
}
interface Invite {
  id: number;
  task_id: number;
  from_id: number | null;
  to_id: number;
  note: string;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
}
interface LogRow {
  id: number;
  task_id: number | null;
  nick: string;
  action: string;
  task_title: string | null;
  created_at: string;
  can_undo: boolean;
  undone: boolean;
}
interface Data {
  people: Person[];
  tasks: Task[];
  invites: Invite[];
  log: LogRow[];
  unread: number;
  announcements: Ann[];
}
interface Ann {
  id: number;
  author_nick: string;
  body: string;
  urgent: boolean;
  created_at: string;
  read_by_me: boolean;
  reads: number;
  /** Managers only. */
  readers: string[] | null;
}
interface Convo {
  other_id: number;
  last_body: string;
  last_at: string;
  last_mine: boolean;
  unread: number;
}
interface Dm {
  id: number;
  mine: boolean;
  body: string;
  task_id: number | null;
  created_at: string;
  read_at: string | null;
}
interface Comment {
  id: number;
  nick: string;
  body: string;
  created_at: string;
  mine: boolean;
}
type Tab = 'board' | 'news' | 'mine' | 'chats' | 'who' | 'log';
type Filter = 'all' | 'open' | 'taken' | 'done';

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k) ?? '';
    } catch {
      return '';
    }
  },
  set: (k: string, v: string) => {
    try {
      if (v) localStorage.setItem(k, v);
      else localStorage.removeItem(k);
    } catch {
      /* private mode: asked again next time */
    }
  },
};
const NICK_KEY = 'task-board-nick';
const POINTS_PER_TASK = 10;

const today = () => new Date().toISOString().slice(0, 10);
const dueLabel = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric' });
const overdue = (t: Task) => t.status !== 'done' && !!t.due_date && t.due_date < today();
const STATUS_LABEL = { open: 'פנויה', taken: 'בטיפול', done: 'בוצעה' } as const;

function Initials({ name, size = 28 }: { name: string; size?: number }) {
  return (
    <span className="avatar" style={{ width: size, height: size, background: colorFor(name), fontSize: size * 0.4, flexShrink: 0 }}>
      {initials(name)}
    </span>
  );
}

const UNDO_NAMES: Record<string, string> = {
  added: 'הוספת משימה', edited: 'עדכון', deleted: 'מחיקה', took: 'לקיחה', released: 'החזרה ללוח', done: 'סימון בוצע',
  reopened: 'סימון לא בוצע', invited: 'הזמנה', accepted: 'קבלת הזמנה', declined: 'דחיית הזמנה', commented: 'תגובה',
  removed: 'הסרה מהלוח', joined: 'הצטרפות', announced: 'הודעה לכולם',
};

function logText(l: LogRow): string {
  const t = l.task_title ? `"${l.task_title}"` : '';
  const [kind, extra] = l.action.split(':');
  switch (kind) {
    case 'joined': return `${l.nick} הצטרף ללוח`;
    case 'added': return `${l.nick} הוסיף את המשימה ${t}`;
    case 'edited': return `${l.nick} עדכן את המשימה ${t}`;
    case 'deleted': return `${l.nick} מחק את המשימה ${t}`;
    case 'took': return `${l.nick} לקח את המשימה ${t}`;
    case 'released': return `${l.nick} החזיר ללוח את המשימה ${t}`;
    case 'done': return `${l.nick} סיים את המשימה ${t}`;
    case 'reopened': return `${l.nick} פתח מחדש את המשימה ${t}`;
    case 'invited': return `${l.nick} הזמין את ${extra} למשימה ${t}`;
    case 'accepted': return `${l.nick} קיבל הזמנה למשימה ${t}`;
    case 'declined': return `${l.nick} דחה הזמנה למשימה ${t}`;
    case 'commented': return `${l.nick} הגיב על המשימה ${t}`;
    case 'removed': return `${l.nick} הסיר את ${extra} מהלוח`;
    case 'undid': return `${l.nick} ביטל פעולה (${UNDO_NAMES[extra] ?? extra})${l.task_title ? `: ${l.task_title}` : ''}`;
    case 'announced': return `${extra === 'urgent' ? 'הודעה דחופה' : 'הודעה לכולם'} מ${l.nick}: ${l.task_title ?? ''}`;
    default: return `${l.nick}: ${l.action} ${t}`;
  }
}

/**
 * #/t/<token>: a standalone task board. It leads nowhere else on the site and needs no site account: each person joins
 * with a nickname and a personal code (the same pair logs him in on any device). Polls the board every few seconds.
 */
export default function TaskBoardPage({ token }: { token: string }) {
  const keyName = `task-key-${token}`;
  const { toast, confirm } = useFeedback();
  const [boardKey, setBoardKey] = useState(() => store.get(keyName));
  const [info, setInfo] = useState<Info | null | undefined>(undefined);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('board');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [openTask, setOpenTask] = useState<number | null>(null);
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const [inviting, setInviting] = useState<Task | null>(null);
  const [account, setAccount] = useState(false);
  const [chat, setChat] = useState<{ id: number; task: number | null } | null>(null);
  // Notifications: what was already seen, and how many came while the tab was hidden.
  const [notifyMode, setNotifyMode] = useState<NotifyMode>(getMode);
  const [bellOpen, setBellOpen] = useState(false);
  const [annLater, setAnnLater] = useState<number[]>([]);
  const [annWriting, setAnnWriting] = useState(false);
  const [offerDismissed, setOfferDismissed] = useState(() => store.get('task-notify-offer') === '1');
  const seenLog = useRef<number | null>(null);
  const seenUnread = useRef<number | null>(null);
  const hiddenCount = useRef(0);
  const ctx = useRef({ meId: null as number | null, nick: '', tab: 'board' as Tab, chat: null as { id: number } | null, mode: notifyMode, title: '' });
  ctx.current = { meId: info?.my_id ?? null, nick: info?.my_nick ?? '', tab, chat, mode: notifyMode, title: info?.title ?? '' };
  useEffect(() => {
    const on = () => {
      if (!document.hidden) {
        hiddenCount.current = 0;
        if (ctx.current.title) document.title = ctx.current.title;
      }
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const loadInfo = useCallback(async () => {
    const { data: d, error: e } = await supabase.rpc('task_board_info', { p_token: token, p_key: boardKey || null });
    if (e) return setError(errorText(e));
    const row = (Array.isArray(d) ? d[0] : d) as Info | undefined;
    setInfo(row ?? null);
    if (row) document.title = row.title;
  }, [token, boardKey]);
  useEffect(() => {
    loadInfo();
  }, [loadInfo]);

  const joined = !!info?.my_nick;
  const meId = info?.my_id ?? null;
  const isManager = !!info?.is_manager;

  function logout() {
    store.set(keyName, '');
    setBoardKey('');
    setData(null);
  }

  /** In the page when it is in view; a system notification and a count in the tab title when it is not. */
  const alertUser = useCallback(
    (title: string, body: string, tag: string) => {
      if (document.hidden) {
        hiddenCount.current += 1;
        document.title = `(${hiddenCount.current}) ${ctx.current.title}`;
        systemNotify(title, body, tag);
      } else {
        toast(body ? `${title}: ${body}` : title);
      }
      beep();
    },
    [toast],
  );

  /** Compares a fresh poll with what was already seen and announces what is new (never on the first load). */
  const detect = useCallback(
    async (d: Data) => {
      const c = ctx.current;
      const first = seenLog.current === null;
      const fresh = first ? [] : d.log.filter((l) => l.id > seenLog.current!).reverse();
      seenLog.current = Math.max(seenLog.current ?? 0, 0, ...d.log.map((l) => l.id));
      const prevUnread = seenUnread.current;
      seenUnread.current = d.unread;
      if (first || c.mode === 'off') return;
      let shown = 0;
      let extra = 0;
      for (const l of fresh) {
        if (l.nick === c.nick) continue;
        const [kind, target] = l.action.split(':');
        const t = d.tasks.find((x) => x.id === l.task_id);
        const mineTask = !!t && (t.assignee_id === c.meId || t.created_by === c.meId);
        const relevant =
          kind === 'added' ||
          kind === 'announced' ||
          (kind === 'invited' && target === c.nick) ||
          (['commented', 'took', 'done', 'released', 'accepted', 'declined', 'edited', 'reopened', 'undid'].includes(kind) && mineTask);
        if (!relevant && c.mode !== 'all') continue;
        if (shown < 3) alertUser(c.title, logText(l), `log-${l.id}`);
        else extra += 1;
        shown += 1;
      }
      if (extra) alertUser(c.title, `ועוד ${extra} עדכונים בלוח`, 'log-more');
      if (prevUnread !== null && d.unread > prevUnread) {
        const { data: list } = await supabase.rpc('task_dm_list', { p_token: token, p_key: boardKey });
        for (const cv of (list as Convo[]) ?? []) {
          if (!cv.unread || cv.last_mine) continue;
          if (!document.hidden && c.tab === 'chats' && c.chat?.id === cv.other_id) continue;
          const who = d.people.find((p) => p.id === cv.other_id)?.nick ?? '';
          alertUser(`הודעה מ${who}`, cv.last_body, `dm-${cv.other_id}`);
        }
      }
    },
    [token, boardKey, alertUser],
  );

  const load = useCallback(async () => {
    const { data: d } = await supabase.rpc('task_board_data', { p_token: token, p_key: boardKey });
    if (d === null) return logout();
    if (d) {
      setData(d as Data);
      detect(d as Data);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, boardKey, detect]);
  useEffect(() => {
    if (!joined) return;
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [joined, load]);

  /** Runs a board action, shows its error, and refreshes. */
  const act = useCallback(
    async (fn: string, args: Record<string, unknown>, done?: string) => {
      const { error: e } = await supabase.rpc(fn, { p_token: token, p_key: boardKey, ...args });
      if (e) {
        if ((e as { code?: string }).code === '42501' && /להתחבר/.test(e.message)) logout();
        toast(errorText(e), 'error');
        return false;
      }
      if (done) toast(done);
      load();
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, boardKey, load, toast],
  );

  const people = useMemo(() => new Map((data?.people ?? []).map((p) => [p.id, p])), [data]);
  const nickOf = (id: number | null) => (id == null ? null : people.get(id)?.nick ?? 'משתמש שהוסר');
  const tasks = data?.tasks ?? [];
  const myInvites = (data?.invites ?? []).filter((i) => i.to_id === meId && i.status === 'pending');

  if (info === undefined && !error) return <div className="auth-screen"><div className="spinner" /></div>;
  if (!info) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <span className="status-icon bad"><Icon name="link" size={32} /></span>
          <h1 className="auth-title">הלוח לא זמין</h1>
          <p className="auth-sub">{error || 'הקישור שגוי, או שהלוח כבר נסגר.'}</p>
        </div>
      </div>
    );
  }
  if (!joined) return <JoinScreen token={token} info={info} onJoined={(k) => { store.set(keyName, k); setBoardKey(k); }} />;

  const nick = info.my_nick!;
  const task = openTask != null ? tasks.find((t) => t.id === openTask) ?? null : null;

  const canEdit = (t: Task) => isManager || t.created_by === meId || t.assignee_id === meId;
  const canDelete = (t: Task) => isManager || t.created_by === meId;
  const canInvite = (t: Task) => t.status !== 'done' && (t.assignee_id == null || t.assignee_id === meId || t.created_by === meId || isManager);

  async function take(t: Task) {
    await act('task_take', { p_task: t.id }, 'המשימה עברה לדף שלך. לקחת בטעות? יש כפתור "לקחתי בטעות" על המשימה');
  }
  async function release(t: Task) {
    if (!justTaken(t, meId) && !(await confirm({ title: 'להחזיר את המשימה ללוח?', body: 'היא תחזור להיות פנויה, וכל אחד יוכל לקחת אותה.', confirmLabel: 'החזרה ללוח' }))) return;
    await act('task_release', { p_task: t.id }, 'המשימה חזרה ללוח');
  }
  async function setDone(t: Task, done: boolean) {
    await act('task_set_done', { p_task: t.id, p_done: done }, done ? `כל הכבוד! +${POINTS_PER_TASK} נקודות` : 'המשימה נפתחה מחדש');
  }
  async function remove(t: Task) {
    if (!(await confirm({ title: `מחיקת "${t.title}"`, body: 'המשימה, התגובות וההזמנות שלה יימחקו.', confirmLabel: 'מחיקה', danger: true }))) return;
    if (await act('task_delete', { p_task: t.id }, 'המשימה נמחקה')) setOpenTask(null);
  }

  async function undo(l: LogRow) {
    const heavy = /^(added|deleted|removed|joined)/.test(l.action);
    if (heavy && !(await confirm({ title: 'לבטל את הפעולה?', body: logText(l), confirmLabel: 'ביטול הפעולה', danger: /^(added|joined)/.test(l.action) }))) return;
    await act('task_undo', { p_log: l.id }, 'הפעולה בוטלה');
  }

  function openChat(id: number, taskId: number | null = null) {
    setChat({ id, task: taskId });
    setOpenTask(null);
    setTab('chats');
  }
  const handlers = { take, release, setDone, remove, open: (t: Task) => setOpenTask(t.id), invite: setInviting, edit: setEditing, chat: openChat };
  const perms = { meId, isManager, canEdit, canDelete, canInvite };

  const visible = tasks.filter((t) => (filter === 'all' || t.status === filter) && (!query.trim() || `${t.title} ${t.body}`.includes(query.trim())));
  const sorted = [...visible].sort((a, b) => {
    const rank = (t: Task) => (t.status === 'done' ? 2 : t.status === 'taken' ? 1 : 0);
    return rank(a) - rank(b) || (b.priority === 'urgent' ? 1 : 0) - (a.priority === 'urgent' ? 1 : 0) || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || b.id - a.id;
  });
  const unreadAnns = (data?.announcements ?? []).filter((a) => !a.read_by_me);
  const popAnn = [...unreadAnns].reverse().find((a) => !annLater.includes(a.id)) ?? null;
  const markRead = (a: Ann) => act('task_ann_read', { p_id: a.id });
  const counts = { all: tasks.length, open: tasks.filter((t) => t.status === 'open').length, taken: tasks.filter((t) => t.status === 'taken').length, done: tasks.filter((t) => t.status === 'done').length };

  return (
    <div className="side-app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="checklist" size={22} /></span>
          <span className="brand-name">{info.title}</span>
        </div>
        <span className="grow" />
        <button className="icon-btn" onClick={() => setBellOpen(true)} title="התראות" aria-label="התראות">
          <Icon name={notifyMode === 'off' ? 'notifications_off' : 'notifications'} size={22} />
        </button>
        <button className="chip-btn" onClick={() => setAccount(true)} title="החשבון שלי בלוח">
          {isManager && <Icon name="shield_person" size={16} />} {nick}
        </button>
        <Initials name={nick} size={34} />
      </header>
      <main className="main side-main">
        <section className="pane tb-pane">
          <nav className="tabs tb-tabs" role="tablist">
            <button className={tab === 'board' ? 'on' : ''} onClick={() => setTab('board')} role="tab"><Icon name="checklist" size={20} /> לוח המשימות</button>
            <button className={tab === 'news' ? 'on' : ''} onClick={() => setTab('news')} role="tab">
              <Icon name="campaign" size={20} /> הודעות
              {unreadAnns.length > 0 && <span className="badge-count">{unreadAnns.length}</span>}
            </button>
            <button className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')} role="tab">
              <Icon name="assignment_ind" size={20} /> הדף שלי
              {myInvites.length > 0 && <span className="badge-count">{myInvites.length}</span>}
            </button>
            <button className={tab === 'chats' ? 'on' : ''} onClick={() => setTab('chats')} role="tab">
              <Icon name="chat" size={20} /> צ'אטים
              {(data?.unread ?? 0) > 0 && <span className="badge-count">{data!.unread}</span>}
            </button>
            <button className={tab === 'who' ? 'on' : ''} onClick={() => setTab('who')} role="tab"><Icon name="group" size={20} /> מי אחראי על מה</button>
            <button className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')} role="tab"><Icon name="schedule" size={20} /> פעילות</button>
          </nav>
          <div className="tb-body">
            {notifySupported() && permission() === 'default' && notifyMode !== 'off' && !offerDismissed && (
              <div className="tb-offer">
                <Icon name="notifications" size={20} />
                <span className="grow">לקבל התראה כשכותבים לך, מזמינים אותך או נוספת משימה, גם כשהלשונית ברקע?</span>
                <button className="btn filled small" onClick={async () => { await askPermission(); setOfferDismissed(true); store.set('task-notify-offer', '1'); }}>הפעלת התראות</button>
                <button className="btn text small" onClick={() => { setOfferDismissed(true); store.set('task-notify-offer', '1'); }}>לא עכשיו</button>
              </div>
            )}
            {!data ? (
              <div className="spinner" />
            ) : tab === 'board' ? (
              <>
                {unreadAnns.map((a) => (
                  <div key={a.id} className={`tb-ann-banner ${a.urgent ? 'urgent' : ''}`}>
                    <Icon name="campaign" size={22} />
                    <div className="grow tb-wrap"><b>{a.urgent ? 'הודעה דחופה' : 'הודעה לכולם'} מ{a.author_nick}:</b> {a.body}</div>
                    <button className="btn tonal small" onClick={() => markRead(a)}><Icon name="check" size={18} /> קראתי</button>
                  </div>
                ))}
                <div className="tb-toolbar">
                  <button className="btn filled" onClick={() => setEditing('new')}><Icon name="add" size={20} /> משימה חדשה</button>
                  <div className="chips">
                    {(['all', 'open', 'taken', 'done'] as Filter[]).map((f) => (
                      <button key={f} className={`chip-btn ${filter === f ? 'on' : ''}`} onClick={() => setFilter(f)}>
                        {f === 'all' ? 'הכל' : f === 'open' ? 'פנויות' : f === 'taken' ? 'בטיפול' : 'בוצעו'} ({counts[f]})
                      </button>
                    ))}
                  </div>
                  <input className="tb-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="חיפוש משימה" />
                </div>
                {sorted.length === 0 ? (
                  <div className="empty-state">
                    <Icon name="task_alt" size={48} />
                    <h2>{tasks.length ? 'אין משימות שמתאימות לסינון' : 'עוד אין משימות'}</h2>
                    {!tasks.length && <p className="muted">לחצו על "משימה חדשה" כדי להוסיף את הראשונה.</p>}
                  </div>
                ) : (
                  <div className="tb-grid">
                    {sorted.map((t) => <TaskCard key={t.id} t={t} nickOf={nickOf} perms={perms} h={handlers} />)}
                  </div>
                )}
              </>
            ) : tab === 'news' ? (
              <NewsPage anns={data.announcements} people={data.people.length} isManager={isManager} onWrite={() => setAnnWriting(true)} onRead={markRead} act={act} confirm={confirm} />
            ) : tab === 'mine' ? (
              <MyPage data={data} meId={meId!} nickOf={nickOf} tasks={tasks} perms={perms} h={handlers} act={act} />
            ) : tab === 'chats' ? (
              <ChatsPage token={token} boardKey={boardKey} data={data} meId={meId!} nickOf={nickOf} chat={chat} setChat={setChat} onOpenTask={(id) => setOpenTask(id)} onRead={load} />
            ) : tab === 'who' ? (
              <WhoPage data={data} meId={meId!} isManager={isManager} nickOf={nickOf} onOpen={(t) => setOpenTask(t.id)} onChat={openChat} act={act} confirm={confirm} />
            ) : (
              <ul className="list tb-log">
                {data.log.length === 0 && <li className="muted small">עוד אין פעילות.</li>}
                {isManager && <li className="muted small tb-log-hint">כמנהל הלוח אפשר לבטל כל פעולה מכאן. שינויים באותה משימה מבטלים מהחדש לישן.</li>}
                {data.log.map((l) => (
                  <li key={l.id} className={`list-row static ${l.undone ? 'tb-undone' : ''}`}>
                    <Initials name={l.nick} size={30} />
                    <div className="list-main">
                      {l.task_id && tasks.some((t) => t.id === l.task_id) ? (
                        <button className="tb-link" onClick={() => setOpenTask(l.task_id)}>{logText(l)}</button>
                      ) : (
                        <div className="list-title tb-wrap">{logText(l)}</div>
                      )}
                      <div className="list-sub">{timeAgo(l.created_at)}{l.undone && ' · בוטל'}</div>
                    </div>
                    {isManager && l.can_undo && (
                      <button className="btn text small" onClick={() => undo(l)} title="ביטול הפעולה הזאת"><Icon name="undo" size={16} /> ביטול</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>
      {task && <TaskDialog t={task} token={token} boardKey={boardKey} nickOf={nickOf} perms={perms} h={handlers} invites={data?.invites ?? []} onClose={() => setOpenTask(null)} onChanged={load} />}
      {editing && <EditDialog task={editing === 'new' ? null : editing} act={act} onClose={() => setEditing(null)} />}
      {inviting && <InviteDialog t={inviting} people={data?.people ?? []} meId={meId!} act={act} onClose={() => setInviting(null)} />}
      {popAnn && !annWriting && (
        <Modal title={popAnn.urgent ? 'הודעה דחופה לכולם' : 'הודעה לכולם'} onClose={() => setAnnLater((l) => [...l, popAnn.id])}>
          <div className={`tb-ann-pop ${popAnn.urgent ? 'urgent' : ''}`}>
            <Icon name="campaign" size={36} />
            <p className="tb-ann-body">{popAnn.body}</p>
            <p className="muted small">מאת {popAnn.author_nick} · {timeAgo(popAnn.created_at)}</p>
          </div>
          <div className="dialog-actions">
            <button className="btn text" onClick={() => setAnnLater((l) => [...l, popAnn.id])}>אחר כך</button>
            <button className="btn filled" onClick={() => markRead(popAnn)}><Icon name="check" size={18} /> קראתי</button>
          </div>
        </Modal>
      )}
      {annWriting && <AnnDialog act={act} people={data?.people.length ?? 0} onClose={() => setAnnWriting(false)} />}
      {bellOpen && <NotifyDialog mode={notifyMode} onMode={(m) => { setMode(m); setNotifyMode(m); }} onClose={() => setBellOpen(false)} />}
      {account && <AccountDialog nick={nick} act={act} onClose={() => setAccount(false)} onLogout={logout} onRenamed={loadInfo} />}
    </div>
  );
}

type Act = (fn: string, args: Record<string, unknown>, done?: string) => Promise<boolean>;
interface Perms {
  meId: number | null;
  isManager: boolean;
  canEdit: (t: Task) => boolean;
  canDelete: (t: Task) => boolean;
  canInvite: (t: Task) => boolean;
}
interface Handlers {
  take: (t: Task) => void;
  release: (t: Task) => void;
  setDone: (t: Task, done: boolean) => void;
  remove: (t: Task) => void;
  open: (t: Task) => void;
  invite: (t: Task) => void;
  edit: (t: Task) => void;
  chat: (personId: number, taskId?: number | null) => void;
}

function Tags({ t, nickOf }: { t: Task; nickOf: (id: number | null) => string | null }) {
  return (
    <div className="tb-tags">
      <span className={`tb-tag st-${t.status}`}>{STATUS_LABEL[t.status]}</span>
      {t.priority === 'urgent' && t.status !== 'done' && <span className="tb-tag urgent"><Icon name="flag" size={14} /> דחוף</span>}
      {t.due_date && <span className={`tb-tag ${overdue(t) ? 'late' : ''}`}><Icon name="calendar_month" size={14} /> {overdue(t) ? 'באיחור · ' : ''}{dueLabel(t.due_date)}</span>}
      {t.assignee_id != null && <span className="tb-tag"><Icon name="person" size={14} /> {nickOf(t.assignee_id)}</span>}
      {t.comments > 0 && <span className="tb-tag"><Icon name="chat" size={14} /> {t.comments}</span>}
    </div>
  );
}

/** Taken by me in the last 15 minutes: offered as "took it by mistake", undone in one tap. */
function justTaken(t: Task, meId: number | null): boolean {
  return t.status === 'taken' && t.assignee_id === meId && !!t.taken_at && Date.now() - new Date(t.taken_at).getTime() < 15 * 60_000;
}

/** The main actions for a task, by who is looking. */
function TaskActions({ t, perms, h, compact }: { t: Task; perms: Perms; h: Handlers; compact?: boolean }) {
  const mine = t.assignee_id === perms.meId;
  const out: ReactNode[] = [];
  if (t.status === 'open') out.push(<button key="take" className="btn tonal small" onClick={() => h.take(t)}><Icon name="check" size={16} /> אני לוקח</button>);
  if (t.status === 'taken' && (mine || perms.canEdit(t))) out.push(<button key="done" className="btn tonal small" onClick={() => h.setDone(t, true)}><Icon name="task_alt" size={16} /> בוצע</button>);
  if (t.status === 'open' && t.created_by === perms.meId && !compact) out.push(<button key="done2" className="btn text small" onClick={() => h.setDone(t, true)}><Icon name="task_alt" size={16} /> סמן כבוצע</button>);
  if (mine && t.status === 'done') out.push(<button key="notdone" className="btn text small" onClick={() => h.setDone(t, false)} title="המשימה תחזור אליך כמשימה בטיפול"><Icon name="undo" size={16} /> לא ביצעתי</button>);
  if (mine && t.status === 'taken') {
    const oops = justTaken(t, perms.meId);
    out.push(<button key="rel" className="btn text small" onClick={() => h.release(t)} title="המשימה תחזור להיות פנויה בלוח"><Icon name="undo" size={16} /> {oops ? 'לקחתי בטעות' : 'החזרה ללוח'}</button>);
  }
  if (perms.canInvite(t)) out.push(<button key="inv" className="btn text small" onClick={() => h.invite(t)}><Icon name="person_add" size={16} /> {mine ? 'העברה למישהו' : 'הזמנת מישהו'}</button>);
  if (!compact) {
    if (t.status === 'taken' && !mine && perms.isManager) out.push(<button key="rel" className="btn text small" onClick={() => h.release(t)}><Icon name="undo" size={16} /> החזרה ללוח</button>);
    if (t.status === 'done' && !mine && perms.isManager) out.push(<button key="re" className="btn text small" onClick={() => h.setDone(t, false)}><Icon name="undo" size={16} /> פתיחה מחדש</button>);
    if (perms.canEdit(t)) out.push(<button key="ed" className="btn text small" onClick={() => h.edit(t)}><Icon name="edit" size={16} /> עריכה</button>);
    if (perms.canDelete(t)) out.push(<button key="del" className="btn text small danger" onClick={() => h.remove(t)}><Icon name="delete" size={16} /> מחיקה</button>);
  }
  return <div className="tb-actions">{out}</div>;
}

function TaskCard({ t, nickOf, perms, h }: { t: Task; nickOf: (id: number | null) => string | null; perms: Perms; h: Handlers }) {
  return (
    <article className={`tb-card st-${t.status} ${t.priority === 'urgent' && t.status !== 'done' ? 'urgent' : ''} ${t.assignee_id === perms.meId ? 'mine' : ''}`}>
      <button className="tb-card-main" onClick={() => h.open(t)}>
        <h3>{t.title}</h3>
        {t.body && <p className="tb-card-body">{t.body}</p>}
        <div className="list-sub">נוצרה על ידי {t.creator_nick} · {timeAgo(t.created_at)}</div>
      </button>
      <Tags t={t} nickOf={nickOf} />
      <TaskActions t={t} perms={perms} h={h} compact />
    </article>
  );
}

function TaskDialog({ t, token, boardKey, nickOf, perms, h, invites, onClose, onChanged }: {
  t: Task; token: string; boardKey: string; nickOf: (id: number | null) => string | null; perms: Perms; h: Handlers; invites: Invite[]; onClose: () => void; onChanged: () => void;
}) {
  const { toast } = useFeedback();
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [text, setText] = useState('');
  const loadComments = useCallback(async () => {
    const { data } = await supabase.rpc('task_comments_list', { p_token: token, p_key: boardKey, p_task: t.id });
    setComments((data as Comment[]) ?? []);
  }, [token, boardKey, t.id]);
  useEffect(() => {
    loadComments();
  }, [loadComments, t.comments]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    const { error } = await supabase.rpc('task_comment', { p_token: token, p_key: boardKey, p_task: t.id, p_body: text.trim() });
    if (error) return toast(errorText(error), 'error');
    setText('');
    loadComments();
    onChanged();
  }
  const pending = invites.filter((i) => i.task_id === t.id && i.status === 'pending');

  return (
    <Modal title={t.title} onClose={onClose} wide>
      <Tags t={t} nickOf={nickOf} />
      {t.body && <p className="tb-full-body">{t.body}</p>}
      <dl className="tb-meta">
        <dt>נוצרה על ידי</dt><dd>{t.creator_nick}, {timeAgo(t.created_at)}</dd>
        <dt>אחראי</dt><dd>{t.assignee_id != null ? `${nickOf(t.assignee_id)}${t.taken_at ? `, מ${timeAgo(t.taken_at)}` : ''}` : 'עוד אף אחד, המשימה פנויה'}</dd>
        {t.done_at && <><dt>בוצעה</dt><dd>{timeAgo(t.done_at)}</dd></>}
        {pending.length > 0 && <><dt>הזמנות פתוחות</dt><dd>{pending.map((i) => `${nickOf(i.from_id)} ← ${nickOf(i.to_id)}`).join(', ')}</dd></>}
      </dl>
      <TaskActions t={t} perms={perms} h={h} />
      {(() => {
        const talk = [t.assignee_id, t.created_by].filter((id, i, a): id is number => id != null && id !== perms.meId && a.indexOf(id) === i);
        return talk.length > 0 && (
          <div className="tb-actions">
            {talk.map((id) => (
              <button key={id} className="btn outlined small" onClick={() => h.chat(id, t.id)}>
                <Icon name="chat" size={16} /> צ'אט פרטי עם {nickOf(id)} {id === t.assignee_id ? '(האחראי)' : '(יצר)'}
              </button>
            ))}
          </div>
        );
      })()}
      <h3 className="side-people-title">עדכונים ותגובות</h3>
      {comments === null ? <div className="spinner" /> : comments.length === 0 ? <p className="muted small">עוד אין תגובות.</p> : (
        <ul className="tb-comments">
          {comments.map((c) => (
            <li key={c.id} className={c.mine ? 'mine' : ''}>
              <Initials name={c.nick} size={26} />
              <div><b>{c.nick}</b> <span className="muted small">{timeAgo(c.created_at)}</span><div className="tb-wrap">{c.body}</div></div>
            </li>
          ))}
        </ul>
      )}
      <form className="row gap tb-comment-form" onSubmit={send}>
        <input className="grow side-name" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder="עדכון או שאלה על המשימה" />
        <button className="btn filled" disabled={!text.trim()}>שליחה</button>
      </form>
    </Modal>
  );
}

function EditDialog({ task, act, onClose }: { task: Task | null; act: Act; onClose: () => void }) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [body, setBody] = useState(task?.body ?? '');
  const [urgent, setUrgent] = useState(task?.priority === 'urgent');
  const [due, setDue] = useState(task?.due_date ?? '');
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const args = { p_title: title.trim(), p_body: body.trim(), p_priority: urgent ? 'urgent' : 'normal', p_due: due || null };
    const ok = task ? await act('task_edit', { p_task: task.id, ...args }, 'המשימה עודכנה') : await act('task_add', args, 'המשימה נוספה ללוח');
    setBusy(false);
    if (ok) onClose();
  }
  return (
    <Modal title={task ? 'עריכת משימה' : 'משימה חדשה'} onClose={onClose}>
      <form className="form-stack" onSubmit={save}>
        <input className="side-name" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="מה צריך לעשות?" autoFocus />
        <textarea rows={4} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} placeholder="פרטים (לא חובה)" />
        <label className="row gap"><span>תאריך יעד:</span><input type="date" value={due} onChange={(e) => setDue(e.target.value)} />{due && <button type="button" className="btn text small" onClick={() => setDue('')}>בלי תאריך</button>}</label>
        <label className="row gap"><input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> <span>משימה דחופה</span></label>
        <div className="dialog-actions">
          <button type="button" className="btn text" onClick={onClose}>ביטול</button>
          <button className="btn filled" disabled={busy || !title.trim()}>{task ? 'שמירה' : 'הוספה ללוח'}</button>
        </div>
      </form>
    </Modal>
  );
}

function InviteDialog({ t, people, meId, act, onClose }: { t: Task; people: Person[]; meId: number; act: Act; onClose: () => void }) {
  const [to, setTo] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState('');
  const options = people.filter((p) => p.id !== meId && p.id !== t.assignee_id && p.nick.includes(filter.trim()));
  async function send() {
    if (to == null) return;
    if (await act('task_invite', { p_task: t.id, p_to: to, p_note: note.trim() }, 'ההזמנה נשלחה. היא תופיע בדף שלו')) onClose();
  }
  return (
    <Modal title={`הזמנה למשימה "${t.title}"`} onClose={onClose}>
      <p className="muted small">
        {t.assignee_id === meId ? 'אם הוא יאשר, המשימה תעבור אליו ותצא מהדף שלך.' : 'ההזמנה תופיע בדף שלו. אם הוא יאשר, המשימה תעבור לאחריותו.'}
      </p>
      {people.length > 8 && <input className="side-name" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="חיפוש לפי כינוי" />}
      {options.length === 0 ? <p className="muted small">אין עוד משתמשים בלוח להזמין.</p> : (
        <div className="chips tb-pick">
          {options.map((p) => (
            <button key={p.id} type="button" className={`chip-btn ${to === p.id ? 'on' : ''}`} onClick={() => setTo(p.id)}>
              <Initials name={p.nick} size={20} /> {p.nick} <span className="muted small">({p.active} בטיפול)</span>
            </button>
          ))}
        </div>
      )}
      <input className="side-name" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="הערה קצרה (לא חובה)" />
      <div className="dialog-actions">
        <button className="btn text" onClick={onClose}>ביטול</button>
        <button className="btn filled" disabled={to == null} onClick={send}>שליחת הזמנה</button>
      </div>
    </Modal>
  );
}

function MyPage({ data, meId, nickOf, tasks, perms, h, act }: {
  data: Data; meId: number; nickOf: (id: number | null) => string | null; tasks: Task[]; perms: Perms; h: Handlers; act: Act;
}) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const inbox = data.invites.filter((i) => i.to_id === meId && i.status === 'pending');
  const sent = data.invites.filter((i) => i.from_id === meId);
  const active = tasks.filter((t) => t.assignee_id === meId && t.status === 'taken');
  const done = tasks.filter((t) => t.assignee_id === meId && t.status === 'done');
  const created = tasks.filter((t) => t.created_by === meId);
  const me = data.people.find((p) => p.id === meId);
  const rank = [...data.people].sort((a, b) => b.done - a.done).findIndex((p) => p.id === meId) + 1;

  return (
    <div className="tb-mine">
      <div className="tb-stats">
        <div><b>{active.length}</b><span>בטיפול שלי</span></div>
        <div><b>{done.length}</b><span>ביצעתי</span></div>
        <div><b>{(me?.done ?? 0) * POINTS_PER_TASK}</b><span>נקודות</span></div>
        <div><b>{me?.done ? `#${rank}` : '-'}</b><span>מקום בטבלה</span></div>
      </div>

      {inbox.length > 0 && (
        <section className="card-section">
          <div className="section-head"><h2>הזמנות אליי ({inbox.length})</h2></div>
          <ul className="list">
            {inbox.map((i) => {
              const t = byId.get(i.task_id);
              return (
                <li key={i.id} className="list-row static tb-invite">
                  <Icon name="mail" />
                  <div className="list-main">
                    <div className="list-title tb-wrap">{nickOf(i.from_id)} מזמין אותך למשימה "{t?.title ?? ''}"</div>
                    <div className="list-sub tb-wrap">{i.note ? `"${i.note}" · ` : ''}{timeAgo(i.created_at)}</div>
                  </div>
                  <div className="row gap">
                    {t && <button className="btn text small" onClick={() => h.open(t)}>פרטים</button>}
                    <button className="btn filled small" onClick={() => act('task_invite_answer', { p_invite: i.id, p_accept: true }, 'המשימה עברה לדף שלך')}>אני מסכים</button>
                    <button className="btn text small" onClick={() => act('task_invite_answer', { p_invite: i.id, p_accept: false }, 'ההזמנה נדחתה')}>לא עכשיו</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="card-section">
        <div className="section-head"><h2>המשימות שלי ({active.length})</h2></div>
        {active.length === 0 ? (
          <div className="empty-inline small"><Icon name="task_alt" /><span>אין לך משימות בטיפול. אפשר לקחת משימה פנויה מלוח המשימות.</span></div>
        ) : (
          <div className="tb-grid">{active.map((t) => <TaskCard key={t.id} t={t} nickOf={nickOf} perms={perms} h={h} />)}</div>
        )}
      </section>

      {sent.length > 0 && (
        <section className="card-section">
          <div className="section-head"><h2>הזמנות ששלחתי</h2></div>
          <ul className="list">
            {sent.map((i) => (
              <li key={i.id} className="list-row static">
                <Icon name="send" />
                <div className="list-main">
                  <div className="list-title tb-wrap">{nickOf(i.to_id)} · "{byId.get(i.task_id)?.title ?? ''}"</div>
                  <div className="list-sub">{i.status === 'pending' ? 'ממתין לתשובה' : i.status === 'accepted' ? 'אישר' : 'לא אישר'} · {timeAgo(i.created_at)}</div>
                </div>
                {i.status === 'pending' && <button className="btn text small" onClick={() => act('task_invite_cancel', { p_invite: i.id }, 'ההזמנה בוטלה')}>ביטול</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card-section">
        <div className="section-head"><h2>משימות שיצרתי ({created.length})</h2></div>
        {created.length === 0 ? <p className="muted small">עוד לא יצרת משימות.</p> : (
          <ul className="list">
            {created.map((t) => (
              <li key={t.id}>
                <button className="list-row" onClick={() => h.open(t)}>
                  <span className={`tb-dot st-${t.status}`} />
                  <div className="list-main">
                    <div className="list-title">{t.title}</div>
                    <div className="list-sub">{STATUS_LABEL[t.status]}{t.assignee_id != null ? ` · ${nickOf(t.assignee_id)}` : ''}</div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 && (
        <section className="card-section">
          <div className="section-head"><h2>ביצעתי ({done.length})</h2></div>
          <ul className="list">
            {done.map((t) => (
              <li key={t.id}>
                <button className="list-row" onClick={() => h.open(t)}>
                  <Icon name="task_alt" />
                  <div className="list-main"><div className="list-title">{t.title}</div><div className="list-sub">{t.done_at ? timeAgo(t.done_at) : ''}</div></div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Who is responsible for what: every task with its creator and holder, people with their load, and the points table. */
function WhoPage({ data, meId, isManager, nickOf, onOpen, onChat, act, confirm }: {
  data: Data; meId: number; isManager: boolean; nickOf: (id: number | null) => string | null; onOpen: (t: Task) => void; onChat: (id: number) => void; act: Act;
  confirm: ReturnType<typeof useFeedback>['confirm'];
}) {
  const [view, setView] = useState<'tasks' | 'people'>('tasks');
  const order = { taken: 0, open: 1, done: 2 } as const;
  const rows = [...data.tasks].sort((a, b) => order[a.status] - order[b.status] || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const leaders = [...data.people].filter((p) => p.done > 0).sort((a, b) => b.done - a.done).slice(0, 10);

  async function removePerson(p: Person) {
    if (!(await confirm({ title: `הסרת ${p.nick} מהלוח`, body: 'המשימות שבטיפולו יחזרו ללוח כפנויות. התגובות שלו נשארות. הוא יוכל להצטרף שוב רק ככינוי חדש.', confirmLabel: 'הסרה', danger: true }))) return;
    act('task_person_remove', { p_person: p.id }, `${p.nick} הוסר מהלוח`);
  }

  return (
    <div>
      <div className="chips tb-subtabs">
        <button className={`chip-btn ${view === 'tasks' ? 'on' : ''}`} onClick={() => setView('tasks')}>כל המשימות והאחראים</button>
        <button className={`chip-btn ${view === 'people' ? 'on' : ''}`} onClick={() => setView('people')}>לפי אנשים ({data.people.length})</button>
      </div>
      {view === 'tasks' ? (
        rows.length === 0 ? <p className="muted">עוד אין משימות.</p> : (
          <div className="tb-table-wrap">
            <table className="tb-table">
              <thead><tr><th>משימה</th><th>מי יצר</th><th>מי מחויב לביצוע</th><th>מצב</th><th>יעד</th></tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} className={overdue(t) ? 'late' : ''} onClick={() => onOpen(t)}>
                    <td>{t.priority === 'urgent' && t.status !== 'done' && <Icon name="flag" size={14} className="tb-urgent-icon" />} {t.title}</td>
                    <td>{t.creator_nick}</td>
                    <td>{t.assignee_id != null ? <b>{nickOf(t.assignee_id)}</b> : <span className="muted">אף אחד</span>}</td>
                    <td><span className={`tb-tag st-${t.status}`}>{STATUS_LABEL[t.status]}</span></td>
                    <td>{t.due_date ? `${overdue(t) ? 'באיחור · ' : ''}${dueLabel(t.due_date)}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <>
          {leaders.length > 0 && (
            <section className="card-section">
              <div className="section-head"><h2><Icon name="workspace_premium" size={20} /> טבלת המצטיינים</h2></div>
              <ol className="tb-leaders">
                {leaders.map((p, i) => (
                  <li key={p.id} className={p.id === meId ? 'me' : ''}><span className="tb-place">{i + 1}</span><Initials name={p.nick} size={26} /> {p.nick} <span className="grow" /> <b>{p.done * POINTS_PER_TASK}</b> נק'</li>
                ))}
              </ol>
            </section>
          )}
          <div className="tb-people">
            {data.people.map((p) => {
              const theirs = data.tasks.filter((t) => t.assignee_id === p.id && t.status === 'taken');
              return (
                <div key={p.id} className="tb-person">
                  <div className="row gap">
                    <Initials name={p.nick} size={36} />
                    <div className="grow">
                      <div className="list-title">{p.nick}{p.id === meId ? ' (אני)' : ''} {p.is_manager && <span className="tb-tag">מנהל הלוח</span>}</div>
                      <div className="list-sub">{p.active} בטיפול · {p.done} ביצע · {p.created} יצר · נראה {timeAgo(p.seen_at)}</div>
                    </div>
                  </div>
                  {theirs.length > 0 && (
                    <ul className="tb-person-tasks">
                      {theirs.map((t) => <li key={t.id}><button className="tb-link" onClick={() => onOpen(t)}>{t.title}</button>{t.due_date && <span className={`muted small ${overdue(t) ? 'tb-late-text' : ''}`}> · {dueLabel(t.due_date)}</span>}</li>)}
                    </ul>
                  )}
                  {p.id !== meId && (
                    <div className="tb-actions">
                      <button className="btn text small" onClick={() => onChat(p.id)}><Icon name="chat" size={16} /> צ'אט</button>
                      {isManager && <>
                      <button className="btn text small" onClick={() => act('task_person_manager', { p_person: p.id, p_on: !p.is_manager }, p.is_manager ? 'הורד מניהול הלוח' : 'מונה למנהל הלוח')}>
                        {p.is_manager ? 'הורדה מניהול' : 'מינוי למנהל'}
                      </button>
                      <button className="btn text small danger" onClick={() => removePerson(p)}>הסרה מהלוח</button>
                      </>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function AccountDialog({ nick, act, onClose, onLogout, onRenamed }: { nick: string; act: Act; onClose: () => void; onLogout: () => void; onRenamed: () => void }) {
  const [name, setName] = useState(nick);
  const [pin, setPin] = useState('');
  async function rename(e: FormEvent) {
    e.preventDefault();
    if (await act('task_rename', { p_nick: name.trim() }, 'הכינוי עודכן')) {
      store.set(NICK_KEY, name.trim());
      onRenamed();
    }
  }
  async function changePin(e: FormEvent) {
    e.preventDefault();
    if (await act('task_set_pin', { p_pin: pin.trim() }, 'הקוד האישי הוחלף')) setPin('');
  }
  return (
    <Modal title="החשבון שלי בלוח" onClose={onClose}>
      <form className="form-stack" onSubmit={rename}>
        <label className="muted small">כינוי</label>
        <div className="row gap">
          <input className="grow side-name" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
          <button className="btn tonal" disabled={!name.trim() || name.trim() === nick}>שמירה</button>
        </div>
      </form>
      <form className="form-stack" onSubmit={changePin}>
        <label className="muted small">קוד אישי חדש (איתו ועם הכינוי נכנסים מכל מכשיר)</label>
        <div className="row gap">
          <input className="grow side-name" dir="ltr" type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="לפחות 4 תווים" autoComplete="new-password" />
          <button className="btn tonal" disabled={pin.trim().length < 4}>החלפה</button>
        </div>
      </form>
      <div className="dialog-actions">
        <button className="btn text danger" onClick={() => { onLogout(); onClose(); }}><Icon name="logout" size={18} /> יציאה מהמכשיר הזה</button>
        <button className="btn filled" onClick={onClose}>סגירה</button>
      </div>
    </Modal>
  );
}

/** Entry: a nickname plus a personal code (new nick = new user; existing nick = log in), and the board's code if it has one. */
function JoinScreen({ token, info, onJoined }: { token: string; info: Info; onJoined: (key: string) => void }) {
  const [nick, setNick] = useState(() => store.get(NICK_KEY));
  const [pin, setPin] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function join(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { data, error } = await supabase.rpc('task_board_join', { p_token: token, p_nick: nick.trim(), p_pin: pin.trim(), p_code: info.mode === 'code' ? code.trim() : null });
    setBusy(false);
    if (error) return setErr(errorText(error));
    if (!data) return setErr(info.mode === 'code' ? 'קוד הלוח או הקוד האישי שגוי. אם הכינוי כבר תפוס על ידי מישהו אחר, בחרו כינוי אחר.' : 'הכינוי הזה כבר רשום עם קוד אישי אחר. אם זה לא אתה, בחרו כינוי אחר.');
    store.set(NICK_KEY, nick.trim());
    onJoined(data as string);
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <span className="status-icon"><Icon name="checklist" size={32} /></span>
        <h1 className="auth-title">{info.title}</h1>
        <p className="auth-sub">
          לוח משימות משותף ({info.people} משתתפים). בפעם הראשונה בוחרים כינוי וקוד אישי. בפעם הבאה, גם ממכשיר אחר, נכנסים עם אותו כינוי ואותו קוד.
        </p>
        <form className="form-stack" onSubmit={join}>
          <input className="side-name" value={nick} maxLength={30} onChange={(e) => setNick(e.target.value)} placeholder="כינוי" autoFocus />
          <input className="side-name" dir="ltr" type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="קוד אישי (לפחות 4 תווים)" autoComplete="current-password" />
          {info.mode === 'code' && <input className="side-name" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} placeholder="קוד הלוח (קיבלת יחד עם הקישור)" />}
          {err && <div className="alert error"><Icon name="error" size={18} /> {err}</div>}
          <div className="auth-actions">
            <span />
            <button className="btn filled" disabled={busy || !nick.trim() || pin.trim().length < 4 || (info.mode === 'code' && !code.trim())}>כניסה ללוח</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Private chats between two people on the board; a message can point to a task ("about the task ..."). */
function ChatsPage({ token, boardKey, data, meId, nickOf, chat, setChat, onOpenTask, onRead }: {
  token: string; boardKey: string; data: Data; meId: number; nickOf: (id: number | null) => string | null;
  chat: { id: number; task: number | null } | null; setChat: (c: { id: number; task: number | null } | null) => void; onOpenTask: (id: number) => void; onRead: () => void;
}) {
  const [convos, setConvos] = useState<Convo[] | null>(null);
  const [picking, setPicking] = useState(false);
  const loadList = useCallback(async () => {
    const { data: d } = await supabase.rpc('task_dm_list', { p_token: token, p_key: boardKey });
    setConvos(((d as Convo[]) ?? []).sort((a, b) => b.last_at.localeCompare(a.last_at)));
  }, [token, boardKey]);
  useEffect(() => {
    loadList();
  }, [loadList, data.unread]);

  const others = data.people.filter((p) => p.id !== meId);
  return (
    <div className={`tb-chats ${chat ? 'open' : ''}`}>
      <aside className="tb-convos">
        <button className="btn tonal small" onClick={() => setPicking((v) => !v)}><Icon name="add" size={16} /> צ'אט חדש</button>
        {picking && (
          <div className="chips tb-pick">
            {others.length === 0 && <span className="muted small">אין עוד משתמשים בלוח.</span>}
            {others.map((p) => (
              <button key={p.id} className="chip-btn" onClick={() => { setChat({ id: p.id, task: null }); setPicking(false); }}><Initials name={p.nick} size={20} /> {p.nick}</button>
            ))}
          </div>
        )}
        {convos === null ? <div className="spinner" /> : convos.length === 0 && !picking ? <p className="muted small">עוד אין צ'אטים. אפשר לפתוח צ'אט מכל משימה או מכל משתמש.</p> : (
          <ul className="list">
            {convos.map((c) => (
              <li key={c.other_id}>
                <button className={`list-row ${c.unread ? 'unread' : ''} ${chat?.id === c.other_id ? 'tb-on' : ''}`} onClick={() => setChat({ id: c.other_id, task: null })}>
                  <Initials name={nickOf(c.other_id) ?? '?'} size={32} />
                  <div className="list-main">
                    <div className="list-title">{nickOf(c.other_id)}</div>
                    <div className="list-sub">{c.last_mine ? 'אני: ' : ''}{c.last_body}</div>
                  </div>
                  {c.unread > 0 && <span className="badge-count">{c.unread}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
      {chat ? (
        <DmThread key={chat.id} token={token} boardKey={boardKey} other={chat.id} nick={nickOf(chat.id) ?? ''} taskId={chat.task} tasks={data.tasks}
          onBack={() => setChat(null)} onOpenTask={onOpenTask} onActivity={() => { loadList(); onRead(); }} />
      ) : (
        <div className="tb-thread empty"><Icon name="chat" size={40} /><p className="muted">בחרו צ'אט מהרשימה</p></div>
      )}
    </div>
  );
}

function DmThread({ token, boardKey, other, nick, taskId, tasks, onBack, onOpenTask, onActivity }: {
  token: string; boardKey: string; other: number; nick: string; taskId: number | null; tasks: Task[]; onBack: () => void; onOpenTask: (id: number) => void; onActivity: () => void;
}) {
  const { toast } = useFeedback();
  const [msgs, setMsgs] = useState<Dm[]>([]);
  const [text, setText] = useState('');
  const [about, setAbout] = useState<number | null>(taskId);
  const last = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  const titleOf = (id: number | null) => tasks.find((t) => t.id === id)?.title;

  const poll = useCallback(async () => {
    const { data } = await supabase.rpc('task_dm_messages', { p_token: token, p_key: boardKey, p_other: other, p_after: last.current });
    const rows = (data as Dm[]) ?? [];
    if (rows.length) {
      last.current = rows[rows.length - 1].id;
      setMsgs((prev) => [...prev, ...rows.filter((r) => !prev.some((p) => p.id === r.id))]);
      if (rows.some((r) => !r.mine)) onActivity();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, boardKey, other]);
  useEffect(() => {
    poll();
    const t = setInterval(poll, 3000);
    return () => clearInterval(t);
  }, [poll]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [msgs.length]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    const { error } = await supabase.rpc('task_dm_send', { p_token: token, p_key: boardKey, p_to: other, p_body: body, p_task: about });
    if (error) return toast(errorText(error), 'error');
    setText('');
    setAbout(null);
    poll();
    onActivity();
  }
  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  return (
    <div className="tb-thread">
      <header className="tb-thread-head">
        <button className="icon-btn tb-back" onClick={onBack} aria-label="חזרה לרשימה"><Icon name="chevron_right" /></button>
        <Initials name={nick} size={32} />
        <b>{nick}</b>
      </header>
      <div className="stream bubbles tb-thread-stream">
        <div className="stream-inner">
          {msgs.length === 0 && <p className="muted small tb-center">עוד אין הודעות. כתבו ל{nick}.</p>}
          {msgs.map((m, i) => {
            const prev = msgs[i - 1];
            const newDay = !prev || dayLabel(prev.created_at) !== dayLabel(m.created_at);
            return (
              <div key={m.id}>
                {newDay && <div className="day-sep" role="separator"><span>{dayLabel(m.created_at)}</span></div>}
                <div className={`b-row ${m.mine ? 'mine' : 'theirs'}`}>
                  <div className="b-col">
                    <div className="b-line">
                      <div className="bubble">
                        {m.task_id && titleOf(m.task_id) && (
                          <button className="tb-about" onClick={() => onOpenTask(m.task_id!)}><Icon name="checklist" size={14} /> לגבי המשימה: {titleOf(m.task_id)}</button>
                        )}
                        <div className="b-text">{m.body}</div>
                        <div className="b-meta"><time>{clockTime(m.created_at)}</time>{m.mine && m.read_at && <span> · נקרא</span>}</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={end} />
        </div>
      </div>
      <form className="composer tb-dm-composer" onSubmit={send}>
        {about != null && titleOf(about) && (
          <div className="tb-about-pending">
            <Icon name="checklist" size={16} /> לגבי המשימה: {titleOf(about)}
            <button type="button" className="icon-btn small" onClick={() => setAbout(null)} aria-label="בלי קישור למשימה"><Icon name="close" size={16} /></button>
          </div>
        )}
        <div className="composer-row">
          <textarea rows={1} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} placeholder={`הודעה ל${nick}`} autoFocus />
          <button className="send-btn" disabled={!text.trim()} aria-label="שליחה" title="שליחה"><Icon name="send" filled size={20} /></button>
        </div>
      </form>
    </div>
  );
}

function NotifyDialog({ mode, onMode, onClose }: { mode: NotifyMode; onMode: (m: NotifyMode) => void; onClose: () => void }) {
  const [perm, setPerm] = useState(permission);
  const [sound, setSoundState] = useState(getSound);
  const options: { id: NotifyMode; label: string; hint: string }[] = [
    { id: 'mine', label: 'מה שקשור אליי', hint: 'הודעות פרטיות, הזמנות אליי, משימות חדשות, ושינויים ותגובות במשימות שלי או שיצרתי.' },
    { id: 'all', label: 'הכל', hint: 'כל פעולה בלוח של כל אחד.' },
    { id: 'off', label: 'כבוי', hint: 'בלי התראות בכלל.' },
  ];
  return (
    <Modal title="התראות" onClose={onClose}>
      <div className="form-stack">
        {options.map((o) => (
          <label key={o.id} className="tb-radio">
            <input type="radio" name="notify" checked={mode === o.id} onChange={() => onMode(o.id)} />
            <span><b>{o.label}</b><br /><span className="muted small">{o.hint}</span></span>
          </label>
        ))}
        <label className="row gap"><input type="checkbox" checked={sound} onChange={(e) => { setSound(e.target.checked); setSoundState(e.target.checked); if (e.target.checked) beep(); }} /> <span>צליל קצר עם כל התראה</span></label>
        {perm === 'default' && (
          <button className="btn tonal" onClick={async () => setPerm(await askPermission())}><Icon name="notifications" size={18} /> אישור התראות מערכת בדפדפן</button>
        )}
        {perm === 'denied' && <p className="alert error small">הדפדפן חוסם התראות מהאתר הזה. אפשר לשחרר את זה בהגדרות האתר (סמל המנעול ליד הכתובת). עד אז ההתראות יופיעו רק בתוך הדף.</p>}
        {perm === 'unsupported' && <p className="muted small">הדפדפן הזה לא תומך בהתראות מערכת. ההתראות יופיעו בתוך הדף.</p>}
        <p className="muted small">
          ההתראות עובדות כל עוד האתר פתוח, גם בלשונית אחרת או כשהחלון ממוזער (בלשונית ברקע הן יכולות להתעכב עד דקה). כשהאתר סגור לגמרי לא מגיעות התראות.
        </p>
      </div>
      <div className="dialog-actions">
        <button className="btn filled" onClick={onClose}>סגירה</button>
      </div>
    </Modal>
  );
}

function NewsPage({ anns, people, isManager, onWrite, onRead, act, confirm }: {
  anns: Ann[];
  people: number;
  isManager: boolean;
  onWrite: () => void;
  onRead: (a: Ann) => void;
  act: Act;
  confirm: ReturnType<typeof useFeedback>['confirm'];
}) {
  async function remove(a: Ann) {
    if (!(await confirm({ title: 'מחיקת ההודעה?', body: 'היא תיעלם אצל כולם.', confirmLabel: 'מחיקה', danger: true }))) return;
    await act('task_ann_delete', { p_id: a.id }, 'ההודעה נמחקה');
  }
  return (
    <div className="tb-news">
      <div className="tb-toolbar">
        {isManager ? (
          <button className="btn filled" onClick={onWrite}><Icon name="campaign" size={20} /> הודעה חדשה לכולם</button>
        ) : (
          <p className="muted small">הודעות חשובות ממנהלי הלוח. הודעה חדשה קופצת לכולם עד שלוחצים "קראתי".</p>
        )}
      </div>
      {anns.length === 0 ? (
        <div className="empty-state">
          <Icon name="campaign" size={48} />
          <h2>עוד אין הודעות</h2>
          {isManager && <p className="muted">הודעה שתפרסם תקפוץ אצל כל מי שבלוח.</p>}
        </div>
      ) : (
        <ul className="tb-ann-list">
          {anns.map((a) => (
            <li key={a.id} className={`tb-ann ${a.urgent ? 'urgent' : ''} ${a.read_by_me ? '' : 'unread'}`}>
              <div className="row gap">
                <Icon name="campaign" size={20} />
                <b>{a.urgent ? 'דחוף · ' : ''}{a.author_nick}</b>
                <span className="muted small">{timeAgo(a.created_at)}</span>
                <span className="grow" />
                {!a.read_by_me && <button className="btn tonal small" onClick={() => onRead(a)}><Icon name="check" size={18} /> קראתי</button>}
                {isManager && <button className="icon-btn" title="מחיקה" aria-label="מחיקה" onClick={() => remove(a)}><Icon name="delete" size={18} /></button>}
              </div>
              <p className="tb-ann-body">{a.body}</p>
              <div className="muted small">
                נקרא על ידי {a.reads} מתוך {people}
                {a.readers && a.readers.length > 0 && <>: {a.readers.join(', ')}</>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AnnDialog({ act, people, onClose }: { act: Act; people: number; onClose: () => void }) {
  const [body, setBody] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    if (await act('task_ann_post', { p_body: body.trim(), p_urgent: urgent }, 'ההודעה פורסמה לכולם')) onClose();
    setBusy(false);
  }
  return (
    <Modal title="הודעה לכולם" onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        <textarea rows={5} maxLength={1500} value={body} onChange={(e) => setBody(e.target.value)} placeholder="מה חשוב שכולם ידעו?" autoFocus />
        <label className="row gap"><input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> <span>דחוף (מודגש באדום)</span></label>
        <p className="muted small">ההודעה תקפוץ בחלון אצל כל {people} האנשים שבלוח, ותופיע בראש הלוח עד שכל אחד ילחץ "קראתי". מי שהפעיל התראות יקבל גם התראה. תוכל לראות מי קרא.</p>
        <div className="dialog-actions">
          <button type="button" className="btn text" onClick={onClose}>ביטול</button>
          <button className="btn filled" disabled={busy || !body.trim()}>פרסום לכולם</button>
        </div>
      </form>
    </Modal>
  );
}
