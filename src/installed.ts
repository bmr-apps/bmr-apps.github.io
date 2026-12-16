// '내 앱 서랍' — 설치한 앱 목록.
//
// 브라우저(localStorage)에 먼저 저장해 즉시 반응하고,
// 로그인한 회원이면 계정 메타데이터(installed_apps)에도 같이 담아 다른 기기와 맞춘다.
// 계정 저장이 실패해도 브라우저 저장만으로 그대로 쓸 수 있다 (실패는 조용히 넘어간다).
//
// 저장 이름은 다른 앱과 겹치지 않게 'bmr-' 로 시작한다 (허브 공용 규칙).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { sb } from './sb';

const KEY = 'bmr-installed-apps';
/** 서랍에 담을 수 있는 앱 수 (실수로 전부 담는 것을 막는 선) */
export const DRAWER_MAX = 48;

type Saved = { at: number; slugs: string[] };

/** 주소 이름(slug) 모양만 받는다 — 저장값이 깨져 있어도 화면이 망가지지 않게 */
const clean = (x: unknown): string[] => (Array.isArray(x)
  ? [...new Set(x.filter((v): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,38}$/.test(v)))].slice(0, DRAWER_MAX)
  : []);

function readLocal(): Saved | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as Partial<Saved> | null;
    const slugs = clean(j?.slugs);
    const at = Number(j?.at);
    if (!slugs.length && !Number.isFinite(at)) return null;
    return { at: Number.isFinite(at) ? at : 0, slugs };
  } catch { return null; }
}

function writeLocal(s: Saved) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 저장 못 해도 이번 화면은 그대로 쓴다 */ }
}

type Meta = { installed_apps?: unknown; installed_apps_at?: unknown };

function readRemote(session: Session | null): Saved | null {
  const m = (session?.user?.user_metadata ?? {}) as Meta;
  if (m.installed_apps === undefined) return null;
  const at = Number(m.installed_apps_at);
  return { at: Number.isFinite(at) ? at : 0, slugs: clean(m.installed_apps) };
}

export type Drawer = {
  /** 서랍에 담긴 앱 주소 이름 (담은 순서) */
  slugs: string[];
  has: (slug: string) => boolean;
  toggle: (slug: string) => void;
  add: (slugs: string[]) => void;
  remove: (slug: string) => void;
  /** 순서 바꾸기: -1 앞으로, 1 뒤로 */
  move: (slug: string, dir: -1 | 1) => void;
  /** 운영이 끝나 없어진 앱을 서랍에서 조용히 정리 */
  prune: (known: Set<string>) => void;
};

export function useInstalledApps(session: Session | null): Drawer {
  // 첫 화면은 브라우저에 담긴 것으로 바로 그린다 (깜빡임 없이)
  const [slugs, setSlugs] = useState<string[]>(() => readLocal()?.slugs ?? []);
  // 같은 순간에 여러 번 담아도 앞선 변경을 덮어쓰지 않도록 최신 목록을 따로 들고 있는다
  const listRef = useRef<string[]>(slugs);
  const uid = session?.user.id ?? '';
  const sess = useRef<Session | null>(session); sess.current = session;

  /** 계정에도 저장 (로그인하지 않았으면 브라우저 저장만) */
  const push = useCallback((s: Saved) => {
    if (!sess.current) return;
    sb.auth.updateUser({ data: { installed_apps: s.slugs, installed_apps_at: s.at } })
      .then(({ error }) => { void error; /* 계정 저장 실패 → 브라우저 저장으로 계속 */ })
      .catch(() => { /* 같은 이유 */ });
  }, []);

  const apply = useCallback((next: string[]) => {
    const list = clean(next);
    listRef.current = list;
    const saved: Saved = { at: Date.now(), slugs: list };
    setSlugs(list);
    writeLocal(saved);
    push(saved);
  }, [push]);

  // 로그인·로그아웃할 때: 브라우저 저장과 계정 저장 중 더 최근 것을 쓴다
  useEffect(() => {
    const local = readLocal();
    const remote = readRemote(sess.current);
    const pick = local && remote ? (remote.at > local.at ? remote : local) : (local ?? remote);
    if (!pick) { listRef.current = []; setSlugs([]); return; }
    listRef.current = pick.slugs;
    setSlugs(pick.slugs);
    writeLocal(pick);
    if (remote && pick.at > remote.at) push(pick); // 이 브라우저 쪽이 더 최근이면 계정에도 올린다
    // 로그인한 사람이 바뀔 때만 맞춘다 (계정 저장이 끝나 세션이 새로 와도 다시 돌지 않게)
  }, [uid, push]);

  const has = useCallback((slug: string) => slugs.includes(slug), [slugs]);

  const toggle = useCallback((slug: string) => {
    const cur = listRef.current;
    apply(cur.includes(slug) ? cur.filter((x) => x !== slug) : [...cur, slug]);
  }, [apply]);

  const add = useCallback((list: string[]) => {
    const cur = listRef.current;
    const next = [...cur];
    for (const s of list) if (!next.includes(s)) next.push(s);
    if (next.length !== cur.length) apply(next);
  }, [apply]);

  const remove = useCallback((slug: string) => {
    const cur = listRef.current;
    if (cur.includes(slug)) apply(cur.filter((x) => x !== slug));
  }, [apply]);

  const move = useCallback((slug: string, dir: -1 | 1) => {
    const cur = listRef.current;
    const i = cur.indexOf(slug); const j = i + dir;
    if (i < 0 || j < 0 || j >= cur.length) return;
    const next = [...cur];
    [next[i], next[j]] = [next[j], next[i]];
    apply(next);
  }, [apply]);

  const prune = useCallback((known: Set<string>) => {
    const cur = listRef.current;
    const next = cur.filter((s) => known.has(s));
    if (next.length !== cur.length) apply(next);
  }, [apply]);

  return { slugs, has, toggle, add, remove, move, prune };
}
