// 앱 저장소의 GitHub Actions 비밀값 `DATABASE_URL` 을 새 DB 접속 주소로 바꾼다.
//  · 주소 모양 검사 → 저장소 공개 키 조회 → libsodium 봉인(sealed box) → PUT actions/secrets/DATABASE_URL
//  · 비밀번호(주소)는 로그·감사 기록·응답 어디에도 남기지 않는다. 돌려주는 것은 성공/실패와 실패 사유뿐.
//  · 실패해도 던지지 않고 { ok:false } 로 돌려준다 (부른 쪽이 비밀번호 발급을 롤백하지 않게).
import { sealBoxBase64 } from './sealed.ts';
import { HttpError, REF, type Names } from './guard.ts';

export type SecretResult = { ok: boolean; error?: string };
/** GitHub 클래스(guard.ts) 중 이 파일이 쓰는 부분만 — 시험에서 가짜로 바꿔 끼울 수 있게 */
export type SecretGitHub = {
  path: string;
  call: (method: string, path: string, body?: unknown) => Promise<{ status: number; ok: boolean; data: any }>;
};

/** 이 앱의 DB 계정 주소 모양인지 확인한다. 문제가 있으면 안내 문구를, 없으면 null 을 돌려준다. (주소 값 자체는 문구에 넣지 않는다) */
export function dbUrlProblem(n: Names, url: string): string | null {
  if (!url) return 'DB 접속 주소가 비어 있습니다.';
  if (url.length > 400) return 'DB 접속 주소가 너무 깁니다.';
  if (/\s/.test(url)) return 'DB 접속 주소에 공백이 있습니다.';
  const prefix = `postgresql://${n.dev}.${REF}:`;
  if (!url.startsWith(prefix)) return `이 앱의 DB 계정(${n.dev}) 주소가 아닙니다.`;
  const rest = url.slice(prefix.length);
  const at = rest.lastIndexOf('@');
  if (at < 1) return 'DB 접속 주소에 호스트가 없습니다.';
  if (at > 200) return '비밀번호 부분이 너무 깁니다.';
  if (!/^[a-z0-9.-]{3,120}:\d{2,5}\/postgres$/.test(rest.slice(at + 1))) return 'DB 접속 주소의 호스트·DB 이름이 올바르지 않습니다.';
  return null;
}

/** 저장소 Actions 비밀값 DATABASE_URL 을 이 주소로 바꾼다. 실패는 { ok:false, error } 로만 알린다. */
export async function setDatabaseUrlSecret(gh: SecretGitHub, n: Names, url: string): Promise<SecretResult> {
  const bad = dbUrlProblem(n, url);
  if (bad) return { ok: false, error: bad };
  try {
    const pk = await gh.call('GET', `${gh.path}/actions/secrets/public-key`);
    if (!pk.ok) return { ok: false, error: `저장소 공개 키를 읽지 못했습니다 (${pk.status})` };
    const key = String(pk.data?.key ?? ''), keyId = String(pk.data?.key_id ?? '');
    if (!key || !keyId) return { ok: false, error: '저장소 공개 키 응답이 비어 있습니다.' };
    const put = await gh.call('PUT', `${gh.path}/actions/secrets/DATABASE_URL`, {
      encrypted_value: sealBoxBase64(url, key), key_id: keyId,
    });
    if (!put.ok) {
      return { ok: false, error: `저장소 Secret 등록 실패 (${put.status}${put.data?.message ? ': ' + String(put.data.message).slice(0, 120) : ''})` };
    }
    return { ok: true };
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : `저장소 Secret 갱신 중 오류 (${String((e as Error)?.message ?? e).slice(0, 120)})`;
    return { ok: false, error: msg.slice(0, 200) };
  }
}
