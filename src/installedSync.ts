// '내 앱 서랍' 동기화 규칙 — 화면과 상관없는 순수 함수만 모아 둔다 (시험: scripts/test-installed-sync.mjs).
//
// 서랍은 두 곳에 담긴다.
//   ① 이 브라우저(localStorage) — 바로 반응하고, 로그인하지 않아도 쓸 수 있다.
//   ② 계정(user_metadata 의 installed_apps) — 로그인한 회원이 다른 기기에서도 같은 서랍을 보게 한다.
//
// 두 값은 '누가 더 최근인지'로 하나를 고른다. 시각(installed_apps_at)은 기기 시계라 서로 어긋날 수 있어서,
// 계정 쪽은 서버가 매기는 user.updated_at 을 '마지막으로 본 계정 상태(seen)'와 견주어 판단한다.
//
// 지켜야 하는 선:
//   - 서랍 키가 아예 없는 새 기기(한 번도 안 쓴 브라우저)는 계정 값을 그대로 받는다 — 빈 목록으로 계정을 덮지 않는다.
//   - 일부러 비운 서랍(0개)은 '설정하지 않은 것'과 다르다 — 계정에도 0개로 올라가 다른 기기에도 비워진다.
//   - 아직 계정에 못 올린 변경(pending)은 다른 기기 값에 밀리지 않는다.
//   - 같은 브라우저에서 다른 계정으로 로그인하면 앞 계정의 서랍은 그 계정 것으로 보지 않는다.

/** 서랍에 담을 수 있는 앱 수 (실수로 전부 담는 것을 막는 선) */
export const DRAWER_MAX = 48;

/** 주소 이름(slug) 모양만 받는다 — 저장값이 깨져 있어도 화면이 망가지지 않게 */
export function cleanSlugs(x: unknown): string[] {
  return Array.isArray(x)
    ? [...new Set(x.filter((v): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,38}$/.test(v)))].slice(0, DRAWER_MAX)
    : [];
}

/** 이 브라우저에 담아 둔 서랍 */
export type Saved = {
  /** 이 목록을 마지막으로 바꾼 때(ms). 손대지 않은 저장값은 0 */
  at: number;
  slugs: string[];
  /** 이 서랍의 주인 계정 id. 로그인하지 않고 쓴 서랍은 '' (빈 문자열) */
  uid: string;
  /** 계정에서 마지막으로 본 user.updated_at. 계정 값과 맞춘 적이 없으면 null */
  seen: string | null;
  /** 계정에 아직 못 올린 변경이 남았는지 */
  pending: boolean;
};

/** 계정 쪽 서랍 (서버에서 갓 받은 값) */
export type Remote = { at: number; slugs: string[]; serverAt: string | null };

/** 이번에 할 일 */
export type Decision =
  /** 계정 값을 이 브라우저로 가져온다 */
  | { kind: 'adopt'; value: Saved }
  /** 이 브라우저 값을 계정에 올린다 */
  | { kind: 'push'; value: Saved }
  /** 그대로 둔다 (양쪽이 같다 — seen 같은 표시만 맞춘다) */
  | { kind: 'keep'; value: Saved };

export const sameSlugs = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const blank = (uid: string): Saved => ({ at: 0, slugs: [], uid, seen: null, pending: false });

/** localStorage 에 들어 있던 문자열 → Saved (깨져 있으면 null) */
export function parseLocal(raw: string | null): Saved | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<Saved> | null;
    if (!j || typeof j !== 'object') return null;
    const at = Number(j.at);
    // 예전 저장값(slugs 만 있고 at 이 없는 경우 등)도 읽는다
    if (j.slugs === undefined && !Number.isFinite(at)) return null;
    return {
      at: Number.isFinite(at) ? at : 0,
      slugs: cleanSlugs(j.slugs),
      uid: typeof j.uid === 'string' ? j.uid : '',
      seen: typeof j.seen === 'string' && j.seen ? j.seen : null,
      pending: j.pending === true,
    };
  } catch { return null; }
}

