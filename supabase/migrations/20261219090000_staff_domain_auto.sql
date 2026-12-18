-- 1) @bmrschool.org 학교 메일로 가입(이메일 인증·구글 로그인 완료)하면 자동으로 개발자(staff)로 올린다.
--    · 이메일 미인증 상태(email_confirmed_at is null)에는 올리지 않는다 — 확인된 순간에만.
--    · 이미 정한 역할(admin·disabled 등)은 건드리지 않는다. 일반(pending)만 staff 로 바꾼다.
--    · 그 밖의 메일은 지금처럼 pending(일반 사용자)로 남는다.
-- 2) 새로 만든 앱은 서버 함수 자동 배포(fn_auto_deploy)가 기본 켜짐으로 시작한다.

-- ---------- 1. 학교 메일 판별 ----------
create or replace function private.is_school_email(p_email text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(coalesce(p_email, '')) ~ '^[^@[:space:]]+@bmrschool\.org$'
$$;
comment on function private.is_school_email(text) is '별무리학교 메일(@bmrschool.org)인가 — 자동 개발자 승급 판정에 쓴다';
revoke all on function private.is_school_email(text) from public, anon, authenticated;

-- ---------- 2. 가입 트리거: 인증된 학교 메일이면 처음부터 staff ----------
-- 이름: 가입 때 넣은 name → 구글의 full_name/name → 빈 값
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_name text;
  v_role text;
begin
  v_email := lower(coalesce(new.email, new.raw_user_meta_data->>'email', ''));
  v_name := left(coalesce(nullif(new.raw_user_meta_data->>'name', ''), nullif(new.raw_user_meta_data->>'full_name', ''), ''), 100);
  v_role := case when new.email_confirmed_at is not null and private.is_school_email(v_email) then 'staff' else 'pending' end;
  insert into public.profiles (id, email, name, role)
  values (new.id, v_email, v_name, v_role)
  on conflict (id) do nothing;
  return new;
end $$;

-- ---------- 3. 나중에 이메일을 확인했을 때(또는 메일을 바꿔 확인했을 때)도 staff 로 올린다 ----------
-- 이메일 가입 후 인증 메일을 눌러 email_confirmed_at 이 생기는 경우가 여기에 해당한다.
-- 구글 로그인처럼 가입 즉시 인증된 경우는 위 handle_new_user 가 이미 staff 로 넣는다.
create or replace function private.handle_user_verified()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_promoted int := 0;
begin
  if new.email_confirmed_at is null then return new; end if;
  -- 확인되는 순간(미인증 → 인증) 또는 학교 메일로 바뀌어 확인된 순간에만 올린다 (다른 이유의 갱신에는 건드리지 않는다)
  if old.email_confirmed_at is not null and old.email is not distinct from new.email then return new; end if;
  v_email := lower(coalesce(new.email, ''));
  if not private.is_school_email(v_email) then return new; end if;

  update public.profiles set role = 'staff'
   where id = new.id and role = 'pending';
  get diagnostics v_promoted = row_count;

  -- 가입 트리거가 프로필을 못 만든 드문 경우를 위해 없으면 만들어 둔다 (이미 있으면 그대로)
  if not exists (select 1 from public.profiles p where p.id = new.id) then
    insert into public.profiles (id, email, name, role)
    values (new.id, v_email,
            left(coalesce(nullif(new.raw_user_meta_data->>'name', ''), nullif(new.raw_user_meta_data->>'full_name', ''), ''), 100),
            'staff')
    on conflict (id) do nothing;
    v_promoted := 1;
  end if;

  if v_promoted > 0 then
    begin
      insert into public.audit_log (actor, actor_email, action, target, result, detail)
      values (null, 'system', 'role:auto_staff', new.id::text, 'ok',
              left('학교 메일(' || v_email || ') 인증 완료 → 개발자(staff) 자동 승급', 2000));
    exception when others then
      raise warning 'staff_domain_auto audit: %', sqlerrm;
    end;
  end if;
  return new;
end $$;
revoke all on function private.handle_user_verified() from public, anon, authenticated;

drop trigger if exists on_auth_user_verified on auth.users;
create trigger on_auth_user_verified after update of email_confirmed_at, email on auth.users
  for each row execute function private.handle_user_verified();

-- 이미 인증된 학교 메일 계정 중 아직 일반(pending)인 사람도 한 번 올린다 (규칙 적용 시점에 이미 가입해 있던 경우)
with promoted as (
  update public.profiles p set role = 'staff'
    from auth.users u
   where u.id = p.id
     and p.role = 'pending'
     and u.email_confirmed_at is not null
     and private.is_school_email(u.email)
  returning p.id, p.email
)
insert into public.audit_log (actor, actor_email, action, target, result, detail)
select null, 'system', 'role:auto_staff', promoted.id::text, 'ok',
       left('학교 메일(' || promoted.email || ') 인증 계정 → 개발자(staff) 자동 승급 (규칙 도입 시 적용)', 2000)
from promoted;

-- ---------- 4. 새 앱은 서버 함수 자동 배포 기본 켜짐 ----------
alter table public.apps alter column fn_auto_deploy set default true;
comment on column public.apps.fn_auto_deploy is '켜면 앱 저장소 main push 때 <slug>-fn 자동 배포 (기본 켜짐 · 관리자가 끄고 켤 수 있음)';
