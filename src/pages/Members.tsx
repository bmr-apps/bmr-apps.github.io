import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { Ctx } from '../App';
import {
  fmtDate, fmtTime, ROLE_LABEL, usersApi,
  type HubAppRef, type HubAppSummary, type HubGroup, type HubUser, type HubUserGroup, type HubUsersRes, type Role,
} from '../sb';
import { appIcon, Modal, Pills } from '../ui';

/* ---------- 작은 도구 ---------- */

function Copy({ text, label = '복사' }: { text: string; label?: string }) {
  const [t, setT] = useState(label);
  return <button type="button" className="ghost small" aria-live="polite" onClick={async () => { try { await navigator.clipboard.writeText(text); setT('복사됨'); } catch { setT('복사 실패'); } setTimeout(() => setT(label), 1500); }}>{t}</button>;
}

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** UTF-8 BOM 을 붙인 CSV 를 바로 내려받는다 (엑셀에서 한글이 깨지지 않게) */
function downloadCsv(name: string, header: string[], rows: (string | number)[][]) {
  const body = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob(['\ufeff' + body], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
const dayStamp = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const isoDay = (s: string | null) => (s ? new Date(s).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }) : '');
const isoTime = (s: string | null) => (s ? new Date(s).toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }) : '');

/** 옛 서버(hub-users)가 아직 새 액션을 모를 때 — 배포 명령을 알려 준다 */
const withServerHint = (msg: string) =>
  /알 수 없는 요청|HTTP 404|HTTP 405/.test(msg)
    ? `${msg} 허브 서버(hub-users)가 아직 새 버전이 아닙니다. 관리자 PC에서 node scripts/deploy-hub.mjs --only hub-users 를 한 번 실행해 주세요.`
    : msg;

const GROUP_KIND_LABEL: Record<string, string> = { grade: '학년', class: '반', club: '동아리', staff: '교직원', custom: '기타' };
const GROUP_KIND_ORDER = ['staff', 'grade', 'class', 'club', 'custom'];

/* ---------- 비밀번호 1회 표시 ---------- */

type PwRow = { email: string; name: string; role: string; password: string };

