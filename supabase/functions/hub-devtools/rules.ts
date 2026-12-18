// 개발자 셀프서비스 규칙 (순수 함수 — hub-devtools 가 쓰고, scripts/test-selfservice-rules.mjs 가 시험한다).
// hub-fn-deploy/index.ts 의 EXTRA_FN_* 값과 같아야 한다 (시험이 같은지 확인).

export const SLUG_RE = /^[a-z][a-z0-9-]{1,38}$/;
/** 앱마다 <slug>-fn 말고 더 만들 수 있는 서버 함수 수 */
export const EXTRA_FN_MAX = 3;
/** 추가 함수 이름 끝부분: 영문 소문자·숫자, 하이픈으로 이음, 1~20자 */
export const EXTRA_FN_SUFFIX_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const EXTRA_FN_SUFFIX_MAX = 20;
/** 앱마다 넣을 수 있는 함수 비밀값 수 (<SCHEMA>_DB_URL 제외) */
export const SECRET_MAX_PER_APP = 20;
export const SECRET_VALUE_MAX = 8000;
/** 접두어와 상관없이 쓸 수 없는 이름 앞부분 (Supabase·허브 예약) */
export const RESERVED_SECRET_PREFIXES = ['SUPABASE_', 'BMR_', 'HUB_', 'DENO_', 'SB_'];

export const schemaOf = (slug: string) => slug.replaceAll('-', '_');
export const prefixOf = (slug: string) => schemaOf(slug).toUpperCase() + '_';
/** 허브가 직접 관리하는 그 앱 비밀값 (개발자는 바꾸거나 지울 수 없음) */
export const managedSecrets = (slug: string) => [`${prefixOf(slug)}DB_URL`];

// ---------- 앱 메일 (hub-mail) ----------
/** 이 앱의 메일 토큰을 담는 함수 비밀값 이름 (예: LIBRARY_MAIL_TOKEN) */
export const mailSecretOf = (slug: string) => `${prefixOf(slug)}MAIL_TOKEN`;
/** 모든 앱이 같은 학교 계정으로 보냄 (표시 이름만 앱마다 다름) */
export const MAIL_FROM_ADDRESS = 'bmrapps@bmrschool.org';
export const mailAddressOf = (_slug: string) => MAIL_FROM_ADDRESS;
/** hub-mail 의 한도와 같은 값 — 화면에 보여 줄 때 쓴다 (실제 판정은 hub-mail 이 한다) */
export const MAIL_LIMITS = { perAppHour: 100, perAppDay: 500, globalDay: 1500, globalRecipientsDay: 8000, maxTo: 50 } as const;
/**
 * 메일 상태: 활성 = 해시와 비밀값이 둘 다 있음 · 미발급 = 둘 다 없음 · 불일치 = 한쪽만 있어 토큰이 맞지 않음(재발급 필요)
 */
export function mailState(hasTokenHash: boolean, hasSecret: boolean): 'active' | 'none' | 'mismatch' {
  if (hasTokenHash && hasSecret) return 'active';
  if (!hasTokenHash && !hasSecret) return 'none';
  return 'mismatch';
}

