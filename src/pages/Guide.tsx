import { useEffect, type ReactNode } from 'react';
import { Link, type Ctx } from '../App';

/** /guide — 누구나 읽는 시작 가이드 (가입 전에도). 비밀값은 넣지 않는다 */
const STEPS: { id: string; t: string; tone: string }[] = [
  { id: 'signup', t: '회원가입', tone: 'cyan' }, { id: 'staff', t: '개발자 승급 요청', tone: 'yellow' }, { id: 'github', t: 'GitHub 계정 준비', tone: 'green' },
  { id: 'request', t: '앱 신청', tone: 'coral' }, { id: 'provision', t: '승인 후 생기는 것', tone: 'purple' }, { id: 'devinfo', t: '개발 정보 확인 · DB 비밀번호', tone: 'cyan' },
  { id: 'develop', t: '개발 시작', tone: 'yellow' }, { id: 'manage', t: '앱 정보 · 담당자 · 삭제', tone: 'green' }, { id: 'rules', t: '지켜야 할 것 · 자주 묻는 질문', tone: 'coral' },
];
const C = ({ children }: { children: string }) => <div className="codeblock"><pre><code>{children}</code></pre></div>;
function Step({ n, children }: { n: number; children: ReactNode }) {
  const s = STEPS[n - 1];
  return (
    <section id={s.id} className="g-step">
      <div className={`g-num g-${s.tone}`} aria-hidden="true">{n}</div>
      <div className="g-body"><h2>{s.t}</h2>{children}</div>
    </section>
  );
}

