// hub-users — 관리자가 허브 사용자를 보고, 만들고, 고치고, 역할·그룹·담당 앱을 맡긴다.
// 호출: POST { action, ... }  Authorization: Bearer <관리자 로그인 토큰>
//   list              사용자 목록 (메일·이름·역할·가입·최근 로그인·담당 앱·가입한 앱·소속 그룹)
//                     + 전체 그룹(all_groups)·전체 앱(all_apps) — 화면이 배지·관리 상자를 그린다
//   create_user       { email, name, role?, password? }  계정 하나를 바로 만든다 (임시 비밀번호 1회 표시)
//   bulk_create       { users: [{ email, name?, role? }] }  명단을 한 번에 만든다 (이미 있는 메일은 건너뜀)
//   set_role          역할 변경. disabled 는 Auth 로그인 차단, 그 외는 차단 해제
//   bulk_set_role     { user_ids, role }  여러 명의 역할을 한 번에 (본인·마지막 관리자는 건너뜀)
//   update_name       { user_id, name }  표시 이름을 바꾼다 (profiles.name + Auth user_metadata.name)
//   reset_password    임시 비밀번호를 만들어(또는 관리자가 지정) 한 번만 돌려 주고 저장하지 않음
//   delete            계정 삭제. 본인·마지막 관리자 불가. 확인용으로 대상 이메일 필요
//   set_user_groups   { user_id, groups: number[] }  소속 그룹을 이 목록으로 맞춘다 (그룹장은 유지)
//   add_to_group      { user_ids: string[], group_id }  여러 명을 그룹 하나에 한 번에 넣는다
//   set_owned_apps    { user_id, app_ids: number[] }  앱 담당자(app_owners)를 이 목록으로 맞춘다
// 비밀값(비밀번호)은 기록·로그에 남기지 않는다.
import postgres from 'npm:postgres@3.4.5';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const HUB = 'https://apps.bmrschool.net';
const ORIGINS = [HUB, 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173'];
const ROLES = new Set(['pending', 'staff', 'admin', 'disabled']);
/** 새로 만들 때 고를 수 있는 역할 (사용 중지 상태로 만들지는 않는다) */
const CREATE_ROLES = new Set(['pending', 'staff', 'admin']);
const ROLE_LABEL: Record<string, string> = { pending: '일반 사용자', staff: '개발자', admin: '관리자', disabled: '사용 중지' };
const LIMIT = { perUserHour: 40, perIpHour: 80, resetPerHour: 15, deletePerHour: 8 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,190}$/;
/** 한 번에 만드는 계정 수 상한 (실수로 수백 개를 만들지 않게) */
const MAX_CREATE = 100;
const db = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} });

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function cors(req: Request): Record<string, string> {
  const o = req.headers.get('Origin') ?? '';
  return { 'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : HUB, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '600', Vary: 'Origin' };
}
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Pragma: 'no-cache' } });

type Me = { id: string; email: string; name: string };
type Target = { id: string; email: string; name: string; role: string };
type AppSummary = { slug: string; name: string; members: number };
type Membership = { user_id: string; app_slug: string };
type AppRef = { id: number; slug: string; name: string; status: string };
type GroupRow = { id: number; slug: string; name: string; kind: string; members: number };
type GroupRef = { id: number; slug: string; name: string; kind: string; role: string };

