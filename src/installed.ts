// '내 앱 서랍' — 설치한 앱 목록.
//
// 브라우저(localStorage)에 먼저 담아 즉시 반응하고, 로그인한 회원이면 계정 메타데이터(installed_apps)에도
// 같이 담아 다른 기기와 맞춘다. 무엇을 쓸지 고르는 규칙은 installedSync.ts 에 있다 (순수 함수).
//
// 계정 쪽 최신 값은 세션 캐시(getSession 의 JWT)가 아니라 서버(auth.getUser)에서 받는다 —
// 다른 기기에서 바꾼 값은 이 기기의 세션 캐시에 없다. 새로고침·탭 복귀(focus·visibilitychange) 때마다 맞춘다.
//
// 계정 저장이 실패해도 브라우저 저장만으로 그대로 쓸 수 있고, 실패는 삼키지 않고 'error' 로 알린다
// (서랍 제목 아래 안내 + 다시 시도). 저장 이름은 다른 앱과 겹치지 않게 'bmr-' 로 시작한다 (허브 공용 규칙).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { sb, SUPABASE_URL, ANON } from './sb';
import { DRAWER_MAX, cleanSlugs, parseLocal, parseRemote, reconcile, sameSlugs, type Saved } from './installedSync';

export { DRAWER_MAX };

const KEY = 'bmr-installed-apps';

/** 계정 저장 상태: idle 그대로 · saving 올리는 중 · error 계정에 못 올림(이 브라우저에만 저장됨) */
export type SaveState = 'idle' | 'saving' | 'error';

export type Drawer = {
  /** 서랍에 담긴 앱 주소 이름 (담은 순서) */
  slugs: string[];
  /** 계정 저장 상태 */
  save: SaveState;
  /** 계정 저장에 실패했을 때 다시 올린다 */
  retry: () => void;
  has: (slug: string) => boolean;
  toggle: (slug: string) => void;
  add: (slugs: string[]) => void;
  remove: (slug: string) => void;
  /** 순서 바꾸기: -1 앞으로, 1 뒤로 */
  move: (slug: string, dir: -1 | 1) => void;
  /** 운영이 끝나 없어진 앱을 서랍에서 조용히 정리 */
  prune: (known: Set<string>) => void;
};

function readRaw(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

function writeRaw(s: Saved) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 저장 못 해도 이번 화면은 그대로 쓴다 */ }
}

type Edit = (cur: string[]) => string[];

