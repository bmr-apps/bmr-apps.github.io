#!/usr/bin/env node
// '내 앱 서랍' 기기 간 동기화 규칙 시험 (네트워크 없음): 새 기기 · 일부러 비운 서랍 · 다른 기기 변경 · 아직 못 올린 변경 · 손님 서랍 · 계정 바꿈.
// 사용: node scripts/test-installed-sync.mjs
const R = await import('../src/installedSync.ts');

let pass = 0, fail = 0;
const ok = (c, l, x = '') => { if (c) { pass++; console.log('  ✓', l); } else { fail++; console.log('  ✗', l, x); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const UID = 'u-1';
const T1 = '2026-12-16T01:00:00.000000+00:00';
const T2 = '2026-12-16T02:00:00.000000+00:00';
const at = (iso) => Date.parse(iso);

/** 서버에서 받은 것 같은 user */
const user = (slugs, updated_at, atMs = at('2026-12-16T01:30:00Z')) => ({
  updated_at,
  user_metadata: { installed_apps: slugs, installed_apps_at: atMs },
});
/** 이 브라우저에 담긴 값 */
const saved = (slugs, { uid = UID, seen = T1, pending = false, atMs = at('2026-12-16T01:30:00Z') } = {}) =>
  ({ at: atMs, slugs, uid, seen, pending });

console.log('[새 기기 — 서랍 키가 아예 없다]');
{
  const d = R.reconcile(null, R.parseRemote(user(['typing', 'bible', 'conti'], T2)), UID);
  ok(d.kind === 'adopt', '계정 값을 그대로 받는다 (빈 목록으로 계정을 덮지 않는다)', d.kind);
  ok(eq(d.value.slugs, ['typing', 'bible', 'conti']), '앱 3개가 그대로 온다', JSON.stringify(d.value.slugs));
  ok(d.value.seen === T2 && d.value.pending === false, '마지막으로 본 계정 상태를 적어 둔다', JSON.stringify(d.value));
}
{
  const d = R.reconcile(null, null, UID);
  ok(d.kind === 'keep' && d.value.slugs.length === 0, '계정에도 서랍이 없으면 빈 서랍 — 올릴 것도 없다', JSON.stringify(d));
}

console.log('[일부러 비운 서랍 — 0개도 설정한 값이다]');
{
  const A = R.reconcile(saved(['typing'], { seen: T1 }), R.parseRemote(user([], T2, at('2026-12-16T01:40:00Z'))), UID);
  ok(A.kind === 'adopt' && A.value.slugs.length === 0, '다른 기기에서 전부 뺐으면 이 기기도 비워진다', JSON.stringify(A));
  const B = R.reconcile(saved([], { seen: T1 }), R.parseRemote(user([], T1)), UID);
  ok(B.kind === 'keep' && B.value.slugs.length === 0, '양쪽 다 0개면 그대로', JSON.stringify(B));
}

console.log('[다른 기기에서 바꿨다 — 이미 열어 둔 탭도 따라간다]');
{
  const d = R.reconcile(saved(['typing', 'bible'], { seen: T1 }), R.parseRemote(user(['bible', 'conti'], T2)), UID);
  ok(d.kind === 'adopt', '계정 쪽 updated_at 이 마지막으로 본 것과 다르면 계정 값을 따른다', d.kind);
  ok(eq(d.value.slugs, ['bible', 'conti']), '바뀐 목록이 온다', JSON.stringify(d.value.slugs));
  ok(d.value.seen === T2, '새 updated_at 을 적어 둔다', String(d.value.seen));
}
{
  const d = R.reconcile(saved(['typing', 'bible'], { seen: T2 }), R.parseRemote(user(['typing', 'bible'], T2)), UID);
  ok(d.kind === 'keep' && eq(d.value.slugs, ['typing', 'bible']), '같은 목록이면 아무 일도 없다', d.kind);
}

console.log('[아직 계정에 못 올린 변경 (저장 실패)]');
{
  const d = R.reconcile(saved(['typing', 'bible'], { seen: T1, pending: true }), R.parseRemote(user(['typing'], T2)), UID);
  ok(d.kind === 'push', '이 브라우저 값이 최신 — 다른 기기 값에 밀리지 않는다', d.kind);
  ok(eq(d.value.slugs, ['typing', 'bible']), '못 올린 앱이 살아 있다', JSON.stringify(d.value.slugs));
}
{
  const d = R.reconcile(saved(['typing'], { seen: T1, pending: true }), R.parseRemote(user(['typing'], T2)), UID);
  ok(d.kind === 'keep' && d.value.pending === false, '사실 계정과 같은 값이면 pending 만 푼다', JSON.stringify(d));
}

console.log('[로그인하기 전에 쓰던 서랍]');
{
  const guest = saved(['typing', 'conti'], { uid: '' });
  const d = R.reconcile(guest, R.parseRemote(user(['bible'], T2)), UID);
  ok(d.kind === 'push', '손님으로 담은 앱이 있으면 계정 서랍과 합쳐 올린다', d.kind);
  ok(eq(d.value.slugs, ['typing', 'conti', 'bible']), '양쪽 앱이 모두 남는다', JSON.stringify(d.value.slugs));
  ok(d.value.uid === UID && d.value.pending === true, '이 계정 서랍으로 바뀐다', JSON.stringify(d.value));
}
{
  const d = R.reconcile(saved(['bible'], { uid: '' }), R.parseRemote(user(['bible'], T2)), UID);
  ok(d.kind === 'keep' && eq(d.value.slugs, ['bible']), '이미 계정에 있는 앱만 담았으면 그대로', d.kind);
}
{
  const d = R.reconcile(saved(['typing', 'conti'], { uid: '' }), null, UID);
  ok(d.kind === 'push' && eq(d.value.slugs, ['typing', 'conti']), '계정에 서랍이 없으면 손님 서랍을 그대로 올린다', JSON.stringify(d.value));
}

console.log('[같은 브라우저에서 다른 계정으로 로그인]');
{
  const A = saved(['typing', 'bible'], { uid: 'u-other' });
  const d = R.reconcile(A, R.parseRemote(user(['conti'], T2)), UID);
  ok(d.kind === 'adopt' && eq(d.value.slugs, ['conti']), '앞 계정의 서랍을 새 계정에 올리지 않는다', JSON.stringify(d));
}
{
  const A = saved(['typing'], { uid: 'u-other' });
  const d = R.reconcile(A, null, UID);
  ok(d.kind === 'keep' && d.value.slugs.length === 0, '계정에 서랍이 없으면 빈 서랍으로 시작 (앞 계정 목록을 올리지 않는다)', JSON.stringify(d));
}

console.log('[예전 저장값 (seen 없음 — 이번 판으로 올리기 전)]');
{
  const old = { at: at('2026-12-16T00:00:00Z'), slugs: ['typing'], uid: UID, seen: null, pending: false };
  const d = R.reconcile(old, R.parseRemote(user(['typing', 'bible', 'conti'], T2, at('2026-12-16T01:50:00Z'))), UID);
  ok(d.kind === 'adopt' && d.value.slugs.length === 3, '계정 시각이 더 최근이면 계정 값을 받는다', JSON.stringify(d.value.slugs));
  const d2 = R.reconcile(old, R.parseRemote(user([], T2, at('2026-12-15T23:00:00Z'))), UID);
  ok(d2.kind === 'push' && eq(d2.value.slugs, ['typing']), '이 브라우저 시각이 더 최근이면 올린다', JSON.stringify(d2.value));
  const d3 = R.reconcile({ at: 0, slugs: ['typing'], uid: '', seen: null, pending: false }, R.parseRemote(user(['bible'], T2)), UID);
  ok(d3.kind === 'push' && eq(d3.value.slugs, ['typing', 'bible']), '계정 정보가 없던 시절의 저장값(uid 없음)은 손님 서랍처럼 합친다', JSON.stringify(d3.value));
}

console.log('[저장값 읽기 — 깨져 있어도 화면이 망가지지 않게]');
{
  ok(R.parseLocal(null) === null && R.parseLocal('') === null, '빈 값 → null');
  ok(R.parseLocal('{oops') === null, 'JSON 이 깨짐 → null');
  ok(R.parseLocal('null') === null, 'null → null');
  const messy = R.parseLocal(JSON.stringify({ at: 'x', slugs: ['typing', 'typing', 'BIG', 'ok-slug', 5, 'a'.repeat(60)], seen: 3, pending: 'yes' }));
  ok(eq(messy.slugs, ['typing', 'ok-slug']), '이상한 주소 이름은 버리고 겹친 것은 하나만', JSON.stringify(messy.slugs));
  ok(messy.at === 0 && messy.seen === null && messy.pending === false, '숫자·글자가 아닌 값은 기본값으로', JSON.stringify(messy));
  const many = R.parseLocal(JSON.stringify({ at: 1, slugs: Array.from({ length: 60 }, (_, i) => `app-${i}`) }));
  ok(many.slugs.length === R.DRAWER_MAX, `서랍은 ${R.DRAWER_MAX}개까지`, String(many.slugs.length));
}

console.log('[계정 값 읽기]');
{
  ok(R.parseRemote(null) === null && R.parseRemote({ user_metadata: {} }) === null, '서랍을 담은 적이 없으면 null');
  const empty = R.parseRemote({ user_metadata: { installed_apps: [] }, updated_at: T1 });
  ok(empty && empty.slugs.length === 0 && empty.at === 0, '빈 배열은 설정된 0개로 읽는다', JSON.stringify(empty));
  ok(R.parseRemote({ user_metadata: { installed_apps: ['x'] } }).serverAt === null, 'updated_at 이 없어도 읽는다');
}

console.log(`\n${pass} 통과 · ${fail} 실패`);
process.exit(fail ? 1 : 0);
