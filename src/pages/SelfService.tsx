// 개발자 셀프서비스 (1단계): 자동 배포 요청 · 함수 비밀값 · 서버 함수 · 로그 보기.
// 권한은 서버(hub-devtools, DB 함수)가 확인한다. 이 화면은 보여 주기만 한다.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Ctx } from '../App';
import { sb, devtools, errMsg, withDeployHint, fmtTime, GH_LABEL, ROLE_LABEL, DEV_REQ_KIND, DEV_REQ_STATUS, type DevInfoRes, type DevRequest, type DevMailRes, type DevAiRes, type DevOwner, type DevProfileRes, type GhStatus, type LogRow } from '../sb';

const kst = (d: Date) => d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const logTime = (s: string) => { const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z'); return isNaN(+d) ? s : kst(d); };
const epoch = (v: number | string) => { const d = new Date(typeof v === 'number' ? v : Number(v) || v); return isNaN(+d) ? '' : fmtTime(d.toISOString()); };

export function SelfServiceSection({ ctx, appId, onChanged }: { ctx: Ctx; appId: number; onChanged?: () => void }) {
  const [d, setD] = useState<DevInfoRes | null>(null);
  const [hidden, setHidden] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    if (!ctx.session) return;
    try { setD(await devtools<DevInfoRes>(ctx.session, 'info', { app_id: appId })); setErr(''); }
    catch (e) { const st = (e as { status?: number }).status; if (st === 403 || st === 404) setHidden(true); else setErr((e as Error).message); }
  }, [ctx.session, appId]);
  useEffect(() => { load(); }, [load]);
  if (hidden || !ctx.session) return null;
  if (!d) return err ? <div className="devinfo"><p className="error" role="alert">셀프서비스 정보를 읽지 못했습니다: {err}</p></div> : null;
  return (
    <div className="devinfo selfservice">
      <div className="devinfo-head"><h4>🧰 개발자 셀프서비스 <span className="muted" style={{ fontWeight: 500, fontSize: 13 }}>관리자에게 부탁하지 않고 직접</span></h4></div>
      <p className="muted">비밀값·서버 함수·로그를 이 앱 몫만 직접 다룹니다. 모든 변경은 감사 기록에 남습니다 (비밀값은 이름만). 자세한 내용은 <a href="/guide#selfservice">시작 가이드 · 개발자 셀프서비스</a>.</p>
      <AutoDeployRequest ctx={ctx} d={d} reload={async () => { await load(); onChanged?.(); }} />
      <AppOwners ctx={ctx} d={d} reload={async () => { await load(); onChanged?.(); }} />
      <Secrets ctx={ctx} d={d} reload={load} />
      <Mail ctx={ctx} d={d} />
      <Ai ctx={ctx} d={d} />
      <Functions ctx={ctx} d={d} reload={load} />
      <Logs ctx={ctx} d={d} />
    </div>
  );
}

function AutoDeployRequest({ ctx, d, reload }: { ctx: Ctx; d: DevInfoRes; reload: () => void }) {
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const lr = d.last_request;
  if (d.app.fn_auto_deploy) return (
    <><h5>서버 함수 자동 배포</h5><p className="muted" style={{ margin: 0 }}><span className="badge r-approved">켜짐</span> main 에 push 하면 검사 후 이 앱의 서버 함수가 자동으로 배포됩니다.</p></>);
  const ask = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(''); setMsg('');
    const { error } = await sb.rpc('request_fn_auto_deploy', { p_app_id: d.app.id, p_note: note.trim() });
    setBusy(false); if (error) return setErr(errMsg(error));
    setNote(''); setMsg('요청했습니다. 관리자가 승인하면 바로 켜집니다.'); reload();
  };
  const cancel = async () => { if (!lr) return; setBusy(true); const { error } = await sb.rpc('cancel_dev_request', { p_request_id: lr.id }); setBusy(false); if (error) return setErr(errMsg(error)); reload(); };
  const decide = async (approve: boolean) => {
    if (!lr) return;
    const n = approve ? '' : prompt('반려 이유 (개발자에게 보입니다)', '') ?? null;
    if (n === null) return;
    if (approve && !confirm(`'${d.app.name}'의 서버 함수 자동 배포를 켤까요?\n\n켜면 이 저장소에 push 할 수 있는 사람은 함수 코드로 프로젝트 공용 키를 읽을 수 있습니다.`)) return;
    setBusy(true); const { error } = await sb.rpc('decide_dev_request', { p_request_id: lr.id, p_approve: approve, p_note: n }); setBusy(false);
    if (error) return setErr(errMsg(error)); reload(); ctx.refreshCounts?.();
  };
  return (
    <>
      <h5>서버 함수 자동 배포 <span className="badge r-rejected">꺼짐</span></h5>
      {lr?.status === 'pending' ? (
        <div className="card" style={{ padding: 12 }}>
          <b>⏳ 켜 달라고 요청함</b> <span className="muted">#{lr.id} · {lr.requested_name} · {fmtTime(lr.created_at)}</span>
          {lr.note && <p className="muted" style={{ margin: '4px 0 0' }}>메모: {lr.note}</p>}
          <div className="row" style={{ marginTop: 8 }}>
            {ctx.isAdmin && <><button type="button" className="small" disabled={busy} onClick={() => decide(true)}>✅ 승인하고 켜기</button><button type="button" className="ghost small" disabled={busy} onClick={() => decide(false)}>반려</button></>}
            {d.app.is_owner && <button type="button" className="ghost small" disabled={busy} onClick={cancel}>요청 취소</button>}
          </div>
        </div>
      ) : d.app.is_owner ? (
        <form className="row" onSubmit={ask} style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input aria-label="요청 메모" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="메모 (선택) 예: 수업안 생성 함수를 직접 배포하고 싶어요" style={{ flex: '1 1 260px' }} />
          <button disabled={busy}>🙋 자동 배포 켜 달라고 요청</button>
        </form>
      ) : <p className="muted" style={{ margin: 0 }}>담당 개발자가 요청하면 여기와 '앱 신청' 화면에서 1클릭으로 승인할 수 있습니다.</p>}
      {lr && lr.status === 'rejected' && <p className="muted small">지난 요청 #{lr.id} 은 반려되었습니다{lr.decision_note ? ` (이유: ${lr.decision_note})` : ''}. 다시 요청할 수 있습니다.</p>}
      <p className="muted small" style={{ marginTop: 6 }}>꺼져 있으면 push 해도 서버 함수가 배포되지 않고, 추가 함수도 만들 수 없습니다. 켜고 끄기는 관리자만 합니다.</p>
      {msg && <p className="ok" role="status">{msg}</p>}{err && <p className="error" role="alert">{err}</p>}
    </>
  );
}