/** 서버에서 받은 user → Remote. 계정에 서랍을 한 번도 담지 않았으면 null */
export function parseRemote(user: { user_metadata?: Record<string, unknown> | null; updated_at?: string | null } | null | undefined): Remote | null {
  const meta = user?.user_metadata ?? null;
  if (!meta || meta.installed_apps === undefined) return null;
  const at = Number(meta.installed_apps_at);
  return {
    at: Number.isFinite(at) ? at : 0,
    slugs: cleanSlugs(meta.installed_apps),
    serverAt: typeof user?.updated_at === 'string' && user.updated_at ? user.updated_at : null,
  };
}

const adopt = (r: Remote, uid: string): Decision =>
  ({ kind: 'adopt', value: { at: r.at, slugs: r.slugs, uid, seen: r.serverAt, pending: false } });

/**
 * 이 브라우저 값과 계정 값 중 무엇을 쓸지 정한다.
 * uid 는 지금 로그인한 사람('' 이면 로그인하지 않음).
 */
export function reconcile(local: Saved | null, remote: Remote | null, uid: string): Decision {
  // 앞 계정의 서랍은 이 계정 것으로 보지 않는다 (같은 브라우저에서 로그인 계정을 바꾼 경우)
  const mine = local && local.uid === uid ? local : null;
  // 로그인하기 전에 담아 둔 서랍(uid '')은 계정 서랍과 합쳐 올린다 — 손님으로 담은 것이 사라지지 않게
  const guest = local && !local.uid && uid ? local : null;

  if (!remote) {
    // 계정에 서랍이 없다 → 이 브라우저 것이 있으면 그대로 올린다 (새 기기의 빈 목록은 올리지 않는다)
    if (guest && guest.slugs.length) return { kind: 'push', value: { ...guest, uid, pending: true } };
    if (!mine) return { kind: 'keep', value: blank(uid) };
    return mine.slugs.length || mine.pending
      ? { kind: 'push', value: { ...mine, pending: true } }
      : { kind: 'keep', value: { ...mine, pending: false } };
  }

  if (guest) {
    const merged = cleanSlugs([...guest.slugs, ...remote.slugs]);
    return sameSlugs(merged, remote.slugs)
      ? { kind: 'keep', value: { at: remote.at, slugs: remote.slugs, uid, seen: remote.serverAt, pending: false } }
      : { kind: 'push', value: { at: Math.max(guest.at, remote.at) + 1, slugs: merged, uid, seen: remote.serverAt, pending: true } };
  }

  // 이 브라우저에는 서랍이 없다 → 계정 값이 그대로 온다 (새 기기·새 브라우저)
  if (!mine) return adopt(remote, uid);

  // 아직 계정에 못 올린 변경이 있으면 이 브라우저 값이 최신이다 (다른 기기 값에 밀리면 그 변경이 사라진다)
  if (mine.pending) {
    return sameSlugs(mine.slugs, remote.slugs)
      ? { kind: 'keep', value: { ...mine, at: remote.at, seen: remote.serverAt, pending: false } }
      : { kind: 'push', value: mine };
  }

  if (sameSlugs(mine.slugs, remote.slugs)) {
    // 같은 목록 — 마지막으로 본 계정 상태만 새로 적어 둔다
    return { kind: 'keep', value: { ...mine, at: remote.at, seen: remote.serverAt } };
  }

  // 계정 값이 마지막으로 본 뒤에 바뀌었다 → 다른 기기에서 바꾼 것이니 그쪽을 따른다
  if (mine.seen && remote.serverAt && remote.serverAt !== mine.seen) return adopt(remote, uid);

  // 예전 저장값(seen 없음): 시각(installed_apps_at)으로 고른다
  if (!mine.seen) {
    if (remote.at > mine.at) return adopt(remote, uid);
    return { kind: 'push', value: { ...mine, pending: true } };
  }

  // 같은 시점인데 목록이 다르다 → 계정 값을 따른다
  return adopt(remote, uid);
}
