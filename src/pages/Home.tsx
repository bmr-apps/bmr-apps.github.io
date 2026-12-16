import { useEffect, useMemo, useState } from 'react';
import { Link, type Ctx } from '../App';
import { sb, errMsg, type App } from '../sb';
import { AppGlyph, cardTone, cardToneStyle } from '../ui';
import { CATEGORIES, categoryOf, pickFeatured, type Category, type CategoryId } from '../catalog';

type StoreApp = Pick<App, 'id' | 'slug' | 'name' | 'description' | 'url' | 'card_icon' | 'card_logo_url' | 'card_color'>;
type Carded = StoreApp & { cat: Category };

const ALL = 'all' as const;

/** 첫 화면: 앱스토어처럼 — 추천 앱 스포트라이트 + 분류 칩 + 앱 카드 */
export function Landing({ ctx }: { ctx: Ctx }) {
  const [apps, setApps] = useState<StoreApp[] | null>(null);
  const [err, setErr] = useState('');
  const [cat, setCat] = useState<CategoryId | typeof ALL>(ALL);
  const [q, setQ] = useState('');
  useEffect(() => {
    sb.from('apps').select('id, slug, name, description, url, card_icon, card_logo_url, card_color').eq('status', 'active').order('sort').order('name')
      .then(({ data, error }) => { if (error) setErr(errMsg(error)); setApps((data ?? []) as StoreApp[]); });
  }, [ctx.session]);

  const cards = useMemo<Carded[]>(() => (apps ?? []).map((a) => ({ ...a, cat: categoryOf(a) })), [apps]);
  const featured = useMemo(() => pickFeatured(cards, 3), [cards]);
  const hero = featured[0];
  const side = featured.slice(1);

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
          <p className="muted">선생님들이 직접 만든 앱을 골라 바로 열 수 있어요. 분류로 찾아보거나 이름으로 검색해 보세요.</p>
        </div>
        <div className="store-search">
          <span className="s-ico" aria-hidden="true">🔎</span>
          <input value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value.trim() && cat !== ALL) setCat(ALL); }}
            placeholder="앱 이름·설명 검색" aria-label="앱 검색" type="search" />
          {q && <button type="button" className="ghost small" onClick={() => setQ('')} aria-label="검색어 지우기">✕</button>}
        </div>
      </div>

      {err && <p className="error" role="alert">{err}</p>}

      {/* 추천 앱 스포트라이트 — 검색·분류로 걸러 볼 때는 숨긴다 */}
      {!filtering && hero && (
        <div className="spot">
          <a className={`spot-hero tone-${cardTone(hero.slug, hero.card_color)}`} style={cardToneStyle(hero.card_color)}
            href={hero.url} target="_blank" rel="noopener noreferrer" aria-label={`추천 앱 ${hero.name} 열기`}>
            <span className="spot-flag">추천 앱</span>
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
            <div className="spot-foot">
              <span className="spot-url">{hero.url.replace(/^https?:\/\//, '')}</span>
              <span className="spot-btn">열기 ↗</span>
            </div>
          </a>
          <div className="spot-side">
            {side.map((a) => (
              <a key={a.id} className={`spot-mini tone-${cardTone(a.slug, a.card_color)}`} style={cardToneStyle(a.card_color)}
                href={a.url} target="_blank" rel="noopener noreferrer">
                <AppGlyph app={a} className="sm" />
                <span className="spot-mini-txt">
                  <b>{a.name}</b>
                  <small>{a.cat.icon} {a.cat.label} · {a.description || '설명 준비 중'}</small>
                </span>
                <span className="spot-mini-open" aria-hidden="true">열기 ↗</span>
              </a>))}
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
        {ctx.isStaff && <Link to="/hub/apps" className="btn ghost small store-hub">🛠️ 관리 허브</Link>}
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
                <a key={a.id} className={`app-card tone-${cardTone(a.slug, a.card_color)}`} style={cardToneStyle(a.card_color)}
                  href={a.url} target="_blank" rel="noopener noreferrer">
                  <div className="app-card-head">
                    <AppGlyph app={a} />
                    <span className="app-card-txt">
                      <b className="app-card-name">{a.name}</b>
                      <span className="app-card-sub">{a.cat.icon} {a.cat.label} · 운영 중</span>
                    </span>
                  </div>
                  <span className="app-card-desc">{a.description || '설명이 아직 없습니다.'}</span>
                  <span className="app-card-foot">
                    <span className="app-card-url">{a.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>
                    <span className="app-card-open" aria-hidden="true">열기 ↗</span>
                  </span>
                </a>))}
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

function catLabelOf(id: CategoryId) {
  return CATEGORIES.find((c) => c.id === id)?.label ?? '전체';
}