/** 🧑‍💻 담당 개발자 (앱 담당자) — 허브 가입 이메일로 추가·제거, GitHub 저장소 초대·권한 회수.
 *  서버(hub-devtools)가 담당자·관리자인지 확인하고 처리하며 모든 변경을 감사 기록에 남긴다. 마지막 1명은 뺄 수 없다. */
function AppOwners({ ctx, d, reload }: { ctx: Ctx; d: DevInfoRes; reload: () => void }) {
  const [p, setP] = useState<DevProfileRes | null>(null);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState('');
  const [f, setF] = useState({ email: '', name: '', role: '담당', github_username: '' });
  const load = useCallback(async () => {
    if (!ctx.session) return;
    try { setP(await devtools<DevProfileRes>(ctx.session, 'profile_get', { app_id: d.app.id })); }
    catch (e) { setErr((e as Error).message); }
  }, [ctx.session, d.app.id]);
  useEffect(() => { void load(); }, [load]);
  const ghNote = (g: { status: GhStatus; error?: string; detail?: string } | null | undefined) => (g ? `GitHub: ${GH_LABEL[g.status]}${g.error || g.detail ? ` (${g.error ?? g.detail})` : ''}` : '');
  const done = () => { reload(); void load(); };
  const add = async (e: FormEvent) => {
    e.preventDefault(); if (!ctx.session) return;
    setBusy('add'); setErr(''); setMsg('');
    try {
      const r = await devtools<{ owner_id: number; github?: { status: GhStatus; error?: string; detail?: string } | null; github_from?: string | null; member_role?: string | null }>(ctx.session, 'owner_add', {
        app_id: d.app.id, email: f.email.trim(), name: f.name.trim() || undefined, role: f.role.trim() || '담당', github_username: f.github_username.trim() || undefined,
      });
      const parts = [`${f.email.trim()} 님을 담당자로 넣었습니다.`];
      if (r.github) parts.push(`${ghNote(r.github)}${r.github_from ? ` · GitHub 아이디 출처: ${r.github_from}` : ''}`);
      else if (r.member_role && r.member_role !== 'staff' && r.member_role !== 'admin') parts.push('아직 개발자(staff) 승인 전인 계정입니다. 담당자 도구를 쓰려면 관리자에게 개발자 승인을 요청하세요.');
      else if (!f.github_username.trim()) parts.push('GitHub 아이디를 찾지 못했습니다. 저장소 초대는 GitHub 아이디를 넣어 다시 추가하거나 관리자에게 부탁하세요.');
      setMsg(parts.join(' · ')); setF({ email: '', name: '', role: '담당', github_username: '' }); done();
    } catch (er) { setErr(withDeployHint((er as Error).message)); } finally { setBusy(''); }
  };
  const remove = async (o: DevOwner) => {
    if (!ctx.session) return;
    if (!confirm(`${o.name} 님을 담당자에서 뺄까요?${o.github_username ? `\nGitHub @${o.github_username} 의 이 저장소 권한도 회수합니다.` : ''}`)) return;
    setBusy('rm' + o.id); setErr(''); setMsg('');
    try { const r = await devtools<{ revoked?: string }>(ctx.session, 'owner_remove', { app_id: d.app.id, owner_id: o.id }); setMsg(r.revoked ? `담당자를 뺐습니다. ${r.revoked}` : '담당자를 뺐습니다.'); done(); }
    catch (er) { setErr(withDeployHint((er as Error).message)); } finally { setBusy(''); }
  };
  const sync = async (o: DevOwner) => {
    if (!ctx.session) return;
    setBusy('sy' + o.id); setErr(''); setMsg('');
    try {
      const r = await devtools<{ github?: { status: GhStatus; error?: string; detail?: string } | null }>(ctx.session, 'owner_sync', { app_id: d.app.id, owner_id: o.id });
      setMsg(r.github ? ghNote(r.github) : 'GitHub 아이디가 없는 담당자입니다.'); done();
    } catch (er) { setErr(withDeployHint((er as Error).message)); } finally { setBusy(''); }
  };
  const owners = p?.owners ?? [];
  const max = p?.limits.owner_max ?? 10;
  return (
    <>
      <h5>🧑‍💻 담당 개발자 (직접 관리) <span className="muted" style={{ fontWeight: 500 }}>· {owners.length}/{max}명</span></h5>
      <p className="muted small" style={{ margin: '0 0 6px' }}>허브에 <b>가입한 이메일</b>로 담당자를 넣고 뺍니다. GitHub 아이디가 있으면 이 앱 저장소에 쓰기(push) 권한으로 바로 초대하고, 빼면 권한을 회수합니다. <b>마지막 1명은 뺄 수 없습니다.</b> 모든 변경은 감사 기록에 남습니다.</p>
      {owners.length === 0 ? <p className="muted small" style={{ margin: 0 }}>등록된 담당자가 없습니다.</p> : (
        <table className="compact"><thead><tr><th>이름</th><th>역할</th><th>허브 계정</th><th>GitHub</th><th /></tr></thead><tbody>
          {owners.map((o) => (
            <tr key={o.id}>
              <td><b>{o.name}</b><div className="muted small">{o.email ?? '—'}</div></td>
              <td><span className="badge">{o.role}</span></td>
              <td>{o.member_role ? <span className={`badge ${o.member_role === 'disabled' ? 'r-rejected' : o.member_role === 'pending' ? 'r-pending' : 'r-approved'}`}>{ROLE_LABEL[o.member_role]}</span> : <span className="muted small">허브 계정 없음</span>}</td>
              <td>{o.github_username ? <><a href={`https://github.com/${o.github_username}`} target="_blank" rel="noopener noreferrer">@{o.github_username}</a>{o.gh_status && <span className={`gh gh-${o.gh_status}`} title={o.gh_error ?? ''}> · {GH_LABEL[o.gh_status]}</span>}{o.gh_status === 'failed' && o.gh_error && <div className="error-text small">{o.gh_error}</div>}</> : <span className="muted small">없음 (초대 안 됨)</span>}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                {o.github_username && <button type="button" className="ghost small" disabled={!!busy} onClick={() => sync(o)} title="GitHub 권한 상태를 다시 확인하고, 없으면 초대합니다">{busy === 'sy' + o.id ? '확인 중…' : o.gh_status === 'failed' ? '다시 시도' : '권한 확인'}</button>}
                <button type="button" className="ghost small" disabled={!!busy} onClick={() => remove(o)}>{busy === 'rm' + o.id ? '빼는 중…' : '빼기'}</button>
              </td>
            </tr>
          ))}
        </tbody></table>
      )}
      <form className="row" onSubmit={add} style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
        <input required type="email" aria-label="담당자 가입 이메일" placeholder="허브 가입 이메일 (예: name@bmrschool.org)" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} style={{ flex: '2 1 240px' }} />
        <input aria-label="담당자 이름" placeholder="이름 (비우면 가입 이름)" value={f.name} maxLength={100} onChange={(e) => setF({ ...f, name: e.target.value })} style={{ flex: '1 1 140px' }} />
        <input aria-label="담당자 역할" placeholder="역할 (기본 담당)" value={f.role} maxLength={30} onChange={(e) => setF({ ...f, role: e.target.value })} style={{ flex: '1 1 110px' }} />
        <input aria-label="담당자 GitHub 아이디" placeholder="GitHub 아이디 (선택)" value={f.github_username} onChange={(e) => setF({ ...f, github_username: e.target.value.trim() })} style={{ flex: '1 1 150px' }} />
        <button disabled={!!busy || !f.email.trim()}>{busy === 'add' ? '넣는 중…' : '+ 담당자 넣기'}</button>
      </form>
      {msg && <p className="ok" role="status">{msg}</p>}{err && <p className="error" role="alert">{err}</p>}
    </>
  );
}

