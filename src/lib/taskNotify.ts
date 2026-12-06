// Notifications for the task board while it is open (also in a background tab): a system notification
// when the tab is hidden, a short sound, and an unread count in the tab title. Nothing is sent when the
// site is closed (no push server for board participants).

export type NotifyMode = 'all' | 'mine' | 'off';
const MODE_KEY = 'task-notify-mode';
const SOUND_KEY = 'task-notify-sound';

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};

export const notifySupported = () => typeof window !== 'undefined' && 'Notification' in window;
export const getMode = (): NotifyMode => (read(MODE_KEY) as NotifyMode | null) ?? 'mine';
export const setMode = (m: NotifyMode) => write(MODE_KEY, m);
export const getSound = () => read(SOUND_KEY) !== '0';
export const setSound = (on: boolean) => write(SOUND_KEY, on ? '1' : '0');
export const permission = (): NotificationPermission | 'unsupported' => (notifySupported() ? Notification.permission : 'unsupported');

export async function askPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!notifySupported()) return 'unsupported';
  if (Notification.permission === 'default') return Notification.requestPermission();
  return Notification.permission;
}

let audio: AudioContext | null = null;
export function beep() {
  if (!getSound()) return;
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = 'sine';
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, audio.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.35);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.4);
  } catch {
    /* no audio */
  }
}

/** A system notification (through the service worker where there is one: phones refuse `new Notification`). */
export async function systemNotify(title: string, body: string, tag: string) {
  if (!notifySupported() || Notification.permission !== 'granted') return;
  const opts: NotificationOptions = { body, tag, dir: 'rtl', lang: 'he', data: { url: window.location.href } };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) return void (await reg.showNotification(title, opts));
    const n = new Notification(title, opts);
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    /* blocked or unsupported */
  }
}
