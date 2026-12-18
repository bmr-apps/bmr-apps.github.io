// hub-provision — 관리자가 허브에서 '승인'을 누르면 새 앱 개발 환경을 바로 만들고, 담당자 GitHub 권한을 맞춘다.
// 호출: POST { action, ... }  Authorization: Bearer <허브 로그인 토큰>  — 승인·앱 만들기·담당자 변경은 '관리자'만 (DB 의 역할로 확인)
//   auto_approve  { request_id }                    개발자(staff) 본인이 낸 '학생 개인정보 없음' 신청을 관리자 승인 없이 바로 승인 + 만들기
//   approve       { request_id, note?, app_name? }  신청 승인 + 바로 만들기 시작
//   run           { request_id }                    이어서 만들기 / 실패한 단계부터 다시 시도
//   update_slug   { request_id, slug, app_name? }   멈춘 승인 건의 주소(slug)를 바꾼 뒤 이어서 만들 준비 (아직 자원이 안 만들어진 경우만)
//   reject_failed { request_id, note? }             멈춘 승인 건을 반려로 되돌림 (아직 자원이 안 만들어진 경우만)
//   add_owner     { app_id, name, email?, github_username?, role? }   담당자 추가 + 저장소 push 권한 초대
//   update_owner  { owner_id, name, email?, github_username?, role? } 담당자 수정 (GitHub 아이디가 바뀌면 옛 권한 회수 → 새로 초대)
//   remove_owner  { owner_id }                      담당자 빼기 + 저장소 권한 회수
//   sync_owner    { owner_id }                      GitHub 권한 상태 다시 확인 / 초대 다시 시도
//   dbsecret(내부) { slug, database_url }            서버 키(다른 허브 함수)로만 — 발급한 DB 주소를 그 앱 저장소 Actions 비밀값 DATABASE_URL 로
// 안전장치: 허용 목록(guard.ts) 밖의 외부 호출 불가, 지우기 경로 없음(담당자 권한 회수 제외), 이미 있는 저장소·스키마·함수·버킷은
//          이 신청이 만든 것이 아니면 손대지 않고 멈춤, 한 번에 하나만 실행, 시간당 횟수 제한, 모든 동작을 audit_log 에 기록.
// 관리 토큰(BMR_MGMT_TOKEN)·GitHub 토큰(BMR_GH_TOKEN)은 암호문으로만 함수 비밀값에 있고, 푸는 열쇠는 이 함수 배포본에만 있다
// (같은 프로젝트의 다른 앱 함수가 환경변수를 읽어도 토큰을 쓸 수 없게).
import postgres from 'npm:postgres@3.4.5';
import { DOMAIN, GH_RE, GitHub, HttpError, Mgmt, names, ORG, REF, reservedProblem, Store, type Names } from './guard.ts';
import { FN_SOURCE, MAIL_SOURCE, REPO_FILES, SQL_APP, SQL_STARTER } from './templates.ts';
import { sealBoxBase64 } from './sealed.ts';
import { setDatabaseUrlSecret } from './dbsecret.ts';
import { PROVISION_KEY } from './_key.ts';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const POOL_HOST = Deno.env.get('BMR_POOL_HOST') || 'aws-1-ap-northeast-2.pooler.supabase.com';
const HUB = 'https://apps.bmrschool.net';
const ORIGINS = [HUB, 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173'];
const LIMIT = { approvePerHour: 6, runPerUserHour: 80, ownerPerUserHour: 40, perIpHour: 200 };
const BUDGET_MS = 95_000; // 함수 한 번 실행에 쓸 시간 (넘으면 기록하고 이어서)
const NAME_RE = /^[^'"\\<>&`{}\r\n$]{1,40}$/;
const EMAIL_RE = /^[^@\s'"<>]{1,64}@[^@\s'"<>]{1,190}$/;
const db = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} });
if (new URL(SB_URL).hostname.split('.')[0] !== REF) throw new Error('hub-provision: 다른 프로젝트에서는 실행하지 않습니다');

function cors(req: Request): Record<string, string> {
  const o = req.headers.get('Origin') ?? '';
  return { 'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : HUB, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '600', Vary: 'Origin' };
}
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const safeEqual = (a: string, b: string) => { if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

// ---------- 토큰 (암호문 → 메모리에서만 풂) ----------
const b64d = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
let tokenCache: { mgmt: string; gh: string } | null = null;
async function tokens() {
  if (tokenCache) return tokenCache;
  const key = await crypto.subtle.importKey('raw', b64d(PROVISION_KEY), 'AES-GCM', false, ['decrypt']);
  const dec = async (name: string) => {
    const v = Deno.env.get(name) ?? '';
    if (!v.startsWith('enc:v1:')) throw new HttpError(500, `서버 설정(${name})이 없습니다. 관리자 봇에게 알려 주세요.`);
    const raw = b64d(v.slice(7));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: new TextEncoder().encode(name) }, key, raw.slice(12));
    return new TextDecoder().decode(pt);
  };
  tokenCache = { mgmt: await dec('BMR_MGMT_TOKEN'), gh: await dec('BMR_GH_TOKEN') };
  return tokenCache;
}