function PasswordList({ rows }: { rows: PwRow[] }) {
  const text = rows.map((r) => `${r.email}\t${r.password}`).join('\n');
  return (
    <>
      <div className="pw-actions">
        <Copy text={text} label="전체 복사" />
        <button type="button" className="ghost small" onClick={() => downloadCsv(`bmr-temp-passwords-${dayStamp()}.csv`,
          ['이메일', '이름', '역할', '임시 비밀번호'], rows.map((r) => [r.email, r.name, ROLE_LABEL[r.role as Role] ?? r.role, r.password]))}>
          ⬇ CSV 저장
        </button>
      </div>
      <div className="card flush pw-table" style={{ overflowX: 'auto' }}>
        <table className="compact">
          <thead><tr><th>이메일</th><th>이름</th><th>역할</th><th>임시 비밀번호</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.email}>
                <td>{r.email}</td>
                <td>{r.name || '—'}</td>
                <td><span className={`badge role-${r.role}`}>{ROLE_LABEL[r.role as Role] ?? r.role}</span></td>
                <td><code className="pw-once">{r.password}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function TempPasswords({ rows, onClose }: { rows: PwRow[]; onClose: () => void }) {
  const one = rows.length === 1;
  return (
    <Modal onClose={onClose} wide={!one} label="임시 비밀번호">
      <h2>임시 비밀번호</h2>
      <p className="muted">
        {one
          ? <><b>{rows[0].email}</b> 계정에 임시 비밀번호를 발급했습니다.</>
          : <>계정 <b>{rows.length}개</b>를 만들었습니다.</>}
        {' '}<b>지금 한 번만</b> 보입니다. 이 값을 당사자에게 전하고, 로그인 후 <b>내 계정</b>에서 바로 바꾸라고 안내하세요.
      </p>
      <PasswordList rows={rows} />
      <p className="warn">채팅·메일·화면 캡처에 올리지 마세요. 이 창을 닫으면 다시 볼 수 없습니다.</p>
      <div className="row end"><button type="button" onClick={onClose}>전달했어요, 닫기</button></div>
    </Modal>
  );
}

function ResetDialog({ user, session, onClose, onDone }: { user: HubUser; session: Session; onClose: () => void; onDone: (pw: string) => void }) {
  const [mode, setMode] = useState<'gen' | 'set'>('gen'); const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const go = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const j = await usersApi<{ password: string }>(session, 'reset_password', { user_id: user.id, ...(mode === 'set' ? { password: pw } : {}) });
      onDone(j.password);
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  return (
    <Modal onClose={onClose}>
      <h2>비밀번호 초기화</h2>
      <p className="muted"><b>{user.name || user.email}</b> ({user.email}) 계정의 로그인 비밀번호를 바꿉니다. 이전 비밀번호는 바로 쓸 수 없고, 새 비밀번호는 한 번만 보입니다.</p>
      <form onSubmit={go}>
        <div className="pills" role="tablist" style={{ margin: '8px 0 12px' }}>
          <button type="button" role="tab" aria-selected={mode === 'gen'} className={`pill${mode === 'gen' ? ' on' : ''}`} onClick={() => setMode('gen')}>임시 비밀번호 만들기</button>
          <button type="button" role="tab" aria-selected={mode === 'set'} className={`pill${mode === 'set' ? ' on' : ''}`} onClick={() => setMode('set')}>직접 지정</button>
        </div>
        {mode === 'set' && <label>새 비밀번호<input type="password" minLength={8} required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="8자 이상" /></label>}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="ghost" onClick={onClose}>취소</button>
          <button disabled={busy}>{busy ? '처리 중…' : mode === 'gen' ? '임시 비밀번호 발급' : '이 비밀번호로 바꾸기'}</button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteDialog({ user, session, onClose, onDone }: { user: HubUser; session: Session; onClose: () => void; onDone: () => void }) {
  const [email, setEmail] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const ok = email.trim().toLowerCase() === user.email.toLowerCase();
  const apps = user.app_names ?? [];
  const go = async (e: FormEvent) => {
    e.preventDefault(); if (!ok) return; setErr(''); setBusy(true);
    try { await usersApi(session, 'delete', { user_id: user.id, confirm_email: email.trim() }); onDone(); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  return (
    <Modal onClose={onClose}>
      <h2>계정 삭제</h2>
      <p><b>{user.name || user.email}</b> ({user.email}) 계정을 삭제할까요? 이 작업은 되돌릴 수 없습니다.</p>
      {user.owned_apps.length > 0 && (
        <p className="alert">이 사람은 앱 담당자로 등록되어 있습니다: {user.owned_apps.map((a) => a.name).join(', ')}. 앱과 담당자 기록은 그대로 남습니다.</p>
      )}
      {apps.length > 0 && (
        <p className="alert">가입한 앱: {apps.map((a) => a.name).join(', ')}. 앱 안의 기록은 그대로 남고, 이 계정으로는 다시 들어올 수 없습니다.</p>
      )}
      <p className="muted">확인을 위해 이메일 주소를 그대로 입력하세요.</p>
      <form onSubmit={go}>
        <label>이메일 확인<input type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={user.email} /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="ghost" onClick={onClose}>취소</button>
          <button className="danger" disabled={!ok || busy}>{busy ? '삭제 중…' : '삭제'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- 새 사용자 직접 추가 ---------- */

const CREATE_ROLE_ITEMS: [Role, string][] = [['pending', '일반 사용자'], ['staff', '개발자'], ['admin', '관리자']];

function AddUserDialog({ session, onClose, onCreated }: { session: Session; onClose: () => void; onCreated: (row: PwRow) => void }) {
  const [email, setEmail] = useState(''); const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('pending');
  const [mode, setMode] = useState<'gen' | 'set'>('gen'); const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const go = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const j = await usersApi<{ user: { email: string; name: string; role: string }; password: string }>(session, 'create_user', {
        email: email.trim(), name: name.trim(), role, ...(mode === 'set' ? { password: pw } : {}),
      });
      onCreated({ email: j.user.email, name: j.user.name, role: j.user.role, password: j.password });
    } catch (x) { setErr(withServerHint((x as Error).message)); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} label="새 사용자 추가">
      <h2>➕ 새 사용자 추가</h2>
      <p className="muted">계정을 바로 만들고 임시 비밀번호를 한 번만 보여 줍니다. 당사자는 첫 로그인 뒤 <b>내 계정</b>에서 비밀번호를 바꾸면 됩니다.</p>
      <form onSubmit={go}>
        <div className="cols">
          <label>이메일<input type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teacher@bmrschool.org" /></label>
          <label>이름<input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="김별무" /></label>
        </div>
        <label>역할
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {CREATE_ROLE_ITEMS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <div className="pills" role="tablist" style={{ margin: '0 0 12px' }}>
          <button type="button" role="tab" aria-selected={mode === 'gen'} className={`pill${mode === 'gen' ? ' on' : ''}`} onClick={() => setMode('gen')}>비밀번호 자동 생성</button>
          <button type="button" role="tab" aria-selected={mode === 'set'} className={`pill${mode === 'set' ? ' on' : ''}`} onClick={() => setMode('set')}>직접 지정</button>
        </div>
        {mode === 'set'
          ? <label>비밀번호<input type="password" minLength={8} required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="8자 이상 72자 이하" /></label>
          : <p className="muted small-note">20자짜리 임시 비밀번호를 만들어 한 번만 보여 줍니다(저장하지 않음).</p>}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="ghost" onClick={onClose}>취소</button>
          <button disabled={busy}>{busy ? '만드는 중…' : '계정 만들기'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- 명단 일괄 등록 ---------- */

type ParsedRow = { line: number; raw: string; email: string; name: string; role: Role; state: 'ok' | 'dup' | 'bad'; reason?: string };

function roleFrom(v: string): Role | null {
  const s = v.trim().toLowerCase();
  if (!s || s === 'pending' || s === '일반' || s === '일반사용자' || s === '일반 사용자' || s === 'user') return 'pending';
  if (s === 'staff' || s === '개발자' || s === 'dev') return 'staff';
  if (s === 'admin' || s === '관리자') return 'admin';
  return null;
}

function parseRoster(text: string, known: Set<string>): ParsedRow[] {
  const out: ParsedRow[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const parts = line.split(/[,;\t]/).map((s) => s.trim());
    const email = (parts[0] ?? '').toLowerCase();
    const name = parts[1] ?? '';
    const roleRaw = parts[2] ?? '';
    const base = { line: i + 1, raw: line, email, name };
    if (!/^[^@\s]{1,64}@[^@\s]{1,190}$/.test(email)) { out.push({ ...base, role: 'pending', state: 'bad', reason: '메일 형식이 아님' }); return; }
    const role = roleFrom(roleRaw);
    if (!role) { out.push({ ...base, role: 'pending', state: 'bad', reason: '역할은 일반·개발자·관리자' }); return; }
    if (parts.length > 1 && !name) { out.push({ ...base, role, state: 'bad', reason: '이름이 비었음' }); return; }
    if (seen.has(email)) { out.push({ ...base, role, state: 'dup', reason: '명단에 같은 메일이 여러 번' }); return; }
    seen.add(email);
    if (known.has(email)) { out.push({ ...base, role, state: 'dup', reason: '이미 등록된 메일' }); return; }
    out.push({ ...base, role, state: 'ok' });
  });
  return out;
}

function BulkAddDialog({ session, known, onClose, onFinished }: { session: Session; known: Set<string>; onClose: () => void; onFinished: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [result, setResult] = useState<{ requested: number; created: PwRow[]; skipped: { email: string; reason: string }[]; failed: { email: string; error: string }[] } | null>(null);
  const parsed = useMemo(() => parseRoster(text, known), [text, known]);
  const okRows = parsed.filter((p) => p.state === 'ok');
  const c = {
    ok: okRows.length,
    dup: parsed.filter((p) => p.state === 'dup').length,
    bad: parsed.filter((p) => p.state === 'bad').length,
  };
  const go = async () => {
    if (!okRows.length) return;
    setErr(''); setBusy(true);
    try {
      const j = await usersApi<{ requested: number; created: { email: string; name: string; role: string; password: string }[]; skipped: { email: string; reason: string }[]; failed: { email: string; error: string }[] }>(
        session, 'bulk_create', { users: okRows.map((p) => ({ email: p.email, name: p.name, role: p.role })) },
      );
      setResult(j); onFinished();
    } catch (x) { setErr(withServerHint((x as Error).message)); }
    finally { setBusy(false); }
  };

  if (result) {
    return (
      <Modal onClose={onClose} wide label="명단 일괄 등록 결과">
        <h2>📋 일괄 등록 결과</h2>
        <dl className="meta">
          <dt>만듦</dt><dd><b>{result.created.length}명</b> / 요청 {result.requested}명</dd>
          <dt>건너뜀</dt><dd>{result.skipped.length}명 {result.skipped.length > 0 && <small className="muted">({[...new Set(result.skipped.map((s) => s.reason))].join(', ')})</small>}</dd>
          <dt>실패</dt><dd>{result.failed.length}건 {result.failed.length > 0 && <small className="muted">({result.failed.map((f) => f.email).join(', ')})</small>}</dd>
        </dl>
        {result.created.length > 0
          ? <><h3>임시 비밀번호 (1회만 보임)</h3><PasswordList rows={result.created} />
            <p className="warn">이 창을 닫으면 다시 볼 수 없습니다. CSV로 저장해 두고 당사자에게 하나씩 전하세요.</p></>
          : <p className="muted">새로 만든 계정이 없습니다.</p>}
        <div className="row end"><button type="button" onClick={onClose}>닫기</button></div>
      </Modal>
    );
  }

  return (
    <Modal onClose={onClose} wide label="명단 일괄 등록">
      <h2>📋 명단 일괄 등록</h2>
      <p className="muted">한 줄에 한 명씩 <code>이메일, 이름, 역할(선택)</code> 순서로 붙여 넣으세요. 역할이 없으면 <b>일반 사용자</b>입니다. 이미 있는 메일은 건너뜁니다.</p>
      <label>명단
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} spellCheck={false}
          placeholder={'teacher1@bmrschool.org, 김별무\nteacher2@bmrschool.org, 이하늘, 개발자\nstudent@bmrschool.org, 박바다, 일반'} />
      </label>
      <div className="parse-sum">
        <span className="badge c-ok">등록 {c.ok}줄</span>
        <span className="badge c-warn">건너뜀 {c.dup}줄</span>
        <span className="badge role-disabled">오류 {c.bad}줄</span>
      </div>
      {parsed.length > 0 && (
        <div className="card flush parse-table" style={{ overflowX: 'auto' }}>
          <table className="compact">
            <thead><tr><th>줄</th><th>이메일</th><th>이름</th><th>역할</th><th>상태</th></tr></thead>
            <tbody>
              {parsed.map((p, i) => (
                <tr key={`${p.line}-${i}`} className={p.state === 'bad' ? 'off' : p.state === 'dup' ? 'soon' : ''}>
                  <td className="muted">{p.line}</td>
                  <td>{p.email || <span className="muted">—</span>}</td>
                  <td>{p.name || <span className="muted">—</span>}</td>
                  <td>{ROLE_LABEL[p.role]}</td>
                  <td>
                    {p.state === 'ok' && <span className="badge c-ok">등록</span>}
                    {p.state === 'dup' && <span className="badge c-warn" title={p.reason}>건너뜀</span>}
                    {p.state === 'bad' && <span className="badge role-disabled" title={p.reason}>오류</span>}
                    {p.reason && <small className="cell-sub">{p.reason}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      <div className="row end">
        <button type="button" className="ghost" onClick={onClose}>취소</button>
        <button disabled={busy || !okRows.length} onClick={go}>{busy ? '등록하는 중…' : `${c.ok}명 등록하기`}</button>
      </div>
    </Modal>
  );
}

/* ---------- 이름 수정 ---------- */

function NameDialog({ user, session, onClose, onDone }: { user: HubUser; session: Session; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(user.name || '');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const go = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await usersApi(session, 'update_name', { user_id: user.id, name: name.trim() }); onDone(); }
    catch (x) { setErr(withServerHint((x as Error).message)); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} label="이름 수정">
      <h2>✏️ 이름 수정</h2>
      <p className="muted"><b>{user.email}</b> 의 표시 이름을 바꿉니다. 허브 화면과 계정 정보에 함께 반영됩니다.</p>
      <form onSubmit={go}>
        <label>이름<input required maxLength={100} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="이름" /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="ghost" onClick={onClose}>취소</button>
          <button disabled={busy || !name.trim()}>{busy ? '저장 중…' : '저장'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- 사용자별 관리: 그룹·앱 담당자 ---------- */

const sameSet = (a: number[], b: number[]) => a.length === b.length && [...a].sort((x, y) => x - y).every((x, i) => x === [...b].sort((y, z) => y - z)[i]);

function ManageDialog({ user, session, groups, apps, dirReady, onClose, onDone }: {
  user: HubUser; session: Session; groups: HubGroup[]; apps: HubAppRef[]; dirReady: boolean; onClose: () => void; onDone: () => void;
}) {
  const [gids, setGids] = useState<number[]>((user.groups ?? []).map((g) => g.id));
  const [aids, setAids] = useState<number[]>(user.owned_apps.map((a) => a.id));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const g0 = (user.groups ?? []).map((g) => g.id);
  const a0 = user.owned_apps.map((a) => a.id);
  const groupsChanged = !sameSet(gids, g0);
  const appsChanged = !sameSet(aids, a0);
  const leaderOf = new Map((user.groups ?? []).filter((g) => g.role === 'leader').map((g) => [g.id, true]));
  const toggle = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const grouped = useMemo(() => {
    const m = new Map<string, HubGroup[]>();
    for (const g of groups) { if (!m.has(g.kind)) m.set(g.kind, []); m.get(g.kind)!.push(g); }
    return [...m.entries()].sort((a, b) => (GROUP_KIND_ORDER.indexOf(a[0]) + 1 || 9) - (GROUP_KIND_ORDER.indexOf(b[0]) + 1 || 9));
  }, [groups]);
  const save = async () => {
    setErr(''); setBusy(true);
    try {
      if (groupsChanged) await usersApi(session, 'set_user_groups', { user_id: user.id, groups: gids });
      if (appsChanged) await usersApi(session, 'set_owned_apps', { user_id: user.id, app_ids: aids });
      onDone();
    } catch (x) { setErr(withServerHint((x as Error).message)); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} wide label={`${user.name || user.email} 관리`}>
      <h2>🔗 {user.name || user.email} <small className="muted">{user.email}</small></h2>
      <p className="muted">소속 그룹(부서·반·동아리)과 담당 앱을 여기서 바로 맡기거나 뺄 수 있습니다. 저장하면 그룹·명부와 앱 담당자에 함께 반영됩니다.</p>
      {!dirReady && <p className="warn">그룹 정보를 서버에서 받지 못했습니다(허브 서버 업데이트 전). 앱 담당자만 바꿀 수 있고, 그룹은 서버를 새로 올린 뒤에 쓸 수 있습니다.</p>}
      <div className="manage-grid">
        <section>
          <h3>소속 그룹 <span className="cnt">{gids.length}</span></h3>
          {!dirReady ? <p className="muted">서버 업데이트 뒤 사용할 수 있습니다.</p>
            : groups.length === 0 ? <p className="muted">아직 만든 그룹이 없습니다. <b>그룹·명부</b> 화면에서 교직원·학년부터 만들어 보세요.</p>
              : grouped.map(([kind, list]) => (
                <div key={kind} className="check-block">
                  <h4>{GROUP_KIND_LABEL[kind] ?? '기타'}</h4>
                  <div className="checks">
                    {list.map((g) => (
                      <label key={g.id} className="check">
                        <input type="checkbox" checked={gids.includes(g.id)} onChange={() => setGids((x) => toggle(x, g.id))} />
                        <span>{g.name}{leaderOf.get(g.id) && <span className="badge group-leader">👑 그룹장</span>}</span>
                        <small className="muted">{g.members}명</small>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
        </section>
        <section>
          <h3>담당 앱 <span className="cnt">{aids.length}</span></h3>
          {apps.length === 0 ? <p className="muted">등록된 앱이 없습니다.</p> : (
            <div className="checks">
              {apps.map((a) => (
                <label key={a.id} className="check">
                  <input type="checkbox" checked={aids.includes(a.id)} onChange={() => setAids((x) => toggle(x, a.id))} />
                  <span>{appIcon(a.slug)} {a.name}</span>
                  <small className="muted">{a.slug}</small>
                </label>
              ))}
            </div>
          )}
        </section>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="row end">
        <span className="muted" style={{ marginRight: 'auto' }}>{groupsChanged || appsChanged ? '바꾼 내용이 있습니다.' : '바꾼 내용이 없습니다.'}</span>
        <button type="button" className="ghost" onClick={onClose}>취소</button>
        <button disabled={busy || (!groupsChanged && !appsChanged)} onClick={save}>{busy ? '저장 중…' : '저장'}</button>
      </div>
    </Modal>
  );
}

/* ---------- 일괄 작업: 역할 변경 / 그룹 추가 ---------- */

function BulkRoleDialog({ count, session, ids, onClose, onDone }: { count: number; session: Session; ids: string[]; onClose: () => void; onDone: () => void }) {
  const [role, setRole] = useState<Role>('pending');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const go = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const j = await usersApi<{ changed: { id: string; email: string }[]; skipped: { id: string; email: string; reason: string }[] }>(session, 'bulk_set_role', { user_ids: ids, role });
      const skipped = j.skipped ?? [];
      if (skipped.length) alert(`${j.changed.length}명을 바꿨습니다. ${skipped.length}명은 건너뛰었습니다.\n${skipped.slice(0, 6).map((s) => `· ${s.email || s.id}: ${s.reason}`).join('\n')}${skipped.length > 6 ? '\n…' : ''}`);
      onDone();
    } catch (x) { setErr(withServerHint((x as Error).message)); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} label="역할 일괄 변경">
      <h2>역할 일괄 변경</h2>
      <p className="muted">선택한 <b>{count}명</b>의 허브 역할을 한 번에 바꿉니다. 본인 계정과 마지막 관리자는 자동으로 건너뜁니다.</p>
      <form onSubmit={go}>
        <label>역할
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(['pending', 'staff', 'admin', 'disabled'] as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </label>
        {role === 'disabled' && <p className="warn">‘사용 중지’로 바꾸면 바로 로그인할 수 없게 되고, 지금 로그인한 세션도 끊깁니다.</p>}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="ghost" onClick={onClose}>취소</button>
          <button className={role === 'disabled' ? 'danger' : ''} disabled={busy}>{busy ? '바꾸는 중…' : `${count}명 역할 바꾸기`}</button>
        </div>
      </form>
    </Modal>
  );
}

function BulkGroupDialog({ count, session, ids, groups, onClose, onDone }: { count: number; session: Session; ids: string[]; groups: HubGroup[]; onClose: () => void; onDone: () => void }) {
  const [gid, setGid] = useState<number>(groups[0]?.id ?? 0);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const go = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    if (!gid) { setErr('그룹을 골라 주세요.'); return; }
    setBusy(true);
    try {
      const j = await usersApi<{ added: number; group: { name: string; members: number } }>(session, 'add_to_group', { user_ids: ids, group_id: gid });
      alert(`‘${j.group.name}’에 ${j.added}명을 넣었습니다 (전체 ${j.group.members}명).`);
      onDone();
    } catch (x) { setErr(withServerHint((x as Error).message)); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} label="그룹에 추가">
      <h2>그룹에 추가</h2>
      <p className="muted">선택한 <b>{count}명</b>을 그룹 하나에 한 번에 넣습니다. 이미 들어 있는 사람은 그대로 둡니다.</p>
      <form onSubmit={go}>
        <label>그룹
          <select value={gid} onChange={(e) => setGid(Number(e.target.value))}>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({GROUP_KIND_LABEL[g.kind] ?? '기타'}, {g.members}명)</option>)}
          </select>
        </label>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="ghost" onClick={onClose}>취소</button>
          <button disabled={busy || !gid}>{busy ? '넣는 중…' : `${count}명 넣기`}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- 목록 도구 ---------- */

/** 보기: 전체(통괄) · 허브 회원(개발·운영) · 앱별 사용자 */
type View = 'all' | 'hub' | 'app';
const ALL_APPS = '*';
/** 앱 이름표 하나 */
type AppTag = { slug: string; name: string; icon: string; members: number };
type SortKey = 'new' | 'name' | 'login' | 'role';
type ActiveKey = 'all' | 'never' | 'stale';
const ROLE_ORDER: Record<Role, number> = { admin: 0, staff: 1, pending: 2, disabled: 3 };
const STALE_MS = 30 * 24 * 3600 * 1000;
const SORT_LABEL: Record<SortKey, string> = { new: '최근 가입순', name: '이름순 (가나다)', login: '최근 로그인순', role: '역할순' };

/** 이 사람이 가입한 앱 주소 목록 (옛 서버 응답이면 빈 배열) */
const appsOf = (u: HubUser): string[] => u.app_slugs ?? (u.app_names ?? []).map((a) => a.slug);
/** 허브 회원: 관리자·개발자이거나 앱 소속이 없는 허브 가입자 */
const isHubMember = (u: HubUser) => u.is_hub_member ?? (u.role === 'staff' || u.role === 'admin' || appsOf(u).length === 0);

/** 앱 배지 (한 줄에 3개까지, 나머지는 +N) */
function AppBadges({ user, index }: { user: HubUser; index: Map<string, AppTag> }) {
  const slugs = appsOf(user);
  if (!slugs.length) return <span className="badge hub-badge">🏠 허브</span>;
  const shown = slugs.slice(0, 3), rest = slugs.length - shown.length;
  return (
    <span className="app-badges">
      {shown.map((s) => {
        const a = index.get(s);
        return <span key={s} className="badge app-badge" title={a?.name ?? s}>{a?.icon ?? appIcon(s)} {a?.name ?? s}</span>;
      })}
      {rest > 0 && <span className="badge app-badge" title={slugs.slice(3).map((s) => index.get(s)?.name ?? s).join(', ')}>+{rest}</span>}
    </span>
  );
}

/** 그룹 배지 (한 줄에 3개까지, 나머지는 +N) */
function GroupBadges({ groups }: { groups: HubUserGroup[] }) {
  if (!groups.length) return <span className="muted">—</span>;
  const shown = groups.slice(0, 3), rest = groups.length - shown.length;
  return (
    <span className="app-badges">
      {shown.map((g) => (
        <span key={g.id} className={`badge group-badge k-${g.kind}`} title={`${GROUP_KIND_LABEL[g.kind] ?? '기타'} · ${g.name}${g.role === 'leader' ? ' · 그룹장' : ''}`}>
          {g.role === 'leader' ? '👑 ' : ''}{g.name}
        </span>
      ))}
      {rest > 0 && <span className="badge app-badge" title={groups.slice(3).map((g) => g.name).join(', ')}>+{rest}</span>}
    </span>
  );
}

/** 사용자 관리: 추가·일괄 등록·이름 수정·역할·그룹·앱 담당자·정렬·미접속 필터·CSV (관리자 전용) */
export function MembersPage({ ctx }: { ctx: Ctx }) {
  const [data, setData] = useState<HubUsersRes | null>(null);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [q, setQ] = useState(''); const [roleFilter, setRoleFilter] = useState<'all' | Role>('all');
  const [view, setView] = useState<View>('all'); const [appSel, setAppSel] = useState<string>(ALL_APPS);
  const [sort, setSort] = useState<SortKey>('new'); const [active, setActive] = useState<ActiveKey>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [resetFor, setResetFor] = useState<HubUser | null>(null);
  const [delFor, setDelFor] = useState<HubUser | null>(null);
  const [nameFor, setNameFor] = useState<HubUser | null>(null);
  const [manageFor, setManageFor] = useState<HubUser | null>(null);
  const [addOpen, setAddOpen] = useState(false); const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkAct, setBulkAct] = useState<'role' | 'group' | null>(null);
  const [passwords, setPasswords] = useState<PwRow[] | null>(null);
  const session = ctx.session;
  const rows = useMemo(() => data?.users ?? [], [data]);
  /** 허브 서버가 앱별 소속 정보를 주는지 (옛 판이면 false → 전체 사용자만) */
  const appsReady = data?.apps_ready === true;
  /** 허브 서버가 그룹 정보를 주는지 (옛 판이면 false → 그룹 기능 잠금) */
  const dirReady = data?.directory_ready === true;
  const allGroups = useMemo(() => data?.all_groups ?? [], [data]);
  const allApps = useMemo(() => data?.all_apps ?? [], [data]);

  const load = useCallback(async () => {
    if (!session) return;
    try { setData(await usersApi<HubUsersRes>(session, 'list')); setErr(''); }
    catch (e) { setErr((e as Error).message); }
  }, [session]);
  useEffect(() => { if (ctx.isAdmin) load(); }, [ctx.isAdmin, load]);

  const act = async (fn: () => Promise<void>) => {
    setErr(''); setBusy(true);
    try { await fn(); await load(); ctx.refreshCounts?.(); }
    catch (e) { setErr(withServerHint((e as Error).message)); }
    finally { setBusy(false); }
  };
  const setRole = (u: HubUser, next: Role) => {
    if (u.role === next) return;
    const ask = next === 'disabled'
      ? `${u.email} 계정을 사용 중지할까요? 바로 로그인할 수 없게 됩니다.`
      : u.role === 'disabled' ? `${u.email} 계정을 다시 사용할 수 있게 하고, 역할을 ${ROLE_LABEL[next]}(으)로 할까요?` : null;
    if (ask && !confirm(ask)) return;
    return act(() => usersApi(session!, 'set_role', { user_id: u.id, role: next }));
  };

  /** 앱 목록: 서버가 준 앱(이름·인원) → 화면에 보이는 앱(아이콘) 순으로 합친다 */
  const appTags = useMemo<AppTag[]>(() => {
    const m = new Map<string, AppTag>();
    const counts = new Map((data?.apps ?? []).map((a: HubAppSummary) => [a.slug, a.members]));
    for (const a of ctx.counts?.apps ?? []) {
      if (m.has(a.slug)) continue;
      m.set(a.slug, { slug: a.slug, name: a.name, icon: a.card_icon || appIcon(a.slug), members: counts.get(a.slug) ?? 0 });
    }
    for (const a of data?.apps ?? []) {
      const cur = m.get(a.slug);
      if (cur) { cur.name = a.name; cur.members = a.members; }
      else m.set(a.slug, { slug: a.slug, name: a.name, icon: appIcon(a.slug), members: a.members });
    }
    // 옛 서버(앱 목록 없음)여도 사용자 행에 앱 주소가 오면 칩을 만든다
    for (const u of rows) {
      for (const a of u.app_names ?? []) {
        if (m.has(a.slug)) continue;
        m.set(a.slug, { slug: a.slug, name: a.name, icon: appIcon(a.slug), members: rows.filter((x) => appsOf(x).includes(a.slug)).length });
      }
    }
    return [...m.values()].sort((x, y) => x.name.localeCompare(y.name, 'ko'));
  }, [ctx.counts?.apps, data?.apps, rows]);
  const appIndex = useMemo(() => new Map(appTags.map((a) => [a.slug, a])), [appTags]);

  const counts = useMemo(() => ({
    all: rows.length,
    hub: rows.filter(isHubMember).length,
    app: rows.filter((r) => appsOf(r).length > 0).length,
    pending: rows.filter((r) => r.role === 'pending').length,
    staff: rows.filter((r) => r.role === 'staff').length,
    admin: rows.filter((r) => r.role === 'admin').length,
    disabled: rows.filter((r) => r.role === 'disabled').length,
    never: rows.filter((r) => !r.last_sign_in_at).length,
    stale: rows.filter((r) => !!r.last_sign_in_at && Date.now() - Date.parse(r.last_sign_in_at) >= STALE_MS).length,
  }), [rows]);

  const inView = useCallback((r: HubUser) => {
    if (view === 'hub') return isHubMember(r);
    if (view === 'app') return appSel === ALL_APPS ? appsOf(r).length > 0 : appsOf(r).includes(appSel);
    return true;
  }, [view, appSel]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const now = Date.now();
    const list = rows.filter((r) => {
      if (!inView(r)) return false;
      if (roleFilter !== 'all' && r.role !== roleFilter) return false;
      if (active === 'never' && r.last_sign_in_at) return false;
      if (active === 'stale' && !(r.last_sign_in_at && now - Date.parse(r.last_sign_in_at) >= STALE_MS)) return false;
      return !s || r.email.toLowerCase().includes(s) || (r.name || '').toLowerCase().includes(s)
        || appsOf(r).some((slug) => slug.includes(s) || (appIndex.get(slug)?.name ?? '').toLowerCase().includes(s))
        || (r.groups ?? []).some((g) => g.name.toLowerCase().includes(s))
        || r.owned_apps.some((a) => a.name.toLowerCase().includes(s) || a.slug.includes(s));
    });
    const cmp: Record<SortKey, (a: HubUser, b: HubUser) => number> = {
      new: (a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')),
      name: (a, b) => (a.name || a.email).localeCompare(b.name || b.email, 'ko'),
      login: (a, b) => (b.last_sign_in_at ? Date.parse(b.last_sign_in_at) : -1) - (a.last_sign_in_at ? Date.parse(a.last_sign_in_at) : -1),
      role: (a, b) => (ROLE_ORDER[a.role] - ROLE_ORDER[b.role]) || (a.name || a.email).localeCompare(b.name || b.email, 'ko'),
    };
    return [...list].sort(cmp[sort]);
  }, [rows, q, roleFilter, active, inView, appIndex, sort]);

  // 사라진 사람은 선택에서 뺀다
  useEffect(() => {
    setSelected((sel) => {
      const next = sel.filter((id) => rows.some((r) => r.id === id));
      return next.length === sel.length ? sel : next;
    });
  }, [rows]);

  const mineId = session?.user.id ?? '';
  const admins = rows.filter((r) => r.role === 'admin').length;
  const lockReason = (p: HubUser) => (p.id === mineId ? '본인 계정' : p.role === 'admin' && admins <= 1 ? '마지막 관리자' : '');
  const canPick = (p: HubUser) => !lockReason(p);
  const pickable = shown.filter(canPick);
  const allOn = pickable.length > 0 && pickable.every((p) => selected.includes(p.id));
  const someOn = pickable.some((p) => selected.includes(p.id));
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (selectAllRef.current) selectAllRef.current.indeterminate = someOn && !allOn; }, [someOn, allOn]);
  const togglePick = (id: string) => setSelected((sel) => (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]));
  const toggleAll = () => setSelected(allOn ? selected.filter((id) => !pickable.some((p) => p.id === id)) : [...new Set([...selected, ...pickable.map((p) => p.id)])]);

  const bulkRole = async (role: Role, text: string) => {
    if (!selected.length || !confirm(text)) return;
    await act(async () => {
      const j = await usersApi<{ changed: unknown[]; skipped: { email: string; reason: string }[] }>(session!, 'bulk_set_role', { user_ids: selected, role });
      const skipped = j.skipped ?? [];
      if (skipped.length) alert(`${j.changed.length}명을 바꿨습니다. ${skipped.length}명은 건너뛰었습니다.\n${skipped.slice(0, 6).map((s) => `· ${s.email || '—'}: ${s.reason}`).join('\n')}${skipped.length > 6 ? '\n…' : ''}`);
      setSelected([]);
    });
  };

  const exportCsv = () => {
    downloadCsv(`bmr-users-${dayStamp()}.csv`,
      ['이름', '이메일', '역할', '담당 앱', '소속 그룹', '가입일', '최근 로그인'],
      shown.map((r) => [
        r.name, r.email, ROLE_LABEL[r.role],
        r.owned_apps.map((a) => a.name).join(' / '),
        (r.groups ?? []).map((g) => g.name).join(' / '),
        isoDay(r.created_at), isoTime(r.last_sign_in_at),
      ]));
  };

  if (!ctx.isAdmin) return <div className="card">관리자만 볼 수 있습니다.</div>;
  if (!session) return null;

  const selectedApp = appSel === ALL_APPS ? null : appIndex.get(appSel) ?? null;
  const head = view === 'hub'
    ? '허브 회원(관리자·개발자, 앱 소속 없는 허브 가입자)만 봅니다.'
    : view === 'app'
      ? (selectedApp ? `‘${selectedApp.name}’에 가입한 사용자만 봅니다.` : '앱에 가입한 사용자를 앱별로 모아 봅니다.')
      : '모든 계정을 한곳에서 — 추가·이름 수정·역할·그룹·앱 담당자·CSV 내보내기.';
  const known = new Set(rows.map((r) => r.email.toLowerCase()));

  return (
    <section>
      <div className="section-head"><h2>👥 사용자 관리</h2></div>
      <p className="muted">계정을 직접 만들고, 이름·역할·그룹·담당 앱을 한곳에서 고칩니다. 임시 비밀번호는 한 번만 보이며 서버에 저장되지 않습니다.</p>
      {!appsReady && data && dirReady && (
        <p className="warn">앱별 소속 정보를 아직 받지 못했습니다. 지금은 <b>전체 사용자</b>로만 나눠 볼 수 있고, 앱 배지는 앱별 명부 동기화가 되면 나타납니다.</p>
      )}
      {data && !dirReady && (
        <p className="warn">그룹 배지·그룹 연결은 허브 서버(hub-users)를 새로 올린 뒤에 켜집니다. 관리자 PC에서 <code>node scripts/deploy-hub.mjs --only hub-users</code> 를 한 번 실행해 주세요. 그동안에도 추가·이름 수정·역할·CSV는 그대로 됩니다.</p>
      )}
      {err && <p className="error" role="alert">{err}</p>}

      <div className="section-head" style={{ marginBottom: 8 }}>
        <Pills value={view} onChange={(v) => setView(v)} items={[
          ['all', '전체 사용자', counts.all],
          ['hub', '허브 회원', counts.hub],
          ['app', '앱별 사용자', counts.app],
        ]} />
      </div>
      {view === 'app' && (
        <div className="pills app-chips" role="tablist" aria-label="앱 선택">
          <button role="tab" aria-selected={appSel === ALL_APPS} className={`pill${appSel === ALL_APPS ? ' on' : ''}`} onClick={() => setAppSel(ALL_APPS)}>
            전체 앱<span className="cnt">{counts.app}</span>
          </button>
          {appTags.map((a) => (
            <button key={a.slug} role="tab" aria-selected={appSel === a.slug} className={`pill${appSel === a.slug ? ' on' : ''}`} onClick={() => setAppSel(a.slug)} title={a.slug}>
              <span aria-hidden="true">{a.icon}</span> {a.name}<span className="cnt">{a.members}</span>
            </button>
          ))}
          {appTags.length === 0 && <button type="button" className="pill" disabled>등록된 앱이 없습니다</button>}
        </div>
      )}
      <p className="muted small-note">{head}</p>

      <div className="section-head">
        <input className="filter-in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름, 이메일, 앱·그룹 이름 검색" aria-label="사용자 검색" />
        <Pills value={roleFilter} onChange={setRoleFilter} items={[
          ['all', '전체 역할', counts.all],
          ['pending', '일반 사용자', counts.pending],
          ['staff', '개발자', counts.staff],
          ['admin', '관리자', counts.admin],
          ['disabled', '사용 중지', counts.disabled],
        ]} />
      </div>

      <div className="section-head members-tools">
        <label className="inline-field">정렬
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="정렬 기준">
            {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
          </select>
        </label>
        <Pills value={active} onChange={setActive} items={[
          ['all', '전체 접속', counts.all],
          ['never', '미로그인', counts.never],
          ['stale', '30일 이상 미접속', counts.stale],
        ]} />
        <button type="button" className="ghost" onClick={exportCsv} disabled={!shown.length}>⬇ CSV 내보내기</button>
        <button type="button" onClick={() => setAddOpen(true)}>➕ 새 사용자</button>
        <button type="button" className="ghost" onClick={() => setBulkOpen(true)}>📋 명단 일괄 등록</button>
      </div>

      {selected.length > 0 && (
        <div className="bulk-bar" role="region" aria-label="선택한 사용자 일괄 작업">
          <b aria-live="polite">선택 {selected.length}명</b>
          <div className="actions">
            <button type="button" className="small" onClick={() => setBulkAct('role')} disabled={busy}>역할 일괄 변경</button>
            <button type="button" className="ghost small" onClick={() => bulkRole('disabled', `선택한 ${selected.length}명을 사용 중지할까요? 바로 로그인할 수 없게 됩니다.`)} disabled={busy}>사용 중지</button>
            <button type="button" className="ghost small" onClick={() => bulkRole('pending', `선택한 ${selected.length}명을 다시 사용할 수 있게 할까요? 역할은 일반 사용자로 바뀝니다.`)} disabled={busy}>다시 사용</button>
            <button type="button" className="ghost small" onClick={() => setBulkAct('group')} disabled={busy || !dirReady || allGroups.length === 0} title={!dirReady ? '허브 서버 업데이트 뒤 사용할 수 있습니다' : allGroups.length === 0 ? '먼저 그룹을 만들어 주세요' : ''}>그룹에 추가</button>
            <button type="button" className="ghost small" onClick={() => setSelected([])}>선택 해제</button>
          </div>
        </div>
      )}

      <div className="card flush" style={{ overflowX: 'auto' }}><table className="members">
        <thead><tr>
          <th className="pick">
            <input ref={selectAllRef} type="checkbox" aria-label="전체 선택" checked={allOn} onChange={toggleAll} disabled={!pickable.length} />
          </th>
          <th>이름</th><th>이메일</th><th>허브 역할</th><th>소속 (그룹 · 앱)</th><th>가입 · 최근 로그인</th><th>동작</th>
        </tr></thead>
        <tbody>
          {shown.length === 0 && <tr><td colSpan={7} className="muted">맞는 사용자가 없습니다.</td></tr>}
          {shown.map((p) => {
            const mine = p.id === mineId;
            const owner = p.owned_apps.map((a) => a.name).join(', ');
            const lock = lockReason(p);
            return (
              <tr key={p.id} className={`${p.role === 'pending' ? 'soon' : p.role === 'disabled' ? 'off' : ''}${selected.includes(p.id) ? ' picked' : ''}`}>
                <td className="pick">
                  <input type="checkbox" aria-label={`${p.email} 선택`} title={lock} checked={selected.includes(p.id)} disabled={!canPick(p)}
                    onChange={() => togglePick(p.id)} />
                </td>
                <td className="name-cell">
                  <span className="name-line">
                    <span className="avatar sm">{(p.name || p.email).slice(0, 1)}</span>
                    <b>{(p.name || '—')}</b>
                    <button type="button" className="ghost small icon-inline" aria-label={`${p.email} 이름 수정`} title="이름 수정" onClick={() => setNameFor(p)}>✍</button>
                  </span>
                  {owner && <small className="cell-sub">🛠 담당: {owner}</small>}
                </td>
                <td className="email-cell" title={p.email}>{p.email}</td>
                <td>
                  <span className={`badge role-${p.role}`}>{ROLE_LABEL[p.role]}</span>
                  {mine && <span className="muted"> (나)</span>}
                  {p.banned && p.role !== 'disabled' && <span className="badge role-disabled">로그인 차단</span>}
                </td>
                <td className="belong-cell">
                  <span className="belong-line"><span className="belong-tag">그룹</span><GroupBadges groups={p.groups ?? []} /></span>
                  <span className="belong-line"><span className="belong-tag">앱</span><AppBadges user={p} index={appIndex} /></span>
                </td>
                <td className="join-cell">
                  <span className="cell-sub">가입 {fmtDate(p.created_at) || '—'}</span>
                  <span className="cell-sub">로그인 {fmtTime(p.last_sign_in_at) || '—'}</span>
                </td>
                <td>{mine ? <span className="muted">내 비밀번호는 내 계정에서</span> : (
                  <div className="row-actions">
                    <div className="actions">
                      <select aria-label="역할 변경" disabled={busy} value={p.role} onChange={(e) => setRole(p, e.target.value as Role)}>
                        {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                      <button type="button" className="ghost small" disabled={busy} onClick={() => setResetFor(p)} title="비밀번호 초기화" aria-label={`${p.email} 비밀번호 초기화`}>🔑</button>
                      <button type="button" className="danger small" disabled={busy} onClick={() => setDelFor(p)} title="계정 삭제" aria-label={`${p.email} 계정 삭제`}>🗑</button>
                    </div>
                    <div className="actions">
                      <button type="button" className="ghost small" disabled={busy} onClick={() => setManageFor(p)}>그룹·앱</button>
                      {p.role === 'disabled'
                        ? <button type="button" className="ghost small" disabled={busy} onClick={() => setRole(p, 'pending')}>다시 사용</button>
                        : <button type="button" className="ghost small" disabled={busy} onClick={() => setRole(p, 'disabled')}>사용 중지</button>}
                      {p.role === 'pending' && <button type="button" className="small" disabled={busy} onClick={() => setRole(p, 'staff')}>개발자로</button>}
                    </div>
                  </div>)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table></div>

      {resetFor && <ResetDialog user={resetFor} session={session} onClose={() => setResetFor(null)} onDone={(password) => { const u = resetFor; setResetFor(null); load(); setPasswords([{ email: u.email, name: u.name, role: u.role, password }]); }} />}
      {delFor && <DeleteDialog user={delFor} session={session} onClose={() => setDelFor(null)} onDone={() => { setDelFor(null); load(); ctx.refreshCounts?.(); }} />}
      {nameFor && <NameDialog user={nameFor} session={session} onClose={() => setNameFor(null)} onDone={() => { setNameFor(null); load(); }} />}
      {manageFor && (
        <ManageDialog user={manageFor} session={session} groups={allGroups} apps={allApps} dirReady={dirReady}
          onClose={() => setManageFor(null)} onDone={() => { setManageFor(null); load(); ctx.refreshCounts?.(); }} />
      )}
      {addOpen && (
        <AddUserDialog session={session} onClose={() => setAddOpen(false)}
          onCreated={(row) => { setAddOpen(false); load(); ctx.refreshCounts?.(); setPasswords([row]); }} />
      )}
      {bulkOpen && <BulkAddDialog session={session} known={known} onClose={() => setBulkOpen(false)} onFinished={() => { load(); ctx.refreshCounts?.(); }} />}
      {bulkAct === 'role' && <BulkRoleDialog count={selected.length} ids={selected} session={session} onClose={() => setBulkAct(null)} onDone={() => { setBulkAct(null); setSelected([]); load(); ctx.refreshCounts?.(); }} />}
      {bulkAct === 'group' && <BulkGroupDialog count={selected.length} ids={selected} session={session} groups={allGroups} onClose={() => setBulkAct(null)} onDone={() => { setBulkAct(null); setSelected([]); load(); }} />}
      {passwords && <TempPasswords rows={passwords} onClose={() => setPasswords(null)} />}
    </section>
  );
}
