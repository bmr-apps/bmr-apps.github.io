import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, type Ctx } from '../App';
import { sb, errMsg, type App } from '../sb';
import { AppGlyph, cardTone, cardToneStyle } from '../ui';
import { CATEGORIES, categoryOf, pickFeatured, type Category, type CategoryId } from '../catalog';
import { useInstalledApps, DRAWER_MAX } from '../installed';

type StoreApp = Pick<App, 'id' | 'slug' | 'name' | 'description' | 'url' | 'card_icon' | 'card_logo_url' | 'card_color'>;
type Carded = StoreApp & { cat: Category };

const ALL = 'all' as const;

/** 첫 화면: 앱스토어처럼 — 내 앱 서랍(설치한 앱) + 추천 앱 스포트라이트 + 분류 칩 + 앱 카드 */
export function Landing({ ctx }: { ctx: Ctx }) {
  const [apps, setApps] = useState<StoreApp[] | null>(null);
  const [err, setErr] = useState('');
  const [cat, setCat] = useState<CategoryId | typeof ALL>(ALL);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(false);
  const drawer = useInstalledApps(ctx.session);
  useEffect(() => {
    sb.from('apps').select('id, slug, name, description, url, card_icon, card_logo_url, card_color').eq('status', 'active').order('sort').order('name')
      .then(({ data, error }) => { if (error) setErr(errMsg(error)); setApps((data ?? []) as StoreApp[]); });
  }, [ctx.session]);

  const cards = useMemo<Carded[]>(() => (apps ?? []).map((a) => ({ ...a, cat: categoryOf(a) })), [apps]);
  const featured = useMemo(() => pickFeatured(cards, 3), [cards]);
  const hero = featured[0];
  const side = featured.slice(1);

  // 서랍: 담아 둔 순서대로, 지금 운영 중인 앱만 그린다
  const bySlug = useMemo(() => new Map(cards.map((a) => [a.slug, a])), [cards]);
  const mine = useMemo(() => drawer.slugs.map((s) => bySlug.get(s)).filter((a): a is Carded => !!a), [drawer.slugs, bySlug]);
  const suggest = useMemo(() => featured.filter((a) => !drawer.has(a.slug)).slice(0, 3), [featured, drawer]);

  // 운영이 끝나 없어진 앱은 서랍에서 조용히 정리한다 (앱 목록을 처음 받았을 때 한 번)
  // 목록을 못 받았거나(오류) 비어 있으면 정리하지 않는다 — 서랍을 통째로 지우면 안 된다
  const pruned = useRef(false);
  useEffect(() => {
    if (apps === null || pruned.current || !apps.length) return;
    pruned.current = true;
    drawer.prune(new Set(apps.map((a) => a.slug)));
  }, [apps, drawer]);

  // 앱 수가 줄면 편집 모드를 닫는다
  useEffect(() => { if (!mine.length && editing) setEditing(false); }, [mine.length, editing]);

  // 분류 칩: 앱이 있는 분류만 보여 준다
  const used = useMemo(() => CATEGORIES
    .map((c) => ({ c, n: cards.filter((a) => a.cat.id === c.id).length }))
    .filter((x) => x.n > 0), [cards]);
  const total = cards.length;

  const s = q.trim().toLowerCase();
  const shown = cards.filter((a) => (cat === ALL || a.cat.id === cat)
    && (!s || `${a.name} ${a.description ?? ''} ${a.cat.label}`.toLowerCase().includes(s)));
  const filtering = cat !== ALL || !!s;
  const catLabel = cat === ALL ? '전체' : catLabelOf(cat);

  return (
    <section className="store">
      <div className="store-top">
        <div className="store-title">
          <span className="eyebrow">BMR APPS</span>
          <h2>별무리 앱스토어</h2>
          <p className="muted">선생님들이 직접 만든 앱을 골라 설치하고 바로 열 수 있어요. 자주 쓰는 앱은 내 서랍에 모아 두세요.</p>
        </div>
        <div className="store-search">
          <span className="s-ico" aria-hidden="true">🔎</span>
          <input value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value.trim() && cat !== ALL) setCat(ALL); }}
            placeholder="앱 이름·설명 검색" aria-label="앱 검색" type="search" />
          {q && <button type="button" className="ghost small" onClick={() => setQ('')} aria-label="검색어 지우기">✕</button>}
        </div>
      </div>

      {err && <p className="error" role="alert">{err}</p>}

      {/* 내 앱 서랍 — 설치한 앱만 모아 두는 런처 */}
      <section className="drawer" aria-labelledby="drawer-title">
        <div className="drawer-head">
          <div className="drawer-title">
            <h2 id="drawer-title">내 앱 서랍 <span className="cnt">{mine.length}</span></h2>
            <p className="muted">
              {editing ? '◀ ▶ 로 순서를 바꾸고, ✕ 로 서랍에서 뺍니다.'
                : mine.length ? '아이콘을 누르면 바로 열립니다.'
                  : '설치한 앱이 여기에 모입니다.'}
              {!ctx.session && !editing && <span className="drawer-note"> 로그인하면 다른 기기에서도 같은 서랍을 써요.</span>}
              {/* 계정 저장 실패는 조용히 넘기지 않는다 — 이 브라우저에만 담겨 있다는 것을 알린다 */}
              {drawer.save === 'error' && (
                <span className="drawer-note error">
                  계정에 저장하지 못했어요 — 이 브라우저에만 담겨 있고 다른 기기에는 아직 안 보입니다.{" "}
                  <button type="button" className="ghost small" onClick={drawer.retry}>다시 시도</button>
                </span>
              )}
            </p>
          </div>
          {mine.length > 0 && (
            <button type="button" className={`ghost small drawer-edit${editing ? ' on' : ''}`} aria-pressed={editing}
              onClick={() => setEditing((x) => !x)}>{editing ? '편집 끝내기' : '✏️ 편집'}</button>
          )}
        </div>

        {apps === null ? <p className="muted pad">불러오는 중…</p>
          : mine.length === 0 ? (
            <div className="drawer-empty">
              <span className="drawer-empty-ico" aria-hidden="true">📥</span>
              <div className="drawer-empty-txt">
                <b>아직 설치한 앱이 없어요</b>
                <p className="muted">아래 앱스토어에서 자주 쓰는 앱을 설치해 보세요. 설치한 앱은 이 서랍에서 한 번에 열 수 있어요.</p>
                {suggest.length > 0 && (
                  <div className="drawer-suggest">
                    {suggest.map((a) => (
                      <button key={a.id} type="button" className="suggest-btn" onClick={() => drawer.add([a.slug])}>
                        <AppGlyph app={a} className="xs" />
                        <span>{a.name}</span>
                        <b aria-hidden="true">＋ 담기</b>
                      </button>))}
                  </div>)}
              </div>
            </div>)
          : editing ? (
            <ul className="drawer-grid editing">
              {mine.map((a, i) => (
                <li key={a.id} className="drawer-cell">
                  <span className={`drawer-app tone-${cardTone(a.slug, a.card_color)}`} style={cardToneStyle(a.card_color)}>
                    <AppGlyph app={a} className="drawer-ico" />
                    <span className="drawer-name">{a.name}</span>
                    <span className="drawer-acts">
                      <button type="button" onClick={() => drawer.move(a.slug, -1)} disabled={i === 0} aria-label={`${a.name} 앞으로 옮기기`} title="앞으로">◀</button>
                      <button type="button" onClick={() => drawer.move(a.slug, 1)} disabled={i === mine.length - 1} aria-label={`${a.name} 뒤로 옮기기`} title="뒤로">▶</button>
                      <button type="button" className="rm" onClick={() => drawer.remove(a.slug)} aria-label={`${a.name} 서랍에서 빼기`} title="서랍에서 빼기">✕</button>
                    </span>
                  </span>
                </li>))}
            </ul>)
          : (
            <ul className="drawer-grid">
              {mine.map((a) => (
                <li key={a.id} className="drawer-cell">
                  <a className={`drawer-app tone-${cardTone(a.slug, a.card_color)}`} style={cardToneStyle(a.card_color)}
                    href={a.url} target="_blank" rel="noopener noreferrer" title={`${a.name} 열기`}
                    aria-label={`${a.name} 열기`}>
                    <AppGlyph app={a} className="drawer-ico" />
                    <span className="drawer-name">{a.name}</span>
                  </a>
                </li>))}
              {mine.length < DRAWER_MAX && (
                <li className="drawer-cell">
                  <a className="drawer-app drawer-addmore" href="#store">
                    <span className="drawer-ico drawer-ico-add" aria-hidden="true">＋</span>
                    <span className="drawer-name">앱 더 담기</span>
                  </a>
                </li>)}
            </ul>)}
      </section>

      {/* 앱스토어 */}
      <div className="store-sub" id="store">
        <span className="store-sub-ico" aria-hidden="true">🛍️</span>
        <div className="store-sub-txt">
          <b>앱스토어 <span className="cnt">{total}</span></b>
          <span>‘설치’해 두면 위 내 앱 서랍에 담겨 언제든 바로 열 수 있어요.</span>
        </div>
        {ctx.isStaff && <Link to="/hub/apps" className="btn ghost small store-hub">🛠️ 관리 허브</Link>}
      </div>

      {/* 추천 앱 스포트라이트 — 검색·분류로 걸러 볼 때는 숨긴다 */}
      {!filtering && hero && (
        <div className="spot">
          <div className={`spot-hero tone-${cardTone(hero.slug, hero.card_color)}`} style={cardToneStyle(hero.card_color)}>
            <span className="spot-flag">추천 앱</span>
            <a className="spot-main" href={hero.url} target="_blank" rel="noopener noreferrer" aria-label={`추천 앱 ${hero.name} 열기`}>
              <div className="spot-body">
                <AppGlyph app={hero} className="xl" />
                <div className="spot-txt">
                  <h3>{hero.name}</h3>
                  <p>{hero.description || '설명이 아직 없습니다.'}</p>
                  <span className="spot-meta">
                    <span className="app-card-cat">{hero.cat.icon} {hero.cat.label}</span>
                    <span className="sdot s-active" />운영 중
                  </span>
                </div>
              </div>
            </a>
            <div className="spot-foot">
              <span className="spot-url">{hero.url.replace(/^https?:\/\//, '')}</span>
              <InstallBtn installed={drawer.has(hero.slug)} onClick={() => drawer.toggle(hero.slug)} name={hero.name} large />
              <a className="spot-btn" href={hero.url} target="_blank" rel="noopener noreferrer">열기 ↗</a>
            </div>
          </div>
          <div className="spot-side">
            {side.map((a) => (
              <div key={a.id} className={`spot-mini tone-${cardTone(a.slug, a.card_color)}`} style={cardToneStyle(a.card_color)}>
                <a className="spot-mini-main" href={a.url} target="_blank" rel="noopener noreferrer" aria-label={`${a.name} 열기`}>
                  <AppGlyph app={a} className="sm" />
                  <span className="spot-mini-txt">
                    <b>{a.name}</b>
                    <small>{a.cat.icon} {a.cat.label} · {a.description || '설명 준비 중'}</small>
                  </span>
                  <span className="spot-mini-open" aria-hidden="true">열기 ↗</span>
                </a>
                <button type="button" className={`mini-install${drawer.has(a.slug) ? ' on' : ''}`}
                  aria-pressed={drawer.has(a.slug)} aria-label={`${a.name} ${drawer.has(a.slug) ? '서랍에서 빼기' : '서랍에 설치'}`}
                  title={drawer.has(a.slug) ? '설치됨 — 누르면 서랍에서 뺍니다' : '내 앱 서랍에 설치'}
                  onClick={() => drawer.toggle(a.slug)}>
                  <span aria-hidden="true">{drawer.has(a.slug) ? '✓' : '＋'}</span>
                </button>
              </div>))}
            <Link to={ctx.session ? '/hub/apps' : '/guide'} className="spot-mini spot-more">
              <span className="spot-mini-ico" aria-hidden="true">✨</span>
              <span className="spot-mini-txt">
                <b>새 앱이 필요하세요?</b>
                <small>{ctx.session ? '관리 허브에서 새 앱을 신청하고 만들어 보세요' : '시작 가이드를 따라 하면 하루면 만들 수 있어요'}</small>
              </span>
              <span className="spot-mini-open" aria-hidden="true">가기 →</span>
            </Link>
          </div>
        </div>)}

      <div className="store-bar">
        <div className="chips" role="tablist" aria-label="앱 분류">
          <button type="button" role="tab" aria-selected={cat === ALL} className={`chip${cat === ALL ? ' on' : ''}`} onClick={() => setCat(ALL)}>
            전체<span className="n">{total}</span>
          </button>
          {used.map(({ c, n }) => (
            <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} className={`chip${cat === c.id ? ' on' : ''}`}
              onClick={() => setCat(c.id)} title={c.desc}>
              <span aria-hidden="true">{c.icon}</span>{c.label}<span className="n">{n}</span>
            </button>))}
        </div>
        {mine.length > 0 && <span className="store-tally muted">{mine.length}개 설치됨</span>}
      </div>

      <div className="section-head store-head" id="apps">
        <h2>{filtering ? `${catLabel} 앱` : '모든 앱'} <span className="cnt">{shown.length}</span></h2>
        {filtering && <button type="button" className="ghost small" onClick={() => { setCat(ALL); setQ(''); }}>필터 지우기</button>}
      </div>

      {apps === null ? <p className="muted">불러오는 중…</p>
        : shown.length === 0 ? (
          <div className="card empty">
            {s ? <>‘{q.trim()}’에 맞는 앱이 없습니다.</> : <>아직 운영 중인 앱이 없습니다.</>}
            {filtering && <div className="row wrap" style={{ justifyContent: 'center', marginTop: 12 }}>
              <button type="button" className="ghost" onClick={() => { setCat(ALL); setQ(''); }}>전체 앱 보기</button>
            </div>}
          </div>)
          : (
            <div className="store-grid">
              {shown.map((a) => (
                <div key={a.id} className={`app-card tone-${cardTone(a.slug, a.card_color)}`} style={cardToneStyle(a.card_color)}>
                  <a className="app-card-main" href={a.url} target="_blank" rel="noopener noreferrer">
                    <span className="app-card-head">
                      <AppGlyph app={a} />
                      <span className="app-card-txt">
                        <b className="app-card-name">{a.name}</b>
                        <span className="app-card-sub">{a.cat.icon} {a.cat.label} · 운영 중</span>
                      </span>
                    </span>
                    <span className="app-card-desc">{a.description || '설명이 아직 없습니다.'}</span>
                  </a>
                  <div className="app-card-foot">
                    <span className="app-card-url">{a.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>
                    <InstallBtn installed={drawer.has(a.slug)} onClick={() => drawer.toggle(a.slug)} name={a.name} />
                    <a className="app-card-open" href={a.url} target="_blank" rel="noopener noreferrer">열기 ↗</a>
                  </div>
                </div>))}
            </div>)}

      <div className="store-cta">
        <div className="store-cta-txt">
          <b>쓰고 싶은 앱이 없나요?</b>
          <span>별무리 선생님이라면 직접 만들 수 있어요. 가이드를 따라 하면 하루면 첫 앱이 나옵니다.</span>
        </div>
        <div className="row wrap">
          <Link to="/guide" className="btn">시작 가이드</Link>
          <Link to="/guide/ai" className="btn ghost">AI로 개발</Link>
          {ctx.session ? <Link to="/hub/apps" className="btn ghost">관리 허브</Link> : <Link to="/hub/login" className="btn ghost">로그인 · 가입</Link>}
        </div>
      </div>
    </section>
  );
}

/** 설치 / ✓ 설치됨 토글 — 서랍에 담고 빼는 버튼 */
function InstallBtn({ installed, onClick, name, large }: { installed: boolean; onClick: () => void; name: string; large?: boolean }) {
  return (
    <button type="button" className={`install-btn${installed ? ' on' : ''}${large ? ' lg' : ''}`}
      aria-pressed={installed} aria-label={`${name} ${installed ? '서랍에서 빼기' : '내 앱 서랍에 설치'}`}
      title={installed ? '설치됨 — 누르면 서랍에서 뺍니다' : '내 앱 서랍에 설치'}
      onClick={onClick}>
      <span aria-hidden="true">{installed ? '✓' : '＋'}</span> {installed ? '설치됨' : '설치'}
    </button>
  );
}

function catLabelOf(id: CategoryId) {
  return CATEGORIES.find((c) => c.id === id)?.label ?? '전체';
}
