// DB 비밀번호 발급 뒤 저장소 Actions 비밀값(DATABASE_URL) 자동 갱신 시험 — 네트워크·GitHub 토큰 없이 가짜로 돌린다.
// 실행: deno test -A scripts/test-db-secret.ts
// 확인하는 것: ① 주소 모양 검사(이 앱 계정·이 프로젝트만) ② 공개 키 조회 → 봉인 값 PUT(key_id) ③ GitHub 이 푸는 값이 화면에 보여 준 주소와 같은지
//              ④ 실패(404·403·시간 초과)는 던지지 않고 { ok:false } 로만 ⑤ 비밀번호가 결과·사유에 새지 않는지 ⑥ guard 허용 목록이 이 경로만 통과시키는지
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import sodium from 'npm:libsodium-wrappers@0.7.15';
import { dbUrlProblem, setDatabaseUrlSecret, type SecretGitHub } from '../supabase/functions/hub-provision/dbsecret.ts';
import { GitHub, HttpError, names, REF } from '../supabase/functions/hub-provision/guard.ts';

await sodium.ready;

const N = names('demo-app'); // demo_app_dev
const PW = '0123456789abcdef'.repeat(3); // hub-dbcred 의 newPassword() 와 같은 모양 (24바이트 hex = 48자)
const URL_OK = `postgresql://${N.dev}.${REF}:${PW}@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres`;
const kp = sodium.crypto_box_keypair();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

type Call = { method: string; path: string; body?: unknown };
function fakeGh(reply: (c: Call & { n: number }) => { status: number; ok: boolean; data: unknown }): SecretGitHub & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls, path: `/repos/bmr-apps/${N.slug}`,
    async call(method, path, body) {
      const c = { method, path, body };
      calls.push(c);
      const r = reply({ ...c, n: calls.length });
      return { status: r.status, ok: r.ok, data: r.data } as { status: number; ok: boolean; data: any };
    },
  };
}
const publicKey = { status: 200, ok: true, data: { key_id: '568250167242205012', key: b64(kp.publicKey) } };
const putOk = { status: 201, ok: true, data: {} };

Deno.test('주소 모양: 이 앱 계정·이 프로젝트의 pooler 주소만 통과', () => {
  assertEquals(dbUrlProblem(N, URL_OK), null);
  // 트랜잭션 포트(6543)·직접 접속 호스트도 같은 계정 주소면 된다 (허브가 만들어 주는 주소와 같은 모양)
  assertEquals(dbUrlProblem(N, URL_OK.replace(':5432/', ':6543/')), null);
  assertEquals(dbUrlProblem(N, URL_OK.replace('@aws-1-ap-northeast-2.pooler.supabase.com', '@db.' + REF + '.supabase.co')), null);
  assertStringIncludes(dbUrlProblem(N, URL_OK.replace(`${N.dev}.${REF}`, `other_dev.${REF}`)) ?? '', 'DB 계정');
  assertStringIncludes(dbUrlProblem(N, URL_OK.replace(REF, 'abcdefghijklmnopqrst')) ?? '', 'DB 계정');
  assertEquals(dbUrlProblem(N, '') !== null, true);
  assertEquals(dbUrlProblem(N, URL_OK.replace('/postgres', '/otherdb')) !== null, true);
  assertEquals(dbUrlProblem(N, URL_OK + ' ') !== null, true);
  assertEquals(dbUrlProblem(N, 'https://example.com/' + 'x'.repeat(500)) !== null, true);
});

Deno.test('공개 키를 읽고 봉인 값을 key_id 와 함께 PUT 한다 (GitHub 이 푸는 값 = 화면에 보여 준 주소)', async () => {
  const gh = fakeGh((c) => (c.method === 'GET' ? publicKey : putOk));
  const r = await setDatabaseUrlSecret(gh, N, URL_OK);
  assertEquals(r, { ok: true });
  assertEquals(gh.calls.map((c) => `${c.method} ${c.path}`), [
    `GET /repos/bmr-apps/${N.slug}/actions/secrets/public-key`,
    `PUT /repos/bmr-apps/${N.slug}/actions/secrets/DATABASE_URL`,
  ]);
  const put = gh.calls[1].body as { encrypted_value: string; key_id: string };
  assertEquals(Object.keys(put).sort(), ['encrypted_value', 'key_id']);
  assertEquals(put.key_id, '568250167242205012');
  assert(/^[A-Za-z0-9+/]+={0,2}$/.test(put.encrypted_value), 'encrypted_value 는 base64');
  const raw = Uint8Array.from(atob(put.encrypted_value), (c) => c.charCodeAt(0));
  assertEquals(new TextDecoder().decode(sodium.crypto_box_seal_open(raw, kp.publicKey, kp.privateKey)), URL_OK);
});