function Secrets({ ctx, d, reload }: { ctx: Ctx; d: DevInfoRes; reload: () => void }) {
  const [suffix, setSuffix] = useState(''); const [value, setValue] = useState(''); const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const name = d.secret_prefix + suffix;
  const own = d.secrets.filter((s) => !s.managed);
  const save = async (e: FormEvent) => {
    e.preventDefault(); if (!ctx.session) return;
    const exists = d.secrets.some((s) => s.name === name);
    if (exists && !confirm(`${name} 의 값을 새 값으로 바꿀까요? (예전 값은 되돌릴 수 없습니다)`)) return;
    setBusy('save'); setErr(''); setMsg('');
    try { await devtools(ctx.session, 'secret_set', { app_id: d.app.id, name, value }); setValue(''); setSuffix(''); setMsg(`${name} 저장했습니다. 값은 다시 볼 수 없습니다.`); reload(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(''); setValue(''); }
  };
  const del = async (n: string) => {
    if (!ctx.session || !confirm(`${n} 을 지울까요? 이 값을 쓰는 서버 함수가 있으면 동작하지 않습니다.`)) return;
    setBusy(n); setErr(''); setMsg('');
    try { await devtools(ctx.session, 'secret_delete', { app_id: d.app.id, name: n }); setMsg(`${n} 지웠습니다.`); reload(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };
  return (
    <>
      <h5>함수 비밀값 <span className="muted" style={{ fontWeight: 500 }}>· {own.length}/{d.limits.secret_max}개</span></h5>
      <p className="muted small" style={{ margin: '0 0 6px' }}>서버 함수에서 <code>Deno.env.get('{d.secret_prefix}이름')</code> 으로 읽습니다. 이름은 <code>{d.secret_prefix}</code> 로 시작해야 하고, 값은 저장하면 다시 볼 수 없습니다(쓰기 전용).</p>
      {d.secrets.length > 0 && <table className="compact"><thead><tr><th>이름</th><th>바뀐 때</th><th /></tr></thead><tbody>
        {d.secrets.map((s) => <tr key={s.name}><td><code>{s.name}</code>{s.managed && <span className="muted"> · 허브가 관리 (서버 함수 DB 접속)</span>}</td><td className="muted">{s.updated_at ? fmtTime(s.updated_at) : '—'}</td>
          <td style={{ textAlign: 'right' }}>{!s.managed && <button type="button" className="ghost small" disabled={!!busy} onClick={() => del(s.name)}>{busy === s.name ? '지우는 중…' : '지우기'}</button>}</td></tr>)}
      </tbody></table>}
      <form className="form secret-form" onSubmit={save} autoComplete="off" style={{ marginTop: 8 }}>
        <div className="cols">
          <label>이름<span className="prefixed"><code>{d.secret_prefix}</code><input required aria-label="비밀값 이름 끝부분" value={suffix} maxLength={100 - d.secret_prefix.length} pattern="[A-Z0-9]+(_[A-Z0-9]+)*" title="영문 대문자·숫자, 밑줄로 이음"
            onChange={(e) => setSuffix(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))} placeholder="API_KEY" spellCheck={false} /></span></label>
          <label>값<input required type="password" autoComplete="new-password" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} placeholder="붙여 넣기 (화면·기록에 남지 않음)" /></label>
        </div>
        <div className="row"><button disabled={!!busy || !suffix || !value}>{busy === 'save' ? '저장 중…' : d.secrets.some((s) => s.name === name) ? '값 바꾸기' : '저장'}</button></div>
      </form>
      <p className="muted small">⚠️ 공용 프로젝트라 자동 배포가 켜진 다른 앱의 함수 코드도 이론상 이 값을 읽을 수 있습니다. 학교 전체에 중요한 키는 관리자와 먼저 상의하세요.</p>
      {msg && <p className="ok" role="status">{msg}</p>}{err && <p className="error" role="alert">{err}</p>}
    </>
  );
}

const MAIL_STATUS: Record<string, string> = { sent: '보냄', error: '실패', denied: '거부' };

/** ✉️ 앱 메일 — 토큰 발급·재발급과 한도 사용량·최근 발송 (값·해시는 서버가 돌려주지 않음) */
function Mail({ ctx, d }: { ctx: Ctx; d: DevInfoRes }) {
  const [m, setM] = useState<DevMailRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    if (!ctx.session) return;
    try { setM(await devtools<DevMailRes>(ctx.session, 'mail_status', { app_id: d.app.id })); setErr(''); }
    catch (e) { setErr((e as Error).message); } finally { setLoading(false); }
  }, [ctx.session, d.app.id]);
  useEffect(() => { void load(); }, [load]);
  const issue = async () => {
    if (!ctx.session) return;
    if (m?.has_token_hash && !confirm('메일 토큰을 새로 발급할까요?\n\n재발급하면 지금 토큰은 바로 무효가 됩니다. 이 앱의 서버 함수는 다음 요청부터 새 값을 씁니다.')) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await devtools(ctx.session, 'mail_token_issue', { app_id: d.app.id });
      setMsg(`${d.secret_prefix}MAIL_TOKEN 을 발급했습니다. 값은 화면·기록·로그 어디에도 남지 않습니다.`);
      await load();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const state = m?.state;
  const badge = state === 'active' ? <span className="badge r-approved">활성</span>
    : state === 'mismatch' ? <span className="badge r-rejected">불일치 · 재발급 필요</span>
      : state === 'none' ? <span className="badge r-pending">미발급</span> : null;
  const addr = m?.address ?? 'bmrapps@bmrschool.org';
  return (
    <>
      <h5>✉️ 앱 메일 {badge}</h5>
      <p className="muted small" style={{ margin: '0 0 6px' }}>
        이 앱 서버 함수가 <code>hub-mail</code> 로 메일을 보낼 때 쓰는 신분증입니다. 보내는 주소는 <code>{addr}</code> 로 정해져 있고 표시 이름만 앱이 고를 수 있습니다.
      </p>
      {loading && !m ? <p className="muted small" style={{ margin: 0 }}>메일 상태를 불러오는 중…</p> : m && (
        <>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="small">마지막 발급 <b>{m.set_at ? fmtTime(m.set_at) : '—'}</b></span>
            <span className="muted small">비밀값 <code>{m.secret_name}</code> {m.has_secret ? '있음' : '없음'} · 해시 {m.has_token_hash ? '있음' : '없음'}</span>
            {m.can_issue && <button type="button" className="small" disabled={busy} onClick={issue}>{busy ? '발급하는 중…' : m.has_token_hash ? '🔄 메일 토큰 재발급' : '✉️ 메일 토큰 발급'}</button>}
          </div>
          {state === 'mismatch' && <p className="muted small" style={{ margin: '6px 0 0' }}>토큰 해시와 비밀값 중 한쪽만 있어 지금은 메일이 나가지 않습니다. '재발급'을 한 번 누르면 둘이 맞춰집니다.</p>}
          {state === 'none' && <p className="muted small" style={{ margin: '6px 0 0' }}>아직 토큰이 없습니다. 발급하면 새 앱은 바로 메일을 보낼 수 있습니다.</p>}
          {state === 'active' && <p className="muted small" style={{ margin: '6px 0 0' }}>보낼 준비가 됐습니다. 앱 서버 함수에서 <code>{`Deno.env.get('${m.secret_name}')`}</code> 으로 토큰을 읽어 <code>hub-mail</code> 을 부릅니다.</p>}
          <p className="small" style={{ margin: '10px 0 2px' }}>
            오늘 <b>{m.counts.app_today}</b>통 · 최근 1시간 <b>{m.counts.app_hour}</b>/{m.limits.perAppHour}통 · 이 앱 24시간 <b>{m.counts.app_24h}</b>/{m.limits.perAppDay}통 · 학교 전체 24시간 <b>{m.counts.global_24h}</b>/{m.limits.globalDay}통 · 받는 사람 <b>{m.counts.global_recipients_24h}</b>/{m.limits.globalRecipientsDay}명
          </p>
          <p className="muted small" style={{ margin: '0 0 8px' }}>한도는 최근 24시간·최근 1시간으로 세고(달력 날짜와 조금 다름), 한 통에 받는 사람 {m.limits.maxTo}명까지입니다. 학교 전체 한도(1,500통·받는 사람 8,000명)는 모든 앱이 나눠 씁니다.</p>
          <p className="small" style={{ margin: '0 0 4px' }}><b>최근 보낸 메일</b> <span className="muted">· 본문은 남기지 않습니다</span></p>
          {m.recent_logs.length === 0 ? <p className="muted small" style={{ margin: 0 }}>아직 보낸 메일이 없습니다.</p> : (
            <div className="logs-wrap"><table className="compact"><thead><tr><th>시각 (KST)</th><th>제목</th><th>수신자</th><th>상태</th><th>오류</th></tr></thead><tbody>
              {m.recent_logs.map((r, i) => <tr key={i} className={r.status === 'sent' ? '' : 'log-bad'}>
                <td className="muted" style={{ whiteSpace: 'nowrap' }}>{logTime(r.at)}</td>
                <td title={r.subject} style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.subject || '—'}</td>
                <td>{r.recipient_count}</td>
                <td>{MAIL_STATUS[r.status] ?? r.status}</td>
                <td className="muted" title={r.error} style={{ maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.error || '—'}</td>
              </tr>)}
            </tbody></table></div>
          )}
        </>
      )}
      {msg && <p className="ok" role="status">{msg}</p>}{err && <p className="error" role="alert">{err}</p>}
      {err && !m && <p className="muted small" style={{ margin: '4px 0 0' }}>메일 정보는 서버 함수 <code>hub-devtools</code> 가 새 버전으로 배포된 뒤에 열립니다. 계속 나오면 관리자에게 알려 주세요.</p>}
    </>
  );
}