export function useInstalledApps(session: Session | null): Drawer {
  // 첫 화면은 브라우저에 담긴 것으로 바로 그린다 (깜빡임 없이)
  const [first] = useState(() => parseLocal(readRaw()));
  const [slugs, setSlugs] = useState<string[]>(first?.slugs ?? []);
  const [save, setSave] = useState<SaveState>('idle');

  const uid = session?.user.id ?? '';
  const local = useRef<Saved | null>(first);
  const uidRef = useRef(uid);
  const token = useRef<string | null>(session?.access_token ?? null);
  token.current = session?.access_token ?? null;

  /** 첫 계정 조회가 끝났는지 — 그 전에 누른 변경은 계정 값을 받은 뒤에 적용한다 (계정 값을 덮어쓰지 않게) */
  const synced = useRef(false);
  const queued = useRef<Edit[]>([]);
  const lastSync = useRef(0);
  /** 계정에 올릴 최신 값 (보내는 중에 또 바뀌면 마지막 것만 올린다) */
  const want = useRef<Saved | null>(null);
  const sending = useRef(false);

  /** 화면과 브라우저 저장을 한 값으로 맞춘다 */
  const commit = useCallback((s: Saved) => {
    local.current = s;
    writeRaw(s);
    setSlugs((prev) => (sameSlugs(prev, s.slugs) ? prev : s.slugs));
  }, []);

  /** 계정에 올린다 — 한 번에 하나씩, 그 사이 값이 바뀌면 최신 값만 */
  const send = useCallback(async () => {
    if (sending.current || !uidRef.current) return;
    sending.current = true;
    setSave('saving');
    try {
      while (want.current) {
        const s = want.current; want.current = null;
        const { data, error } = await sb.auth.updateUser({ data: { installed_apps: s.slugs, installed_apps_at: s.at } });
        const cur = local.current;
        if (error) {
          // 계정 저장 실패 → 이 브라우저 저장으로 계속 쓰고, 바뀐 값은 pending 으로 남겨 다음 동기화에 다시 올린다
          if (cur) commit({ ...cur, pending: true });
          want.current = null;
          setSave('error');
          return;
        }
        // 서버가 매긴 updated_at 을 '마지막으로 본 계정 상태'로 적어 둔다 (다른 기기 변경 판단에 쓴다)
        const seen = data.user?.updated_at ?? null;
        if (cur && cur.at === s.at) commit({ ...cur, slugs: s.slugs, pending: false, seen });
        // cur.at 이 다르면 그 사이 또 바꿨다는 것 — while 이 최신 값을 이어서 올린다
      }
      setSave('idle');
    } finally { sending.current = false; }
  }, [commit]);

  /** 서랍을 실제로 바꾼다 */
  const applyNow = useCallback((fn: Edit) => {
    const prev = local.current;
    const cur = prev?.slugs ?? [];
    const next = cleanSlugs(fn(cur));
    if (sameSlugs(cur, next)) return;
    // 로그아웃 상태에서 바꿔도 주인(uid)은 그대로 둔다 — 그 계정으로 다시 로그인하면 이 변경이 올라가고,
    // '손님 서랍'으로 바뀌어 계정 서랍과 합쳐지며 빠졌던 앱이 되살아나는 일이 없다
    const owner = uidRef.current || prev?.uid || '';
    const s: Saved = {
      at: Math.max(Date.now(), (prev?.at ?? 0) + 1),
      slugs: next,
      uid: owner,
      seen: prev?.seen ?? null,
      pending: !!owner,
    };
    commit(s);
    if (uidRef.current) { want.current = s; void send(); }
  }, [commit, send]);

  /** 미뤄 둔 변경을 차례로 적용 */
  const flush = useCallback(() => {
    const list = queued.current; queued.current = [];
    for (const fn of list) applyNow(fn);
  }, [applyNow]);

  /** 서버에서 최신 계정 값을 받아 이 브라우저 서랍과 맞춘다 */
  const sync = useCallback(async () => {
    const me = uidRef.current;
    if (!me) { synced.current = true; flush(); return; }    // 로그인 전에는 브라우저 저장만 쓴다
    const { data, error } = await sb.auth.getUser();        // 세션 캐시가 아니라 서버에서 최신 user_metadata
    if (uidRef.current !== me) return;                      // 그 사이 로그아웃했거나 계정이 바뀌었다
    const user = error ? null : data.user;
    if (!user) { synced.current = true; flush(); return; }  // 서버에 못 물었으면 이번엔 그대로 둔다 (다음 기회에)
    lastSync.current = Date.now();
    const d = reconcile(local.current, parseRemote(user), me);
    commit(d.value);
    if (d.kind === 'push') { want.current = d.value; void send(); }
    synced.current = true;
    flush();
  }, [commit, send, flush]);

  // 로그인·로그아웃할 때(계정이 바뀔 때): 이 브라우저 저장값을 다시 읽고 서버 값과 맞춘다
  useEffect(() => {
    uidRef.current = uid;
    synced.current = false;
    queued.current = [];
    want.current = null;
    local.current = parseLocal(readRaw());
    setSlugs(local.current?.slugs ?? []);
    void sync();
  }, [uid, sync]);

  // 새로고침 없이도: 탭으로 돌아오거나(다른 기기에서 바꾼 값) 다시 연결되면 맞춘다
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      const wait = 2000 - (Date.now() - lastSync.current);
      if (wait <= 0) { void sync(); return; }             // 방금 맞췄으면 몰아서 한 번만
      if (timer !== null) return;                          // focus·visibilitychange 가 같이 와도 한 번만
      timer = setTimeout(() => { timer = null; void sync(); }, wait);
    };
    const onVis = () => wake();
    addEventListener('focus', wake);
    addEventListener('online', wake);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      removeEventListener('focus', wake);
      removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', onVis);
      if (timer !== null) clearTimeout(timer);
    };
  }, [sync]);

  // 같은 브라우저의 다른 탭에서 서랍을 바꾸면 이 탭에도 보여 준다
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY || !e.newValue) return;
      const j = parseLocal(e.newValue);
      if (j && j.uid === uidRef.current) commit(j);
    };
    addEventListener('storage', onStorage);
    return () => removeEventListener('storage', onStorage);
  }, [commit]);

  // 창을 닫거나 앱을 내릴 때 아직 못 올린 값이 있으면, 요청이 살아남게(keepalive) 한 번 더 보낸다
  useEffect(() => {
    const onHide = () => {
      const s = want.current ?? (local.current?.pending ? local.current : null);
      const tk = token.current;
      if (!s || !tk) return;
      try {
        void fetch(`${SUPABASE_URL}/auth/v1/user`, {
          method: 'PUT',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${tk}` },
          body: JSON.stringify({ data: { installed_apps: s.slugs, installed_apps_at: s.at } }),
        });
      } catch { /* 닫히는 중 — 다음 동기화에서 맞춘다 */ }
    };
    addEventListener('pagehide', onHide);
    return () => removeEventListener('pagehide', onHide);
  }, []);

  /** 화면에서 누른 변경: 첫 동기화 전이면 계정 값을 받은 뒤로 미룬다 */
  const mutate = useCallback((fn: Edit) => {
    if (!synced.current) { queued.current.push(fn); return; }
    applyNow(fn);
  }, [applyNow]);

  const retry = useCallback(() => {
    const cur = local.current;
    if (!cur || !uidRef.current) return;
    want.current = cur;
    void send();
  }, [send]);

  const has = useCallback((slug: string) => slugs.includes(slug), [slugs]);

  const toggle = useCallback((slug: string) => {
    mutate((cur) => (cur.includes(slug) ? cur.filter((x) => x !== slug) : [...cur, slug]));
  }, [mutate]);

  const add = useCallback((list: string[]) => {
    mutate((cur) => { const next = [...cur]; for (const s of list) if (!next.includes(s)) next.push(s); return next; });
  }, [mutate]);

  const remove = useCallback((slug: string) => {
    mutate((cur) => cur.filter((x) => x !== slug));
  }, [mutate]);

  const move = useCallback((slug: string, dir: -1 | 1) => {
    mutate((cur) => {
      const i = cur.indexOf(slug); const j = i + dir;
      if (i < 0 || j < 0 || j >= cur.length) return cur;
      const next = [...cur];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }, [mutate]);

  const prune = useCallback((known: Set<string>) => {
    mutate((cur) => cur.filter((s) => known.has(s)));
  }, [mutate]);

  return { slugs, save, retry, has, toggle, add, remove, move, prune };
}
