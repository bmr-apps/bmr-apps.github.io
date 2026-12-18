-- BMR APPS 알림함 — 본인이 알림을 지울 수 있게 DELETE 권한·RLS 정책 (2026-12-19)
--
-- 왜: 알림함에 쌓인 알림을 사용자가 지울 방법이 없었다 (읽음 표시만 가능).
-- 무엇을: authenticated 에게 public.notification_log DELETE 권한과, 본인 줄만 지우는 RLS 정책을 준다.
-- 누가: 본인 것만 (user_id = auth.uid()). 알림 넣기(INSERT) 권한은 그대로 주지 않는다 — 트리거·함수만 넣는다.
-- 적용: PC 에서 `git pull && node scripts/deploy-hub.mjs --migrate`

grant delete on public.notification_log to authenticated;

drop policy if exists notify_log_delete on public.notification_log;
create policy notify_log_delete on public.notification_log for delete to authenticated
  using (user_id = (select auth.uid()));

-- 새 정책을 PostgREST 가 바로 알아보게 한다
notify pgrst, 'reload schema';