export function GuidePage({ ctx }: { ctx: Ctx }) {
  const role = ctx.me?.role;
  // /guide#google-login 처럼 들어오면 그 부분으로 이동 (앱 안 이동 때도)
  useEffect(() => { const id = decodeURIComponent(location.hash.slice(1)); if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView(), 50); }, []);
  return (
    <article className="guide">
      <header className="g-hero">
        <div className="g-hero-copy">
          <span className="eyebrow">시작 가이드</span>
          <h1>BMR APPS 로 개발 시작하기</h1>
          <p>BMR APPS 는 <b>별무리 개발자들이 함께 만들고 나누는 공간</b>입니다. 앱을 신청해 승인되면 저장소·주소·데이터베이스·파일 저장소·서버 함수가 자동으로 준비되고, 선생님은 화면과 데이터만 만들면 됩니다.</p>
          <div className="hero-cta">
            {!ctx.session ? <Link to="/hub/login" className="btn alt">가입하고 시작하기</Link>
              : role === 'staff' || role === 'admin' ? <Link to="/hub/requests" className="btn alt">앱 신청하러 가기</Link>
              : <Link to="/hub/apps" className="btn alt">운영 중인 앱 둘러보기</Link>}
            <Link to="/guide/quick" className="btn">⚡ 빠른 시작</Link>
            <a className="btn" href="#signup">1단계부터 읽기</a>
          </div>
        </div>
        <nav className="g-toc" aria-label="차례">
          <b>차례</b>
          <ol>{STEPS.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.t}</a></li>)}</ol>
        </nav>
      </header>

      <Link to="/guide/quick" className="g-quick-link">
        <span className="g-quick-badge" aria-hidden="true">⚡</span>
        <span><b>바쁘다면 빠른 시작부터</b><small>가입부터 첫 배포까지 꼭 필요한 5단계만 한 화면에 모았어요.</small></span>
        <span className="g-quick-go" aria-hidden="true">→</span>
      </Link>

      <Link to="/guide/ai" className="g-quick-link g-ai-link">
        <span className="g-quick-badge" aria-hidden="true">🤖</span>
        <span><b>PC 없이 웹 AI로 개발하기</b><small>ChatGPT Codex · Claude Code 에 저장소를 열고, 허브가 만들어 주는 프롬프트만 붙여 넣으면 화면과 DB 를 함께 만듭니다.</small></span>
        <span className="g-quick-go" aria-hidden="true">→</span>
      </Link>

      <Step n={1}>
        <p><Link to="/hub/login">로그인 화면</Link>에서 <b>처음이면 가입하기</b>를 눌러 이름·이메일·비밀번호(8자 이상)를 넣으면 바로 가입됩니다.</p>
        <ul><li><b>@bmrschool.org 학교 메일</b>로 가입하고 이메일 인증(또는 구글 로그인)을 마치면 <b>개발자(staff)로 자동 승급</b>됩니다. 앱 신청 메뉴가 바로 열려요.</li><li>다른 메일은 <b>일반 사용자</b>로 시작하고, 운영 중인 서비스를 보고 쓸 수 있습니다. 개발자가 되려면 관리자에게 요청하세요.</li><li>학교 메일처럼 <b>앱 담당자로 등록할 메일</b>로 가입하세요. 담당자 메일과 로그인 메일이 같아야 '내 서비스'가 연결됩니다.</li></ul>
      </Step>

      <Step n={2}>
        <p>앱 신청·DB 접속 정보·운영 상태는 <b>개발자</b>만 쓸 수 있습니다. 학교 메일이 아닌 계정은 관리자에게 "BMR APPS 개발자로 올려 주세요"라고 가입한 메일과 함께 요청하세요. 관리자가 사용자 관리 화면에서 역할을 <b>개발자</b>로 바꾸면 다시 로그인하지 않아도 메뉴가 열립니다.</p>
      </Step>

      <Step n={3}>
        <p>코드는 GitHub 의 <code>bmr-apps</code> 조직 저장소에 둡니다. <a href="https://github.com/signup" target="_blank" rel="noopener noreferrer">GitHub 계정</a>이 없다면 먼저 만들어 두세요.</p>
        <ul>
          <li>앱이 만들어지면 그 저장소에 <b>쓰기(push) 권한 초대</b>가 GitHub 메일로 갑니다. 메일이나 github.com 알림에서 <b>초대 수락</b>을 눌러야 push 할 수 있어요.</li>
          <li>저장소는 <b>공개</b>입니다. 비밀번호·키 같은 비밀값은 절대 올리지 마세요.</li>
        </ul>
      </Step>

      <Step n={4}>
        <p>허브 → <b>앱 신청</b> → <b>새 앱 신청하기</b>에서 아래 칸을 채웁니다.</p>
        <dl className="meta g-fields">
          <dt>앱 이름</dt><dd>화면에 보일 이름. 예: 도서 대출 관리 (나중에 관리자가 바꿀 수 있음)</dd>
          <dt>주소 이름</dt><dd>영문 소문자로 시작, 영문 소문자·숫자·하이픈 2~39자. 앱 주소 <code>apps.bmrschool.net/&lt;주소 이름&gt;</code>, 저장소·DB 이름이 모두 이것으로 정해지고 <b>나중에 바꿀 수 없습니다.</b> 예약어(hub, guide 등)·이미 쓰는 이름은 안 돼요.</dd>
          <dt>GitHub 아이디</dt><dd>저장소에 초대할 내 GitHub 계정</dd>
          <dt>목적·주요 기능</dt><dd>누가 무엇을 하려고 쓰는지 짧게</dd>
          <dt>다루는 데이터</dt><dd>예: 활동 기록, 공지 글, 학생 이름·학번</dd>
          <dt>학생 개인정보</dt><dd>이름·학번·연락처·성적 등을 다루면 <b>예</b>. 관리자가 보관 방법·접근 범위를 함께 검토합니다. <b>아니오</b>면 신청 직후 자동 승인되어 바로 만들어집니다.</dd>
        </dl>
        <p className="warn">학생 개인정보는 꼭 필요한 만큼만, 관리자와 상의한 방법으로만 다뤄 주세요.</p>
      </Step>

      <Step n={5}>
        <p><b>학생 개인정보가 없으면</b> 신청 직후 <b>자동 승인</b>되어 관리자를 기다리지 않고 바로 만들어집니다 (주소 이름 겹침·예약어만 확인). <b>학생 개인정보가 있으면</b> 관리자가 검토한 뒤 승인합니다. 승인되면 몇 분 안에 아래가 <b>자동으로</b> 만들어집니다. (주소 이름이 <code>library</code> 라면)</p>
        <div className="g-grid">
          <div><b>GitHub 저장소</b><span><code>bmr-apps/library</code> — 시작 코드·README·자동 배포 설정 포함</span></div>
          <div><b>앱 주소</b><span><code>apps.bmrschool.net/library</code> — 처음에는 '준비 중인 페이지입니다' 안내만 보임</span></div>
          <div><b>DB 스키마</b><span><code>library</code> — 이 안에서는 표·뷰·함수를 마음대로</span></div>
          <div><b>DB 계정</b><span><code>library_dev</code> — 내 스키마만 만들고 고칠 수 있는 계정</span></div>
          <div><b>documents 표</b><span>JSON 으로 바로 저장할 수 있는 시작 표</span></div>
          <div><b>파일 버킷</b><span><code>library</code> (비공개)</span></div>
          <div><b>서버 함수</b><span><code>library-fn</code> — 비밀 키·외부 API 용 (자동 배포 기본 켜짐)</span></div>
        </div>
        <p className="muted">하이픈이 있는 주소(<code>my-app</code>)는 DB 이름에서 밑줄(<code>my_app</code>)이 됩니다.</p>
      </Step>

      <Step n={6}>
        <ol className="g-ol">
          <li>허브 <b>대시보드</b>에서 <b>내 서비스</b> 탭을 누르고 내 앱 카드를 엽니다.</li>
          <li><b>🛠️ 개발 정보</b>에 저장소·주소·Supabase 주소·공개 키·스키마·DB 계정·접속 주소·버킷·함수와 예제 코드가 있습니다. <b>담당자와 관리자만</b> 볼 수 있어요.</li>
          <li>같은 앱 정보 창의 <b>DB 접속 정보</b>(앱 정보 → DB 접속 정보)에서 <b>처음 비밀번호 받기</b>를 누르면 비밀번호가 <b>딱 한 번</b> 보입니다. 바로 복사해 안전한 곳(<code>.env.local</code>, 비밀번호 관리 프로그램)에 두세요.</li>
          <li>잊어버렸다면 <b>새 비밀번호 발급</b>을 누르세요. 이전 비밀번호는 바로 못 쓰게 됩니다.</li>
        </ol>
      </Step>

      <Step n={7}>
        <p><b>🤖 내 PC 없이 웹 AI로 만들려면</b> → <Link to="/guide/ai"><b>웹 AI 개발 가이드</b></Link>. 앱 정보 창의 <b>🤖 AI로 개발 시작하기</b>에서 프롬프트를 복사해 Codex·Claude 에 붙여 넣으면 됩니다. DB 는 <code>supabase/migrations/</code> 파일만 올리면 자동 반영됩니다.</p>
        <h3>내려받고 실행하기</h3>
        <C>{`git clone https://github.com/bmr-apps/library.git
cd library
npm install
cp .env.example .env.local     # DATABASE_URL 의 <비밀번호> 칸만 채우기
npm run dev                    # http://localhost:5173/library/`}</C>
        <h3>브라우저에서 데이터 쓰기 (supabase-js + 공개 키)</h3>
        <p>시작 코드의 <code>src/supabase.js</code> 가 공개 키와 내 스키마로 연결되어 있어요. 공개(publishable) 키는 브라우저에 넣어도 되는 값입니다.</p>
        <C>{`import { supabase } from './supabase.js';

// documents 표에 JSON 저장 (로그인한 사람만, owner 는 자동)
await supabase.from('documents').insert({ collection: 'notice', data: { title: '첫 공지', body: '안녕하세요' } });

// 읽기
const { data } = await supabase.from('documents')
  .select('id, data, created_at').eq('collection', 'notice').order('created_at', { ascending: false });`}</C>
        <h3>내 스키마에 표 만들기 (DB 접속)</h3>
        <p><code>supabase/migrations/</code> 에 SQL 파일을 만들고 <code>npm run db:migrate</code> 를 실행하세요. psql 이나 AI 코딩 도구에 <code>.env.local</code> 의 <code>DATABASE_URL</code> 을 알려 줘도 됩니다.</p>
        <C>{`create table library.books (
  id bigint generated always as identity primary key,
  title text not null,
  owner uuid not null default bmr.uid(),
  created_at timestamptz not null default now()
);
alter table library.books enable row level security;
create policy "누구나 읽기" on library.books for select to anon, authenticated using (true);
create policy "내 것 쓰기" on library.books for insert to authenticated with check (owner = (select bmr.uid()));
grant insert on library.books to authenticated;`}</C>
        <ul>
          <li><b>RLS 기본</b>: 새 표는 RLS 가 자동으로 켜지고 브라우저에는 '읽기'만 주어집니다. 정책이 없으면 아무것도 안 보이니 정책부터 만드세요.</li>
          <li>정책에는 <code>auth.uid()</code> 대신 <b><code>bmr.uid()</code></b> 를 씁니다 (선생님 DB 계정은 auth 스키마 권한이 없음).</li>
          <li>'로그인했다'와 '학교 사람이다'는 다릅니다. 학교 사람만 쓰게 하려면 <code>bmr.is_staff()</code> 나 멤버 표로 막으세요.</li>
        </ul>
        <div id="google-login" className="g-google">
          <h3>구글 로그인</h3>
          <p>관리자가 BMR APPS 전체에 <b>구글 로그인을 켜 두었습니다.</b> 개발자는 따로 설정할 것 없이 코드만 넣으면 됩니다. 새 앱 저장소의 <code>src/auth.js</code> 에 같은 도우미가 들어 있어요.</p>
          <C>{`import { supabase } from './supabase.js';

// 이 앱 자기 주소로 돌아오기 (배포·로컬 모두)
const APP_URL = new URL(import.meta.env.BASE_URL, location.origin).href;

// 로그인: 구글 화면 → https://apps.bmrschool.net/library/ 로 돌아옴
await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: APP_URL } });

// 지금 로그인한 사람 · 로그아웃
const { data: { user } } = await supabase.auth.getUser();
await supabase.auth.signOut({ scope: 'local' });   // 이 앱에서만 (그냥 signOut() 은 모든 앱·기기 로그인을 끊음)`}</C>
          <ul>
            <li><b>돌아올 수 있는 주소</b>: <code>https://apps.bmrschool.net/**</code>, <code>http://localhost:5173/**</code>, <code>http://localhost:3000/**</code>. 다른 주소가 필요하면 관리자에게 요청하세요 (허용 안 된 주소면 사이트 첫 화면으로 돌아갑니다).</li>
            <li><b>계정은 모든 앱이 함께 씁니다.</b> 로그인 사용자(<code>auth.users</code>)는 BMR APPS 전체에 하나라서, 구글 계정만 있으면 누구나 내 앱에도 로그인할 수 있어요. '로그인했다'만으로 권한을 주지 말고, <b>내 스키마의 멤버 표</b>로 이 앱 사람을 따로 관리하세요.</li>
          </ul>
          <C>{`-- 이 앱 멤버 (앱마다 내 스키마에 따로 → 다른 앱과 섞이지 않음)
create table library.members (
  user_id uuid primary key,
  role text not null default 'member' check (role in ('member', 'admin'))
);
create function library.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from library.members where user_id = (select bmr.uid()))
$$;
create policy "멤버만 읽기" on library.books for select to authenticated using ((select library.is_member()));`}</C>
          <p className="muted">정책 안에서 로그인한 사람 아이디는 <code>auth.uid()</code> 와 같은 값인 <code>bmr.uid()</code> 로 씁니다. 첫 멤버는 SQL 로 넣고(<code>insert into library.members …</code>), 카카오 등 다른 소셜 로그인은 아직 꺼져 있습니다.</p>
        </div>
        <h3>파일 저장</h3>
        <p>버킷은 비공개이고, 로그인한 사람은 <code>&lt;내 아이디&gt;/…</code> 폴더에 올릴 수 있습니다. <b>파일 경로(키)에 한글은 쓸 수 없어요</b> — 영문·숫자로 이름을 바꿔 올리세요(원래 이름은 표에 따로 저장).</p>
        <p><b>여러 사람이 함께 쓰는 파일</b>(교직원 공지·학년 자료·동아리 사진)은 공용 버킷 <code>bmr-files</code> 에 둡니다. 경로의 첫 칸이 <b>그룹 주소 이름</b>이라서, 로그인한 사람은 <b>자기가 속한 그룹 폴더만</b> 보고 올릴 수 있습니다 (그룹장은 그 그룹 파일을 지울 수도 있음). 그룹 명부는 관리자가 허브 → <b>👥 그룹·명부</b> 에서 관리합니다.</p>
        <h3>배포</h3>
        <ul>
          <li><b>화면</b>: <code>main</code> 브랜치에 push 하면 GitHub Actions 가 빌드해서 1~2분 뒤 앱 주소에 반영합니다. '준비 중' 페이지(<code>index.html</code>)를 내 화면으로 바꾸면 됩니다.</li>
          <li><b>서버 함수</b>: <code>supabase/functions/&lt;주소 이름&gt;-fn/</code> 을 고쳐 <code>main</code> 에 push 하면, 그 앱의 '서버 함수 자동 배포'가 켜져 있을 때 검사(<code>deno check</code>) 뒤 자동으로 배포됩니다(1~2분, 결과는 저장소 Actions 의 Summary). 저장소에 비밀값은 필요 없습니다.</li>
        </ul>
        <div id="mail" className="g-google">
          <h3>이메일 보내기</h3>
          <p>앱이 알림·안내 메일을 보낼 때는 <b>서버 함수 안에서</b> 허브의 <code>hub-mail</code> 을 부릅니다. <b>보내는 주소는 허브가 정합니다</b> — <code>bmrapps@bmrschool.org</code> (표시 이름은 앱이 정할 수 있음). 메일은 학교 Google Workspace 계정으로 보내고, 앱은 발송 비밀번호를 갖지 않습니다. 함수 비밀값 <code>&lt;접두어&gt;MAIL_TOKEN</code>(예: <code>LIBRARY_MAIL_TOKEN</code>)으로 이 앱 신분만 증명합니다. 로그인(가입 확인·비밀번호 재설정) 메일은 따로 <code>noreply@mail.bmrschool.net</code> 에서 나갑니다.</p>
          <ul>
            <li>한도: <b>앱마다 하루 500통, 한 시간 100통, 한 통에 받는 사람 50명</b>. 학교 전체는 하루 1,500통, 받는 사람은 최근 24시간 동안 8,000명까지입니다.</li>
            <li><b>토큰은 직접 발급합니다</b>: 내 서비스 → 앱 정보 창의 <b>✉️ 앱 메일</b>에서 <b>메일 토큰 발급</b>을 한 번 누르면 <code>&lt;접두어&gt;MAIL_TOKEN</code> 이 함수 비밀값에 들어가고, 해시만 서버에 남습니다(값은 화면·기록·로그에 남지 않아 다시 볼 수 없음). 새로 만든 앱은 승인 때 자동으로 발급됩니다. 잊어버렸거나 다른 사람이 알게 되었으면 <b>재발급</b>하세요 — 예전 토큰은 바로 무효가 됩니다. 그 화면에서 한도 사용량과 최근 발송 10건(시각·제목·수신자 수·상태·오류)도 볼 수 있습니다.</li>
            <li>앱이 활성 상태가 아니면 보낼 수 없습니다. 본문은 남기지 않고, 제목·받는 사람 수·결과만 감사 기록에 남습니다.</li>
            <li>선택: <code>reply_to</code>(회신 주소), <code>from_name</code>(표시 이름, 기본은 앱 이름).</li>
          </ul>
          <C>{`// supabase/functions/library-fn/index.ts  (서버 함수 안에서만)
const token = Deno.env.get('LIBRARY_MAIL_TOKEN');
const r = await fetch(\`\${Deno.env.get('SUPABASE_URL')}/functions/v1/hub-mail\`, {
  method: 'POST',
  headers: {
    Authorization: \`Bearer \${token}\`,
    apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    to: 'teacher@bmrschool.org',
    subject: '안내',
    text: '본문',
    html: '<p>본문</p>',
    from_name: '도서실',
    // reply_to: 'library@bmrschool.org',
  }),
});
const { ok, id, from, error } = await r.json();`}</C>
          <p className="muted">시작 틀의 <code>lib/hub.ts</code> 에 <code>sendHubMail()</code> 도우미가 들어 있습니다 (예전 <code>mail.ts</code> 의 <code>sendMail()</code> 은 같은 것을 다시 내보냅니다). 토큰을 브라우저·저장소·로그에 넣지 마세요. 함수 비밀값은 프로젝트 공용이라 다른 앱 함수도 이론상 내 메일 토큰을 읽을 수 있습니다. 그래도 발송 비밀번호 자체는 허브만 씁니다.</p>
        </div>
        <div id="ai" className="g-google">
          <h3>AI 부르기</h3>
          <p>요약·생성·분류·챗봇 같은 기능은 <b>서버 함수 안에서</b> 허브의 <code>hub-ai</code> 를 부릅니다. 업체 키(Google·OpenAI·Anthropic·xAI)는 <b>허브만</b> 가지고, 앱은 함수 비밀값 <code>&lt;접두어&gt;AI_TOKEN</code>(예: <code>LIBRARY_AI_TOKEN</code>)으로 이 앱 신분만 증명합니다. 앱마다 키를 발급받아 보관할 필요가 없어요.</p>
          <ul>
            <li><b>고를 수 있는 모델</b>: <code>gemini:gemini-2.5-flash</code>, <code>openai:gpt-4o</code>, <code>anthropic:claude-sonnet-4-5</code>, <code>xai:grok-3</code> 처럼 <code>업체:모델</code> 로 씁니다. <code>gpt-4o-mini</code>·<code>claude-3-5-haiku-latest</code> 처럼 모델 이름만 써도 업체를 알아서 고릅니다. <b>학교 전체(또는 이 앱) 허용 목록</b> 밖의 모델은 거부됩니다.</li>
            <li><b>음성·그림도 됩니다</b>: <code>POST …/hub-ai/tts</code> 는 <code>text</code>·<code>voice</code>(예: <code>Kore</code>)를 받아 <code>audioBase64</code>(<code>audio/wav</code>)를, <code>POST …/hub-ai/image</code> 는 <code>prompt</code>·<code>aspect_ratio</code>(예: <code>16:9</code>)를 받아 <code>imageBase64</code>(<code>image/png</code>)를 돌려줍니다. 기본 모델은 <code>gemini:gemini-2.5-flash-preview-tts</code>·<code>gemini:gemini-2.5-flash-image</code> 이고, 음성·그림 모델도 허용 모델 목록에 있어야 합니다. (<code>body.mode: 'tts' | 'image'</code> 로 <code>/hub-ai</code> 에 보내도 같아요.)</li>
            <li><b>한도</b>: 기본적으로 앱마다 <b>한 시간 60번·하루 500번·하루 50만 토큰</b>, 학교 전체 <b>하루 3,000번·500만 토큰</b>. 막힌 요청은 한도를 먹지 않습니다. 앱별로 다르게 정할 수 있어요(관리자).</li>
            <li><b>토큰은 직접 발급합니다</b>: 앱 정보 창의 <b>🤖 앱 AI</b> 에서 <b>AI 토큰 발급</b>을 한 번 누르면 <code>&lt;접두어&gt;AI_TOKEN</code> 이 함수 비밀값에 들어가고 해시만 서버에 남습니다. 새 앱은 승인 때 자동 발급됩니다. 잊었거나 다른 사람이 알게 되었으면 <b>재발급</b>하세요. 그 화면에서 등록된 업체 키·쓸 수 있는 모델·한도 사용량·최근 호출 10건도 볼 수 있습니다.</li>
            <li><b>남기지 않는 것</b>: 프롬프트와 응답 본문은 저장하지 않습니다. 모델·토큰 수·결과만 기록합니다. 학생 개인정보를 프롬프트에 넣을 때는 꼭 필요한 만큼만.</li>
            <li>앱이 <b>일시 중지·종료</b> 상태이거나 관리자가 AI 사용을 멈추면 부를 수 없습니다. 요청이 잘못되면 <b>한국어 오류</b>(401 토큰 · 403 권한·모델 · 429 한도 · 502 업체 · 503 키 미등록)로 돌려줍니다.</li>
          </ul>
          <C>{`// supabase/functions/library-fn/index.ts  (서버 함수 안에서만)
const token = Deno.env.get('LIBRARY_AI_TOKEN');
const r = await fetch(\`\${Deno.env.get('SUPABASE_URL')}/functions/v1/hub-ai\`, {
  method: 'POST',
  headers: {
    Authorization: \`Bearer \${token}\`,
    apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    // model: 'gemini:gemini-2.5-flash',   // 생략하면 학교 기본 모델
    system: '너는 별무리학교 도서실 도우미야. 짧게 답해.',
    prompt: '이 책을 한 줄로 소개해 줘: 《모모》',
    max_tokens: 500,
    temperature: 0.7,
  }),
});
const { ok, provider, model, text, usage, error } = await r.json();
// usage = { input_tokens, output_tokens, total_tokens }`}</C>
          <p className="muted">여러 번 주고받으려면 <code>messages: [{`{ role: 'user', content: '…' }`}]</code> 를 쓰세요 (role 은 user·assistant, system 은 <code>system</code> 칸). 토큰을 브라우저·저장소·로그에 넣지 마세요.</p>
          <C>{`// 음성(읽어 주기)과 그림도 같은 허브 게이트웨이로
const SB = Deno.env.get('SUPABASE_URL');
const headers = { Authorization: \`Bearer \${token}\`, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '', 'Content-Type': 'application/json' };

const t = await fetch(SB + '/functions/v1/hub-ai/tts', {
  method: 'POST', headers,
  body: JSON.stringify({ text: '오늘 도서실은 5시에 닫습니다.', voice: 'Kore' }),
});
const { audioBase64, mimeType } = await t.json();   // 'audio/wav' — 바로 재생할 수 있어요

const i = await fetch(SB + '/functions/v1/hub-ai/image', {
  method: 'POST', headers,
  body: JSON.stringify({ prompt: '별무리학교 교정, 수채화', aspect_ratio: '16:9' }),
});
const { imageBase64 } = await i.json();   // 'image/png'`}</C>
        </div>
        <div id="groups" className="g-google">
          <h3>학교 그룹·명부</h3>
          <p>'이 사람이 교직원·고등부·10학년·정보동아리인가'는 <b>앱마다 명부를 만들지 말고 허브에 물어보세요.</b> 명부는 관리자가 허브 → 👥 그룹·명부 에서 한 번만 관리하고, 앱은 <code>hub-directory</code> 로 읽습니다. 앱 신분은 <b>이미 있는 <code>&lt;접두어&gt;MAIL_TOKEN</code> 또는 <code>AI_TOKEN</code></b> 으로 증명하므로 새 토큰을 발급할 필요가 없습니다.</p>
          <C>{`// supabase/functions/library-fn/index.ts  (서버 함수 안에서만)
import { checkHubGroups, hubGroupMembers } from './lib/hub.ts';

// 이 사람이 10학년인지, 정보동아리 부원인지
const me = await checkHubGroups('student@bmrschool.org', ['10학년', '정보동아리']);
if (me.asked[0]?.member) { /* 10학년이 맞음 */ }
// me.member_of = ['grade-10'] · me.leader_of = [] · me.roles = { 'grade-10': 'member' }

// 그룹 구성원 메일 목록 (최대 1,000명)
const { members } = await hubGroupMembers('grade-10');`}</C>
          <p className="muted">그룹은 이름(한글, 예: <code>10학년</code>)과 주소 이름(폴더 이름, 예: <code>grade-10</code>)을 함께 가집니다. 앱은 둘 중 아무거나로 물어볼 수 있어요. 앱이 <b>활성</b>일 때만 부를 수 있고, 조회·변경은 감사 기록에 남습니다(메일 주소 값은 남기지 않고 몇 명인지만).</p>
        </div>
        <div id="selfservice" className="g-google">
          <h3>🧰 개발자 셀프서비스 (관리자에게 부탁하지 않고 직접)</h3>
          <p>내 서비스 → 앱 정보 창 아래 <b>개발자 셀프서비스</b>에서 담당 개발자가 직접 합니다. 서버가 '이 앱 담당 개발자(또는 관리자)인지'와 '이 앱 몫인지'를 확인하고, 모든 변경은 감사 기록에 남습니다.</p>
          <ul>
            <li><b>앱 정보·카드 꾸미기</b>: 앱 이름·설명과 카드 이모지·로고·색을 담당 개발자가 직접 바꿉니다 (앱 정보 창의 <b>🎨 앱 정보·카드 꾸미기</b>). 주소 이름(slug)은 바꿀 수 없습니다.</li>
            <li><b>담당 개발자</b>: 허브에 <b>가입한 이메일</b>로 담당자를 넣고 뺍니다. GitHub 아이디가 있으면(없으면 허브 앱 신청 기록에서 찾아) 저장소에 push 권한으로 바로 초대하고, 빼면 권한을 회수합니다. <b>마지막 1명은 뺄 수 없습니다.</b></li>
            <li><b>자동 배포 켜 달라고 요청</b>: 꺼져 있으면 <b>🙋 자동 배포 켜 달라고 요청</b>을 누르세요. 관리자가 1클릭으로 승인하면 바로 켜집니다. 켜고 끄기 자체는 관리자만 합니다. <b>새 앱은 처음부터 켜져 있습니다.</b></li>
            <li><b>함수 비밀값</b>: 이름은 <code>&lt;접두어&gt;_</code>(예: <code>LIBRARY_</code>, <code>my-app</code> 이면 <code>MY_APP_</code>)로 시작해야 합니다. 값은 <b>쓰기 전용</b> — 저장하면 다시 볼 수 없고, 감사 기록에도 이름만 남습니다. <code>SUPABASE_</code>·<code>BMR_</code>·<code>HUB_</code> 로 시작하는 이름과 허브가 관리하는 <code>&lt;접두어&gt;_DB_URL</code> 은 쓸 수 없어요. 함수에서는 <code>{"Deno.env.get('LIBRARY_API_KEY')"}</code> 로 읽습니다.</li>
            <li><b>새 서버 함수</b>: 저장소에 <code>supabase/functions/&lt;주소 이름&gt;-이름/index.ts</code>(예: <code>library-export</code>)를 만들고 <code>main</code> 에 push 하면 자동 배포가 켜진 앱에서는 새 함수가 만들어집니다. 이름 끝부분은 영문 소문자·숫자(하이픈으로 이음) 20자까지, <b>앱마다 3개까지</b>. push 때는 바뀐 함수만 배포하고, Actions 에서 수동 실행하면 모두 다시 배포합니다. 안 쓰는 함수는 셀프서비스에서 지우고 저장소 폴더도 지우세요.</li>
            <li><b>로그 보기</b>: 서버 함수(콘솔 출력·요청 결과)와 내 DB 계정(<code>&lt;스키마&gt;_dev</code>, <code>&lt;스키마&gt;_fn</code>) 로그를 최근 1·6·24시간 범위로 봅니다. <b>이 앱 것만</b> 보이고, 비밀값처럼 보이는 글자는 가려집니다. 그래도 로그에 학생 개인정보·비밀값을 찍지 마세요.</li>
            <li><b>앱 메일</b>: 위 <b>✉️ 앱 메일</b> 칸에서 토큰을 발급·재발급하고, 한도 사용량과 최근 발송 결과를 봅니다. 토큰 값은 발급할 때 한 번 만들어 바로 비밀값으로 들어가고 어디에도 보이지 않습니다.</li>
            <li><b>앱 AI</b>: 위 <b>🤖 앱 AI</b> 칸에서 AI 토큰을 발급·재발급하고, 등록된 업체 키·쓸 수 있는 모델·한도 사용량·최근 호출을 봅니다. 관리자는 여기서 이 앱의 AI 사용 켜고 끄기·허용 모델·한도와 학교 전체 기본값을 바꿉니다.</li>
          </ul>
          <C>{`// supabase/functions/library-export/index.ts  (새 함수 예시)
Deno.serve(async (req) => {
  const key = Deno.env.get('LIBRARY_API_KEY');   // 셀프서비스에서 넣은 비밀값
  if (!key) return new Response('비밀값 없음', { status: 500 });
  console.log('export 요청', new URL(req.url).pathname);   // 로그 보기에 나옴 (값은 찍지 않기)
  return Response.json({ ok: true });
});`}</C>
          <p className="muted">공용 프로젝트라서 자동 배포가 켜진 다른 앱의 함수 코드도 이론상 모든 비밀값을 읽을 수 있습니다. 학교 전체에 중요한 키는 관리자와 먼저 상의하세요. 다른 로그인 방법·돌아올 주소 추가·버킷 정책 같은 것은 아직 관리자에게 요청합니다.</p>
        </div>
        <p className="muted">더 자세한 설명(로그인, 정책 예시, 함수 예제)은 저장소의 <code>README.md</code> 에 있습니다.</p>
      </Step>

      <Step n={8}>
        <ul>
          <li><b>앱 이름·설명</b>은 관리자가 허브에서 고치며, 앱 화면에는 새로고침만으로 반영됩니다. <b>주소 이름은 바꿀 수 없습니다.</b></li>
          <li><b>파비콘</b>은 허브 카드 꾸미기에서 정한 아이콘이 자동으로 쓰입니다. 직접 바꾸고 싶으면 페이지의 <code>{`link rel="icon"`}</code> 태그를 바꾸면 됩니다.</li>
          <li><b>담당자</b>를 더하거나 빼는 것도 관리자에게 요청하세요. GitHub 아이디를 넣으면 저장소 쓰기 권한 초대가 자동으로 갑니다.</li>
          <li><b>그만 쓰기</b>: 먼저 상태를 '종료'로 바꿔 숨길 수 있습니다(되살리기 가능). 완전히 지우면 관리자가 <b>먼저 전부 백업</b>한 뒤 저장소·주소·DB·파일·함수를 지웁니다.</li>
        </ul>
      </Step>

      <Step n={9}>
        <div id="shared-origin" className="g-shared">
          <h3>🛡️ 공용 주소에서 지킬 규칙</h3>
          <p>모든 앱이 <code>apps.bmrschool.net/&lt;주소 이름&gt;/</code> 처럼 <b>한 주소</b>를 함께 씁니다. 브라우저 입장에서는 한 사이트라서, 조심하지 않으면 서로의 저장값·로그인·화면을 망가뜨릴 수 있어요.</p>
          <ol className="g-ol">
            <li><b>브라우저 저장소는 같은 서랍입니다.</b> localStorage·sessionStorage·IndexedDB·쿠키를 모든 앱이 같이 써요. 이름 앞에 꼭 <code>library:</code> 처럼 <b>내 주소 이름</b>을 붙이세요. 새 앱의 <code>src/store.js</code> 를 쓰면 자동으로 붙습니다.</li>
            <li><b><code>localStorage.clear()</code> · <code>sessionStorage.clear()</code> 는 쓰지 않기.</b> 다른 앱의 저장값과 로그인까지 다 지워집니다. 내 것만 지우는 <code>local.clear()</code> 를 쓰세요.</li>
            <li><b>경로는 상대 경로나 <code>/library/</code> 로.</b> <code>'/data.json'</code> 처럼 <code>/</code> 로 시작하면 사이트 맨 앞을 가리켜 다른 앱이나 허브로 갑니다. <code>'./data.json'</code> 이나 <code>import.meta.env.BASE_URL + 'data.json'</code> 을 쓰세요.</li>
            <li><b>서비스 워커(PWA)는 범위를 내 주소로.</b> <code>{"register('/library/sw.js', { scope: '/library/' })"}</code> — 범위가 넓으면 다른 앱의 요청까지 가로챕니다.</li>
            <li><b>외부 스크립트 조심.</b> 외부 주소에서 불러온 스크립트는 같은 주소의 <b>모든 앱</b> 저장값·로그인 정보를 읽을 수 있어요. npm 으로 설치해 함께 빌드하고, 꼭 필요하면 관리자와 상의하세요.</li>
            <li><b>로그인·로그아웃은 앱마다.</b> 로그인 저장 칸이 앱마다 따로라 허브와 내 앱은 각각 로그인합니다. 로그아웃은 <code>{"signOut({ scope: 'local' })"}</code> 로 — 그냥 <code>signOut()</code> 은 모든 앱·기기의 로그인을 끊어요.</li>
            <li><b>무료 한도는 모두가 나눠 씁니다.</b> DB 500MB · 파일 1GB · 서버 함수 호출 월 50만 번 · 메일 하루 1,500통·받는 사람 8,000명 · AI 하루 3,000번·500만 토큰(모두 학교 전체). 큰 파일·대량 데이터·잦은 자동 호출은 미리 상의해 주세요.</li>
          </ol>
          <C>{`import { local } from './store.js';   // 새 앱 시작 코드에 들어 있음
local.set('theme', 'dark');            // 실제 이름 'library:theme'
local.get('theme', 'light');
local.clear();                         // 내 앱 것만 지움`}</C>
          <p><b>자동 점검 (경고만)</b> — push 할 때마다 GitHub Actions 의 '공용 주소 점검'이 위 규칙을 살펴보고, 경고와 고치는 법을 실행 화면 Summary 와 <b>허브 → 내 서비스 → 앱 정보 → 공용 주소 점검</b>에 보여 줍니다. <b>배포는 막지 않아요.</b> 일부러 그렇게 쓴 줄은 그 줄 끝에 <code>// bmr-allow: 이유</code> 를 달면 건너뜁니다.</p>
        </div>
        <ul>
          <li><b>비밀값은 코드·저장소·채팅·캡처에 올리지 않기.</b> 브라우저 코드에는 공개 키만. <code>VITE_</code> 로 시작하는 값은 모두 공개됩니다.</li>
          <li>모든 앱이 <code>apps.bmrschool.net</code> 한 주소를 같이 씁니다. 아래 <a href="#shared-origin">공용 주소에서 지킬 규칙</a>을 꼭 지켜 주세요.</li>
          <li>무료 한도를 모든 앱이 나눠 씁니다 (DB 500MB · 파일 1GB). 큰 파일·대량 데이터는 미리 상의해 주세요.</li>
        </ul>
        <div className="g-faq">
          <details><summary>'내 서비스'에 내 앱이 안 보여요</summary><p>앱 담당자로 등록된 메일과 지금 로그인한 메일이 같아야 합니다. 다르면 관리자에게 담당자 메일 확인을 요청하세요. 개발자 승급 전이라면 승급부터!</p></details>
          <details><summary>push 했는데 화면이 그대로예요</summary><p>저장소의 Actions 탭에서 배포가 끝났는지 확인하고, 브라우저에서 새로고침하세요. <code>vite.config.js</code> 의 <code>base</code> 는 바꾸지 마세요.</p></details>
          <details><summary>DB 비밀번호를 잃어버렸어요</summary><p>대시보드 → 내 서비스 → 내 앱을 눌러 <b>앱 정보 → DB 접속 정보</b>에서 '새 비밀번호 발급'을 누르세요. 이전 비밀번호는 바로 끊깁니다.</p></details>
          <details><summary>화면에 데이터가 안 나와요</summary><p>대부분 RLS 정책이 없어서입니다. 그 표에 select 정책이 있는지 확인하세요.</p></details>
          <details><summary>React·Vue 를 써도 되나요?</summary><p>네. 시작 코드는 Vite 라서 원하는 도구를 더하면 됩니다.</p></details>
          <details><summary>Supabase 대시보드나 소셜 로그인 설정은요?</summary><p>구글 로그인은 이미 켜져 있어요(<a href="#google-login">구글 로그인</a>). 그 밖의 프로젝트 전체 설정은 관리자가 합니다. 필요하면 요청해 주세요.</p></details>
        </div>
        <p>더 궁금한 점은 관리자에게 물어보세요. 즐거운 개발 되세요! 🙌</p>
      </Step>
    </article>
  );
}