// ---------- 앱 AI (hub-ai) ----------
// hub-ai/models.ts 와 같은 값·같은 결과여야 한다 (scripts/test-selfservice-rules.mjs 가 둘을 같은 입력으로 비교한다).
export type AiProvider = 'gemini' | 'openai' | 'anthropic' | 'xai';
export const AI_PROVIDERS: readonly AiProvider[] = ['gemini', 'openai', 'anthropic', 'xai'] as const;
export const AI_PROVIDER_LABEL: Record<AiProvider, string> = { gemini: 'Gemini', openai: 'OpenAI', anthropic: 'Claude', xai: 'Grok' };
/** 이 앱의 AI 토큰을 담는 함수 비밀값 이름 (예: LIBRARY_AI_TOKEN) */
export const aiSecretOf = (slug: string) => `${prefixOf(slug)}AI_TOKEN`;
/** 학교 전체 AI 기본값 — 마이그레이션 20261115100000_hub_ai 의 ai_config 기본값과 같다 */
export const AI_DEFAULTS = {
  defaultModel: 'gemini:gemini-2.5-flash',
  defaultAppHourly: 60,
  defaultAppDaily: 500,
  defaultAppDailyTokens: 500_000,
  globalDailyRequests: 3_000,
  globalDailyTokens: 5_000_000,
  allowedModelsMax: 50,
} as const;
export const AI_STARTER_MODELS: readonly string[] = [
  'gemini:gemini-2.5-flash', 'gemini:gemini-2.5-pro', 'gemini:gemini-2.5-flash-lite',
  'gemini:gemini-2.5-flash-preview-tts', 'gemini:gemini-2.5-flash-image',
  'gemini:gemini-3.1-flash-tts-preview', 'gemini:gemini-3.1-flash-image',
  'openai:gpt-4o-mini', 'openai:gpt-4o', 'openai:gpt-4o-mini-tts',
  'anthropic:claude-3-5-haiku-latest', 'anthropic:claude-sonnet-4-5',
  'xai:grok-3-mini', 'xai:grok-3',
] as const;
/** 업체가 받는 모델 이름 모양 (예: gemini-2.5-flash) */
export const AI_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const AI_MODEL_SPEC_MAX = 120;
export type AiModelSpec = { provider: AiProvider; model: string; spec: string };
/** 모델 이름으로 업체를 짐작한다 */
export function aiInferProvider(model: string): AiProvider | null {
  const m = String(model ?? '').trim().toLowerCase();
  if (!m) return null;
  if (m.startsWith('gemini-')) return 'gemini';
  if (/^(gpt-|chatgpt-|o1|o3|o4)/.test(m)) return 'openai';
  if (m.startsWith('claude-')) return 'anthropic';
  if (m.startsWith('grok-')) return 'xai';
  return null;
}
/** 'provider:model' 또는 'model' 하나를 { provider, model, spec } 로 푼다. 못 풀면 null */
export function parseAiModelSpec(raw: unknown): AiModelSpec | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > AI_MODEL_SPEC_MAX) return null;
  const i = s.indexOf(':');
  if (i > 0) {
    const p = s.slice(0, i).trim().toLowerCase();
    const model = s.slice(i + 1).trim();
    if (!(AI_PROVIDERS as readonly string[]).includes(p)) return null;
    if (!AI_MODEL_RE.test(model)) return null;
    return { provider: p as AiProvider, model, spec: `${p}:${model}` };
  }
  if (!AI_MODEL_RE.test(s)) return null;
  const p = aiInferProvider(s);
  return p ? { provider: p, model: s, spec: `${p}:${s}` } : null;
}
/** 허용 목록(배열 또는 줄바꿈·쉼표로 이은 글)을 정리하고, 형식이 틀린 입력을 bad 에 담는다 */
export function normalizeAiModelList(input: unknown): { list: string[]; bad: string[] } {
  const parts: string[] = [];
  if (typeof input === 'string') parts.push(...input.split(/[\n,]+/));
  else if (Array.isArray(input)) for (const x of input) if (typeof x === 'string') parts.push(...x.split(/[\n,]+/));
  const list: string[] = [];
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    const m = parseAiModelSpec(t);
    if (!m) { if (bad.length < 5 && !bad.includes(t.slice(0, 60))) bad.push(t.slice(0, 60)); continue; }
    const k = m.spec.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    list.push(m.spec);
  }
  return { list, bad };
}
/** 이 앱이 쓸 수 있는 모델: 앱 목록이 있으면 그것, 없으면 학교 전체 목록 */
export function effectiveAiModels(appAllowed: string[] | null | undefined, globalAllowed: unknown): string[] {
  const own = Array.isArray(appAllowed) && appAllowed.length ? appAllowed : null;
  return normalizeAiModelList(own ?? globalAllowed).list;
}
/** 앱 한도: 앱이 정한 값이 있으면 그것, 없으면 학교 전체 기본값 */
export const aiLimitOf = (own: unknown, fallback: number): number => (typeof own === 'number' && Number.isFinite(own) && own >= 0 ? Math.trunc(own) : fallback);
/** AI 토큰 상태: 활성(둘 다) · 미발급(둘 다 없음) · 불일치(한쪽만 — 재발급 필요) */
export function aiState(hasTokenHash: boolean, hasSecret: boolean): 'active' | 'none' | 'mismatch' {
  if (hasTokenHash && hasSecret) return 'active';
  if (!hasTokenHash && !hasSecret) return 'none';
  return 'mismatch';
}

