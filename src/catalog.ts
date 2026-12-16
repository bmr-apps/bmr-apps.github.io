// 앱스토어 분류표 — 메인 화면의 카테고리 칩과 카드 태그가 이 표를 쓴다.
//
// 새 앱은 아래 MAP 에 slug 를 넣으면 그 분류로 들어가고,
// 넣지 않으면 이름·설명에 나오는 낱말(RULES)로 짐작한다. 그래도 모르면 '그 밖의 앱'.
// 분류를 바꾸고 싶은 앱은 MAP 의 slug 한 줄만 고치면 된다 (DB 는 건드리지 않는다).

export type CategoryId = 'learning' | 'school' | 'event' | 'tools' | 'faith' | 'eco' | 'etc';

export type Category = { id: CategoryId; label: string; icon: string; desc: string };

/** 화면에 보이는 순서. 그 밖의 앱(etc)은 항상 맨 뒤 */
export const CATEGORIES: Category[] = [
  { id: 'school', label: '학교 생활', icon: '🏫', desc: '신청·출석·학사·생활 지원' },
  { id: 'learning', label: '수업·학습', icon: '🎓', desc: '수업 설계, 교재, 학습 도구' },
  { id: 'event', label: '행사·공동체', icon: '🎪', desc: '축제, 모집, 모임' },
  { id: 'tools', label: '만들기·도구', icon: '🛠️', desc: '기록·제작·협업 도구' },
  { id: 'faith', label: '신앙·묵상', icon: '📖', desc: '성경, 찬양, 예배' },
  { id: 'eco', label: '환경·실천', icon: '🌱', desc: '기후, 탄소, 실천 기록' },
  { id: 'etc', label: '그 밖의 앱', icon: '🧩', desc: '아직 분류를 정하지 않은 앱' },
];

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

export function categoryById(id: CategoryId): Category { return BY_ID.get(id) ?? BY_ID.get('etc')!; }

/** 앱(slug) → 분류. 지금 운영 중인 앱과 앞으로 나올 만한 앱을 미리 넣어 두었다. */
const MAP: Record<string, CategoryId> = {
  // 학교 생활·행정
  hannah: 'school', attendence: 'school', booknare: 'school',
  // 수업·학습
  'class-designer': 'learning', 'lesson-video': 'learning', typing: 'learning', 'book-studio': 'learning',
  // 행사·공동체
  'learning-holliday': 'event', 'night-market': 'event', forum: 'event',
  // 만들기·도구
  'voice-note': 'tools', workspace: 'tools', bmrcad: 'tools', circuits: 'tools', smartfarm: 'tools',
  // 신앙·묵상
  bible: 'faith', conti: 'faith',
  // 환경·실천
  'carbonic-table': 'eco',
};

/** MAP 에 없는 앱: 이름·설명의 낱말로 짐작한다 (위에서부터 먼저 맞는 것) */
const RULES: [CategoryId, RegExp][] = [
  ['faith', /성경|묵상|찬양|콘티|예배|기도/],
  ['eco', /탄소|기후|환경|에너지|재활용|스마트팜|생태/],
  ['school', /출석|학사|강의실|청소|급식|명부|학급|생활지도|신청|크롬북/],
  ['event', /축제|야시장|행사|모집|포럼|워크스페이스|동아리/],
  ['learning', /수업|학습|교재|교육과정|타자|연습|퀴즈|평가|독서/],
  ['tools', /녹음|전사|기록|제작|스튜디오|에디터|도구|노트|메모/],
];

export type CatalogApp = { slug: string; name?: string; description?: string | null };

export function categoryOf(app: CatalogApp): Category {
  const fixed = MAP[app.slug];
  if (fixed) return categoryById(fixed);
  const hay = `${app.name ?? ''} ${app.description ?? ''}`;
  for (const [id, re] of RULES) if (re.test(hay)) return categoryById(id);
  return categoryById('etc');
}

/** 추천 앱: 앞에서부터 이 slug 들을 쓰고, 모자라면 최근에 등록된 앱(id 큰 순)으로 채운다 */
export const FEATURED_SLUGS = ['hannah', 'night-market', 'bible'];

export function pickFeatured<T extends { slug: string; id: number }>(apps: T[], n = 3): T[] {
  const picked: T[] = [];
  for (const slug of FEATURED_SLUGS) {
    const hit = apps.find((a) => a.slug === slug);
    if (hit && !picked.includes(hit)) picked.push(hit);
    if (picked.length >= n) return picked;
  }
  const newest = [...apps].sort((a, b) => b.id - a.id);
  for (const a of newest) {
    if (picked.includes(a)) continue;
    picked.push(a);
    if (picked.length >= n) break;
  }
  return picked;
}