async function me(req: Request): Promise<Me> {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('Authorization') ?? '');
  const tok = m?.[1] ?? '';
  if (!tok || tok.split('.').length !== 3) throw new HttpError(401, '로그인이 필요합니다.');
  const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${tok}` } });
  if (!r.ok) throw new HttpError(401, '로그인이 필요합니다.');
  const u = await r.json();
  const [p] = await db`select role, name, email from public.profiles where id = ${u.id}`;
  if (p?.role === 'disabled') throw new HttpError(403, '사용이 중지된 계정입니다. 관리자에게 문의하세요.');
  if (p?.role !== 'admin') throw new HttpError(403, '관리자만 사용자 관리를 할 수 있습니다.');
  return { id: u.id, email: String(p.email || u.email || '').toLowerCase(), name: p?.name || u.email };
}

async function rateLimit(req: Request, u: Me | null, action: string) {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  const [c] = await db`select
      count(*) filter (where user_id = ${u?.id ?? null}::uuid) as by_user,
      count(*) filter (where ip = ${ip}) as by_ip,
      count(*) filter (where user_id = ${u?.id ?? null}::uuid and action = 'reset_password') as resets,
      count(*) filter (where user_id = ${u?.id ?? null}::uuid and action = 'delete') as deletes
    from bmr_admin.users_attempts where at > now() - interval '1 hour'`;
  if (Number(c.by_user) >= LIMIT.perUserHour || Number(c.by_ip) >= LIMIT.perIpHour) throw new HttpError(429, '요청이 너무 많습니다. 한 시간 뒤 다시 시도하세요.');
  if (action === 'reset_password' && Number(c.resets) >= LIMIT.resetPerHour) throw new HttpError(429, '오늘은 비밀번호 초기화를 너무 많이 했습니다. 잠시 뒤 다시 시도하세요.');
  if (action === 'delete' && Number(c.deletes) >= LIMIT.deletePerHour) throw new HttpError(429, '삭제를 너무 많이 했습니다. 잠시 뒤 다시 시도하세요.');
  await db`insert into bmr_admin.users_attempts (user_id, ip, action) values (${u?.id ?? null}, ${ip}, ${action})`;
  await db`delete from bmr_admin.users_attempts where at < now() - interval '1 day'`;
}

async function target(id: string): Promise<Target> {
  if (!UUID.test(id)) throw new HttpError(400, '사용자를 확인해 주세요.');
  const [p] = await db`select id, email, name, role from public.profiles where id = ${id}`;
  if (!p) throw new HttpError(404, '사용자를 찾을 수 없습니다.');
  return p as Target;
}

async function ownedApps(email: string) {
  return await db`select a.id, a.slug, a.name from public.app_owners o join public.apps a on a.id = o.app_id
    where o.email is not null and lower(o.email) = lower(${email}) order by a.name`;
}

/**
 * 앱별 사용자(가입한 앱) 목록. 앱마다 자기 스키마의 members 표가 진짜 출처라서,
 * 부를 때마다 private.hub_sync_app_memberships() 로 사본(public.app_memberships)을 새로 채운 뒤 읽는다.
 * 마이그레이션 전(옛 DB)이면 이 표·함수가 없으므로 ready:false 로 돌려주고 목록은 그대로 낸다.
 */
async function appMemberships(): Promise<{ rows: Membership[]; apps: AppSummary[]; ready: boolean }> {
  try {
    await db`select private.hub_sync_app_memberships()`;
    const rows = await db`select user_id, app_slug from public.app_memberships order by app_slug`;
    const apps = await db`
      select a.slug, a.name,
             (select count(*)::int from public.app_memberships m where m.app_slug = a.slug) as members
        from public.apps a
       where a.status <> 'retired'
       order by a.name`;
    return { rows: rows as unknown as Membership[], apps: apps as unknown as AppSummary[], ready: true };
  } catch (e) {
    console.error('hub-users memberships', (e as { code?: string })?.code ?? '', String((e as Error)?.message ?? e).slice(0, 160));
    return { rows: [], apps: [], ready: false };
  }
}

/** 앱 담당자 지정에 쓰는 앱 목록 (id 포함). retired 는 새로 맡기지 않는다 */
async function allApps(): Promise<AppRef[]> {
  try {
    const rows = await db`select id, slug, name, status from public.apps where status <> 'retired' order by name`;
    return rows.map((r) => ({ id: Number(r.id), slug: String(r.slug), name: String(r.name), status: String(r.status) }));
  } catch (e) {
    console.error('hub-users apps', (e as { code?: string })?.code ?? '', String((e as Error)?.message ?? e).slice(0, 160));
    return [];
  }
}

/** 그룹·명부(bmr_admin.groups·group_members). 옛 DB 에 표가 없으면 ready:false (다른 기능은 그대로) */
async function groupDirectory(): Promise<{ perUser: Map<string, GroupRef[]>; groups: GroupRow[]; ready: boolean }> {
  const perUser = new Map<string, GroupRef[]>();
  try {
    const gs = await db`select g.id, g.slug, g.name, g.kind,
        (select count(*)::int from bmr_admin.group_members m where m.group_id = g.id) as members
      from bmr_admin.groups g order by g.kind, g.name`;
    const ms = await db`select lower(m.user_email) as email, g.id, g.slug, g.name, g.kind, m.role
      from bmr_admin.group_members m join bmr_admin.groups g on g.id = m.group_id
      order by g.kind, g.name`;
    for (const r of ms) {
      const k = String(r.email);
      if (!perUser.has(k)) perUser.set(k, []);
      perUser.get(k)!.push({ id: Number(r.id), slug: String(r.slug), name: String(r.name), kind: String(r.kind), role: String(r.role) });
    }
    return {
      perUser,
      groups: gs.map((r) => ({ id: Number(r.id), slug: String(r.slug), name: String(r.name), kind: String(r.kind), members: Number(r.members ?? 0) })),
      ready: true,
    };
  } catch (e) {
    console.error('hub-users groups', (e as { code?: string })?.code ?? '', String((e as Error)?.message ?? e).slice(0, 160));
    return { perUser, groups: [], ready: false };
  }
}

async function adminCount() {
  const [c] = await db`select count(*)::int as n from public.profiles where role = 'admin'`;
  return Number(c.n);
}

// 사용자 관리 기록은 감사 기록(public.audit_log)에 남긴다 (비밀번호 값은 절대 남기지 않음)
const USER_ACTION: Record<string, string> = {
  '역할 변경': 'user:role', '사용 중지': 'user:disable', '다시 사용': 'user:enable',
  '비밀번호 초기화': 'user:reset_password', '계정 삭제': 'user:delete',
  '사용자 추가': 'user:create', '명단 일괄 등록': 'user:bulk_create',
  '이름 수정': 'user:rename', '역할 일괄 변경': 'user:bulk_role',
  '그룹 변경': 'user:groups', '그룹 일괄 추가': 'user:group_add', '앱 담당자 변경': 'user:apps',
};
async function log(u: Me, t: Target, label: string, memo: string) {
  await db`insert into public.audit_log (actor, actor_email, action, target, result, detail)
    values (${u.id}, ${u.email.slice(0, 200)}, ${USER_ACTION[label] ?? 'user:other'}, ${t.email.slice(0, 200)}, 'ok', ${memo.slice(0, 2000)})`;
}

const AUTH = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
async function authAdmin(path: string, init: RequestInit = {}) {
  return fetch(`${SB_URL}/auth/v1/admin/${path}`, { ...init, headers: { ...AUTH, ...(init.headers || {}) } });
}
async function signOut(id: string) {
  const r = await authAdmin(`users/${id}/logout?scope=global`, { method: 'POST' });
  await r.body?.cancel();
}
async function ban(id: string, on: boolean) {
  const r = await authAdmin(`users/${id}`, { method: 'PUT', body: JSON.stringify({ ban_duration: on ? '876000h' : 'none' }) });
  if (!r.ok) { await r.body?.cancel(); throw new HttpError(502, '로그인 차단 설정을 바꾸지 못했습니다.'); }
  await r.body?.cancel();
}

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function newPassword() {
  const b = crypto.getRandomValues(new Uint8Array(20));
  return [...b].map((x) => ALPHA[x % ALPHA.length]).join('');
}

/** 이메일 정리 (소문자, 형식 검사). 형식이 틀리면 null */
function cleanEmail(v: unknown): string | null {
  const s = String(v ?? '').trim().toLowerCase();
  return EMAIL.test(s) ? s : null;
}
/** 이름 정리 — 제어문자 제거, 100자까지. 비면 '' */
function cleanName(v: unknown): string {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}
function cleanPassword(v: unknown): string {
  const s = typeof v === 'string' ? v : '';
  if (s && (s.length < 8 || s.length > 72)) throw new HttpError(400, '비밀번호는 8자 이상 72자 이하로 해 주세요.');
  return s;
}
const idList = (v: unknown, max = 200): number[] => {
  if (!Array.isArray(v)) return [];
  const out: number[] = [];
  for (const x of v) {
    const n = Number(x);
    if (Number.isSafeInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out.slice(0, max);
};

/** 이미 있는 메일인지 (profiles 또는 auth.users). 있으면 그 사람의 id */
async function existingUserId(email: string): Promise<string | null> {
  const [p] = await db`select id from public.profiles where lower(email) = ${email} limit 1`;
  if (p?.id) return String(p.id);
  const [a] = await db`select id from auth.users where lower(email) = ${email} limit 1`;
  return a?.id ? String(a.id) : null;
}

/**
 * 계정 하나 만들기. authAdmin POST + public.profiles 반영.
 * 가입 트리거(handle_new_user)가 profiles 행을 먼저 만들지만, 이름·역할이 정확히 들어가도록 upsert 로 마무리한다.
 * profiles 반영이 실패하면 방금 만든 Auth 계정을 지워 반쯤 만든 상태를 남기지 않는다.
 */
async function createOne(email: string, name: string, role: string, password: string): Promise<{ id: string; email: string; name: string; role: string; password: string }> {
  const r = await authAdmin('users', {
    method: 'POST',
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { name } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j?.id) {
    const msg = String(j?.msg || j?.message || j?.error_description || j?.error || '');
    if (r.status === 422 || /already|registered|exists/i.test(msg)) throw new HttpError(409, '이미 등록된 메일입니다.');
    if (/password/i.test(msg)) throw new HttpError(400, '비밀번호가 규칙에 맞지 않습니다. 8자 이상으로 다시 주세요.');
    console.error('hub-users create', r.status, msg.slice(0, 160));
    throw new HttpError(502, '계정을 만들지 못했습니다.');
  }
  const id = String(j.id);
  try {
    await db`insert into public.profiles (id, email, name, role)
      values (${id}, ${email}, ${name}, ${role})
      on conflict (id) do update set email = excluded.email, name = excluded.name, role = excluded.role`;
  } catch (e) {
    const d = await authAdmin(`users/${id}`, { method: 'DELETE' }).catch(() => null);
    await d?.body?.cancel();
    console.error('hub-users profile', (e as { code?: string })?.code ?? '', String((e as Error)?.message ?? e).slice(0, 160));
    throw new HttpError(500, '계정 정보를 저장하지 못했습니다. 잠시 뒤 다시 시도하세요.');
  }
  return { id, email, name, role, password };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const o = req.headers.get('Origin');
  if (o && !ORIGINS.includes(o)) return json(req, 403, { error: '허용되지 않은 출처입니다.' });
  if (req.method !== 'POST') return json(req, 405, { error: 'POST 만 됩니다.' });
  try {
    const b = await req.json().catch(() => ({})) as {
      action?: string; user_id?: string; user_ids?: string[]; role?: string; password?: string; confirm_email?: string;
      name?: string; email?: string; groups?: unknown; group_id?: unknown; app_ids?: unknown;
      users?: unknown;
    };
    const action = String(b.action ?? '');
    const u = await me(req).catch(async (e) => { await rateLimit(req, null, action || '?'); throw e; });
    await rateLimit(req, u, action || '?');

    if (action === 'list') {
      const rows = await db`
        select p.id, p.email, p.name, p.role, p.created_at, u.last_sign_in_at,
               (u.banned_until is not null and u.banned_until > now()) as banned
        from public.profiles p join auth.users u on u.id = p.id
        order by p.created_at desc`;
      const owners = await db`select lower(o.email) as email, a.id, a.slug, a.name
        from public.app_owners o join public.apps a on a.id = o.app_id where o.email is not null`;
      const byEmail = new Map<string, { id: number; slug: string; name: string }[]>();
      for (const x of owners) {
        const k = String(x.email);
        if (!byEmail.has(k)) byEmail.set(k, []);
        byEmail.get(k)!.push({ id: x.id, slug: x.slug, name: x.name });
      }
      const mem = await appMemberships();
      const dir = await groupDirectory();
      const apps = await allApps();
      const appsByUser = new Map<string, string[]>();
      for (const m of mem.rows) {
        const k = String(m.user_id);
        if (!appsByUser.has(k)) appsByUser.set(k, []);
        appsByUser.get(k)!.push(String(m.app_slug));
      }
      const appName = new Map(mem.apps.map((a) => [a.slug, a.name]));
      const users = rows.map((r) => {
        const slugs = (appsByUser.get(String(r.id)) ?? []).sort();
        const email = String(r.email).toLowerCase();
        return {
          id: r.id, email: r.email, name: r.name, role: r.role, created_at: r.created_at,
          last_sign_in_at: r.last_sign_in_at, banned: !!r.banned,
          owned_apps: byEmail.get(email) ?? [],
          // 가입한 앱 (앱 소속) — 화면이 앱별로 나눠 보여 주는 데 쓴다
          app_slugs: slugs,
          app_names: slugs.map((s) => ({ slug: s, name: appName.get(s) ?? s })),
          // 소속 그룹 (bmr_admin.group_members, 메일 기준). 옛 서버·옛 DB 면 없음
          groups: dir.perUser.get(email) ?? [],
          // 관리자·개발자이거나, 앱 소속이 없는 허브 가입자
          is_hub_member: r.role === 'staff' || r.role === 'admin' || slugs.length === 0,
        };
      });
      return json(req, 200, {
        users, apps: mem.apps, apps_ready: mem.ready,
        all_apps: apps, all_groups: dir.groups, directory_ready: dir.ready,
        me: { id: u.id, email: u.email },
      });
    }

    if (action === 'create_user') {
      const email = cleanEmail(b.email);
      if (!email) throw new HttpError(400, '이메일 주소를 확인해 주세요.');
      const name = cleanName(b.name) || email.split('@')[0];
      const role = String(b.role ?? 'pending');
      if (!CREATE_ROLES.has(role)) throw new HttpError(400, '역할은 일반 사용자·개발자·관리자 중에서 골라 주세요.');
      const given = cleanPassword(b.password);
      const password = given || newPassword();
      if (await existingUserId(email)) throw new HttpError(409, '이미 등록된 메일입니다.');
      const made = await createOne(email, name, role, password);
      await log(u, { id: made.id, email: made.email, name: made.name, role: made.role }, '사용자 추가',
        `직접 추가 · ${ROLE_LABEL[role]}${given ? ' · 관리자가 지정한 비밀번호' : ' · 임시 비밀번호 발급'} (1회 표시, 저장 안 함)`);
      return json(req, 200, { ok: true, user: { id: made.id, email: made.email, name: made.name, role: made.role }, password, once: true, email: made.email });
    }

    if (action === 'bulk_create') {
      if (!Array.isArray(b.users)) throw new HttpError(400, '등록할 명단을 확인해 주세요.');
      if (b.users.length > MAX_CREATE) throw new HttpError(400, `한 번에 ${MAX_CREATE}명까지 등록할 수 있습니다.`);
      const seen = new Set<string>();
      const created: { id: string; email: string; name: string; role: string; password: string }[] = [];
      const skipped: { email: string; reason: string }[] = [];
      const failed: { email: string; error: string }[] = [];
      for (const raw of b.users) {
        const row = (raw ?? {}) as { email?: unknown; name?: unknown; role?: unknown };
        const email = cleanEmail(row.email);
        if (!email) { skipped.push({ email: String(row.email ?? '').slice(0, 190), reason: '메일 형식이 아님' }); continue; }
        if (seen.has(email)) { skipped.push({ email, reason: '명단에 같은 메일이 여러 번' }); continue; }
        seen.add(email);
        const role = String(row.role ?? 'pending');
        if (!CREATE_ROLES.has(role)) { skipped.push({ email, reason: '역할 값이 잘못됨' }); continue; }
        if (await existingUserId(email)) { skipped.push({ email, reason: '이미 등록된 메일' }); continue; }
        const name = cleanName(row.name) || email.split('@')[0];
        try {
          created.push(await createOne(email, name, role, newPassword()));
        } catch (e) {
          if (e instanceof HttpError && e.status === 409) { skipped.push({ email, reason: '이미 등록된 메일' }); continue; }
          failed.push({ email, error: e instanceof HttpError ? e.message : '계정을 만들지 못했습니다.' });
        }
        // 한 번에 너무 몰아치지 않게 잠깐 쉰다 (Auth 관리 API 부담 완화)
        if (created.length % 10 === 0) await new Promise((r) => setTimeout(r, 150));
      }
      if (created.length) {
        await db`insert into public.audit_log (actor, actor_email, action, target, result, detail)
          values (${u.id}, ${u.email.slice(0, 200)}, 'user:bulk_create', ${`${created.length}명`}, 'ok',
            ${`명단 일괄 등록 · 만듦 ${created.length}명 · 건너뜀 ${skipped.length}명 · 실패 ${failed.length}건 · 임시 비밀번호는 1회 표시(저장 안 함)`})`;
        // 만든 사람별로도 한 줄씩 남긴다 (감사 기록에서 한 명씩 따라갈 수 있게)
        for (const c of created) {
          await db`insert into public.audit_log (actor, actor_email, action, target, result, detail)
            values (${u.id}, ${u.email.slice(0, 200)}, 'user:create', ${c.email.slice(0, 200)}, 'ok',
              ${`일괄 등록 · ${ROLE_LABEL[c.role]} · 임시 비밀번호 발급 (1회 표시, 저장 안 함)`})`;
        }
      }
      return json(req, 200, { ok: true, requested: b.users.length, created, skipped, failed });
    }

    if (action === 'set_role') {
      const role = String(b.role ?? '');
      if (!ROLES.has(role)) throw new HttpError(400, '역할을 확인해 주세요.');
      const t = await target(String(b.user_id ?? ''));
      if (t.id === u.id) throw new HttpError(400, '자기 자신의 역할은 바꿀 수 없습니다.');
      if (t.role === 'admin' && role !== 'admin' && await adminCount() <= 1) throw new HttpError(409, '마지막 관리자의 역할은 바꿀 수 없습니다.');
      if (t.role === role) return json(req, 200, { ok: true, role, unchanged: true });
      await db`update public.profiles set role = ${role} where id = ${t.id}`;
      try {
        if (role === 'disabled') { await ban(t.id, true); await signOut(t.id); }
        else if (t.role === 'disabled') { await ban(t.id, false); }
      } catch (e) {
        await db`update public.profiles set role = ${t.role} where id = ${t.id}`; // 로그인 차단 실패 시 역할도 되돌림
        throw e;
      }
      const label = role === 'disabled' ? '사용 중지' : t.role === 'disabled' ? '다시 사용' : '역할 변경';
      const memo = role === 'disabled' ? '사용 중지 · 로그인 차단' : t.role === 'disabled' ? `다시 사용 · ${ROLE_LABEL[role]} · 로그인 차단 해제` : `역할을 ${ROLE_LABEL[role]}(으)로 변경`;
      await log(u, t, label, memo);
      return json(req, 200, { ok: true, role });
    }

    if (action === 'bulk_set_role') {
      const role = String(b.role ?? '');
      if (!ROLES.has(role)) throw new HttpError(400, '역할을 확인해 주세요.');
      const ids = Array.isArray(b.user_ids) ? [...new Set(b.user_ids.map((x) => String(x ?? '')))].slice(0, MAX_CREATE) : [];
      if (!ids.length) throw new HttpError(400, '바꿀 사용자를 골라 주세요.');
      const changed: { id: string; email: string; role: string }[] = [];
      const skipped: { id: string; email: string; reason: string }[] = [];
      let admins = await adminCount();
      for (const id of ids) {
        if (!UUID.test(id)) { skipped.push({ id, email: '', reason: '사용자 확인 실패' }); continue; }
        const [p] = await db`select id, email, name, role from public.profiles where id = ${id}`;
        if (!p) { skipped.push({ id, email: '', reason: '없는 사용자' }); continue; }
        const t = p as Target;
        if (t.id === u.id) { skipped.push({ id, email: t.email, reason: '본인 계정' }); continue; }
        if (t.role === role) { skipped.push({ id, email: t.email, reason: '이미 같은 역할' }); continue; }
        if (t.role === 'admin' && role !== 'admin' && admins <= 1) { skipped.push({ id, email: t.email, reason: '마지막 관리자' }); continue; }
        await db`update public.profiles set role = ${role} where id = ${t.id}`;
        if (t.role === 'admin' && role !== 'admin') admins -= 1; // 관리자 수를 줄여 가며 마지막 한 명을 지킨다
        try {
          if (role === 'disabled') { await ban(t.id, true); await signOut(t.id); }
          else if (t.role === 'disabled') { await ban(t.id, false); }
        } catch (e) {
          await db`update public.profiles set role = ${t.role} where id = ${t.id}`;
          skipped.push({ id, email: t.email, reason: '로그인 차단 설정 실패' });
          console.error('hub-users bulk_set_role', t.id, String((e as Error)?.message ?? e).slice(0, 120));
          continue;
        }
        const label = role === 'disabled' ? '사용 중지' : t.role === 'disabled' ? '다시 사용' : '역할 일괄 변경';
        await log(u, t, label, `여러 명 중 함께 변경 · ${ROLE_LABEL[role]}${role === 'disabled' ? ' · 로그인 차단' : t.role === 'disabled' ? ' · 로그인 차단 해제' : ''}`);
        changed.push({ id: t.id, email: t.email, role });
      }
      return json(req, 200, { ok: true, role, changed, skipped });
    }

    if (action === 'update_name') {
      const t = await target(String(b.user_id ?? ''));
      const name = cleanName(b.name);
      if (!name) throw new HttpError(400, '이름을 적어 주세요.');
      if (name === t.name) return json(req, 200, { ok: true, user: { id: t.id, email: t.email, name, role: t.role }, unchanged: true });
      await db`update public.profiles set name = ${name} where id = ${t.id}`;
      // Auth 의 user_metadata.name 도 맞춘다 (다른 화면·앱이 이 값을 읽는다). 기존 metadata 는 유지.
      try {
        const gr = await authAdmin(`users/${t.id}`);
        const au = gr.ok ? await gr.json() : null;
        if (!gr.ok) await gr.body?.cancel();
        const meta = { ...((au?.user_metadata ?? {}) as Record<string, unknown>), name };
        const r = await authAdmin(`users/${t.id}`, { method: 'PUT', body: JSON.stringify({ user_metadata: meta }) });
        if (!r.ok) { await r.body?.cancel(); throw new Error(`auth ${r.status}`); }
        await r.body?.cancel();
      } catch (e) {
        await db`update public.profiles set name = ${t.name} where id = ${t.id}`;
        console.error('hub-users update_name', String((e as Error)?.message ?? e).slice(0, 120));
        throw new HttpError(502, '이름을 바꾸지 못했습니다. 잠시 뒤 다시 시도하세요.');
      }
      await log(u, t, '이름 수정', `이름 「${t.name || '—'}」 → 「${name}」`);
      return json(req, 200, { ok: true, user: { id: t.id, email: t.email, name, role: t.role } });
    }

    if (action === 'reset_password') {
      const t = await target(String(b.user_id ?? ''));
      if (t.id === u.id) throw new HttpError(400, '내 비밀번호는 내 계정 화면에서 바꾸세요.');
      const given = typeof b.password === 'string' ? b.password : '';
      let pw: string;
      let custom = false;
      if (given) {
        if (given.length < 8 || given.length > 72) throw new HttpError(400, '비밀번호는 8자 이상 72자 이하로 해 주세요.');
        pw = given; custom = true;
      } else pw = newPassword();
      const r = await authAdmin(`users/${t.id}`, { method: 'PUT', body: JSON.stringify({ password: pw }) });
      if (!r.ok) { await r.body?.cancel(); throw new HttpError(502, '비밀번호를 바꾸지 못했습니다.'); }
      await r.body?.cancel();
      await signOut(t.id);
      await log(u, t, '비밀번호 초기화', custom ? '관리자가 지정한 비밀번호로 변경 (1회 표시, 저장 안 함)' : '임시 비밀번호 발급 (1회 표시, 저장 안 함)');
      return json(req, 200, { password: pw, once: true, email: t.email });
    }

    if (action === 'delete') {
      const t = await target(String(b.user_id ?? ''));
      if (t.id === u.id) throw new HttpError(400, '자기 자신은 삭제할 수 없습니다.');
      const confirm = String(b.confirm_email ?? '').trim().toLowerCase();
      if (!confirm || confirm !== t.email.toLowerCase()) throw new HttpError(400, '확인을 위해 대상의 이메일을 그대로 입력해 주세요.');
      if (t.role === 'admin' && await adminCount() <= 1) throw new HttpError(409, '마지막 관리자는 삭제할 수 없습니다.');
      const apps = await ownedApps(t.email);
      // 가입했던 앱(사본)도 감사 기록에 남긴다 — 앱 쪽 members 행은 앱이 관리하므로 건드리지 않는다
      let joined: string[] = [];
      try {
        const jr = await db`select app_slug from public.app_memberships where user_id = ${t.id} order by app_slug`;
        joined = jr.map((x) => String(x.app_slug));
      } catch { joined = []; }
      const r = await authAdmin(`users/${t.id}`, { method: 'DELETE' });
      if (!r.ok) { await r.body?.cancel(); throw new HttpError(502, '계정을 삭제하지 못했습니다.'); }
      await r.body?.cancel();
      const memo = [
        '계정 삭제',
        apps.length ? `담당 앱(${apps.map((a) => a.name).join(', ')})` : '',
        joined.length ? `가입했던 앱(${joined.join(', ')})` : '',
        '신청 기록은 남김',
      ].filter(Boolean).join(' · ');
      await log(u, t, '계정 삭제', memo);
      return json(req, 200, { ok: true, deleted: t.email, owned_apps: apps, app_slugs: joined });
    }

    // ---------- 그룹(부서·반) ----------
    if (action === 'set_user_groups') {
      const t = await target(String(b.user_id ?? ''));
      if (!Array.isArray(b.groups)) throw new HttpError(400, '그룹 목록을 확인해 주세요.');
      const ids = idList(b.groups);
      const email = t.email.toLowerCase();
      let known: { id: unknown; name: unknown }[] = [];
      if (ids.length) known = await db`select id, name from bmr_admin.groups where id in (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::bigint)`;
      if (known.length !== ids.length) throw new HttpError(400, '없는 그룹이 있습니다. 화면을 새로 고쳐 다시 시도해 주세요.');
      const before = await db`select group_id, role from bmr_admin.group_members where user_email = ${email}`;
      const beforeIds = new Set(before.map((x) => Number(x.group_id)));
      if (ids.length) {
        await db`delete from bmr_admin.group_members
          where user_email = ${email}
            and group_id not in (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::bigint)`;
        // 새로 넣는 사람만 '구성원'으로. 이미 있으면(그룹장 포함) 그대로 둔다
        await db`insert into bmr_admin.group_members (group_id, user_email, role)
          select g.id, ${email}, 'member' from bmr_admin.groups g
          where g.id in (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::bigint)
          on conflict (group_id, user_email) do nothing`;
      } else {
        await db`delete from bmr_admin.group_members where user_email = ${email}`;
      }
      const after = await db`select g.id, g.slug, g.name, g.kind, m.role
        from bmr_admin.group_members m join bmr_admin.groups g on g.id = m.group_id
        where m.user_email = ${email} order by g.kind, g.name`;
      const added = ids.filter((id) => !beforeIds.has(id)).length;
      const removed = [...beforeIds].filter((id) => !ids.includes(id)).length;
      const names = known.map((x) => String(x.name));
      await log(u, t, '그룹 변경', `소속 그룹 ${ids.length}개로 맞춤 · 더함 ${added} · 뺌 ${removed}${ids.length ? ` (${names.join(', ').slice(0, 400)})` : ''}`);
      return json(req, 200, {
        ok: true, added, removed,
        groups: after.map((r) => ({ id: Number(r.id), slug: String(r.slug), name: String(r.name), kind: String(r.kind), role: String(r.role) })),
      });
    }

    if (action === 'add_to_group') {
      const gid = Number(b.group_id);
      if (!Number.isSafeInteger(gid) || gid <= 0) throw new HttpError(400, '그룹을 골라 주세요.');
      const [g] = await db`select id, slug, name, kind from bmr_admin.groups where id = ${gid}`;
      if (!g) throw new HttpError(404, '그런 그룹이 없습니다.');
      const ids = Array.isArray(b.user_ids) ? [...new Set(b.user_ids.map((x) => String(x ?? '')))].filter((x) => UUID.test(x)).slice(0, MAX_CREATE) : [];
      if (!ids.length) throw new HttpError(400, '넣을 사용자를 골라 주세요.');
      const people = await db`select id, email from public.profiles
        where id in (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid)`;
      const emails = people.map((p) => String(p.email).toLowerCase()).filter((e) => EMAIL.test(e));
      if (!emails.length) throw new HttpError(400, '넣을 사용자의 메일을 확인하지 못했습니다.');
      const before = await db`select user_email from bmr_admin.group_members
        where group_id = ${gid} and user_email in (select jsonb_array_elements_text(${JSON.stringify(emails)}::jsonb))`;
      const had = new Set(before.map((x) => String(x.user_email)));
      const added = emails.filter((e) => !had.has(e)).length;
      await db`insert into bmr_admin.group_members (group_id, user_email, role)
        select ${gid}, t.email, 'member' from jsonb_array_elements_text(${JSON.stringify(emails)}::jsonb) as t(email)
        on conflict (group_id, user_email) do nothing`;
      const [c] = await db`select count(*)::int as n from bmr_admin.group_members where group_id = ${gid}`;
      await db`insert into public.audit_log (actor, actor_email, action, target, result, detail)
        values (${u.id}, ${u.email.slice(0, 200)}, 'user:group_add', ${String(g.name).slice(0, 200)}, 'ok',
          ${`${added}명을 그룹에 한 번에 넣음 (전체 ${Number(c.n)}명)`})`;
      return json(req, 200, {
        ok: true, added,
        group: { id: Number(g.id), slug: String(g.slug), name: String(g.name), kind: String(g.kind), members: Number(c.n) },
      });
    }

    // ---------- 앱 담당자(app_owners) ----------
    if (action === 'set_owned_apps') {
      const t = await target(String(b.user_id ?? ''));
      if (!Array.isArray(b.app_ids)) throw new HttpError(400, '앱 목록을 확인해 주세요.');
      const ids = idList(b.app_ids);
      let known: { id: unknown; name: unknown }[] = [];
      if (ids.length) known = await db`select id, name from public.apps where id in (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::bigint)`;
      if (known.length !== ids.length) throw new HttpError(400, '없는 앱이 있습니다. 화면을 새로 고쳐 다시 시도해 주세요.');
      const email = t.email.toLowerCase();
      const ownerName = (t.name || email.split('@')[0]).slice(0, 100);
      const before = await db`select id, app_id from public.app_owners where lower(email) = ${email}`;
      const beforeIds = new Set(before.map((x) => Number(x.app_id)));
      // 이 사람 메일로 된 담당자 줄만 맞춘다 (다른 이름·다른 메일 줄은 건드리지 않음)
      if (ids.length) {
        await db`delete from public.app_owners
          where lower(email) = ${email}
            and app_id not in (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::bigint)`;
        await db`insert into public.app_owners (app_id, name, email, role)
          select t.app_id, ${ownerName}, ${email}, '담당'
            from (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::bigint as app_id) t
           where not exists (select 1 from public.app_owners o where o.app_id = t.app_id and lower(o.email) = ${email})`;
      } else {
        await db`delete from public.app_owners where lower(email) = ${email}`;
      }
      const after = await ownedApps(t.email);
      const added = ids.filter((id) => !beforeIds.has(id)).length;
      const removed = [...beforeIds].filter((id) => !ids.includes(id)).length;
      const names = known.map((x) => String(x.name));
      await log(u, t, '앱 담당자 변경', `담당 앱 ${ids.length}개로 맞춤 · 더함 ${added} · 뺌 ${removed}${ids.length ? ` (${names.join(', ').slice(0, 400)})` : ''}`);
      return json(req, 200, { ok: true, added, removed, owned_apps: after });
    }

    return json(req, 400, { error: '알 수 없는 요청입니다.' });
  } catch (e) {
    if (e instanceof HttpError) return json(req, e.status, { error: e.message });
    const code = (e as { code?: string })?.code;
    if (code === '42P01') {
      console.error('hub-users missing table', String((e as Error)?.message ?? '').slice(0, 200));
      return json(req, 503, { error: '그룹·명부 표가 아직 준비되지 않았습니다(마이그레이션). 관리자에게 알려 주세요.' });
    }
    console.error('hub-users', code ?? '', String((e as Error)?.message ?? e).slice(0, 200));
    return json(req, 500, { error: '서버 오류가 났습니다.' });
  }
});