Deno.test('주소가 이 앱 것이 아니면 GitHub 을 아예 부르지 않는다', async () => {
  const gh = fakeGh(() => publicKey);
  const r = await setDatabaseUrlSecret(gh, N, URL_OK.replace(`${N.dev}.${REF}`, `other_dev.${REF}`));
  assertEquals(r.ok, false);
  assertEquals(gh.calls.length, 0);
});

Deno.test('공개 키를 못 읽으면(404) 던지지 않고 실패 사유만 돌려준다', async () => {
  const gh = fakeGh(() => ({ status: 404, ok: false, data: { message: 'Not Found' } }));
  const r = await setDatabaseUrlSecret(gh, N, URL_OK);
  assertEquals(r.ok, false);
  assertStringIncludes(String(r.error), '404');
  assertEquals(gh.calls.length, 1); // PUT 은 시도하지 않는다
});

Deno.test('PUT 이 거부되면(403) 상태와 GitHub 사유를 남기고, 비밀번호는 어디에도 넣지 않는다', async () => {
  const gh = fakeGh((c) => (c.method === 'GET' ? publicKey : { status: 403, ok: false, data: { message: 'Resource not accessible by integration' } }));
  const r = await setDatabaseUrlSecret(gh, N, URL_OK);
  assertEquals(r.ok, false);
  assertStringIncludes(String(r.error), '403');
  assertStringIncludes(String(r.error), 'Resource not accessible');
  const text = JSON.stringify(r);
  assert(!text.includes(PW), '실패 사유에 비밀번호가 없어야 한다');
  assert(!text.includes(URL_OK), '실패 사유에 접속 주소가 없어야 한다');
});

Deno.test('공개 키 응답이 비어 있거나 봉인 중 오류가 나도 던지지 않는다', async () => {
  let gh = fakeGh(() => ({ status: 200, ok: true, data: {} }));
  let r = await setDatabaseUrlSecret(gh, N, URL_OK);
  assertEquals(r.ok, false);
  assertStringIncludes(String(r.error), '공개 키');
  gh = fakeGh(() => ({ status: 200, ok: true, data: { key_id: 'k', key: btoa('short') } }));
  r = await setDatabaseUrlSecret(gh, N, URL_OK);
  assertEquals(r.ok, false);
  assert(!JSON.stringify(r).includes(PW), '오류 문구에 비밀번호가 없어야 한다');
});

Deno.test('guard 허용 목록: 이 앱 저장소의 DATABASE_URL 하나만 PUT 할 수 있다', async () => {
  const real = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push(`${init?.method ?? 'GET'} ${String(input)}`);
    return new Response('{}', { status: 201, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const gh = new GitHub(N.slug, 'test-token');
    const ok = await gh.call('PUT', `${gh.path}/actions/secrets/DATABASE_URL`, { encrypted_value: 'AAAA', key_id: 'k' });
    assertEquals(ok.status, 201);
    assertEquals(seen, [`PUT https://api.github.com/repos/bmr-apps/${N.slug}/actions/secrets/DATABASE_URL`]);
    // 다른 저장소·다른 비밀값·값 없는 PUT 은 막힌다
    for (const path of ['/repos/bmr-apps/other/actions/secrets/DATABASE_URL', `${gh.path}/actions/secrets/OTHER_SECRET`, `${gh.path}/actions/secrets/DATABASE_URL`]) {
      let blocked = false;
      try { await gh.call('PUT', path, path.endsWith('DATABASE_URL') ? undefined : { encrypted_value: 'A', key_id: 'k' }); } catch (e) { blocked = e instanceof HttpError; }
      assert(blocked, `막혀야 한다: ${path}`);
    }
    assertEquals(seen.length, 1, '막힌 요청은 GitHub 으로 나가지 않는다');
  } finally { globalThis.fetch = real; }
});