/** 다른 앱의 이름 공간과 겹치는지: 예) 앱 class 가 CLASS_DESIGNER_X(앱 class-designer 몫)를 넣으려 함 */
function otherOwns(name: string, own: string, others: string[], of: (s: string) => string) {
  return others.some((o) => o !== own && of(o).length > of(own).length && name.startsWith(of(o)));
}

/** 함수 비밀값 이름 검사. 문제가 있으면 한국어 이유, 괜찮으면 null */
export function secretNameProblem(slug: string, name: string, allSlugs: string[] = []): string | null {
  const p = prefixOf(slug);
  if (typeof name !== 'string' || !name) return '이름을 적어 주세요.';
  if (!/^[A-Z][A-Z0-9_]{0,99}$/.test(name)) return '이름은 영문 대문자·숫자·밑줄(_)만, 100자까지 씁니다.';
  if (RESERVED_SECRET_PREFIXES.some((r) => name.startsWith(r))) return `${RESERVED_SECRET_PREFIXES.join(', ')} 로 시작하는 이름은 쓸 수 없습니다.`;
  if (!name.startsWith(p) || name.length === p.length) return `이 앱의 비밀값 이름은 ${p} 로 시작해야 합니다 (예: ${p}API_KEY).`;
  if (name.slice(p.length).startsWith('_') || name.endsWith('_')) return '이름 끝부분은 밑줄로 시작하거나 끝나지 않게 해 주세요.';
  if (managedSecrets(slug).includes(name)) return `${name} 은 허브가 관리하는 값이라 바꿀 수 없습니다.`;
  if (otherOwns(name, slug, allSlugs, prefixOf)) return '다른 앱의 비밀값 이름과 겹칩니다.';
  return null;
}

export function secretValueProblem(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return '값을 적어 주세요.';
  if (value.length > SECRET_VALUE_MAX) return `값이 너무 깁니다 (${SECRET_VALUE_MAX}자까지).`;
  if (/[\u0000]/.test(value)) return '값에 쓸 수 없는 문자가 있습니다.';
  return null;
}

/** 이 앱 몫의 함수인지 (<slug>-fn 또는 <slug>-<끝부분>, 다른 앱 이름 공간 제외) */
export function fnKind(slug: string, fn: string, allSlugs: string[] = []): 'main' | 'extra' | null {
  if (fn === `${slug}-fn`) return 'main';
  if (!fn.startsWith(`${slug}-`)) return null;
  const suffix = fn.slice(slug.length + 1);
  if (!suffix || suffix.length > EXTRA_FN_SUFFIX_MAX || !EXTRA_FN_SUFFIX_RE.test(suffix)) return null;
  // 더 긴 다른 앱 slug 와 같거나 그 앱 이름 공간(<다른slug>-…)이면 그 앱 몫 (예: 앱 class 의 class-designer-x 는 앱 class-designer 몫)
  for (const o of allSlugs) if (o !== slug && o.length > slug.length && (fn === o || fn.startsWith(`${o}-`))) return null;
  return 'extra';
}

export function extraFnProblem(slug: string, fn: string, allSlugs: string[] = []): string | null {
  if (fn === `${slug}-fn`) return null;
  if (!fn.startsWith(`${slug}-`)) return `함수 이름은 ${slug}- 로 시작해야 합니다.`;
  const suffix = fn.slice(slug.length + 1);
  if (!suffix || suffix.length > EXTRA_FN_SUFFIX_MAX || !EXTRA_FN_SUFFIX_RE.test(suffix)) return `함수 이름 끝부분은 영문 소문자·숫자(하이픈으로 이음) ${EXTRA_FN_SUFFIX_MAX}자까지입니다: ${slug}-이름`;
  if (fnKind(slug, fn, allSlugs) === null) return '다른 앱의 이름과 겹치는 함수 이름입니다.';
  return null;
}

// ---------- 로그 ----------
export const LOG_HOURS = [1, 6, 24] as const;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ROLE_RE = /^[a-z][a-z0-9_]{1,60}$/;