/** /guide/quick — 빠른 시작: 꼭 필요한 단계만 */
const QUICK: { t: string; tone: string; body: ReactNode }[] = [
  { t: '가입', tone: 'cyan', body: <><Link to="/hub/login">로그인 화면</Link> → <b>처음이면 가입하기</b>. <b>@bmrschool.org 학교 메일</b>로 가입하고 인증(또는 구글 로그인)을 마치면 개발자로 자동 승급됩니다. 다른 메일은 관리자에게 요청하세요.</> },
  { t: '개발자 승급 (학교 메일은 자동)', tone: 'yellow', body: <>학교 메일이면 인증 직후 <b>자동으로 개발자</b>가 됩니다. 다른 메일은 관리자에게 가입한 메일과 함께 "개발자로 올려 주세요"라고 요청하세요. 승급되면 <b>앱 신청</b> 메뉴가 열려요.</> },
  { t: '앱 신청', tone: 'green', body: <>허브 → <b>앱 신청</b> → <b>새 앱 신청하기</b>. 앱 이름, <b>주소 이름</b>(영문 소문자·숫자·하이픈, <b>나중에 못 바꿈</b>), GitHub 아이디, 목적, 다루는 데이터, 학생 개인정보 여부를 적습니다.</> },
  { t: '승인 후: 초대 수락 · 개발 정보 · DB 비밀번호', tone: 'coral', body: <>
    <ul>
      <li>GitHub 메일(또는 github.com 알림)의 <b>저장소 초대를 수락</b>해야 push 할 수 있어요.</li>
      <li>허브 <b>대시보드 → 내 서비스</b> → 내 앱을 누르면 <b>🛠️ 개발 정보</b>(주소·키·스키마·예제 코드)가 보입니다.</li>
      <li>같은 창의 <b>DB 접속 정보</b>에서 <b>처음 비밀번호 받기</b> — <b>딱 한 번</b> 보이니 바로 <code>.env.local</code> 에 저장하세요. (표를 직접 만들 때 필요, 잊으면 새로 발급)</li>
    </ul></> },
  { t: 'clone → 고치기 → push = 배포', tone: 'purple', body: <>
    <C>{`git clone https://github.com/bmr-apps/<주소 이름>.git
cd <주소 이름>
npm install
cp .env.example .env.local     # DATABASE_URL 의 비밀번호 칸만 채우기
npm run dev                    # 내 컴퓨터에서 확인
git add -A && git commit -m "첫 화면" && git push   # 1~2분 뒤 apps.bmrschool.net/<주소 이름>/ 에 반영`}</C>
    <p className="muted">처음에는 '준비 중' 안내가 보이는 <code>index.html</code> 을 내 화면으로 바꾸면 됩니다.</p></> },
];