const AI_STATUS: Record<string, string> = { ok: '정상', denied: '거부', error: '실패' };
const numOrNull = (s: string): number | null => (String(s ?? '').trim() === '' ? null : Number(String(s).trim()));
const numText = (n: number | null | undefined) => (n == null ? '' : String(n));
const nf = (n: number) => n.toLocaleString('ko-KR');

/** 🤖 앱 AI — 공용 게이트웨이(hub-ai) 신분증·허용 모델·한도 사용량·최근 호출 (업체 키·토큰 값은 돌려받지 않음) */
function Ai({ ctx, d }: { ctx: Ctx; d: DevInfoRes }) {
  const [a, setA] = useState<DevAiRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  // 관리자 편집 칸 (불러올 때마다 지금 값으로 채운다)
  const [enabled, setEnabled] = useState(true);
  const [models, setModels] = useState('');
  const [hourly, setHourly] = useState(''); const [daily, setDaily] = useState(''); const [tokLimit, setTokLimit] = useState('');
  const [gModel, setGModel] = useState(''); const [gModels, setGModels] = useState('');
  const [gHourly, setGHourly] = useState(''); const [gDaily, setGDaily] = useState(''); const [gTok, setGTok] = useState('');
  const [gReq, setGReq] = useState(''); const [gReqTok, setGReqTok] = useState('');

  const fill = (r: DevAiRes) => {
    setEnabled(r.enabled);
    setModels((r.app_settings.allowed_models ?? []).join('\n'));
    setHourly(numText(r.app_settings.hourly_limit)); setDaily(numText(r.app_settings.daily_limit)); setTokLimit(numText(r.app_settings.daily_token_limit));
    setGModel(r.config.default_model); setGModels(r.config.allowed_models.join('\n'));
    setGHourly(String(r.config.default_app_hourly)); setGDaily(String(r.config.default_app_daily)); setGTok(String(r.config.default_app_daily_tokens));
    setGReq(String(r.config.global_daily_requests)); setGReqTok(String(r.config.global_daily_tokens));
  };
  const load = useCallback(async () => {
    if (!ctx.session) return;
    try { const r = await devtools<DevAiRes>(ctx.session, 'ai_status', { app_id: d.app.id }); setA(r); fill(r); setErr(''); }
    catch (e) { setErr((e as Error).message); } finally { setLoading(false); }
  }, [ctx.session, d.app.id]);
  useEffect(() => { void load(); }, [load]);

  const issue = async () => {
    if (!ctx.session) return;
    if (a?.has_token_hash && !confirm('AI 토큰을 새로 발급할까요?\n\n재발급하면 지금 토큰은 바로 무효가 됩니다. 이 앱의 서버 함수는 다음 요청부터 새 값을 씁니다.')) return;
    setBusy('issue'); setErr(''); setMsg('');
    try {
      await devtools(ctx.session, 'ai_token_issue', { app_id: d.app.id });
      setMsg(`${d.secret_prefix}AI_TOKEN 을 발급했습니다. 값은 화면·기록·로그 어디에도 남지 않습니다.`);
      await load();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };

  const saveApp = async (over: { enabled?: boolean } = {}) => {
    if (!ctx.session) return;
    const nextEnabled = over.enabled ?? enabled;
    if (over.enabled === false && !confirm('이 앱의 AI 사용을 멈출까요? 앱 서버 함수의 AI 호출이 바로 거부됩니다.')) return;
    setBusy('app'); setErr(''); setMsg('');
    try {
      await devtools(ctx.session, 'ai_settings_update', {
        app_id: d.app.id, enabled: nextEnabled,
        allowed_models: models.trim() ? models : null,
        hourly_limit: numOrNull(hourly), daily_limit: numOrNull(daily), daily_token_limit: numOrNull(tokLimit),
      });
      setMsg('이 앱의 AI 설정을 저장했습니다.'); await load();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };

  const saveGlobal = async () => {
    if (!ctx.session) return;
    const cfg: Record<string, unknown> = { default_model: gModel.trim() };
    if (gModels.trim()) cfg.allowed_models = gModels;
    for (const [k, v] of [['default_app_hourly', gHourly], ['default_app_daily', gDaily], ['default_app_daily_tokens', gTok], ['global_daily_requests', gReq], ['global_daily_tokens', gReqTok]] as const) {
      if (String(v).trim() !== '') cfg[k] = Number(String(v).trim());
    }
    if (!confirm('학교 전체 AI 기본값을 바꿀까요?\n\n이 앱을 포함해 앱별 설정을 하지 않은 모든 앱의 모델·한도가 바뀝니다.')) return;
    setBusy('global'); setErr(''); setMsg('');
    try { await devtools(ctx.session, 'ai_settings_update', { app_id: d.app.id, config: cfg }); setMsg('학교 전체 AI 기본값을 저장했습니다.'); await load(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };

  const state = a?.state;
  /** 추천 모델을 목록 칸에 더한다 (이미 있으면 그대로) */
  const addModel = (spec: string, which: 'app' | 'global') => {
    const cur = which === 'app' ? models : gModels;
    const have = cur.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
    if (have.some((x) => x.toLowerCase() === spec.toLowerCase())) return;
    const next = [...have, spec].join('\n');
    if (which === 'app') setModels(next); else setGModels(next);
  };
  /** 추천 모델 칩 — 누르면 위 목록 칸에 한 줄 더한다 */
  const chips = (which: 'app' | 'global') => (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
      <span className="muted small">추천 모델 (누르면 목록에 더함)</span>
      {(a?.starter_models ?? []).map((m) => (
        <button type="button" key={m} className="ghost small" title={`${m} 을 목록에 넣기`} onClick={() => addModel(m, which)}>+ {m}</button>
      ))}
    </div>
  );
  const badge = state === 'active' ? <span className={a?.enabled === false ? 'badge r-rejected' : 'badge r-approved'}>{a?.enabled === false ? '일시정지' : '활성'}</span>
    : state === 'mismatch' ? <span className="badge r-rejected">불일치 · 재발급 필요</span>
      : state === 'none' ? <span className="badge r-pending">미발급</span> : null;
  return (
    <>
      <h5>🤖 앱 AI {badge}</h5>
      <p className="muted small" style={{ margin: '0 0 6px' }}>
        이 앱 서버 함수가 <code>hub-ai</code> 로 Gemini·OpenAI·Claude·Grok 을 부를 때 쓰는 신분증입니다. 업체 키는 앱이 갖지 않고, 이 앱 신분(<code>{d.secret_prefix}AI_TOKEN</code>)만 증명합니다. 프롬프트·응답은 저장하지 않고 모델·토큰 수·결과만 남깁니다.
        글은 <code>POST …/hub-ai</code>, <b>음성(TTS)</b>은 <code>POST …/hub-ai/tts</code>(Gemini TTS·OpenAI TTS), <b>그림</b>은 <code>POST …/hub-ai/image</code>(Gemini) 로 부릅니다. 음성·그림 모델도 아래 허용 모델 목록에 있어야 합니다.
      </p>
      {loading && !a ? <p className="muted small" style={{ margin: 0 }}>AI 상태를 불러오는 중…</p> : a && (
        <>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="small">마지막 발급 <b>{a.set_at ? fmtTime(a.set_at) : '—'}</b></span>
            <span className="muted small">비밀값 <code>{a.secret_name}</code> {a.has_secret ? '있음' : '없음'} · 해시 {a.has_token_hash ? '있음' : '없음'}</span>
            {a.can_issue && <button type="button" className="small" disabled={busy === 'issue'} onClick={issue}>{busy === 'issue' ? '발급하는 중…' : a.has_token_hash ? '🔄 AI 토큰 재발급' : '🤖 AI 토큰 발급'}</button>}
          </div>
          {state === 'mismatch' && <p className="muted small" style={{ margin: '6px 0 0' }}>토큰 해시와 비밀값 중 한쪽만 있어 지금은 AI를 부를 수 없습니다. '재발급'을 한 번 누르면 둘이 맞춰집니다.</p>}
          {state === 'none' && <p className="muted small" style={{ margin: '6px 0 0' }}>아직 토큰이 없습니다. 발급하면 이 앱 서버 함수가 바로 <code>hub-ai</code> 를 부를 수 있습니다. (새 앱은 승인 때 자동 발급)</p>}
          {state === 'active' && a.enabled === false && <p className="muted small" style={{ margin: '6px 0 0' }}>관리자가 이 앱의 AI 사용을 멈춰 두었습니다. 켜면 바로 다시 부를 수 있습니다.</p>}
          <p className="small" style={{ margin: '8px 0 2px' }}>
            업체 키: {(['gemini', 'openai', 'anthropic', 'xai'] as const).map((p) => (
              <span key={p} className={`badge ${a.providers[p] ? 'r-approved' : 'r-rejected'}`} style={{ marginRight: 6 }} title={a.providers[p] ? '관리자가 키를 등록했습니다' : '아직 키가 없습니다'}>{(a.provider_labels?.[p] ?? p)} {a.providers[p] ? '✓' : '—'}</span>
            ))}
            <span className="muted">관리자가 등록한 키만 쓸 수 있습니다 (값은 보이지 않음)</span>
          </p>
          <p className="small" style={{ margin: '8px 0 2px' }}>
            오늘 <b>{nf(a.counts.app_today)}</b>번 · 최근 1시간 <b>{nf(a.counts.app_hour)}</b>/{nf(a.effective.hourly)} · 이 앱 24시간 <b>{nf(a.counts.app_24h)}</b>/{nf(a.effective.daily)} · 24시간 토큰 <b>{nf(a.counts.app_tokens_24h)}</b>/{nf(a.effective.daily_tokens)} · 학교 전체 24시간 <b>{nf(a.counts.global_24h)}</b>/{nf(a.config.global_daily_requests)} · 전체 토큰 <b>{nf(a.counts.global_tokens_24h)}</b>/{nf(a.config.global_daily_tokens)}
          </p>
          <p className="muted small" style={{ margin: '0 0 8px' }}>한도는 최근 24시간·최근 1시간으로 셉니다(달력 날짜와 조금 다름). 막힌(거부) 요청은 한도를 먹지 않습니다. 기본 모델은 <code>{a.config.default_model}</code> 입니다.</p>
          <p className="small" style={{ margin: '0 0 4px' }}><b>쓸 수 있는 모델</b> <span className="muted">· {a.app_settings.allowed_models ? '이 앱 전용 목록' : '학교 전체 목록'}</span></p>
          <p style={{ margin: '0 0 8px' }}>{a.effective.allowed_models.length === 0 ? <span className="muted small">허용된 모델이 없습니다 (관리자에게 문의).</span>
            : a.effective.allowed_models.map((m) => <span key={m} className="badge" style={{ marginRight: 6, marginBottom: 4 }}>{m}</span>)}</p>

          {a.can_edit && (
            <div className="card" style={{ padding: 12, marginTop: 4 }}>
              <b>관리자 설정</b> <span className="muted small">· 이 앱과 학교 전체 기본값</span>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
                <label className="inline" style={{ margin: 0 }}><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> 이 앱의 AI 사용</label>
                <span className="muted small">끄면 이 앱의 AI 호출이 바로 거부됩니다.</span>
              </div>
              <label style={{ display: 'block', marginTop: 8 }}>이 앱 허용 모델 <span className="muted small">· 한 줄에 하나 또는 쉼표로, <code>업체:모델</code> (예: <code>gemini:gemini-2.5-flash</code>). 비우면 학교 전체 목록을 그대로 씁니다.</span>
                <textarea value={models} rows={4} spellCheck={false} onChange={(e) => setModels(e.target.value)} placeholder={'gemini:gemini-2.5-flash\nopenai:gpt-4o-mini'} style={{ width: '100%', marginTop: 4 }} /></label>
              {chips('app')}
              <div className="cols" style={{ marginTop: 4 }}>
                <label>1시간 요청 (빈칸 = 기본값)<input inputMode="numeric" value={hourly} onChange={(e) => setHourly(e.target.value)} placeholder={String(a.config.default_app_hourly)} /></label>
                <label>24시간 요청<input inputMode="numeric" value={daily} onChange={(e) => setDaily(e.target.value)} placeholder={String(a.config.default_app_daily)} /></label>
                <label>24시간 토큰<input inputMode="numeric" value={tokLimit} onChange={(e) => setTokLimit(e.target.value)} placeholder={String(a.config.default_app_daily_tokens)} /></label>
              </div>
              <div className="row" style={{ marginTop: 8, gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="small" disabled={!!busy} onClick={() => saveApp()}>{busy === 'app' ? '저장 중…' : '이 앱 설정 저장'}</button>
                <button type="button" className="ghost small" disabled={!!busy} onClick={() => saveApp({ enabled: !enabled })}>{enabled ? '사용 멈추기' : '사용 켜기'}</button>
              </div>
              <details style={{ marginTop: 10 }}>
                <summary><b>학교 전체 AI 기본값</b> <span className="muted small">· 모든 앱에 적용 (관리자)</span></summary>
                <label style={{ display: 'block', marginTop: 8 }}>기본 모델<input value={gModel} spellCheck={false} onChange={(e) => setGModel(e.target.value)} placeholder="gemini:gemini-2.5-flash" /></label>
                <label style={{ display: 'block', marginTop: 6 }}>학교 전체 허용 모델<textarea value={gModels} rows={5} spellCheck={false} onChange={(e) => setGModels(e.target.value)} style={{ width: '100%', marginTop: 4 }} /></label>
                {chips('global')}
                <div className="cols" style={{ marginTop: 4 }}>
                  <label>앱 기본 1시간 요청<input inputMode="numeric" value={gHourly} onChange={(e) => setGHourly(e.target.value)} /></label>
                  <label>앱 기본 24시간 요청<input inputMode="numeric" value={gDaily} onChange={(e) => setGDaily(e.target.value)} /></label>
                  <label>앱 기본 24시간 토큰<input inputMode="numeric" value={gTok} onChange={(e) => setGTok(e.target.value)} /></label>
                  <label>전체 24시간 요청<input inputMode="numeric" value={gReq} onChange={(e) => setGReq(e.target.value)} /></label>
                  <label>전체 24시간 토큰<input inputMode="numeric" value={gReqTok} onChange={(e) => setGReqTok(e.target.value)} /></label>
                </div>
                <p className="muted small" style={{ margin: '6px 0' }}>학교 전체 한도는 모든 앱이 나눠 씁니다. 기본 모델은 학교 전체 허용 목록 안에 있어야 합니다.</p>
                <button type="button" className="small" disabled={!!busy} onClick={saveGlobal}>{busy === 'global' ? '저장 중…' : '학교 전체 기본값 저장'}</button>
              </details>
              <p className="muted small" style={{ margin: '8px 0 0' }}>바꾸는 즉시 적용됩니다 (hub-ai 가 30초 안에 새 설정을 읽습니다). 모든 변경은 감사 기록에 남습니다.</p>
            </div>
          )}

          <p className="small" style={{ margin: '10px 0 4px' }}><b>최근 AI 호출</b> <span className="muted">· 프롬프트·응답은 남기지 않습니다</span></p>
          {a.recent_logs.length === 0 ? <p className="muted small" style={{ margin: 0 }}>아직 AI를 부른 기록이 없습니다.</p> : (
            <div className="logs-wrap"><table className="compact"><thead><tr><th>시각 (KST)</th><th>모델</th><th>토큰</th><th>상태</th><th>오류</th></tr></thead><tbody>
              {a.recent_logs.map((r, i) => <tr key={i} className={r.status === 'ok' ? '' : 'log-bad'}>
                <td className="muted" style={{ whiteSpace: 'nowrap' }}>{logTime(r.at)}</td>
                <td><code>{r.provider ? `${r.provider}:${r.model}` : '—'}</code></td>
                <td>{r.total_tokens ? nf(r.total_tokens) : '—'}</td>
                <td>{AI_STATUS[r.status] ?? r.status}</td>
                <td className="muted" title={r.error} style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.error || '—'}</td>
              </tr>)}
            </tbody></table></div>
          )}
        </>
      )}
      {msg && <p className="ok" role="status">{msg}</p>}{err && <p className="error" role="alert">{err}</p>}
      {err && !a && <p className="muted small" style={{ margin: '4px 0 0' }}>AI 정보는 서버 함수 <code>hub-devtools</code>·<code>hub-ai</code> 가 새 버전으로 배포되고 AI 마이그레이션이 적용된 뒤에 열립니다. 계속 나오면 관리자에게 알려 주세요.</p>}
    </>
  );
}

function Functions({ ctx, d, reload }: { ctx: Ctx; d: DevInfoRes; reload: () => void }) {
  const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const extras = d.functions.filter((f) => f.kind === 'extra');
  const del = async (fn: string) => {
    if (!ctx.session || !confirm(`${fn} 함수를 지울까요?\n\n저장소의 supabase/functions/${fn}/ 폴더도 지우세요. 남아 있으면 다음 push 때 다시 만들어집니다.`)) return;
    setBusy(fn); setErr(''); setMsg('');
    try { await devtools(ctx.session, 'fn_delete', { app_id: d.app.id, fn }); setMsg(`${fn} 지웠습니다.`); reload(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };
  return (
    <>
      <h5>서버 함수 <span className="muted" style={{ fontWeight: 500 }}>· 추가 함수 {extras.length}/{d.limits.extra_fn_max}개</span></h5>
      <table className="compact"><thead><tr><th>함수</th><th>종류</th><th>버전</th><th>배포</th><th /></tr></thead><tbody>
        {d.functions.map((f) => <tr key={f.slug}><td><code>{f.slug}</code></td><td>{f.kind === 'main' ? '기본' : '추가'}</td><td>v{f.version}</td><td className="muted">{epoch(f.updated_at)}</td>
          <td style={{ textAlign: 'right' }}>{f.kind === 'extra' && <button type="button" className="ghost small" disabled={!!busy} onClick={() => del(f.slug)}>{busy === f.slug ? '지우는 중…' : '지우기'}</button>}</td></tr>)}
      </tbody></table>
      <p className="muted small">새 함수: 저장소에 <code>supabase/functions/{d.app.slug}-이름/index.ts</code> 를 만들고 main 에 push 하면 {d.app.fn_auto_deploy ? '검사 후 새로 만들어집니다' : '— 자동 배포가 켜진 뒤에 만들어집니다'}. 이름은 영문 소문자·숫자(하이픈으로 이음) 20자까지, 앱마다 {d.limits.extra_fn_max}개까지.</p>
      {msg && <p className="ok" role="status">{msg}</p>}{err && <p className="error" role="alert">{err}</p>}
    </>
  );
}

function Logs({ ctx, d }: { ctx: Ctx; d: DevInfoRes }) {
  const [kind, setKind] = useState<'fn' | 'db'>('fn'); const [fn, setFn] = useState(''); const [hours, setHours] = useState(1); const [errorsOnly, setErrorsOnly] = useState(false);
  const [rows, setRows] = useState<LogRow[] | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [at, setAt] = useState('');
  const run = async () => {
    if (!ctx.session) return; setBusy(true); setErr('');
    try { const r = await devtools<{ rows: LogRow[]; note?: string }>(ctx.session, 'logs', { app_id: d.app.id, kind, fn: kind === 'fn' ? fn : undefined, hours, errors_only: errorsOnly }); setRows(r.rows); setAt(kst(new Date())); if (r.note) setErr(r.note); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <h5>로그 보기</h5>
      <div className="row logs-ctl" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select aria-label="로그 종류" value={kind} onChange={(e) => { setKind(e.target.value as 'fn' | 'db'); setRows(null); }}><option value="fn">서버 함수</option><option value="db">DB ({d.db_roles.join(', ')})</option></select>
        {kind === 'fn' && <select aria-label="함수" value={fn} onChange={(e) => setFn(e.target.value)}><option value="">모든 함수</option>{d.functions.map((f) => <option key={f.slug} value={f.slug}>{f.slug}</option>)}</select>}
        <select aria-label="기간" value={hours} onChange={(e) => setHours(Number(e.target.value))}>{d.limits.log_hours.map((h) => <option key={h} value={h}>최근 {h}시간</option>)}</select>
        <label className="inline" style={{ margin: 0 }}><input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} /> 오류·경고만</label>
        <button type="button" className="small" disabled={busy} onClick={run}>{busy ? '불러오는 중…' : rows ? '새로 불러오기' : '불러오기'}</button>
      </div>
      <p className="muted small" style={{ margin: '6px 0' }}>이 앱의 함수({d.functions.map((f) => f.slug).join(', ')})와 DB 계정 로그만 보입니다. 비밀값처럼 보이는 글자는 가려집니다. 최근 것부터 200줄{at && ` · ${at} 기준`}.</p>
      {err && <p className="error" role="alert">{err}</p>}
      {rows && (rows.length === 0 ? <p className="muted">이 기간에 로그가 없습니다.</p> : (
        <div className="logs-wrap"><table className="compact logs"><thead><tr><th>시각 (KST)</th><th>{kind === 'fn' ? '함수' : '계정'}</th><th>수준</th><th>내용</th></tr></thead><tbody>
          {rows.map((r, i) => <tr key={i} className={/error|fatal|panic/i.test(r.level) || Number(r.status) >= 500 ? 'log-bad' : /warn/i.test(r.level) || Number(r.status) >= 400 ? 'log-warn' : ''}>
            <td className="muted nowrap">{logTime(r.at)}</td><td><code>{kind === 'fn' ? r.fn : r.role}</code></td>
            <td>{r.source === 'function_edge_logs' ? `요청 ${r.status}` : r.level || '—'}</td>
            <td className="logmsg">{r.source === 'function_edge_logs' ? <><b>{r.method}</b> {r.path} <span className="muted">· {r.ms}ms</span></> : r.message}</td></tr>)}
        </tbody></table></div>))}
    </>
  );
}

/** 관리자: 개발자 요청 목록 (앱 신청 화면 위) — 1클릭 승인·반려 */
export function DevRequestsPanel({ ctx }: { ctx: Ctx }) {
  type Row = DevRequest & { apps: { name: string; slug: string } | null };
  const [list, setList] = useState<Row[]>([]); const [err, setErr] = useState(''); const [busy, setBusy] = useState(0);
  const load = useCallback(() => { sb.from('dev_requests').select('*, apps(name, slug)').order('created_at', { ascending: false }).limit(30).then(({ data, error }) => { if (error) setErr(errMsg(error)); setList((data as Row[]) ?? []); }); }, []);
  useEffect(load, [load]);
  const decide = async (r: Row, approve: boolean) => {
    const n = approve ? '' : prompt('반려 이유 (개발자에게 보입니다)', '') ?? null;
    if (n === null) return;
    if (approve && !confirm(`'${r.apps?.name ?? r.app_id}'의 서버 함수 자동 배포를 켤까요?\n\n켜면 이 저장소에 push 할 수 있는 사람은 함수 코드로 프로젝트 공용 키를 읽을 수 있습니다.`)) return;
    setBusy(r.id); const { error } = await sb.rpc('decide_dev_request', { p_request_id: r.id, p_approve: approve, p_note: n }); setBusy(0);
    if (error) return setErr(errMsg(error)); load(); ctx.refreshCounts?.();
  };
  const cancel = async (r: Row) => { setBusy(r.id); const { error } = await sb.rpc('cancel_dev_request', { p_request_id: r.id }); setBusy(0); if (error) return setErr(errMsg(error)); load(); };
  const pending = list.filter((r) => r.status === 'pending');
  if (!list.length && !err) return null;
  return (
    <div className="card dev-requests" style={{ marginBottom: 18 }}>
      <div className="section-head" style={{ margin: 0 }}><h3 style={{ margin: 0 }}>🙋 개발자 요청 {pending.length > 0 && <span className="badge r-pending">대기 {pending.length}</span>}</h3></div>
      {err && <p className="error" role="alert">{err}</p>}
      <table className="compact" style={{ marginTop: 8 }}><thead><tr><th>앱</th><th>요청</th><th>요청한 개발자</th><th>상태</th><th /></tr></thead><tbody>
        {list.slice(0, 12).map((r) => <tr key={r.id}>
          <td><b>{r.apps?.name ?? `#${r.app_id}`}</b> <span className="muted">{r.apps?.slug}</span></td>
          <td>{DEV_REQ_KIND[r.kind]}{r.note && <div className="muted small">“{r.note}”</div>}</td>
          <td>{r.requested_name || r.requested_email}<div className="muted small">{fmtTime(r.created_at)}</div></td>
          <td><span className={`badge ${r.status === 'pending' ? 'r-pending' : r.status === 'approved' ? 'r-approved' : 'r-rejected'}`}>{DEV_REQ_STATUS[r.status]}</span>{r.decision_note && <div className="muted small">{r.decision_note}</div>}</td>
          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{r.status === 'pending' && (ctx.isAdmin
            ? <><button type="button" className="small" disabled={busy === r.id} onClick={() => decide(r, true)}>✅ 승인하고 켜기</button> <button type="button" className="ghost small" disabled={busy === r.id} onClick={() => decide(r, false)}>반려</button></>
            : <button type="button" className="ghost small" disabled={busy === r.id} onClick={() => cancel(r)}>취소</button>)}</td>
        </tr>)}
      </tbody></table>
    </div>
  );
}