/** 로그 조회 SQL (ClickHouse). 넣는 값은 모두 형식 검사를 통과한 것만 — 문자열 이어 붙이기 전에 검사 */
export function logSql(kind: 'fn' | 'db', ids: string[], opts: { errorsOnly?: boolean; limit?: number } = {}): string {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 200), 1), 300);
  if (kind === 'fn') {
    if (!ids.length || !ids.every((x) => UUID_RE.test(x))) throw new Error('함수 id 형식');
    const inList = ids.map((x) => `'${x}'`).join(', ');
    const err = opts.errorsOnly ? ` and (lower(log_attributes['level']) in ('error', 'warning') or toInt32OrZero(log_attributes['response.status_code']) >= 500)` : '';
    return `select timestamp, source, log_attributes['function_id'] as function_id, log_attributes['level'] as level, log_attributes['request.method'] as method, log_attributes['request.pathname'] as path, log_attributes['response.status_code'] as status, log_attributes['execution_time_ms'] as ms, substring(event_message, 1, 2000) as message from logs where source in ('function_logs', 'function_edge_logs') and log_attributes['function_id'] in (${inList})${err} order by timestamp desc limit ${limit}`;
  }
  if (!ids.length || !ids.every((x) => ROLE_RE.test(x))) throw new Error('DB 역할 형식');
  const inList = ids.map((x) => `'${x}'`).join(', ');
  const err = opts.errorsOnly ? ` and log_attributes['parsed.error_severity'] in ('ERROR', 'FATAL', 'PANIC', 'WARNING')` : '';
  return `select timestamp, source, log_attributes['parsed.user_name'] as role, log_attributes['parsed.error_severity'] as level, log_attributes['parsed.sql_state_code'] as code, substring(event_message, 1, 2000) as message from logs where source = 'postgres_logs' and log_attributes['parsed.user_name'] in (${inList})${err} order by timestamp desc limit ${limit}`;
}

/** 로그 글에서 비밀값처럼 보이는 것을 가린다 */
export function maskSecrets(s: string): string {
  return String(s ?? '')
    .replace(/(postgres(?:ql)?:\/\/[^:\s/@]+:)[^@\s]+@/gi, '$1••••@')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '••••(JWT)')
    .replace(/\b(?:sb_secret_|sb_publishable_|sbp_|ghp_|gho_|ghs_|github_pat_|sk-|sk_|rk_|AIza)[A-Za-z0-9_-]{10,}/g, '••••(키)')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, '$1••••')
    .replace(/[A-Za-z0-9+_=-]{40,}/g, '••••');
}