export function QuickStartPage({ ctx }: { ctx: Ctx }) {
  const staff = ctx.me?.role === 'staff' || ctx.me?.role === 'admin';
  return (
    <article className="guide quick">
      <header className="g-hero q-hero">
        <div className="g-hero-copy">
          <Link to="/guide" className="eyebrow">시작 가이드 · 빠른 시작</Link>
          <h1>⚡ 빠른 시작</h1>
          <p>가입부터 첫 배포까지 꼭 필요한 것만. 자세한 설명은 <Link to="/guide">전체 시작 가이드</Link>에 있어요.</p>
          <div className="hero-cta">
            {!ctx.session ? <Link to="/hub/login" className="btn alt">가입하기</Link>
              : staff ? <Link to="/hub/requests" className="btn alt">앱 신청하러 가기</Link>
              : <Link to="/hub/apps" className="btn alt">운영 중인 앱 둘러보기</Link>}
            <Link to="/guide" className="btn">전체 가이드</Link>
          </div>
        </div>
      </header>
      <ol className="q-steps">
        {QUICK.map((q, i) => (
          <li key={q.t} className="g-step">
            <div className={`g-num g-${q.tone}`} aria-hidden="true">{i + 1}</div>
            <div className="g-body"><h2>{q.t}</h2>{typeof q.body === 'string' ? <p>{q.body}</p> : <div className="q-body">{q.body}</div>}</div>
          </li>))}
      </ol>
      <section className="g-step q-code">
        <div className="g-num g-yellow" aria-hidden="true">{'{ }'}</div>
        <div className="g-body">
          <h2>JSON 문서 하나 저장해 보기</h2>
          <p>앱마다 <code>documents</code> 표가 준비되어 있어 표를 만들지 않고 바로 저장할 수 있어요. 쓰기는 BMR APPS 계정으로 <b>로그인한 사람</b>만, 읽기는 누구나 (기본 정책).</p>
          <C>{`import { supabase } from './supabase.js';   // 시작 코드에 들어 있음

await supabase.from('documents')
  .insert({ collection: 'notice', data: { title: '첫 공지', body: '안녕하세요' } });

const { data } = await supabase.from('documents')
  .select('id, data, created_at').eq('collection', 'notice');`}</C>
          <p className="muted">로그인이 필요하면 <b>구글 로그인</b>이 이미 켜져 있어요: <code>{"supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: 내 앱 주소 } })"}</code> · <Link to="/guide#google-login">자세히</Link></p>
        </div>
      </section>
      <div className="q-foot">
        <p><b>지킬 것 두 가지</b> · 비밀번호·키는 저장소·채팅·캡처에 올리지 않기 (저장소는 공개) · 학생 개인정보는 관리자와 상의한 방법으로만.</p>
        <Link to="/guide" className="btn">전체 시작 가이드 읽기 →</Link>
      </div>
    </article>
  );
}