// ---------- 누가 부르나 / 기록 / 횟수 ----------
type Me = { id: string; email: string; role: string };
async function me(req: Request): Promise<Me> {
  const tok = /^Bearer\s+(.+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1] ?? '';
  if (!tok || tok.split('.').length !== 3) throw new HttpError(401, '로그인이 필요합니다.');
  const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${tok}` } });
  if (!r.ok) { await r.body?.cancel(); throw new HttpError(401, '로그인이 필요합니다.'); }
  const u = await r.json();
  const [p] = await db`select role, email from public.profiles where id = ${u.id}`;
  return { id: u.id, email: String(p?.email || u.email || '').toLowerCase(), role: String(p?.role ?? '') };
}
async function audit(u: Me | null, action: string, target: string, result: 'ok' | 'error' | 'denied', detail = '') {
  try {
    await db`insert into public.audit_log (actor, actor_email, action, target, result, detail)
      values (${u?.id ?? null}, ${(u?.email ?? '').slice(0, 200)}, ${action.slice(0, 60)}, ${target.slice(0, 200)}, ${result}, ${detail.slice(0, 2000)})`;
  } catch (e) { console.error('audit', String((e as Error)?.message ?? e).slice(0, 200)); }
}
async function rateLimit(req: Request, u: Me | null, action: string) {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  const [c] = await db`select
      count(*) filter (where ip = ${ip}) as by_ip,
      count(*) filter (where action in ('approve', 'auto_approve')) as approves,
      count(*) filter (where user_id = ${u?.id ?? null}::uuid and action = 'run') as runs,
      count(*) filter (where user_id = ${u?.id ?? null}::uuid and action like '%_owner') as owners
    from bmr_admin.provision_attempts where at > now() - interval '1 hour'`;
  if (Number(c.by_ip) >= LIMIT.perIpHour) throw new HttpError(429, '요청이 너무 많습니다. 한 시간 뒤 다시 시도하세요.');
  if ((action === 'approve' || action === 'auto_approve') && Number(c.approves) >= LIMIT.approvePerHour) throw new HttpError(429, `새 앱은 한 시간에 ${LIMIT.approvePerHour}개까지만 만들 수 있습니다. 잠시 뒤 다시 시도하세요.`);
  if (action === 'run' && Number(c.runs) >= LIMIT.runPerUserHour) throw new HttpError(429, '다시 시도를 너무 많이 했습니다. 잠시 뒤 다시 시도하세요.');
  if (action.endsWith('_owner') && Number(c.owners) >= LIMIT.ownerPerUserHour) throw new HttpError(429, '담당자 변경을 너무 많이 했습니다. 잠시 뒤 다시 시도하세요.');
  await db`insert into bmr_admin.provision_attempts (user_id, ip, action) values (${u?.id ?? null}, ${ip}, ${action.slice(0, 40)})`;
  await db`delete from bmr_admin.provision_attempts where at < now() - interval '2 days'`;
}

/** 서버 키(service_role 또는 secret 키)인지 — 허브의 다른 함수가 부를 때만 통과한다 */
async function isServiceCaller(tok: string): Promise<boolean> {
  if (!tok) return false;
  if (safeEqual(tok, SERVICE)) return true;
  const t = await fetch(`${SB_URL}/auth/v1/admin/users?per_page=1`, { headers: { apikey: tok, Authorization: `Bearer ${tok}` } });
  const ok = t.ok; await t.body?.cancel(); return ok;
}
/** 내부용(action='dbsecret'): 허브가 새 DB 비밀번호를 발급한 직후, 이 앱 저장소의 Actions 비밀값 DATABASE_URL 을 새 주소로 바꾼다.
 *  · 서버 키로만 부를 수 있다 (허브 로그인 토큰으로는 안 됨). GitHub 토큰은 이 함수만 쥔다.
 *  · 주소(비밀번호 포함)는 기록·응답·로그에 남기지 않는다 — 성공/실패와 사유만. */
async function dbSecret(req: Request, b: Record<string, unknown>): Promise<Response> {
  const tok = /^Bearer\s+(.+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1] ?? '';
  if (!(await isServiceCaller(tok))) return json(req, 403, { ok: false, error: '권한이 없습니다.' });
  const url = String(b.database_url ?? '');
  let n: Names; let gh: GitHub;
  try { n = names(String(b.slug ?? '')); } catch { return json(req, 400, { ok: false, error: '주소(slug) 형식이 올바르지 않습니다.' }); }
  try { gh = new GitHub(n.slug, (await tokens()).gh); } catch { return json(req, 200, { ok: false, error: '서버 설정을 읽지 못했습니다 (GitHub 토큰)' }); }
  const r = await setDatabaseUrlSecret(gh, n, url);
  await audit(null, 'dbcred:ghsecret', n.slug, r.ok ? 'ok' : 'error', r.ok ? 'DATABASE_URL 자동 갱신' : String(r.error ?? '').slice(0, 300));
  return json(req, 200, r);
}

/** 내부용(action='owner_github'): hub-devtools 가 담당자를 추가·변경한 직후 GitHub 저장소 초대/권한 회수를 맞춘다.
 *  · mode='sync' { owner_id } → 그 담당자에게 저장소 쓰기 권한 초대·확인 (app_owners.gh_status 갱신)
 *  · mode='revoke' { app_id, github_username, except_owner? } → 같은 앱의 다른 담당자가 같은 아이디를 쓰지 않으면 권한 회수
 *  · 서버 키로만 부를 수 있다. GitHub 토큰은 이 함수만 쥔다. */
async function ownerGithub(req: Request, b: Record<string, unknown>): Promise<Response> {
  const tok = /^Bearer\s+(.+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1] ?? '';
  if (!(await isServiceCaller(tok))) return json(req, 403, { ok: false, error: '권한이 없습니다.' });
  const mode = String(b.mode ?? 'sync');
  try {
    if (mode === 'sync') {
      const ownerId = Number(b.owner_id);
      if (!Number.isSafeInteger(ownerId) || ownerId <= 0) return json(req, 400, { ok: false, error: '담당자를 확인해 주세요.' });
      const [o] = await db`select o.id, o.name, o.github_username, a.slug from public.app_owners o join public.apps a on a.id = o.app_id where o.id = ${ownerId}`;
      if (!o) return json(req, 404, { ok: false, error: '담당자를 찾을 수 없습니다.' });
      const st = o.github_username ? await syncOwnerRow(ownerId) : null;
      await audit(null, 'owner:gh_sync', String(o.slug), st?.status === 'failed' ? 'error' : 'ok', `${String(o.name)}${o.github_username ? ' @' + String(o.github_username) : ''} · ${st ? `${st.status} ${st.error ?? st.detail ?? ''}` : 'GitHub 아이디 없음'}`);
      return json(req, 200, { ok: true, github: st });
    }
    if (mode === 'revoke') {
      const appId = Number(b.app_id);
      const user = String(b.github_username ?? '').trim().replace(/^@/, '');
      if (!Number.isSafeInteger(appId) || appId <= 0 || !GH_RE.test(user)) return json(req, 400, { ok: false, error: '앱·GitHub 아이디를 확인해 주세요.' });
      const [a] = await db`select slug from public.apps where id = ${appId}`;
      if (!a) return json(req, 404, { ok: false, error: '앱을 찾을 수 없습니다.' });
      const except = Number(b.except_owner ?? 0) || 0;
      const revoked = await maybeRevoke(appId, String(a.slug), user, except);
      await audit(null, 'owner:gh_revoke', String(a.slug), 'ok', `@${user} · ${revoked}`);
      return json(req, 200, { ok: true, revoked });
    }
    return json(req, 400, { ok: false, error: '알 수 없는 요청입니다.' });
  } catch (e) {
    if (e instanceof HttpError) return json(req, e.status, { ok: false, error: e.message });
    const msg = String((e as Error)?.message ?? e).slice(0, 200);
    console.error('hub-provision ownerGithub', mode, msg);
    return json(req, 500, { ok: false, error: '서버 오류가 났습니다.' });
  }
}

// ---------- 공통 ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const render = (t: string, vars: Record<string, string>) => t.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
function publishableKey(): string {
  try {
    const j = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}');
    const v = (j.default ?? Object.values(j)[0]) as string | undefined;
    if (v && v.startsWith('sb_publishable_')) return v;
  } catch { /* 아래로 */ }
  throw new HttpError(500, '공개 키를 찾지 못했습니다.');
}
async function slugProblem(slug: string): Promise<string | null> {
  const [r] = await db`select private.slug_problem(${slug}) as p`;
  return r?.p ?? null;
}
type Req = {
  id: number; slug: string; app_name: string; purpose: string; data_handled: string; has_student_pii: boolean; github_username: string;
  requester_name: string; requester_email: string | null; status: string; app_id: number | null; requested_by: string;
  provision_status: string | null; provision_steps: Record<string, unknown>; provision_attempts: number; provision_lease_until: string | null;
};
async function getReq(id: unknown): Promise<Req> {
  if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) throw new HttpError(400, '신청 번호를 확인해 주세요.');
  const [r] = await db`select * from public.app_requests where id = ${Number(id)}`;
  if (!r) throw new HttpError(404, '신청을 찾을 수 없습니다.');
  return r as unknown as Req;
}
/** 만들기가 멈췄는가 — 실패했거나, 실행 중 표시(임차)가 끊긴 채 남아 있는 경우 */
function stuck(r: Req): boolean {
  if (r.provision_status === 'failed') return true;
  return r.provision_status === 'running' && (!r.provision_lease_until || new Date(r.provision_lease_until).getTime() < Date.now());
}
/** 자원(스키마·역할·버킷·함수·저장소)이 만들어지는 단계 — 하나라도 끝났으면 주소만 바꿀 수 없다 (이름이 이미 박혀 있음) */
const RESOURCE_STEPS = ['db', 'fn_secret', 'starter', 'expose', 'bucket', 'function', 'repo'] as const;
function madeSteps(r: Req): string[] {
  const st = (r.provision_steps ?? {}) as Record<string, unknown>;
  return RESOURCE_STEPS.filter((k) => st[k] === 'done');
}

// 이미 있는 것과 겹치는지 (하나라도 있으면 만들지 않음)
async function collisions(n: Names, mgmt: Mgmt, gh: GitHub, store: Store, appId: number | null): Promise<string[]> {
  const out: string[] = [];
  const [d] = await db`select
      exists (select 1 from public.apps where slug = ${n.slug} and (${appId}::bigint is null or id <> ${appId}::bigint)) as app,
      exists (select 1 from pg_namespace where nspname = ${n.schema}) as schema,
      exists (select 1 from pg_roles where rolname in (${n.dev}, ${n.fnRole}, ${n.schema})) as role,
      exists (select 1 from vault.secrets where name = ${n.vault}) as vault,
      exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like ${n.slug + ': %'}) as pol`;
  if (d.app) out.push(`허브에 같은 주소(${n.slug})의 앱이 이미 있습니다`);
  if (d.schema) out.push(`DB 스키마 ${n.schema} 가 이미 있습니다`);
  if (d.role) out.push(`DB 역할 ${n.dev}/${n.fnRole} 가 이미 있습니다`);
  if (d.vault) out.push(`DB 비밀번호 보관 칸 ${n.vault} 가 이미 있습니다`);
  if (d.pol) out.push(`버킷 정책 '${n.slug}: …' 가 이미 있습니다`);
  const repo = await gh.call('GET', gh.path);
  if (repo.ok) out.push(`GitHub 저장소 ${ORG}/${n.slug} 가 이미 있습니다`);
  else if (repo.status !== 404) out.push(`GitHub 저장소 확인 실패 (${repo.status})`);
  if ((await mgmt.functionSlugs()).includes(n.fn)) out.push(`서버 함수 ${n.fn} 가 이미 있습니다`);
  if ((await mgmt.secretNames()).includes(n.dbSecret)) out.push(`함수 비밀값 ${n.dbSecret} 가 이미 있습니다`);
  if (await store.exists()) out.push(`버킷 ${n.slug} 가 이미 있습니다`);
  return out;
}

// ---------- 담당자 GitHub 권한 ----------
type GhState = { status: 'invited' | 'active' | 'failed' | 'no_repo'; error?: string; detail?: string };
async function repoManaged(gh: GitHub, slug: string): Promise<boolean> {
  const m = await gh.call('GET', `${gh.path}/contents/.bmr-app.json`);
  if (!m.ok || !m.data?.content) return false;
  try { return JSON.parse(new TextDecoder().decode(b64d(String(m.data.content).replace(/\s/g, '')))).slug === slug; } catch { return false; }
}
async function grantAccess(gh: GitHub, slug: string, user: string): Promise<GhState> {
  if (!GH_RE.test(user)) return { status: 'failed', error: 'GitHub 아이디 형식이 올바르지 않습니다.' };
  if (!(await repoManaged(gh, slug))) return { status: 'no_repo', detail: 'BMR APPS 가 만든 저장소가 아니라 권한을 바꾸지 않았습니다.' };
  const p = await gh.call('GET', `${gh.path}/collaborators/${user}/permission`);
  const roleName = String(p.data?.role_name ?? ''), perm = String(p.data?.permission ?? '');
  if (p.ok && (['admin', 'maintain', 'write'].includes(roleName) || ['admin', 'write'].includes(perm))) {
    return { status: 'active', detail: `권한 있음 (${roleName || perm}${perm === 'admin' ? ' · 조직 관리자' : ''})` };
  }
  const inv = await gh.call('GET', `${gh.path}/invitations?per_page=100`);
  if (inv.ok && Array.isArray(inv.data) && inv.data.some((i: any) => String(i.invitee?.login ?? '').toLowerCase() === user.toLowerCase())) {
    return { status: 'invited', detail: '초대 수락 대기' };
  }
  const r = await gh.call('PUT', `${gh.path}/collaborators/${user}`, { permission: 'push' });
  if (r.status === 201) return { status: 'invited', detail: '초대함 (push 권한)' };
  if (r.status === 204) return { status: 'active', detail: '권한 있음' };
  if (r.status === 404 || r.status === 403 || r.status === 422) {
    const who = await gh.call('GET', `/users/${user}`);
    if (who.status === 404) return { status: 'failed', error: 'GitHub 에 없는 아이디입니다. 아이디를 확인해 주세요.' };
  }
  return { status: 'failed', error: `초대 실패 (GitHub ${r.status}${r.data?.message ? ': ' + String(r.data.message).slice(0, 120) : ''})` };
}
async function revokeAccess(gh: GitHub, slug: string, user: string): Promise<string> {
  if (!GH_RE.test(user)) return '아이디 형식이 달라 건너뜀';
  if (!(await repoManaged(gh, slug))) return 'BMR APPS 저장소가 아니라 건너뜀';
  const p = await gh.call('GET', `${gh.path}/collaborators/${user}/permission`);
  if (p.ok && p.data?.permission === 'admin') return '조직 관리자라 권한을 그대로 둠';
  const notes: string[] = [];
  const inv = await gh.call('GET', `${gh.path}/invitations?per_page=100`);
  if (inv.ok && Array.isArray(inv.data)) {
    for (const i of inv.data) if (String(i.invitee?.login ?? '').toLowerCase() === user.toLowerCase() && Number.isSafeInteger(i.id)) {
      const d = await gh.call('DELETE', `${gh.path}/invitations/${i.id}`); notes.push(d.ok ? '초대 취소' : `초대 취소 실패 ${d.status}`);
    }
  }
  const d = await gh.call('DELETE', `${gh.path}/collaborators/${user}`);
  notes.push(d.status === 204 ? '협업자 권한 회수' : d.status === 404 ? '협업자 아님' : `회수 실패 ${d.status}`);
  return notes.join(', ');
}
async function syncOwnerRow(ownerId: number): Promise<GhState | null> {
  const [o] = await db`select o.id, o.github_username, a.slug from public.app_owners o join public.apps a on a.id = o.app_id where o.id = ${ownerId}`;
  if (!o) throw new HttpError(404, '담당자를 찾을 수 없습니다.');
  if (!o.github_username) { await db`update public.app_owners set gh_status = null, gh_error = null, gh_status_at = now() where id = ${ownerId}`; return null; }
  let st: GhState;
  try { names(o.slug); st = await grantAccess(new GitHub(o.slug, (await tokens()).gh), o.slug, o.github_username); }
  catch (e) { st = { status: 'failed', error: e instanceof HttpError ? e.message : 'GitHub 연결 오류' }; }
  await db`update public.app_owners set gh_status = ${st.status}, gh_error = ${st.error ?? st.detail ?? null}, gh_status_at = now() where id = ${ownerId}`;
  return st;
}

// ---------- 만들기 단계 ----------
export const STEPS = ['check', 'db', 'fn_secret', 'starter', 'expose', 'bucket', 'function', 'repo', 'pages', 'vars', 'code', 'hub', 'mail', 'ai', 'invite', 'dbcred', 'ghsecret', 'health'] as const;
type Ctx = { r: Req; n: Names; name: string; mgmt: Mgmt; gh: GitHub; store: Store; steps: Record<string, unknown>; u: Me; t0: number };
async function saveSteps(c: Ctx, extra: { status?: string; error?: string | null; finished?: boolean } = {}) {
  await db`update public.app_requests set provision_steps = ${db.json(c.steps as Record<string, never>)},
      provision_status = coalesce(${extra.status ?? null}, provision_status),
      provision_error = ${extra.error === undefined ? db`provision_error` : extra.error},
      provision_finished_at = ${extra.finished ? db`now()` : db`provision_finished_at`},
      provision_lease_until = now() + interval '3 minutes'
    where id = ${c.r.id}`;
}
const vars = (c: Ctx, extra: Record<string, string> = {}) => ({
  SLUG: c.n.slug, SCHEMA: c.n.schema, DEV: c.n.dev, FNROLE: c.n.fnRole, FN: c.n.fn, PREFIX: c.n.prefix, APP_NAME: c.name,
  DOMAIN, SB_URL, REF, ORG, ...extra,
});
async function scram(pw: string) {
  const hmac = async (key: BufferSource, msg: string) => new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), new TextEncoder().encode(msg)));
  const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
  const salt = crypto.getRandomValues(new Uint8Array(16)), it = 4096;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const salted = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: it }, k, 256));
  const stored = new Uint8Array(await crypto.subtle.digest('SHA-256', await hmac(salted, 'Client Key')));
  return `SCRAM-SHA-256$${it}:${b64(salt)}$${b64(stored)}:${b64(await hmac(salted, 'Server Key'))}`;
}
const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** 메일 토큰은 SHA-256 해시만 남긴다 (hub-mail·hub-devtools 와 같은 방식) */
async function sha256hex(s: string): Promise<string> {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** 한 단계 실행. true = 끝남, false = 아직(다음 호출에서 이어서) */
async function runStep(c: Ctx, step: string): Promise<boolean> {
  const { n, mgmt, gh, store } = c;
  const started = c.steps[step] === 'started';
  const mark = async () => { c.steps[step] = 'started'; await saveSteps(c); };
  switch (step) {
    case 'check': {
      const col = await collisions(n, mgmt, gh, store, c.r.app_id);
      if (col.length) throw new HttpError(409, `이미 있는 자원과 겹쳐서 만들지 않았습니다: ${col.join(' · ')}`);
      return true;
    }
    case 'db': {
      if (!started) {
        const [d] = await db`select exists (select 1 from pg_namespace where nspname = ${n.schema}) as s, exists (select 1 from pg_roles where rolname in (${n.dev}, ${n.fnRole})) as r`;
        if (d.s || d.r) throw new HttpError(409, `DB 스키마/역할이 이미 있어 멈췄습니다 (${n.schema})`);
        await mark();
      }
      await mgmt.query(`begin;\n${render(SQL_APP, vars(c))}\ncommit;`);
      return true;
    }
    case 'fn_secret': {
      if (!started && (await mgmt.secretNames()).includes(n.dbSecret)) throw new HttpError(409, `함수 비밀값 ${n.dbSecret} 가 이미 있어 멈췄습니다`);
      await mark();
      const pw = hex(24);
      await mgmt.query(`alter role ${n.fnRole} password '${await scram(pw)}'`);
      await mgmt.setFnDbSecret(`postgresql://${n.fnRole}.${REF}:${pw}@${POOL_HOST}:6543/postgres`);
      for (let i = 0; i < 4; i++) { if ((await mgmt.secretNames()).includes(n.dbSecret)) return true; await sleep(800); }
      throw new HttpError(502, '함수 비밀값이 저장되지 않았습니다.');
    }
    case 'starter': {
      await mark();
      await mgmt.query(`begin;\n${render(SQL_STARTER, vars(c))}\ncommit;`);
      return true;
    }
    case 'expose': {
      await mgmt.exposeSchema();
      for (let i = 0; i < 5; i++) { if ((await mgmt.exposedSchemas()).includes(n.schema)) return true; await sleep(1500); }
      throw new HttpError(502, 'Data API 노출이 반영되지 않았습니다.');
    }
    case 'bucket': {
      const ex = await store.exists();
      if (ex && !started) throw new HttpError(409, `버킷 ${n.slug} 가 이미 있어 멈췄습니다`);
      if (!ex) { await mark(); await store.create(); }
      return true;
    }
    case 'function': {
      if (!started && (await mgmt.functionSlugs()).includes(n.fn)) throw new HttpError(409, `서버 함수 ${n.fn} 가 이미 있어 멈췄습니다`);
      await mark();
      // index.ts 가 './lib/hub.ts' 를 가져오므로 함께 넣어야 배포된다 (빠지면 400 Module not found).
      // mail.ts 는 index.ts 가 쓰지 않지만 저장소와 배포본을 같게 두려고 함께 넣는다.
      const rv = vars(c);
      await mgmt.deployFn(render(FN_SOURCE, rv), {
        'lib/hub.ts': render(REPO_FILES['supabase/functions/{{FN}}/lib/hub.ts'], rv),
        'mail.ts': render(MAIL_SOURCE, rv),
      });
      return true;
    }
    case 'repo': {
      const r = await gh.call('GET', gh.path);
      if (r.ok && !started) throw new HttpError(409, `GitHub 저장소 ${ORG}/${n.slug} 가 이미 있어 멈췄습니다`);
      if (!r.ok) {
        if (r.status !== 404) throw new HttpError(502, `저장소 확인 실패 (${r.status})`);
        await mark();
        const cr = await gh.call('POST', `/orgs/${ORG}/repos`, { name: n.slug, description: `${c.name} · BMR APPS`, homepage: n.url, private: false, auto_init: true, has_wiki: false, has_projects: false });
        if (!cr.ok) throw new HttpError(502, `저장소 만들기 실패 (GitHub ${cr.status}${cr.data?.message ? ': ' + String(cr.data.message).slice(0, 120) : ''})`);
      }
      for (let i = 0; i < 15; i++) { if ((await gh.call('GET', `${gh.path}/branches/main`)).ok) return true; await sleep(1500); }
      return false;
    }
    case 'pages': {
      const p = await gh.call('GET', `${gh.path}/pages`);
      if (p.status === 404) {
        const r = await gh.call('POST', `${gh.path}/pages`, { build_type: 'workflow' });
        if (!r.ok && r.status !== 409) throw new HttpError(502, `GitHub Pages 켜기 실패 (${r.status})`);
      } else if (!p.ok) throw new HttpError(502, `GitHub Pages 확인 실패 (${p.status})`);
      return true;
    }
    case 'vars': {
      for (const [k, v] of [['VITE_SUPABASE_URL', SB_URL], ['VITE_SUPABASE_PUBLISHABLE_KEY', publishableKey()]] as const) {
        const u = await gh.call('PATCH', `${gh.path}/actions/variables/${k}`, { name: k, value: v });
        if (u.status === 404) { const cr = await gh.call('POST', `${gh.path}/actions/variables`, { name: k, value: v }); if (!cr.ok) throw new HttpError(502, `Actions 변수 ${k} 실패 (${cr.status})`); }
        else if (!u.ok) throw new HttpError(502, `Actions 변수 ${k} 실패 (${u.status})`);
      }
      return true;
    }
    case 'code': {
      const ref = await gh.call('GET', `${gh.path}/git/ref/heads/main`);
      if (!ref.ok) throw new HttpError(502, `main 브랜치 읽기 실패 (${ref.status})`);
      const rv = vars(c, { PUB_KEY: publishableKey(), POOL_HOST, DIRECT_HOST: `db.${REF}.supabase.co` });
      const files: Record<string, string> = {};
      // 경로에도 {{FN}} 같은 자리표시가를 쓸 수 있게 한다 (예: supabase/functions/{{FN}}/lib/hub.ts)
      for (const [p, t] of Object.entries(REPO_FILES)) files[render(p, rv)] = render(t, rv);
      files[`supabase/functions/${n.fn}/index.ts`] = render(FN_SOURCE, rv);
      files[`supabase/functions/${n.fn}/mail.ts`] = render(MAIL_SOURCE, rv);
      const tree = await gh.call('POST', `${gh.path}/git/trees`, { tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) });
      if (!tree.ok) throw new HttpError(502, `파일 올리기 실패 (tree ${tree.status})`);
      const cm = await gh.call('POST', `${gh.path}/git/commits`, {
        message: `${c.name}: BMR APPS 개발 환경 (안내 페이지)`, tree: tree.data.sha, parents: [ref.data.object.sha],
        author: { name: 'BMR APPS 봇', email: 'bot@bmrschool.net' },
      });
      if (!cm.ok) throw new HttpError(502, `파일 올리기 실패 (commit ${cm.status})`);
      const up = await gh.call('PATCH', `${gh.path}/git/refs/heads/main`, { sha: cm.data.sha, force: false });
      if (!up.ok) throw new HttpError(502, `파일 올리기 실패 (ref ${up.status})`);
      c.steps.commit = String(cm.data.sha).slice(0, 12);
      return true;
    }
    case 'hub': {
      const tag = `[bmr-app:${n.slug} v2]`;
      const note = `${c.r.has_student_pii ? '학생 개인정보 처리: ' + c.r.data_handled + ' ' : c.r.data_handled ? c.r.data_handled + ' ' : ''}${tag} 스키마 ${n.schema} · DB 역할 ${n.dev} · 버킷 ${n.slug} · 함수 ${n.fn} · 신청 #${c.r.id}`.slice(0, 1000);
      await db.begin(async (t) => {
        const [ex] = await t`select id from public.apps where slug = ${n.slug}`;
        let appId: number;
        if (ex) {
          if (Number(ex.id) !== Number(c.r.app_id)) throw new HttpError(409, `허브에 같은 주소의 앱이 이미 있어 멈췄습니다`);
          appId = Number(ex.id);
        } else {
          // 새 앱은 서버 함수 자동 배포(fn_auto_deploy)를 기본으로 켜고 만든다 (관리자가 앱 화면에서 끌 수 있음)
          const [a] = await t`insert into public.apps (slug, name, description, url, repo_url, supabase_ref, status, note, fn_auto_deploy)
            values (${n.slug}, ${c.name}, ${c.r.purpose.slice(0, 1000)}, ${n.url}, ${n.repoUrl}, ${REF}, 'preparing', ${note}, true) returning id`;
          appId = Number(a.id);
          await t`update public.app_requests set app_id = ${appId} where id = ${c.r.id}`;
          c.r.app_id = appId;
        }
        const [o] = await t`select id from public.app_owners where app_id = ${appId} and lower(coalesce(github_username, '')) = lower(${c.r.github_username})`;
        if (!o) await t`insert into public.app_owners (app_id, name, email, github_username, role)
          values (${appId}, ${c.r.requester_name}, ${c.r.requester_email}, ${c.r.github_username}, '책임')`;
      });
      return true;
    }
    case 'mail': {
      // 새 앱이 처음부터 메일을 보낼 수 있게 <PREFIX>MAIL_TOKEN 을 바로 발급한다.
      // 실패해도 앱 만들기는 계속한다 (허브 앱 화면에서 다시 발급할 수 있음) — 결과만 단계 기록에 남긴다.
      try {
        const appId = Number(c.r.app_id ?? 0);
        if (!appId) { c.steps.mail_result = 'skipped'; c.steps.mail_note = '허브에 앱 행이 없어 건너뜀'; return true; }
        const [have] = await db`select 1 from bmr_admin.mail_tokens where app_id = ${appId}`;
        if (have) { c.steps.mail_result = 'skipped'; c.steps.mail_note = '이미 토큰 있음'; return true; }
        const plain = 'bmrmt_' + hex(32);
        await mgmt.setMailToken(plain);
        for (let i = 0; i < 3; i++) { if ((await mgmt.secretNames()).includes(n.mailSecret)) break; await sleep(700); }
        await db`insert into bmr_admin.mail_tokens (app_id, token_hash, set_at) values (${appId}, ${await sha256hex(plain)}, now())
          on conflict (app_id) do update set token_hash = excluded.token_hash, set_at = excluded.set_at`;
        c.steps.mail_result = 'ok';
      } catch (e) {
        const msg = (e instanceof HttpError ? e.message : String((e as Error)?.message ?? e)).slice(0, 200);
        console.error('hub-provision mail', msg);
        c.steps.mail_result = 'failed';
        c.steps.mail_note = `${msg} — 허브 앱 화면의 '메일 토큰 발급'에서 다시 시도할 수 있습니다`;
      }
      return true;
    }
    case 'ai': {
      // 새 앱이 처음부터 공용 AI 게이트웨이(hub-ai)를 부를 수 있게 <PREFIX>AI_TOKEN 을 바로 발급한다.
      // 실패해도 앱 만들기는 계속한다 (허브 앱 화면의 '🤖 앱 AI'에서 다시 발급할 수 있음) — 결과만 단계 기록에 남긴다.
      try {
        const appId = Number(c.r.app_id ?? 0);
        if (!appId) { c.steps.ai_result = 'skipped'; c.steps.ai_note = '허브에 앱 행이 없어 건너뜀'; return true; }
        const [have] = await db`select 1 from bmr_admin.ai_tokens where app_id = ${appId}`;
        if (have) { c.steps.ai_result = 'skipped'; c.steps.ai_note = '이미 토큰 있음'; return true; }
        const plain = 'bmrai_' + hex(32);
        await mgmt.setAiToken(plain);
        for (let i = 0; i < 3; i++) { if ((await mgmt.secretNames()).includes(n.aiSecret)) break; await sleep(700); }
        await db`insert into bmr_admin.ai_tokens (app_id, token_hash, set_at) values (${appId}, ${await sha256hex(plain)}, now())
          on conflict (app_id) do update set token_hash = excluded.token_hash, set_at = excluded.set_at`;
        c.steps.ai_result = 'ok';
      } catch (e) {
        const msg = (e instanceof HttpError ? e.message : String((e as Error)?.message ?? e)).slice(0, 200);
        console.error('hub-provision ai', msg);
        c.steps.ai_result = 'failed';
        c.steps.ai_note = `${msg} — 허브 앱 화면의 '🤖 앱 AI'에서 다시 발급할 수 있습니다`;
      }
      return true;
    }
    case 'invite': {
      const [o] = await db`select id from public.app_owners where app_id = ${c.r.app_id} and lower(coalesce(github_username, '')) = lower(${c.r.github_username}) order by id limit 1`;
      const st = o ? await syncOwnerRow(Number(o.id)) : null;
      c.steps.invite_result = st?.status ?? 'none';
      if (st?.status === 'failed') c.steps.invite_error = st.error ?? '';
      return true;
    }
    case 'dbcred': {
      await mark();
      let last = 0;
      for (let i = 0; i < 4; i++) {
        const r = await fetch(`${SB_URL}/functions/v1/hub-dbcred`, { method: 'POST', headers: { Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stage', slug: n.slug }) });
        last = r.status; await r.body?.cancel();
        if (r.ok) return true;
        await sleep(2000);
      }
      throw new HttpError(502, `처음 DB 비밀번호를 준비하지 못했습니다 (hub-dbcred ${last})`);
    }
    case 'ghsecret': {
      // 이 앱 저장소의 GitHub Actions 비밀값 DATABASE_URL 을 자동으로 넣는다.
      // push 할 때 deploy.yml 이 이 값으로 supabase/migrations/*.sql 을 자동 실행한다 (선생님 PC·로컬 명령 없이).
      // 값은 승인 때 만들어 Vault 에 둔 '처음 DB 비밀번호'를 그대로 쓴다 → 담당자가 허브에서 받는 비밀번호와 같은 값.
      // 실패해도 앱 만들기는 계속한다(안내만) — 저장소 Settings 에서 직접 넣을 수 있다.
      await mark();
      try {
        const [v] = await db`select decrypted_secret from vault.decrypted_secrets where name = ${n.vault}`;
        if (!v?.decrypted_secret) {
          c.steps.ghsecret_result = 'skipped';
          c.steps.ghsecret_note = '처음 DB 비밀번호가 이미 전달되어 건너뜀 — 비밀번호를 새로 발급했다면 저장소 Secrets 에 직접 넣어야 합니다';
          return true;
        }
        const url = `postgresql://${n.dev}.${REF}:${encodeURIComponent(String(v.decrypted_secret))}@${POOL_HOST}:5432/postgres`;
        const pk = await gh.call('GET', `${gh.path}/actions/secrets/public-key`);
        if (!pk.ok) throw new HttpError(502, `Actions 공개 키를 읽지 못했습니다 (${pk.status})`);
        const put = await gh.call('PUT', `${gh.path}/actions/secrets/DATABASE_URL`, {
          encrypted_value: sealBoxBase64(url, String(pk.data?.key ?? '')), key_id: String(pk.data?.key_id ?? ''),
        });
        if (!put.ok) throw new HttpError(502, `DATABASE_URL 비밀값 등록 실패 (${put.status}${put.data?.message ? ': ' + String(put.data.message).slice(0, 120) : ''})`);
        c.steps.ghsecret_result = 'ok';
      } catch (e) {
        const msg = (e instanceof HttpError ? e.message : String((e as Error)?.message ?? e)).slice(0, 200);
        console.error('hub-provision ghsecret', msg);
        c.steps.ghsecret_result = 'failed';
        c.steps.ghsecret_note = `${msg} — 저장소 Settings → Secrets and variables → Actions 에서 DATABASE_URL 을 직접 넣을 수 있습니다`;
      }
      return true;
    }
    case 'health': {
      for (let i = 0; i < 6; i++) {
        try {
          const r = await fetch(`${SB_URL}/functions/v1/${n.fn}/health`);
          if (r.ok && (await r.json()).db === true) return true;
          else await r.body?.cancel();
        } catch { /* 다시 */ }
        if (Date.now() - c.t0 > BUDGET_MS) break;
        await sleep(3000);
      }
      const tries = Number(c.steps.health_tries ?? 0) + 1;
      c.steps.health_tries = tries;
      if (tries >= 5) throw new HttpError(502, `서버 함수 ${n.fn} 가 DB 에 붙지 않습니다 (/health). 잠시 뒤 다시 시도하세요.`);
      return false;
    }
  }
  throw new HttpError(500, '알 수 없는 단계');
}

async function provision(r: Req, u: Me): Promise<{ more: boolean }> {
  const rp = reservedProblem(r.slug);
  if (rp) throw new HttpError(400, `${rp} 주소를 바꾼 뒤('✏️ 주소 바꿔서 다시 시도') 다시 시도해 주세요.`);
  const n = names(r.slug);
  const name = r.app_name.trim();
  if (!NAME_RE.test(name)) throw new HttpError(400, '앱 이름은 40자 이내로, 따옴표·꺾쇠·중괄호 없이 적어 주세요.');
  // 한 번에 하나만 (프로젝트 설정·비밀값을 동시에 바꾸면 하나가 사라질 수 있음)
  const [lease] = await db`update bmr_admin.provision_lease set request_id = ${r.id}, until = now() + interval '3 minutes'
    where id = 1 and (until < now() or request_id = ${r.id}) returning id`;
  if (!lease) throw new HttpError(409, '다른 앱을 만드는 중입니다. 잠시 뒤 다시 시도하세요.');
  const tk = await tokens();
  const c: Ctx = { r, n, name, mgmt: new Mgmt(n, tk.mgmt), gh: new GitHub(n.slug, tk.gh), store: new Store(n, SB_URL, SERVICE), steps: { ...(r.provision_steps ?? {}) }, u, t0: Date.now() };
  await db`update public.app_requests set provision_status = 'running', provision_error = null, provision_attempts = provision_attempts + 1,
      provision_started_at = coalesce(provision_started_at, now()), provision_lease_until = now() + interval '3 minutes' where id = ${r.id}`;
  try {
    for (const step of STEPS) {
      if (c.steps[step] === 'done') continue;
      if (Date.now() - c.t0 > BUDGET_MS) { await saveSteps(c); return { more: true }; }
      let ok: boolean;
      try { ok = await runStep(c, step); }
      catch (e) {
        const msg = e instanceof HttpError ? e.message : `서버 오류 (${String((e as Error)?.message ?? e).slice(0, 160)})`;
        c.steps.failed_step = step;
        await saveSteps(c, { status: 'failed', error: `[${step}] ${msg}`, finished: true });
        await audit(u, `provision:${step}`, n.slug, 'error', msg);
        throw new HttpError(e instanceof HttpError && e.status < 500 ? e.status : 502, msg);
      }
      if (!ok) { await saveSteps(c); return { more: true }; }
      c.steps[step] = 'done'; delete c.steps.failed_step;
      await saveSteps(c);
      if (step !== 'check') await audit(u, `provision:${step}`, n.slug,
        (step === 'mail' && c.steps.mail_result === 'failed') || (step === 'ai' && c.steps.ai_result === 'failed') || (step === 'ghsecret' && c.steps.ghsecret_result === 'failed') ? 'error' : 'ok',
        step === 'code' ? `commit ${c.steps.commit ?? ''}`
          : step === 'invite' ? `GitHub ${c.r.github_username}: ${c.steps.invite_result}${c.steps.invite_error ? ' · ' + c.steps.invite_error : ''}`
          : step === 'mail' ? `메일 토큰 ${c.steps.mail_result ?? ''}${c.steps.mail_note ? ' · ' + c.steps.mail_note : ''}`
          : step === 'ai' ? `AI 토큰 ${c.steps.ai_result ?? ''}${c.steps.ai_note ? ' · ' + c.steps.ai_note : ''}`
          : step === 'ghsecret' ? `DATABASE_URL ${c.steps.ghsecret_result ?? ''}${c.steps.ghsecret_note ? ' · ' + c.steps.ghsecret_note : ''}` : '');
    }
    const warn = [
      c.steps.invite_result === 'failed' ? `GitHub 초대 실패: ${c.steps.invite_error ?? ''} (담당 개발자에서 다시 시도)` : null,
      c.steps.mail_result === 'failed' ? `메일 토큰 자동 발급 실패: ${c.steps.mail_note ?? ''}` : null,
      c.steps.ai_result === 'failed' ? `AI 토큰 자동 발급 실패: ${c.steps.ai_note ?? ''}` : null,
      c.steps.ghsecret_result === 'failed' ? `DATABASE_URL 자동 등록 실패: ${c.steps.ghsecret_note ?? ''}` : null,
    ].filter(Boolean).join(' / ') || null;
    await saveSteps(c, { status: 'done', error: warn, finished: true });
    await audit(u, 'provision:done', n.slug, 'ok', `${name} · ${n.url}`);
    return { more: false };
  } finally {
    await db`update bmr_admin.provision_lease set until = '-infinity' where id = 1 and request_id = ${r.id}`;
    await db`update public.app_requests set provision_lease_until = null where id = ${r.id}`;
  }
}

// ---------- 담당자 입력 검사 ----------
function ownerInput(b: Record<string, unknown>) {
  const name = String(b.name ?? '').trim();
  const email = String(b.email ?? '').trim().toLowerCase() || null;
  const gh = String(b.github_username ?? '').trim().replace(/^@/, '') || null;
  const role = String(b.role ?? '').trim() || '담당';
  if (name.length < 1 || name.length > 100) throw new HttpError(400, '이름을 1~100자로 적어 주세요.');
  if (email && !EMAIL_RE.test(email)) throw new HttpError(400, '이메일 형식을 확인해 주세요.');
  if (gh && !GH_RE.test(gh)) throw new HttpError(400, 'GitHub 아이디 형식을 확인해 주세요.');
  if (role.length > 30) throw new HttpError(400, '역할은 30자 이내로 적어 주세요.');
  return { name, email, gh, role };
}
async function ownerApp(ownerId: unknown) {
  if (!Number.isSafeInteger(Number(ownerId)) || Number(ownerId) <= 0) throw new HttpError(400, '담당자를 확인해 주세요.');
  const [o] = await db`select o.id, o.app_id, o.name, o.github_username, a.slug from public.app_owners o join public.apps a on a.id = o.app_id where o.id = ${Number(ownerId)}`;
  if (!o) throw new HttpError(404, '담당자를 찾을 수 없습니다.');
  return o as unknown as { id: number; app_id: number; name: string; github_username: string | null; slug: string };
}
/** 같은 앱에 같은 GitHub 아이디를 쓰는 다른 담당자가 없을 때만 권한 회수 */
async function maybeRevoke(appId: number, slug: string, user: string, exceptOwner: number): Promise<string> {
  const [other] = await db`select 1 from public.app_owners where app_id = ${appId} and id <> ${exceptOwner} and lower(coalesce(github_username, '')) = lower(${user})`;
  if (other) return '같은 아이디의 다른 담당자가 있어 권한을 그대로 둠';
  try { names(slug); return await revokeAccess(new GitHub(slug, (await tokens()).gh), slug, user); }
  catch (e) { return e instanceof HttpError ? e.message : 'GitHub 연결 오류'; }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const o = req.headers.get('Origin');
  if (o && !ORIGINS.includes(o)) return json(req, 403, { error: '허용되지 않은 출처입니다.' });
  if (req.method !== 'POST') return json(req, 405, { error: 'POST 만 됩니다.' });
  let u: Me | null = null; let action = '';
  try {
    const text = await req.text();
    if (text.length > 8192) throw new HttpError(413, '요청이 너무 큽니다.');
    let b: Record<string, unknown> = {};
    try { b = text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, 'JSON 형식이 아닙니다.'); }
    action = String(b.action ?? '').slice(0, 40);
    // 내부 호출(허브의 다른 함수 → 이 함수): 서버 키로만. 허브 로그인 사용자용 동작이 아니다.
    if (action === 'dbsecret') return await dbSecret(req, b);
    if (action === 'owner_github') return await ownerGithub(req, b);
    u = await me(req).catch(async (e) => { await rateLimit(req, null, action || '?'); throw e; });
    if (u.role !== 'admin') {
      // 개발자(staff)가 스스로 낸 '학생 개인정보 없음' 신청만 자동 승인·이어서 만들기 허용 (본인 신청인지는 아래 각 동작에서 다시 확인)
      const selfService = u.role === 'staff' && (action === 'auto_approve' || action === 'run');
      if (!selfService) {
        await rateLimit(req, u, 'denied');
        await audit(u, action || '?', String(b.request_id ?? b.app_id ?? b.owner_id ?? ''), 'denied', `역할 ${u.role || '없음'}`);
        throw new HttpError(403, u.role === 'disabled' ? '사용이 중지된 계정입니다.' : '관리자만 승인·앱 만들기·담당자 변경을 할 수 있습니다.');
      }
    }
    await rateLimit(req, u, action || '?');

    // 개발자(staff)가 학생 개인정보를 다루지 않는 앱을 신청하면 관리자 승인 없이 바로 승인·생성한다.
    //  · 본인 신청(requested_by = u.id)이고 has_student_pii = false 이며 아직 pending 인 경우만.
    //  · 그 밖(학생 개인정보 있음·남의 신청)은 관리자 검토 대기로 남는다.
    if (action === 'auto_approve') {
      const r0 = await getReq(b.request_id);
      if (r0.requested_by !== u.id) throw new HttpError(403, '본인이 신청한 앱만 자동 승인할 수 있습니다.');
      if (r0.has_student_pii) throw new HttpError(403, '학생 개인정보를 다루는 앱은 관리자가 검토한 뒤 승인합니다.');
      if (r0.status !== 'pending') throw new HttpError(409, '대기 중인 신청이 아닙니다.');
      const name = r0.app_name.trim();
      if (!NAME_RE.test(name)) throw new HttpError(400, '앱 이름은 40자 이내로, 따옴표·꺾쇠·중괄호 없이 적어 주세요.');
      const rp = reservedProblem(r0.slug); if (rp) throw new HttpError(400, rp);
      const p = await slugProblem(r0.slug); if (p) throw new HttpError(400, p);
      if (!GH_RE.test(r0.github_username)) throw new HttpError(400, '신청서의 GitHub 아이디 형식이 올바르지 않습니다.');
      const n = names(r0.slug); const tk = await tokens();
      const col = await collisions(n, new Mgmt(n, tk.mgmt), new GitHub(n.slug, tk.gh), new Store(n, SB_URL, SERVICE), null);
      if (col.length) { await audit(u, 'auto_approve', n.slug, 'error', col.join(' · ')); throw new HttpError(409, `자동 승인하지 않았습니다 — 이미 있는 자원과 겹칩니다: ${col.join(' · ')}`); }
      const note = '자동 승인 (학생 개인정보 없음) · 신청자 본인';
      const [upd] = await db`update public.app_requests set status = 'approved', app_name = ${name}, review_note = ${note}, reviewed_by = ${u.id}, reviewed_at = now(),
          provision_status = 'running', provision_steps = '{"check":"done"}'::jsonb, provision_error = null, provision_started_at = now(), provision_finished_at = null
        where id = ${r0.id} and status = 'pending' returning id`;
      if (!upd) throw new HttpError(409, '대기 중인 신청이 아닙니다.');
      await audit(u, 'auto_approve', n.slug, 'ok', `신청 #${r0.id} ${name} · 학생 개인정보 없음 → 자동 승인`);
      const res = await provision(await getReq(r0.id), u);
      return json(req, 200, { ok: true, ...res, request: await getReq(r0.id) });
    }

    if (action === 'approve') {
      const r0 = await getReq(b.request_id);
      if (r0.status !== 'pending') throw new HttpError(409, '대기 중인 신청이 아닙니다.');
      const name = String(b.app_name ?? r0.app_name).trim();
      if (!NAME_RE.test(name)) throw new HttpError(400, '앱 이름은 40자 이내로, 따옴표·꺾쇠·중괄호 없이 적어 주세요. (승인 칸에서 고칠 수 있어요)');
      const note = String(b.note ?? '').slice(0, 2000);
      const rp = reservedProblem(r0.slug); if (rp) throw new HttpError(400, rp);
      const p = await slugProblem(r0.slug); if (p) throw new HttpError(400, p);
      if (!GH_RE.test(r0.github_username)) throw new HttpError(400, '신청서의 GitHub 아이디 형식이 올바르지 않습니다.');
      const n = names(r0.slug); const tk = await tokens();
      const col = await collisions(n, new Mgmt(n, tk.mgmt), new GitHub(n.slug, tk.gh), new Store(n, SB_URL, SERVICE), null);
      if (col.length) { await audit(u, 'approve', n.slug, 'error', col.join(' · ')); throw new HttpError(409, `승인하지 않았습니다 — 이미 있는 자원과 겹칩니다: ${col.join(' · ')}`); }
      const [upd] = await db`update public.app_requests set status = 'approved', app_name = ${name}, review_note = ${note}, reviewed_by = ${u.id}, reviewed_at = now(),
          provision_status = 'running', provision_steps = '{"check":"done"}'::jsonb, provision_error = null, provision_started_at = now(), provision_finished_at = null
        where id = ${r0.id} and status = 'pending' returning id`;
      if (!upd) throw new HttpError(409, '대기 중인 신청이 아닙니다.');
      await audit(u, 'approve', n.slug, 'ok', `신청 #${r0.id} ${name}${r0.has_student_pii ? ' · 학생 개인정보' : ''}`);
      const res = await provision(await getReq(r0.id), u);
      return json(req, 200, { ok: true, ...res, request: await getReq(r0.id) });
    }

    if (action === 'run') {
      const r = await getReq(b.request_id);
      if (u.role !== 'admin' && !(r.requested_by === u.id && r.has_student_pii === false)) {
        await audit(u, 'run', r.slug, 'denied', '본인 신청·학생 개인정보 없음이 아님');
        throw new HttpError(403, '본인이 신청한 학생 개인정보 없는 앱만 이어서 만들 수 있습니다.');
      }
      if (r.status !== 'approved') throw new HttpError(409, '승인된 신청만 이어서 만들 수 있습니다.');
      if (r.provision_status === 'done') return json(req, 200, { ok: true, more: false, request: r });
      const res = await provision(r, u);
      return json(req, 200, { ok: true, ...res, request: await getReq(r.id) });
    }

    // 멈춘 승인 건의 주소(slug)를 바꿔 다시 만들 수 있게 한다 — 아직 DB·저장소 등 자원이 하나도 안 만들어진 경우만.
    // 예: slug 'check' 는 PostgreSQL 예약어라 `create schema check` 가 구문 오류로 멈춤 (2026-11-28 별무리 출석 프로그램).
    if (action === 'update_slug' || action === 'change_slug') {
      const r = await getReq(b.request_id);
      const slug = String(b.slug ?? '').trim().toLowerCase();
      const name = String(b.app_name ?? r.app_name).trim();
      if (r.status !== 'approved') throw new HttpError(409, '승인된 신청만 주소를 바꿀 수 있습니다.');
      if (r.provision_status === 'done' || r.provision_steps?.hub === 'done' || r.app_id) {
        throw new HttpError(409, '이미 만들어진 신청입니다. 주소는 앱 화면에서 바꿀 수 없습니다.');
      }
      if (!stuck(r)) throw new HttpError(409, '만들기가 멈춘 신청만 주소를 바꿀 수 있습니다. 만들고 있는 중이면 끝난 뒤 다시 시도하세요.');
      if (madeSteps(r).length) throw new HttpError(409, '이미 DB나 저장소 일부가 만들어져 주소만 바꿀 수 없습니다. 반려 후 새로 신청해 주세요.');
      if (!NAME_RE.test(name)) throw new HttpError(400, '앱 이름은 40자 이내로, 따옴표·꺾쇠·중괄호 없이 적어 주세요.');
      const rp = reservedProblem(slug); if (rp) throw new HttpError(400, rp);
      const n = names(slug); // 모양 검사 (형식이 틀리면 400)
      const p = await slugProblem(n.slug); if (p) throw new HttpError(400, p);
      const tk = await tokens();
      // 실패한 단계에서 일부만 만들어졌을 수 있다 — 옛 주소로 남은 자원이 있으면 이름만 바꿔 넘어갈 수 없다
      if (n.slug !== r.slug) {
        const old = names(r.slug);
        const left = await collisions(old, new Mgmt(old, tk.mgmt), new GitHub(old.slug, tk.gh), new Store(old, SB_URL, SERVICE), null);
        if (left.length) {
          await audit(u, 'update_slug', `${r.slug} → ${n.slug}`, 'error', `이전 주소에 남은 자원: ${left.join(' · ')}`);
          throw new HttpError(409, `이전 주소(${r.slug})로 이미 만들어진 것이 있어 주소만 바꿀 수 없습니다: ${left.join(' · ')} — 반려 후 새로 신청해 주세요.`);
        }
      }
      const col = await collisions(n, new Mgmt(n, tk.mgmt), new GitHub(n.slug, tk.gh), new Store(n, SB_URL, SERVICE), null);
      if (col.length) {
        await audit(u, 'update_slug', `${r.slug} → ${n.slug}`, 'error', col.join(' · '));
        throw new HttpError(409, `주소를 바꾸지 않았습니다 — 이미 있는 자원과 겹칩니다: ${col.join(' · ')}`);
      }
      const [dup] = await db`select id from public.app_requests where id <> ${r.id} and slug = ${n.slug} and status in ('pending', 'approved') and app_deleted_at is null limit 1`;
      if (dup) {
        await audit(u, 'update_slug', `${r.slug} → ${n.slug}`, 'error', `같은 주소의 다른 신청 #${dup.id}`);
        throw new HttpError(409, `같은 주소(${n.slug})로 대기·승인된 신청이 이미 있습니다.`);
      }
      // 실패 표시와 '겹침 확인'(check) 단계를 되돌려 새 주소로 처음부터 다시 확인하게 한다
      const steps: Record<string, unknown> = { ...(r.provision_steps ?? {}) };
      delete steps.failed_step; delete steps.check;
      for (const k of RESOURCE_STEPS) if (steps[k] === 'started') delete steps[k];
      const how = `주소를 /${n.slug} 로 바꿨습니다. 이어서 만들 수 있습니다.`;
      const [row] = await db`update public.app_requests set slug = ${n.slug}, app_name = ${name},
          provision_steps = ${db.json(steps as Record<string, never>)}, provision_status = 'failed', provision_error = ${how},
          provision_finished_at = null, provision_lease_until = null
        where id = ${r.id} and status = 'approved' returning *`;
      if (!row) throw new HttpError(409, '승인된 신청만 주소를 바꿀 수 있습니다.');
      await audit(u, 'update_slug', `${r.slug} → ${n.slug}`, 'ok', `신청 #${r.id} ${name}`);
      return json(req, 200, { ok: true, slug: n.slug, request: row });
    }

    // 멈춘 승인 건을 '반려'로 되돌린다 — 승인만 되고 자원이 하나도 안 만들어진 경우만 (만들어진 앱은 앱 화면의 삭제 사용)
    if (action === 'reject_failed') {
      const r = await getReq(b.request_id);
      if (r.status !== 'approved') throw new HttpError(409, '승인된 신청만 반려할 수 있습니다.');
      if (r.provision_status === 'done' || r.provision_steps?.hub === 'done' || r.app_id) {
        throw new HttpError(409, '이미 개발 환경이 만들어진 신청입니다. 앱 화면의 삭제를 써 주세요.');
      }
      if (!stuck(r)) throw new HttpError(409, '만들기가 멈춘 신청만 반려할 수 있습니다. 만들고 있는 중이면 끝난 뒤 다시 시도하세요.');
      const note = String(b.note ?? '').trim().slice(0, 2000) || '만들기 멈춤으로 반려';
      const [row] = await db`update public.app_requests set status = 'rejected', provision_status = null, provision_error = null,
          provision_finished_at = null, provision_lease_until = null, review_note = ${note}, reviewed_by = ${u.id}, reviewed_at = now()
        where id = ${r.id} and status = 'approved' returning *`;
      if (!row) throw new HttpError(409, '승인된 신청만 반려할 수 있습니다.');
      await audit(u, 'reject_failed', r.slug, 'ok', `신청 #${r.id} ${r.app_name} · ${note}`);
      return json(req, 200, { ok: true, request: row });
    }

    if (action === 'add_owner') {
      const appId = Number(b.app_id);
      if (!Number.isSafeInteger(appId) || appId <= 0) throw new HttpError(400, '앱을 확인해 주세요.');
      const [a] = await db`select id, slug from public.apps where id = ${appId}`;
      if (!a) throw new HttpError(404, '앱을 찾을 수 없습니다.');
      const f = ownerInput(b);
      const [row] = await db`insert into public.app_owners (app_id, name, email, github_username, role) values (${appId}, ${f.name}, ${f.email}, ${f.gh}, ${f.role}) returning id`;
      const st = f.gh ? await syncOwnerRow(Number(row.id)) : null;
      await audit(u, 'add_owner', `${a.slug} · ${f.name}${f.gh ? ' @' + f.gh : ''}`, st?.status === 'failed' ? 'error' : 'ok', st ? `${st.status} ${st.error ?? st.detail ?? ''}` : 'GitHub 아이디 없음');
      return json(req, 200, { ok: true, owner_id: row.id, github: st });
    }

    if (action === 'update_owner') {
      const o0 = await ownerApp(b.owner_id);
      const f = ownerInput(b);
      const changed = (o0.github_username ?? '').toLowerCase() !== (f.gh ?? '').toLowerCase();
      await db`update public.app_owners set name = ${f.name}, email = ${f.email}, github_username = ${f.gh}, role = ${f.role} where id = ${o0.id}`;
      let revoked = '';
      if (changed && o0.github_username) revoked = await maybeRevoke(o0.app_id, o0.slug, o0.github_username, o0.id);
      const st = changed ? await syncOwnerRow(o0.id) : null;
      await audit(u, 'update_owner', `${o0.slug} · ${f.name}`, st?.status === 'failed' ? 'error' : 'ok',
        changed ? `GitHub ${o0.github_username ?? '없음'} → ${f.gh ?? '없음'}${revoked ? ' · 옛 아이디: ' + revoked : ''}${st ? ' · ' + st.status + ' ' + (st.error ?? st.detail ?? '') : ''}` : '이름·메일·역할 변경');
      return json(req, 200, { ok: true, github: st, revoked });
    }

    if (action === 'remove_owner') {
      const o0 = await ownerApp(b.owner_id);
      const revoked = o0.github_username ? await maybeRevoke(o0.app_id, o0.slug, o0.github_username, o0.id) : '';
      await db`delete from public.app_owners where id = ${o0.id}`;
      await audit(u, 'remove_owner', `${o0.slug} · ${o0.name}${o0.github_username ? ' @' + o0.github_username : ''}`, 'ok', revoked || 'GitHub 아이디 없음');
      return json(req, 200, { ok: true, revoked });
    }

    if (action === 'sync_owner') {
      const o0 = await ownerApp(b.owner_id);
      const st = await syncOwnerRow(o0.id);
      await audit(u, 'sync_owner', `${o0.slug} · ${o0.name}${o0.github_username ? ' @' + o0.github_username : ''}`, st?.status === 'failed' ? 'error' : 'ok', st ? `${st.status} ${st.error ?? st.detail ?? ''}` : '');
      return json(req, 200, { ok: true, github: st });
    }

    throw new HttpError(400, '알 수 없는 요청입니다.');
  } catch (e) {
    if (e instanceof HttpError) return json(req, e.status, { error: e.message });
    console.error('hub-provision', action, (e as { code?: string })?.code ?? '', String((e as Error)?.message ?? e).slice(0, 200));
    await audit(u, action || '?', '', 'error', '서버 오류');
    return json(req, 500, { error: '서버 오류가 났습니다.' });
  }
});