// ---------- 앱 정보·카드 꾸미기·담당자 (개발자 셀프서비스 확장) ----------
// DB 의 apps / app_owners 검사 규칙과 같은 값이어야 한다 (마이그레이션 20261114120000_app_card_style · 20261111100100_schema).
export const APP_NAME_MAX = 40;
export const APP_DESC_MAX = 1000;
export const CARD_ICON_MAX = 32;
export const CARD_LOGO_URL_MAX = 300;
export const CARD_COLORS = ['violet', 'blue', 'teal', 'pink', 'amber', 'green', 'navy'] as const;
export const OWNER_MAX = 10;
export const OWNER_ROLE_MAX = 30;
export const OWNER_NAME_MAX = 100;
export const OWNER_EMAIL_RE = /^[^@\s'"<>]{1,64}@[^@\s'"<>]{1,190}$/;
export const OWNER_GH_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/** 앱 이름: 1~40자, 따옴표·꺾쇠·중괄호·$·줄바꿈 불가 (hub-provision NAME_RE 와 같은 금지 문자) */
export function appNameProblem(name: unknown): string | null {
  const s = typeof name === 'string' ? name.trim() : '';
  if (!s) return '앱 이름을 적어 주세요.';
  if (s.length > APP_NAME_MAX) return `앱 이름은 ${APP_NAME_MAX}자까지 쓸 수 있습니다.`;
  if (/['"\\<>&`{}\r\n$]/.test(s)) return '앱 이름에 따옴표·꺾쇠·중괄호·$ 같은 기호는 쓸 수 없습니다.';
  return null;
}

/** 앱 설명: 1000자까지 (앱 카드와 앱 정보에 보임) */
export function appDescriptionProblem(desc: unknown): string | null {
  if (typeof desc !== 'string') return '앱 설명은 글로 적어 주세요.';
  if (desc.length > APP_DESC_MAX) return `앱 설명은 ${APP_DESC_MAX}자까지 쓸 수 있습니다.`;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(desc)) return '앱 설명에 쓸 수 없는 문자가 있습니다.';
  return null;
}

/** 카드 아이콘(이모지): 비우면 자동. 글자·숫자·기호는 안 됨 (DB check 와 같은 규칙) */
export function cardIconProblem(icon: unknown): string | null {
  if (icon === null || icon === undefined) return null;
  if (typeof icon !== 'string') return '카드 아이콘 형식이 올바르지 않습니다.';
  const s = icon.trim();
  if (!s) return null;
  if (s.length > CARD_ICON_MAX) return `카드 아이콘은 ${CARD_ICON_MAX}자까지입니다.`;
  if (/[\u0000-\u001f\u007f]|[<>&'"\/\\`@]|[A-Za-z0-9]/.test(s)) return '카드 아이콘은 이모지 하나만 넣을 수 있습니다. (글자·기호 불가)';
  return null;
}

/** 카드 색: 비우면 자동(주소 이름으로), 팔레트 이름 또는 #RRGGBB */
export function cardColorProblem(color: unknown): string | null {
  if (color === null || color === undefined) return null;
  if (typeof color !== 'string') return '카드 색 형식이 올바르지 않습니다.';
  const s = color.trim();
  if (!s) return null;
  if ((CARD_COLORS as readonly string[]).includes(s)) return null;
  if (/^#[0-9A-Fa-f]{6}$/.test(s)) return null;
  return '카드 색은 정해진 색 이름이나 #RRGGBB 형식이어야 합니다.';
}

/** 카드 로고 주소: 이 앱의 hub-assets/logos/<slug>/ 아래 공개 주소만 (DB 트리거와 같은 규칙) */
export function cardLogoUrlProblem(slug: string, url: unknown): string | null {
  if (url === null || url === undefined) return null;
  if (typeof url !== 'string') return '로고 주소 형식이 올바르지 않습니다.';
  const s = url.trim();
  if (!s) return null;
  if (s.length < 20 || s.length > CARD_LOGO_URL_MAX) return '로고 주소 형식이 올바르지 않습니다.';
  if (!SLUG_RE.test(slug)) return '앱 주소 이름이 올바르지 않습니다.';
  const re = new RegExp(`^https://[a-z0-9]+\\.supabase\\.co/storage/v1/object/public/hub-assets/logos/${slug}/[A-Za-z0-9._-]+$`);
  if (!re.test(s)) return `로고 주소는 이 앱의 hub-assets/logos/${slug}/ 아래 공개 주소만 쓸 수 있습니다.`;
  return null;
}

/** 담당자 메일: 허브 가입 이메일 모양 */
export function ownerEmailProblem(email: unknown): string | null {
  const s = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!s) return '담당자로 넣을 사람의 가입 이메일을 적어 주세요.';
  if (s.length > 200 || !OWNER_EMAIL_RE.test(s)) return '이메일 형식을 확인해 주세요.';
  return null;
}

/** 담당자 역할 이름: 1~30자, 줄바꿈·제어문자 불가 */
export function ownerRoleProblem(role: unknown): string | null {
  const s = typeof role === 'string' ? role.trim() : '';
  if (!s) return null; // 비면 기본값 '담당'
  if (s.length > OWNER_ROLE_MAX) return `역할은 ${OWNER_ROLE_MAX}자까지 쓸 수 있습니다.`;
  if (/[\u0000-\u001f\u007f]/.test(s)) return '역할에 쓸 수 없는 문자가 있습니다.';
  return null;
}

/** 담당자 이름: 1~100자, 제어문자 불가 */
export function ownerNameProblem(name: unknown): string | null {
  const s = typeof name === 'string' ? name.trim() : '';
  if (!s) return null;
  if (s.length > OWNER_NAME_MAX) return `이름은 ${OWNER_NAME_MAX}자까지 쓸 수 있습니다.`;
  if (/[\u0000-\u001f\u007f]/.test(s)) return '이름에 쓸 수 없는 문자가 있습니다.';
  return null;
}

/** 담당자 GitHub 아이디: 비워도 됨(저장소 초대는 나중에). 있으면 GitHub 형식만 */
export function ownerGithubProblem(gh: unknown): string | null {
  const s = typeof gh === 'string' ? gh.trim().replace(/^@/, '') : '';
  if (!s) return null;
  if (!OWNER_GH_RE.test(s)) return 'GitHub 아이디 형식을 확인해 주세요.';
  return null;
}

/** 마지막 1명의 담당자는 뺄 수 없다 */
export function ownerRemoveProblem(ownerCount: number): string | null {
  if (!Number.isFinite(ownerCount) || ownerCount <= 1) return '마지막 담당자는 뺄 수 없습니다. 다른 담당자를 먼저 추가하세요.';
  return null;
}
