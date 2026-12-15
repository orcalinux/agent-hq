import {
  LESSON_KINDS,
  TEAM_MEMORY,
  type AgentProfile,
  type AgentRole,
  type Department,
  type Lesson,
  type LessonInput,
  type LessonKind,
  type NewAgentSpec,
  type RoomLocation,
} from '../types';
import { specialtyMeta } from './internshipSystem';
import { extractJson } from './orchestratorParsing';

export const MAX_AUTO_LESSONS_PER_MESSAGE = 3;
export const MAX_AUTO_SPECIALISTS_PER_MESSAGE = 1;

const MIN_UNCUED_CHARS = 18;
const MIN_CUED_CHARS = 10;
const VALID_SPECIALIST_ROLES = ['architect', 'frontend', 'backend', 'qa'] as const;
type SpecialistBaseRole = (typeof VALID_SPECIALIST_ROLES)[number];

export interface AutoLearningSignal {
  agentId: string;
  kind: LessonKind;
  text: string;
  source: 'auto';
  confidence: number;
  novelty: number;
  reinforce?: boolean;
  matchesExistingId?: string;
  domainKey?: string;
  reasons: string[];
}

export interface ProposedSpecialist {
  key: string;
  name: string;
  specialty: string;
  baseRole: SpecialistBaseRole;
  department: Department;
  room: RoomLocation;
  focus: string;
  systemPrompt: string;
  reason: string;
}

export interface AutoLearningDistillResult {
  lessons: Array<{
    agentId: string;
    kind: LessonKind;
    text: string;
    source: 'auto';
  }>;
  specialist: ProposedSpecialist | null;
  specialistSpecified?: boolean;
}

export interface CreatedSpecialist extends ProposedSpecialist {
  agentId: string;
}

export interface AutoLearnArgs {
  text: string;
  agents: Record<string, AgentProfile> | readonly AgentProfile[];
  existingLessons: readonly Lesson[];
  autoLearningEnabled?: boolean;
  autoCreateSpecialistsEnabled?: boolean;
  createSpecialist?: (spec: ProposedSpecialist) => Promise<string> | string;
  addLessons: (inputs: LessonInput[]) => Promise<{ added: Lesson[]; reinforced: Lesson[] }> | { added: Lesson[]; reinforced: Lesson[] };
  llmDistill?: (prompt: { system: string; user: string }) => Promise<string>;
}

export interface AutoLearnResult {
  lessonsAdded: Lesson[];
  reinforcedCount: number;
  createdSpecialist: CreatedSpecialist | null;
  skippedReason?: string;
}

export const AUTO_LEARNING_DISTILL_PROMPT = `You extract durable project knowledge and missing domain specialists from a user's message. Respond with ONLY a JSON object:
{
  "lessons": [
    {
      "agentId": "<existing agent id, \"team\", or \"new-specialist\">",
      "kind": "convention" | "pitfall" | "decision" | "preference" | "fact",
      "text": "One concise, durable rule or fact (max 240 chars)"
    }
  ],
  "specialist": {
    "key": "short-kebab-slug",
    "name": "CrispSingleWordName",
    "specialty": "Domain Specialty",
    "baseRole": "architect" | "frontend" | "backend" | "qa",
    "focus": "Concise domain instructions for this specialist",
    "systemPrompt": "Precise system prompt for this specialist",
    "reason": "Why existing agents do not cover this domain"
  } | null
}
Rules:
- Extract at most 3 durable lessons (conventions, architecture rules, tooling choices, security requirements, persistent preferences).
- Ignore greetings, status questions, one-off bug edits, line-specific instructions, and slash commands.
- Propose at most 1 specialist ONLY when strong domain evidence appears AND no existing agent already covers that specialty/focus/title.
- Preserve the rule's language/intent clearly. Return {"lessons": [], "specialist": null} when nothing durable applies.`;

// ------------------------------------------------------------------ normalization & tokenization

const STOPWORDS = new Set(
  (
    'a all also an and any are as at be been but by can could do does each every for from get got has have how if in into is it its just like make may more most must need new not of on one only or other please should so some sure than that the their them then there these they thing things this to use used uses using very want was way were what when where which while will with without would you your we our ' +
    'في من على عن الي الى ده دي اللي كل او مع ان لا ما هو هي احنا نحن انت كان تكون يكون هذا هذه ذلك تلك جدا فقط عند بين حتى قبل بعد'
  ).split(' ')
);

const CUE_FILLER_TOKENS = new Set(
  'always never prefer rather instead rule convention architecture policy decision requirement standard guideline remember project team repo codebase app دايما دائما ابدا لازم لابد يجب بلاش ممنوع يفضل الافضل المشروع بيستخدم القاعدة تاكد'.split(' ')
);

const NEGATION_RE =
  /(?:\b(?:never|don't|do not|avoid|forbid(?:den)?|prohibit(?:ed)?|must not|should not|shouldn't)\b|(?<!\p{L})و?(?:ممنوع|بلاش|ابدا|اوعى|تجنب|مينفعش|ما\s*ينفعش|لا\s+(?:تستخدم|نستخدم|يجب|ينبغي))(?!\p{L}))/iu;

function normalizeArabic(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}

function normalizeForMatch(text: string): string {
  return normalizeArabic(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function contentTokens(text: string): string[] {
  const norm = normalizeForMatch(text).replace(/([a-z])([A-Z])/g, '$1 $2');
  const raw = norm.match(/[\p{L}\p{N}]+/gu) ?? [];
  const out = raw
    .filter((w) => w.length > 1 && !STOPWORDS.has(w) && !CUE_FILLER_TOKENS.has(w))
    .map(stem);
  if (NEGATION_RE.test(normalizeForMatch(text))) out.push('__neg__');
  return out;
}

function tokenJaccard(a: string, b: string): number {
  const x = new Set(contentTokens(a));
  const y = new Set(contentTokens(b));
  if (!x.size || !y.size) return normalizeForMatch(a) === normalizeForMatch(b) ? 1 : 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared += 1;
  return shared / (x.size + y.size - shared);
}

function toAgentList(agents: Record<string, AgentProfile> | readonly AgentProfile[]): AgentProfile[] {
  return Array.isArray(agents) ? [...agents] : Object.values(agents);
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
}

// ------------------------------------------------------------------ domain clusters

interface DomainCluster {
  key: string;
  specialty: string;
  baseRole: SpecialistBaseRole;
  names: readonly string[];
  signals: readonly RegExp[];
  coverageTerms: readonly string[];
  focusTemplate: string;
  promptTemplate: string;
}

function termRegex(pattern: string): RegExp {
  if (/[\u0600-\u06FF]/.test(pattern)) {
    return new RegExp(`(?<!\\p{L})${pattern}(?!\\p{L})`, 'iu');
  }
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\ /g, '\\s+');
  return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i');
}

const DOMAIN_CLUSTERS: readonly DomainCluster[] = [
  {
    key: 'devops-cloud',
    specialty: 'DevOps, Kubernetes & Cloud Infrastructure',
    baseRole: 'backend',
    names: ['Atlas', 'Kube', 'Forge', 'Helm'],
    signals: [
      'kubernetes', 'k8s', 'helm', 'docker', 'dockerfile', 'docker-compose', 'terraform', 'ansible',
      'ci/cd', 'ci-cd', 'github actions', 'gitlab ci', 'argocd', 'ingress', 'containerd', 'istio',
      'pulumi', 'eks', 'gke', 'pod', 'كوبرنيتس', 'دوكر', 'تيرافورم',
    ].map(termRegex),
    coverageTerms: ['kubernetes', 'k8s', 'helm', 'docker', 'terraform', 'devops', 'ci/cd', 'ci-cd', 'cloud infrastructure', 'sre'],
    focusTemplate: 'Own Kubernetes manifests, Helm charts, Dockerfiles, Terraform IaC, and CI/CD pipelines with strict resource limits and secret hygiene.',
    promptTemplate: 'You are {{name}}, a DevOps & Cloud Infrastructure specialist. Design reproducible container builds, Helm/Kubernetes manifests, Terraform modules, and CI/CD pipelines with minimal privileges and explicit resource bounds.',
  },
  {
    key: 'rust-systems',
    specialty: 'Rust, C++ & Systems Engineering',
    baseRole: 'backend',
    names: ['Ferris', 'Kernel', 'Vortex', 'Cortex'],
    signals: [
      'rust', 'cargo', 'tokio', 'wasm', 'webassembly', 'c++', 'cpp', 'cmake', 'llvm', 'qemu',
      'embedded', 'firmware', 'stm32', 'rtos', 'mqtt', 'ebpf', 'syscall', 'ffi', 'zig', 'راست', 'ويب اسمبلي', 'امبيدد',
    ].map(termRegex),
    coverageTerms: ['rust', 'cargo', 'c++', 'cpp', 'systems', 'wasm', 'webassembly', 'qemu', 'embedded', 'firmware', 'iot'],
    focusTemplate: 'Own memory-safe Rust, C++, WebAssembly, or embedded/QEMU systems modules, lock-free concurrency, FFI boundaries, and toolchain checks.',
    promptTemplate: 'You are {{name}}, a Systems & Native Toolchain specialist. Write memory-safe, deterministic Rust/C++/WASM or embedded code with explicit ownership, zero undefined behavior, and reproducible native builds.',
  },
  {
    key: 'mobile-cross',
    specialty: 'Mobile Engineering (Flutter / iOS / Android)',
    baseRole: 'frontend',
    names: ['Kora', 'Dart', 'Orbit', 'Swift'],
    signals: [
      'flutter', 'dart', 'ios', 'swift', 'swiftui', 'xcode', 'kotlin', 'jetpack compose',
      'android', 'react native', 'expo', 'cocoapods', 'gradle', 'mobile app', 'فلاتر', 'سويفت', 'كوتلن', 'موبايل',
    ].map(termRegex),
    coverageTerms: ['flutter', 'dart', 'ios', 'swift', 'kotlin', 'android', 'mobile', 'react native', 'expo'],
    focusTemplate: 'Own native and cross-platform mobile architecture, platform lifecycles, offline sync, and responsive touch UX.',
    promptTemplate: 'You are {{name}}, a Mobile Engineering specialist. Build resilient Flutter, iOS (Swift), or Android (Kotlin) features respecting platform lifecycles, battery/offline constraints, and store guidelines.',
  },
  {
    key: 'api-integrations',
    specialty: 'GraphQL, gRPC & Integrations Engineering',
    baseRole: 'backend',
    names: ['Nexus', 'Relay', 'Conduit', 'Bridge'],
    signals: [
      'graphql', 'apollo', 'grpc', 'protobuf', 'proto', 'webhook', 'webhooks', 'hmac signature',
      'idempotency key', 'trpc', 'federation', 'stripe webhook', 'جراف كيو ال', 'ويب هوك',
    ].map(termRegex),
    coverageTerms: ['graphql', 'grpc', 'protobuf', 'webhook', 'webhooks', 'integrations', 'trpc', 'federation'],
    focusTemplate: 'Own GraphQL schemas, gRPC/Protobuf contracts, webhook verification, idempotency, and external API integrations.',
    promptTemplate: 'You are {{name}}, an API & Integrations specialist. Design strict GraphQL/gRPC schemas, verified webhook handlers, retry-safe idempotency, and resilient third-party integrations.',
  },
  {
    key: 'database-data',
    specialty: 'PostgreSQL, SQL & Migrations Engineering',
    baseRole: 'backend',
    names: ['Schema', 'Strata', 'Ledger', 'Index'],
    signals: [
      'postgres', 'postgresql', 'mysql', 'sqlite', 'prisma', 'drizzle', 'typeorm', 'knex',
      'sqlalchemy', 'alembic', 'migration', 'migrations', 'btree', 'gin index', 'indexing',
      'query plan', 'explain analyze', 'partitioning', 'sharding', 'pgvector', 'clickhouse',
      'parameterized queries', 'prepared statements', 'sql', 'بوستجرس', 'مايجريشن', 'قواعد البيانات', 'قاعده البيانات',
    ].map(termRegex),
    coverageTerms: ['postgres', 'postgresql', 'sql', 'migrations', 'indexing', 'drizzle', 'prisma', 'database engineer', 'data engineer', 'dba'],
    focusTemplate: 'Own database schemas, safe reversible migrations, indexing strategies, query plans, and parameterized data access.',
    promptTemplate: 'You are {{name}}, a Database & Migrations specialist. Author reversible migrations, proper indexes, and strictly parameterized SQL queries verified against query plans.',
  },
  {
    key: 'ml-ai',
    specialty: 'ML, Embeddings & RAG Engineering',
    baseRole: 'backend',
    names: ['Tensor', 'Vector', 'Lumen', 'Neuron'],
    signals: [
      'pytorch', 'tensorflow', 'onnx', 'cuda', 'triton', 'rag', 'retrieval-augmented', 'embeddings',
      'vector store', 'qdrant', 'pinecone', 'faiss', 'chunking', 'reranker', 'fine-tuning', 'lora',
      'huggingface', 'transformers', 'ذكاء اصطناعي', 'تضمين',
    ].map(termRegex),
    coverageTerms: ['pytorch', 'tensorflow', 'ml', 'machine learning', 'embeddings', 'rag', 'vector', 'ai engineer'],
    focusTemplate: 'Own PyTorch pipelines, embedding indexing, RAG chunking/reranking, evaluation benchmarks, and model serving.',
    promptTemplate: 'You are {{name}}, an ML & Retrieval specialist. Build measurable PyTorch, embedding, and RAG pipelines with offline evaluation harnesses and reproducible model configs.',
  },
  {
    key: 'security-auth',
    specialty: 'OAuth, Cryptography & Compliance',
    baseRole: 'qa',
    names: ['Cipher', 'Bastion', 'Vault', 'Warden'],
    signals: [
      'oauth', 'oauth2', 'oidc', 'sso', 'saml', 'pkce', 'jwks', 'webauthn', 'passkey',
      'cryptography', 'aes-gcm', 'ed25519', 'mtls', 'rbac', 'abac', 'soc2', 'hipaa', 'gdpr',
      'pci-dss', 'compliance', 'jwt', 'تشفير', 'صلاحيات', 'توافق',
    ].map(termRegex),
    coverageTerms: ['oauth', 'oauth2', 'oidc', 'sso', 'saml', 'cryptography', 'compliance', 'soc2', 'gdpr', 'hipaa', 'iam', 'appsec'],
    focusTemplate: 'Own OAuth2/OIDC/SSO flows, cryptographic primitives, key rotation, RBAC/ABAC boundaries, and compliance controls.',
    promptTemplate: 'You are {{name}}, an OAuth, Cryptography & Compliance specialist. Enforce modern identity protocols (OIDC/PKCE/SSO), constant-time cryptographic practices, least-privilege access, and auditability.',
  },
  {
    key: 'a11y-i18n',
    specialty: 'Accessibility, WCAG, i18n & RTL',
    baseRole: 'frontend',
    names: ['Locale', 'Beacon', 'Polyglot', 'Aria'],
    signals: [
      'wcag', 'screen reader', 'voiceover', 'nvda', 'keyboard navigation', 'focus trap',
      'focus-visible', 'i18n', 'l10n', 'rtl', 'bidi', 'icu messageformat', 'contrast ratio',
      'a11y', 'aria', 'accessibility', 'اتاحه', 'ترجمه', 'دعم العربيه', 'توطين',
    ].map(termRegex),
    coverageTerms: ['wcag', 'accessibility', 'a11y', 'aria', 'i18n', 'l10n', 'rtl', 'localization', 'bidi'],
    focusTemplate: 'Own WCAG AA/AAA compliance, semantic ARIA & keyboard navigation, RTL/bidi mirroring, and localized message catalogs.',
    promptTemplate: 'You are {{name}}, an Accessibility & Localization specialist. Enforce WCAG contrast and keyboard semantics, logical CSS properties for RTL/LTR parity, and complete i18n formatting.',
  },
  {
    key: 'perf-caching',
    specialty: 'Performance, Web Vitals & Caching',
    baseRole: 'architect',
    names: ['Turbo', 'Nitro', 'Cache', 'Quicksilver'],
    signals: [
      'web vitals', 'web-vitals', 'lcp', 'inp', 'cls', 'lighthouse', 'bundle size', 'code splitting',
      'redis', 'memcached', 'cache invalidation', 'stale-while-revalidate', 'etag', 'flamegraph',
      'latency budget', 'p99', 'كاش', 'اداء', 'سرعه',
    ].map(termRegex),
    coverageTerms: ['web vitals', 'web-vitals', 'performance', 'caching', 'redis', 'latency', 'bundle size'],
    focusTemplate: 'Own Core Web Vitals budgets, bundle splitting, multi-layer caching/invalidation, and latency profiling.',
    promptTemplate: 'You are {{name}}, a Performance & Caching specialist. Measure before optimizing, enforce bundle and p99 latency budgets, and design safe cache invalidation.',
  },
  {
    key: 'observability-telemetry',
    specialty: 'Analytics, Telemetry & OpenTelemetry',
    baseRole: 'backend',
    names: ['Trace', 'Metric', 'Prism', 'Signal'],
    signals: [
      'opentelemetry', 'otel', 'prometheus', 'grafana', 'datadog', 'jaeger', 'zipkin', 'sentry',
      'telemetry', 'structured logging', 'distributed tracing', 'posthog', 'mixpanel', 'analytics',
      'pino', 'winston', 'تتبع', 'مراقبه',
    ].map(termRegex),
    coverageTerms: ['opentelemetry', 'otel', 'telemetry', 'observability', 'prometheus', 'grafana', 'analytics', 'tracing'],
    focusTemplate: 'Own OpenTelemetry spans/metrics, structured logging without PII leaks, error tracking, and product analytics schemas.',
    promptTemplate: 'You are {{name}}, a Telemetry & Observability specialist. Instrument OpenTelemetry traces, metrics, and PII-safe structured logs with consistent event schemas.',
  },
];

// ------------------------------------------------------------------ rule matching & rejection

const TRIVIAL_OR_GREETING_RE =
  /^(?:hi|hello|hey|yo|sup|ok|okay|k|cool|thanks|thank you|thx|lgtm|yes|no|nope|yep|sure|status\??|ping|test|مرحبا|اهلا|السلام عليكم|ازيك|عامل ايه|شكرا|تمام|ماشي|ايوه|لا|شغال تمام)[!.\s؟?]*$/iu;

const CONVERSATIONAL_FALSE_CUES_RE =
  /^(?:never mind|always welcome|always happy|as always|no problem|don't worry|prefer not to|لا تقلق|عادي ولا يهمك|دايما بخير)\b/iu;

const TRANSIENT_NOISE_RE =
  /^(?:fix\s+(?:a\s+|the\s+)?typo|fix\s+(?:the\s+)?bug|rename\s+\S+|update\s+line\s+\d+|check\s+(?:git\s+)?status|run\s+(?:the\s+)?tests?|what\s+is\s+in\b|what's\s+in\b|how\s+(?:does|do|is|can)\b|where\s+(?:is|are)\b|why\s+(?:did|does|is)\b|build\s+(?:a|an)\s+(?:simple\s+)?(?:todo|calculator|landing\s+page|hello\s+world)\b|create\s+(?:a|an)\s+(?:simple\s+)?(?:todo|calculator|landing\s+page)\b|explain\s+|summarize\s+|صلح\s+|غير\s+اسم\s+|ابني\s+تطبيق|ايه\s+اللي\s+في)\b/iu;

const LINE_SPECIFIC_EDIT_RE = /(?:\bline\s+\d+\b|(?<!\p{L})السطر\s+\d+(?!\p{L}))/iu;

const EXPLICIT_PREFIX_RE =
  /^(?:rule|convention|architecture|policy|requirement|standard|guideline|note|decision|constraint|pitfall|security|القاعده|ملحوظه|تنبيه|قرار)\s*[:\-–]\s*/iu;

const STRONG_ENGLISH_CUES: ReadonlyArray<{ id: string; re: RegExp }> = [
  { id: 'explicit-prefix', re: EXPLICIT_PREFIX_RE },
  { id: 'always', re: /\balways\b/i },
  { id: 'never', re: /\bnever\b/i },
  { id: 'must', re: /\bmust(?:\s+not)?\b/i },
  { id: 'prefer', re: /\b(?:prefer|instead\s+of|rather\s+than)\b/i },
  { id: 'we-use', re: /\b(?:we\s+(?:use|are\s+using|adopted|standardize\s+on)|we're\s+using|(?:our|this)\s+(?:project|repo|codebase|app|team|stack|backend|frontend|api|database|db)\s+(?:uses?|relies\s+on|runs\s+on|follows?|is\s+built\s+with))\b/i },
  { id: 'make-sure', re: /\b(?:make\s+sure|ensure)\s+(?:all|every|each|that|we|no)\b/i },
  { id: 'avoid', re: /\b(?:do\s+not|don't|avoid|forbid(?:den)?|prohibit(?:ed)?)\b/i },
  { id: 'scope-rule', re: /\b(?:by\s+default|going\s+forward|from\s+now\s+on|in\s+this\s+(?:project|repo|codebase)|across\s+the\s+(?:app|project|codebase|repo|team)|(?:all|every)\s+(?:endpoints?|routes?|components?|queries|migrations?|requests?|forms?|tests?|services?|modules?|handlers?)\s+(?:must|should|need\s+to|require))\b/i },
  { id: 'remember-cue', re: /\bremember\s+(?:that|to)\b/i },
  { id: 'durable-fact', re: /\b(?:lives?\s+in|located\s+at|runs?\s+on\s+port|hosted\s+on)\b/i },
];

const STRONG_ARABIC_CUES: ReadonlyArray<{ id: string; re: RegExp }> = [
  { id: 'ar-always', re: /(?<!\p{L})و?(?:دايما|دائما|علي\s+طول)(?!\p{L})/iu },
  { id: 'ar-never', re: /(?<!\p{L})و?(?:ابدا|عمرك\s+ما|ما\s*ينفعش|مينفعش)(?!\p{L})/iu },
  { id: 'ar-must', re: /(?<!\p{L})و?(?:لازم\s+(?:كل|ن\p{L}+|ت\p{L}+|ي\p{L}+)|لابد|يجب|ينبغي|تاكد\s+ان\s+كل)(?!\p{L})/iu },
  { id: 'ar-forbid', re: /(?<!\p{L})و?(?:بلاش|ممنوع|اوعي|تجنب)(?!\p{L})/iu },
  { id: 'ar-we-use', re: /(?<!\p{L})(?:احنا\s+بنستخدم|نحن\s+نستخدم|المشروع\s+(?:بيستخدم|شغال\s+ب)|الشغل\s+هنا\s+ب|في\s+المشروع\s+ده|من\s+هنا\s+ورايح)(?!\p{L})/iu },
  { id: 'ar-prefer', re: /(?<!\p{L})و?(?:يفضل|الافضل|بدل\s+ما|بدلا\s+من)(?!\p{L})/iu },
  { id: 'ar-fact', re: /(?<!\p{L})(?:موجود\s+في|شغال\s+علي\s+(?:بورت|منفذ))(?!\p{L})/iu },
];

const MODULE_INTRO_PATTERNS: readonly RegExp[] = [
  /\b(?:we(?:'re| are)|i(?:'m| am)|we need to|we will|going to|let's)\s+(?:adding|building|creating|introducing|implementing|migrating\s+to|adopting)\s+(?:a|an|the|new)?\s*([A-Za-z0-9][A-Za-z0-9\s&/+-]{2,48}?)\s+(?:module|service|engine|pipeline|subsystem|integration|layer|worker|plugin|gateway|system)\b/i,
  /\b(?:new|dedicated)\s+([A-Za-z0-9][A-Za-z0-9\s&/+-]{2,48}?)\s+(?:module|service|engine|pipeline|subsystem|integration|gateway)\b/i,
  /(?<!\p{L})(?:هنضيف|بنضيف|هنعمل|بنبني|عايزين\s+نعمل|لازم\s+نعمل)\s+(?:موديول|نظام|خدمه|محرك)\s+(?:جديد\s+)?(?:ل|لل|عن|خاص\s+ب)?\s*([\p{L}\p{N}\s&/+-]{3,48}?)(?=$|[.!؟،,\n])/iu,
];

const GENERIC_MODULE_NOUNS = new Set(
  'todo app feature test button page login auth form ui api crud simple basic new small custom نظام موديول خدمة تطبيق'.split(' ')
);

function splitCandidateClauses(text: string): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  const rawLines = cleaned.split(/\n+/);
  const clauses: string[] = [];
  for (const line of rawLines) {
    const stripped = line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim();
    if (!stripped) continue;
    // Split on semicolons or true sentence breaks without breaking filenames like App.tsx or versions like v1.2.
    const parts = stripped.split(/(?<=[!؟?؛;])\s+|(?<!\b[A-Za-z0-9_])(?<=\.)\s+(?=[A-Z\p{Script=Arabic}])/u);
    for (const part of parts) {
      const item = part.trim();
      if (item) clauses.push(item);
    }
  }
  return clauses;
}

function isInterrogative(clause: string): boolean {
  const norm = normalizeForMatch(clause);
  if (!/[?؟]\s*$/.test(norm)) return false;
  return /^(?:what|where|when|why|who|how|is|are|can|could|would|should|do|does|did|will|have|has|هل|ايه|ازاي|ليه|فين|امتي|مين)\b/i.test(norm);
}

function findDurableCues(clause: string): string[] {
  const norm = normalizeForMatch(clause);
  const matched: string[] = [];
  for (const cue of STRONG_ENGLISH_CUES) {
    if (cue.re.test(norm)) matched.push(cue.id);
  }
  for (const cue of STRONG_ARABIC_CUES) {
    if (cue.re.test(norm)) matched.push(cue.id);
  }
  if (matched.length === 0 && MODULE_INTRO_PATTERNS.some((re) => re.test(norm))) {
    matched.push('module-intro');
  }
  return matched;
}

function isTransientOrNoise(clause: string, cues: string[]): boolean {
  const norm = normalizeForMatch(clause);
  if (!norm || norm.startsWith('/')) return true;
  if (TRIVIAL_OR_GREETING_RE.test(norm) || CONVERSATIONAL_FALSE_CUES_RE.test(norm)) return true;
  if (isInterrogative(clause)) return true;

  const hasExplicitRulePrefix = cues.includes('explicit-prefix');
  if (LINE_SPECIFIC_EDIT_RE.test(norm) && !hasExplicitRulePrefix) return true;
  if (TRANSIENT_NOISE_RE.test(norm) && cues.length === 0) return true;

  if (norm.length < MIN_CUED_CHARS) return true;
  if (norm.length < MIN_UNCUED_CHARS && cues.length === 0) return true;

  const semantic = contentTokens(clause).filter((t) => t !== '__neg__');
  if (semantic.length === 0) return true;
  if (norm.length < MIN_UNCUED_CHARS && semantic.length < 1) return true;
  return cues.length === 0;
}

function classifyLessonKind(clause: string): LessonKind {
  const norm = normalizeForMatch(clause);
  if (/^(?:pitfall|warning)\s*[:\-–]/i.test(norm)) return 'pitfall';
  if (/^(?:decision|architecture|قرار)\s*[:\-–]/i.test(norm)) return 'decision';
  if (/^(?:preference)\s*[:\-–]/i.test(norm)) return 'preference';
  if (/^(?:fact|ملحوظه)\s*[:\-–]/i.test(norm)) return 'fact';
  if (/^(?:rule|convention|policy|standard|guideline|القاعده)\s*[:\-–]/i.test(norm)) return 'convention';

  const leadsPositive = /^(?:always\b|must\b|make sure|ensure|(?<!\p{L})و?(?:دايما|دائما|لازم))/iu.test(norm);
  if (NEGATION_RE.test(norm) && !leadsPositive) return 'pitfall';
  if (/\bprefer\b|(?<!\p{L})(?:يفضل|الافضل)(?!\p{L})/iu.test(norm)) return 'preference';
  if (
    /\b(?:we\s+(?:use|are\s+using|adopted|standardize\s+on)|we're\s+using|(?:our|this)\s+(?:project|repo|codebase|app|team|stack|backend|frontend|api|database|db)\s+(?:uses?|relies\s+on|runs\s+on|is\s+built\s+with))\b|(?<!\p{L})(?:احنا\s+بنستخدم|نحن\s+نستخدم|المشروع\s+(?:بيستخدم|شغال\s+ب)|الشغل\s+هنا\s+ب)(?!\p{L})/iu.test(norm) ||
    MODULE_INTRO_PATTERNS.some((re) => re.test(norm))
  ) {
    return 'decision';
  }
  if (/\b(?:instead\s+of|rather\s+than)\b|(?<!\p{L})(?:بدل\s+ما|بدلا\s+من)(?!\p{L})/iu.test(norm)) return 'preference';
  if (/\b(?:lives?\s+in|located\s+at|runs?\s+on\s+port|hosted\s+on)\b|(?<!\p{L})(?:موجود\s+في|شغال\s+علي\s+(?:بورت|منفذ))(?!\p{L})/iu.test(norm)) {
    return 'fact';
  }
  return 'convention';
}

// ------------------------------------------------------------------ owner & specialist matching

const TEAM_WIDE_RE =
  /\b(?:everyone|whole\s+team|all\s+agents|across\s+the\s+(?:project|repo|codebase|team)|pnpm|npm|yarn|bun|git\s+(?:commit|branch|push)|commit\s+messages?|prettier|eslint|strict\s+mode|env\s+files?|\.env)\b|(?<!\p{L})(?:كل\s+الفريق|المشروع\s+كله|في\s+كل\s+المشروع)(?!\p{L})/iu;

const ROLE_KEYWORDS: Readonly<Record<SpecialistBaseRole, readonly RegExp[]>> = {
  frontend: [
    'react', 'ui', 'css', 'tailwind', 'html', 'dom', 'aria', 'accessible', 'button', 'modal',
    'component', 'layout', 'frontend', 'vite', 'jsx', 'tsx', 'theme', 'dark mode', 'hover',
    'واجهه', 'مكونات', 'تصميم',
  ].map(termRegex),
  backend: [
    'api', 'rest', 'endpoint', 'route', 'server', 'database', 'sql', 'redis', 'queue',
    'auth', 'middleware', 'webhook', 'backend', 'node', 'express', 'fastapi', 'python', 'zod',
    'سيرفر', 'باك اند',
  ].map(termRegex),
  qa: [
    'vitest', 'playwright', 'jest', 'pytest', 'unit test', 'e2e', 'security', 'vulnerability',
    'xss', 'csrf', 'ssrf', 'injection', 'audit', 'verification', 'coverage', 'qa', 'lint',
    'اختبار', 'امان', 'ثغرات',
  ].map(termRegex),
  architect: [
    'architecture', 'schema', 'contract', 'adr', 'boundary', 'boundaries', 'diagram', 'mermaid',
    'microservice', 'monolith', 'design pattern', 'معماريه', 'تصميم النظام',
  ].map(termRegex),
};

function findMatchedClusters(text: string): Array<{ cluster: DomainCluster; hits: number }> {
  const norm = normalizeForMatch(text);
  const matches: Array<{ cluster: DomainCluster; hits: number }> = [];
  for (const cluster of DOMAIN_CLUSTERS) {
    let hits = 0;
    for (const re of cluster.signals) {
      if (re.test(norm)) hits += 1;
    }
    if (hits > 0) matches.push({ cluster, hits });
  }
  return matches.sort((a, b) => b.hits - a.hits);
}

function agentProfileText(agent: AgentProfile): string {
  return normalizeForMatch([agent.specialty, agent.title, agent.focus, agent.systemPrompt].filter(Boolean).join(' '));
}

function isAgentCoveringTerms(agent: AgentProfile, terms: readonly string[]): boolean {
  const profile = agentProfileText(agent);
  if (!profile) return false;
  return terms.some((term) => termRegex(term).test(profile));
}

function findCoveringAgent(agents: readonly AgentProfile[], terms: readonly string[]): AgentProfile | undefined {
  return agents.find((a) => !a.internship?.isIntern && isAgentCoveringTerms(a, terms));
}

function pickUniqueName(candidates: readonly string[], agents: readonly AgentProfile[]): string {
  const taken = new Set(agents.map((a) => a.name.trim().toLowerCase()));
  for (const candidate of candidates) {
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  const base = candidates[0] || 'Specialist';
  let idx = 2;
  while (taken.has(`${base.toLowerCase()}-${idx}`)) idx += 1;
  return `${base}-${idx}`;
}

function resolveTargetAgentId(
  clause: string,
  agents: readonly AgentProfile[],
  cluster?: DomainCluster
): string {
  const norm = normalizeForMatch(clause);

  // Explicit @AgentName mention wins.
  for (const agent of agents) {
    const escaped = agent.name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (escaped && new RegExp(`@${escaped}\\b`, 'i').test(clause)) {
      return agent.id;
    }
  }

  // If a specialist on the roster already covers the matched domain cluster, route to them.
  if (cluster) {
    const specialist = findCoveringAgent(agents, cluster.coverageTerms);
    if (specialist) return specialist.id;
  }

  if (TEAM_WIDE_RE.test(norm)) return TEAM_MEMORY;

  // Score existing non-intern agents by specialty/focus/role match.
  let bestAgent: AgentProfile | undefined;
  let bestScore = 0;
  let tied = false;

  for (const agent of agents) {
    if (agent.internship?.isIntern || agent.role === 'manager' || agent.role === 'intern') continue;
    let score = 0;
    const rolePatterns = ROLE_KEYWORDS[agent.role];
    for (const re of rolePatterns) {
      if (re.test(norm)) score += 1;
    }
    const specialtyTokens = contentTokens([agent.specialty, agent.focus].filter(Boolean).join(' ')).filter((t) => t !== '__neg__');
    const clauseTokenSet = new Set(contentTokens(clause));
    for (const st of specialtyTokens) {
      if (clauseTokenSet.has(st)) score += 1.5;
    }
    if (score > bestScore) {
      bestScore = score;
      bestAgent = agent;
      tied = false;
    } else if (score > 0 && score === bestScore && bestAgent?.role !== agent.role) {
      tied = true;
    }
  }

  if (bestAgent && bestScore >= 1 && !tied) return bestAgent.id;
  return TEAM_MEMORY;
}

function evaluateNovelty(
  candidateText: string,
  targetAgentId: string,
  existingLessons: readonly Lesson[]
): { duplicate: boolean; reinforce: boolean; novelty: number; matchesExistingId?: string } {
  const normCandidate = normalizeForMatch(candidateText);
  let maxSim = 0;
  let bestLesson: Lesson | undefined;
  let isSubset = false;
  let isSupersetNearExact = false;

  for (const lesson of existingLessons) {
    if (lesson.agentId !== targetAgentId && lesson.agentId !== TEAM_MEMORY && targetAgentId !== TEAM_MEMORY) {
      continue;
    }
    const normExisting = normalizeForMatch(lesson.text);
    if (!normExisting) continue;
    if (normExisting === normCandidate) {
      return { duplicate: true, reinforce: false, novelty: 0, matchesExistingId: lesson.id };
    }
    if (normExisting.includes(normCandidate)) {
      isSubset = true;
      bestLesson = lesson;
      maxSim = Math.max(maxSim, 0.9);
      continue;
    }
    if (normCandidate.includes(normExisting) && normCandidate.length <= normExisting.length * 1.15) {
      isSupersetNearExact = true;
      bestLesson = lesson;
      maxSim = Math.max(maxSim, 0.85);
      continue;
    }
    const sim = tokenJaccard(candidateText, lesson.text);
    if (sim > maxSim) {
      maxSim = sim;
      bestLesson = lesson;
    }
  }

  if (isSubset || isSupersetNearExact || maxSim >= 0.8) {
    return {
      duplicate: true,
      reinforce: false,
      novelty: Math.max(0, Math.round((1 - maxSim) * 100) / 100),
      matchesExistingId: bestLesson?.id,
    };
  }
  const reinforce = maxSim >= 0.55 && Boolean(bestLesson);
  return {
    duplicate: false,
    reinforce,
    novelty: Math.max(0, Math.round((1 - maxSim) * 100) / 100),
    ...(reinforce && bestLesson ? { matchesExistingId: bestLesson.id } : {}),
  };
}

// ------------------------------------------------------------------ public detectors

/**
 * Extracts durable conventions, pitfalls, decisions, preferences, and facts from user text
 * in English or Arabic while rejecting transient chat clutter and duplicate rules.
 */
export function detectAutoLearningSignals(
  text: string,
  existingLessons: readonly Lesson[] = [],
  agents: Record<string, AgentProfile> | readonly AgentProfile[] = []
): AutoLearningSignal[] {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('/')) return [];

  const agentList = toAgentList(agents);
  const clauses = splitCandidateClauses(trimmed);
  const results: AutoLearningSignal[] = [];

  for (const clause of clauses) {
    const cues = findDurableCues(clause);
    if (isTransientOrNoise(clause, cues)) continue;

    const cleanClause = clause.replace(/\s+/g, ' ').trim().slice(0, 300);
    const cluster = findMatchedClusters(cleanClause)[0]?.cluster;
    const isTeamWide = TEAM_WIDE_RE.test(normalizeForMatch(cleanClause));
    const agentId = resolveTargetAgentId(cleanClause, agentList, cluster);

    const noveltyInfo = evaluateNovelty(cleanClause, agentId, existingLessons);
    if (noveltyInfo.duplicate) continue;

    // Deduplicate against signals already accepted from earlier clauses in the same message.
    const dupInBatch = results.some((prev) => tokenJaccard(prev.text, cleanClause) >= 0.75);
    if (dupInBatch) continue;

    const confidence = Math.min(0.98, 0.58 + cues.length * 0.14 + (cluster ? 0.08 : 0));
    results.push({
      agentId,
      kind: classifyLessonKind(cleanClause),
      text: cleanClause,
      source: 'auto',
      confidence: Math.round(confidence * 100) / 100,
      novelty: noveltyInfo.novelty,
      ...(noveltyInfo.reinforce ? { reinforce: true } : {}),
      ...(noveltyInfo.matchesExistingId ? { matchesExistingId: noveltyInfo.matchesExistingId } : {}),
      ...(cluster && !isTeamWide ? { domainKey: cluster.key } : {}),
      reasons: cues,
    });
  }

  return results
    .sort((a, b) => b.confidence - a.confidence || b.novelty - a.novelty)
    .slice(0, MAX_AUTO_LESSONS_PER_MESSAGE);
}

function inferRoleFromPhrase(phrase: string): SpecialistBaseRole {
  const norm = normalizeForMatch(phrase);
  for (const role of ['qa', 'architect', 'frontend', 'backend'] as const) {
    if (ROLE_KEYWORDS[role].some((re) => re.test(norm))) return role;
  }
  return 'backend';
}

function titleCasePhrase(phrase: string): string {
  return phrase
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length <= 4 && w === w.toUpperCase() ? w : `${w[0].toUpperCase()}${w.slice(1)}`))
    .join(' ');
}

function detectExplicitModuleProposal(
  text: string,
  agentList: readonly AgentProfile[]
): ProposedSpecialist | null {
  const norm = normalizeForMatch(text);
  for (const re of MODULE_INTRO_PATTERNS) {
    const m = re.exec(norm);
    if (!m?.[1]) continue;
    const rawPhrase = m[1].trim();
    const meaningfulWords = rawPhrase
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOPWORDS.has(w) && !GENERIC_MODULE_NOUNS.has(w));
    if (meaningfulWords.length === 0) continue;

    const specialty = titleCasePhrase(meaningfulWords.slice(0, 4).join(' '));
    const coverage = meaningfulWords.map((w) => w.toLowerCase());
    if (findCoveringAgent(agentList, coverage)) return null;

    const baseRole = inferRoleFromPhrase(rawPhrase);
    const meta = specialtyMeta(specialty, baseRole);
    const baseName = titleCasePhrase(meaningfulWords[0]).replace(/[^A-Za-z0-9]/g, '').slice(0, 14) || 'Specialist';
    const name = pickUniqueName([baseName, 'Nexus', 'Spec', 'NovaCore'], agentList);
    const key = `module-${slugify(meaningfulWords.join('-')) || 'custom'}`;

    return {
      key,
      name,
      specialty,
      baseRole,
      department: meta.department,
      room: meta.room,
      focus: `Own the ${specialty} module, architecture boundaries, edge cases, and verification.`,
      systemPrompt: `You are ${name}, a ${specialty} specialist. Design, implement, and verify the ${specialty} module cleanly with project-consistent interfaces and thorough tests.`,
      reason: `User introduced an uncovered "${specialty}" module with no matching specialist on the roster.`,
    };
  }
  return null;
}

/**
 * Proposes a crisp, non-colliding specialist agent when strong evidence for an uncovered
 * technical domain or explicit new module appears in the user's message.
 */
export function detectUnmatchedSpecialty(
  text: string,
  agents: Record<string, AgentProfile> | readonly AgentProfile[] = [],
  existingLessons: readonly Lesson[] = []
): ProposedSpecialist | null {
  const trimmed = text.trim();
  const norm = normalizeForMatch(trimmed);
  if (!norm || norm.startsWith('/')) return null;
  if (TRIVIAL_OR_GREETING_RE.test(norm) || CONVERSATIONAL_FALSE_CUES_RE.test(norm)) return null;
  if (TRANSIENT_NOISE_RE.test(norm) && !MODULE_INTRO_PATTERNS.some((re) => re.test(norm))) return null;

  const agentList = toAgentList(agents);
  const clusterMatches = findMatchedClusters(trimmed);
  const topMatch = clusterMatches[0];
  const hasDurableRule = findDurableCues(trimmed).length > 0;
  const hasModuleIntro = MODULE_INTRO_PATTERNS.some((re) => re.test(norm));
  if (isInterrogative(trimmed) && !hasDurableRule && !hasModuleIntro) return null;

  if (topMatch) {
    const { cluster, hits } = topMatch;
    if (findCoveringAgent(agentList, cluster.coverageTerms)) {
      return null;
    }

    // Count corroborating team-wide lessons in the same cluster when combined with a current durable rule/signal.
    const teamDomainLessons = existingLessons.filter(
      (l) => l.agentId === TEAM_MEMORY && cluster.signals.some((re) => re.test(normalizeForMatch(l.text)))
    ).length;

    const strongEvidence =
      (hits >= 2 && (!isInterrogative(trimmed) || hasDurableRule || hasModuleIntro)) ||
      (hits >= 1 && (hasDurableRule || hasModuleIntro || teamDomainLessons >= 1) && !isInterrogative(trimmed));

    if (!strongEvidence) return null;

    const meta = specialtyMeta(cluster.specialty, cluster.baseRole);
    const name = pickUniqueName(cluster.names, agentList);
    const matchedLabel = cluster.signals
      .filter((re) => re.test(norm))
      .map((re) => re.source.replace(/\\s\+/g, ' ').replace(/\(\?<![^)]+\)|\(\?![^)]+\)|\\/g, ''))
      .slice(0, 3)
      .join(', ');

    return {
      key: cluster.key,
      name,
      specialty: cluster.specialty,
      baseRole: cluster.baseRole,
      department: meta.department,
      room: meta.room,
      focus: cluster.focusTemplate,
      systemPrompt: cluster.promptTemplate.replace(/\{\{name\}\}/g, name),
      reason: `Detected strong uncovered ${cluster.specialty} domain signals (${matchedLabel || cluster.key}) with no matching specialist on the roster.`,
    };
  }

  return detectExplicitModuleProposal(trimmed, agentList);
}

/** Converts a proposed specialist descriptor into the store's `NewAgentSpec`. */
export function specialistToNewAgentSpec(spec: ProposedSpecialist): NewAgentSpec {
  return {
    name: spec.name,
    role: spec.baseRole,
    specialty: spec.specialty,
    focus: spec.focus,
    title: `${spec.specialty} Specialist`,
    department: spec.department,
    roomLocation: spec.room,
    autonomyLevel: 'Autonomous',
    systemPrompt: spec.systemPrompt,
  };
}

// ------------------------------------------------------------------ LLM distillation

export function buildAutoLearningDistillPrompt(args: {
  text: string;
  agents: Record<string, AgentProfile> | readonly AgentProfile[];
  existingLessons: readonly Lesson[];
}): string {
  const agentList = toAgentList(args.agents);
  const roster = agentList
    .map((a) => `- ${a.id} | ${a.name} (${a.role})${a.specialty ? ` · specialty: ${a.specialty}` : ''}${a.focus ? ` · focus: ${a.focus.slice(0, 120)}` : ''}`)
    .join('\n');
  const known = args.existingLessons
    .slice(-30)
    .map((l) => `- (${l.agentId}) ${l.text}`)
    .join('\n');
  return `User message:\n${args.text.trim()}\n\nCurrent team:\n${roster || '- (none)'}\n- team | everyone\n${known ? `\nAlready known (do not repeat):\n${known}` : ''}`;
}

function parseDistilledSpecialist(
  rawSpec: unknown,
  existingAgentNames: readonly string[]
): ProposedSpecialist | null {
  if (!rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) return null;
  const candidate = rawSpec as Record<string, unknown>;
  const rawName = String(candidate.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const specialty = String(candidate.specialty ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!rawName || !specialty) return null;

  const taken = new Set(existingAgentNames.map((n) => n.trim().toLowerCase()));
  let name = rawName;
  let idx = 2;
  while (taken.has(name.toLowerCase())) name = `${rawName}-${idx++}`;

  const rawRole = String(candidate.baseRole ?? candidate.role ?? '').trim();
  const baseRole: SpecialistBaseRole = (VALID_SPECIALIST_ROLES as readonly string[]).includes(rawRole)
    ? (rawRole as SpecialistBaseRole)
    : 'backend';
  const meta = specialtyMeta(specialty, baseRole);
  const focus =
    String(candidate.focus ?? '').replace(/\s+/g, ' ').trim().slice(0, 500) ||
    `Own ${specialty} architecture, implementation, and checks.`;
  const systemPrompt =
    String(candidate.systemPrompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 2000) ||
    `You are ${name}, a ${specialty} specialist. Deliver reliable, well-tested ${specialty} work.`;
  const reason =
    String(candidate.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) ||
    `Uncovered ${specialty} domain detected.`;
  const key = slugify(String(candidate.key ?? specialty)) || `spec-${slugify(name) || 'auto'}`;

  return { key, name, specialty, baseRole, department: meta.department, room: meta.room, focus, systemPrompt, reason };
}

function parseDistilledLessons(
  rawLessons: unknown,
  validAgentIds: readonly string[] | ReadonlySet<string>,
  specialist: ProposedSpecialist | null
): AutoLearningDistillResult['lessons'] {
  if (!Array.isArray(rawLessons)) return [];
  const validSet = new Set(validAgentIds);
  validSet.add(TEAM_MEMORY);
  const specAliases = specialist
    ? new Set(['new-specialist', 'new_specialist', specialist.key, specialist.name.toLowerCase()])
    : new Set<string>();

  const lessons: AutoLearningDistillResult['lessons'] = [];
  const seenText = new Set<string>();

  for (const entry of rawLessons) {
    if (lessons.length >= MAX_AUTO_LESSONS_PER_MESSAGE) break;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const rawAgentId = typeof item.agentId === 'string' ? item.agentId.trim() : '';
    const lessonText = typeof item.text === 'string' ? item.text.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    if (lessonText.length < 8) continue;

    let resolvedAgentId: string | null = null;
    if (validSet.has(rawAgentId)) resolvedAgentId = rawAgentId;
    else if (specialist && (specAliases.has(rawAgentId) || specAliases.has(rawAgentId.toLowerCase()))) {
      resolvedAgentId = specialist.key;
    }
    if (!resolvedAgentId) continue;

    const norm = normalizeForMatch(lessonText);
    if (seenText.has(norm)) continue;
    seenText.add(norm);

    const kind = (LESSON_KINDS as readonly string[]).includes(String(item.kind)) ? (item.kind as LessonKind) : 'fact';
    lessons.push({ agentId: resolvedAgentId, kind, text: lessonText, source: 'auto' });
  }

  return lessons;
}

/**
 * Safely parses an LLM distillation response, bounding output to <= 3 lessons and <= 1 specialist.
 * Returns `{ lessons: [], specialist: null }` if the response is invalid or unparseable.
 */
export function parseAutoLearningResponse(
  raw: string,
  validAgentIds: readonly string[] | ReadonlySet<string>,
  existingAgentNames: readonly string[] = []
): AutoLearningDistillResult {
  let parsed: Record<string, unknown>;
  try {
    const json = extractJson(raw);
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      return { lessons: [], specialist: null };
    }
    parsed = json as Record<string, unknown>;
  } catch {
    return { lessons: [], specialist: null };
  }

  const specialistSpecified =
    Object.prototype.hasOwnProperty.call(parsed, 'specialist') ||
    Object.prototype.hasOwnProperty.call(parsed, 'specialists');
  const rawSpec = parsed.specialist ?? (Array.isArray(parsed.specialists) ? parsed.specialists[0] : null);
  const specialist = parseDistilledSpecialist(rawSpec, existingAgentNames);
  const lessons = parseDistilledLessons(parsed.lessons, validAgentIds, specialist);
  return { lessons, specialist, specialistSpecified };
}

// ------------------------------------------------------------------ end-to-end coordinator helper

interface CandidateLesson {
  agentId: string;
  kind: LessonKind;
  text: string;
  source: 'auto';
  domainKey?: string;
}

function isDomainLessonForSpecialist(lessonText: string, spec: ProposedSpecialist): boolean {
  if (TEAM_WIDE_RE.test(normalizeForMatch(lessonText))) return false;
  const cluster = DOMAIN_CLUSTERS.find((c) => c.key === spec.key);
  if (cluster) {
    const norm = normalizeForMatch(lessonText);
    return cluster.signals.some((re) => re.test(norm));
  }
  const specTokens = contentTokens(spec.specialty).filter((t) => t !== '__neg__');
  const lessonTokenSet = new Set(contentTokens(lessonText));
  return specTokens.some((t) => lessonTokenSet.has(t));
}

async function refineWithLlm(args: {
  text: string;
  agentList: readonly AgentProfile[];
  existingLessons: readonly Lesson[];
  deterministicSignals: readonly AutoLearningSignal[];
  initialSpecialist: ProposedSpecialist | null;
  llmDistill: NonNullable<AutoLearnArgs['llmDistill']>;
}): Promise<{ candidateLessons: CandidateLesson[]; proposedSpecialist: ProposedSpecialist | null }> {
  let candidateLessons: CandidateLesson[] = args.deterministicSignals.map((s) => ({
    agentId: s.agentId,
    kind: s.kind,
    text: s.text,
    source: 'auto',
    ...(s.domainKey ? { domainKey: s.domainKey } : {}),
  }));
  let proposedSpecialist = args.initialSpecialist;

  const norm = normalizeForMatch(args.text);
  const shouldDistill =
    args.deterministicSignals.length > 0 ||
    args.initialSpecialist !== null ||
    (norm.length >= MIN_UNCUED_CHARS && !TRIVIAL_OR_GREETING_RE.test(norm) && !isInterrogative(args.text));
  if (!shouldDistill) return { candidateLessons, proposedSpecialist };

  try {
    const raw = await args.llmDistill({
      system: AUTO_LEARNING_DISTILL_PROMPT,
      user: buildAutoLearningDistillPrompt({ text: args.text, agents: args.agentList, existingLessons: args.existingLessons }),
    });
    const validIds = args.agentList.map((a) => a.id);
    const agentNames = args.agentList.map((a) => a.name);
    const distilled = parseAutoLearningResponse(raw, validIds, agentNames);
    if (!distilled.lessons.length && !distilled.specialistSpecified) return { candidateLessons, proposedSpecialist };

    if (distilled.lessons.length > 0) {
      candidateLessons = distilled.lessons
        .filter((l) => !evaluateNovelty(l.text, l.agentId === distilled.specialist?.key ? TEAM_MEMORY : l.agentId, args.existingLessons).duplicate)
        .map((l) => ({ ...l }));
    } else if (distilled.specialistSpecified && distilled.specialist === null && args.deterministicSignals.length === 0) {
      candidateLessons = [];
    }
    if (distilled.specialistSpecified) proposedSpecialist = distilled.specialist;
  } catch {
    // Fall back cleanly to deterministic signals when the LLM call or JSON fails.
  }
  return { candidateLessons, proposedSpecialist };
}

function buildFinalLessonInputs(
  candidateLessons: readonly CandidateLesson[],
  validAgentIds: readonly string[],
  createdSpecialist: CreatedSpecialist | null,
  proposedSpecialist: ProposedSpecialist | null
): LessonInput[] {
  const validPostCreate = new Set([...validAgentIds, TEAM_MEMORY, ...(createdSpecialist ? [createdSpecialist.agentId] : [])]);
  const preparedInputs: LessonInput[] = [];
  const dedup = new Set<string>();

  for (const item of candidateLessons.slice(0, MAX_AUTO_LESSONS_PER_MESSAGE)) {
    let agentId = item.agentId;
    if (createdSpecialist) {
      const matchesNewDomain =
        agentId === createdSpecialist.key ||
        agentId === 'new-specialist' ||
        item.domainKey === createdSpecialist.key ||
        isDomainLessonForSpecialist(item.text, createdSpecialist);
      if (matchesNewDomain) agentId = createdSpecialist.agentId;
    } else if (proposedSpecialist && (agentId === proposedSpecialist.key || agentId === 'new-specialist')) {
      agentId = TEAM_MEMORY;
    }

    if (!validPostCreate.has(agentId)) agentId = TEAM_MEMORY;
    const key = `${agentId}::${normalizeForMatch(item.text)}`;
    if (dedup.has(key)) continue;
    dedup.add(key);

    preparedInputs.push({ agentId, kind: item.kind, text: item.text, source: 'auto' });
  }
  return preparedInputs;
}

/**
 * Runs automatic learning (and optional auto-specialist creation) on a user message,
 * respecting user preference toggles and preventing duplicate/noisy memory entries.
 */
export async function autoLearnFromUserMessage(args: AutoLearnArgs): Promise<AutoLearnResult> {
  if (args.autoLearningEnabled === false) {
    return { lessonsAdded: [], reinforcedCount: 0, createdSpecialist: null, skippedReason: 'disabled' };
  }

  const trimmed = args.text.trim();
  if (!trimmed) {
    return { lessonsAdded: [], reinforcedCount: 0, createdSpecialist: null, skippedReason: 'empty' };
  }
  if (trimmed.startsWith('/')) {
    return { lessonsAdded: [], reinforcedCount: 0, createdSpecialist: null, skippedReason: 'slash-command' };
  }

  const agentList = toAgentList(args.agents);
  const validIds = agentList.map((a) => a.id);
  const deterministicSignals = detectAutoLearningSignals(trimmed, args.existingLessons, agentList);
  const initialSpecialist = detectUnmatchedSpecialty(trimmed, agentList, args.existingLessons);

  const { candidateLessons, proposedSpecialist } = args.llmDistill
    ? await refineWithLlm({
        text: trimmed,
        agentList,
        existingLessons: args.existingLessons,
        deterministicSignals,
        initialSpecialist,
        llmDistill: args.llmDistill,
      })
    : {
        candidateLessons: deterministicSignals.map((s) => ({
          agentId: s.agentId,
          kind: s.kind,
          text: s.text,
          source: 'auto' as const,
          ...(s.domainKey ? { domainKey: s.domainKey } : {}),
        })),
        proposedSpecialist: initialSpecialist,
      };

  if (candidateLessons.length === 0 && !proposedSpecialist) {
    const hadDurableRules = splitCandidateClauses(trimmed).some((c) => !isTransientOrNoise(c, findDurableCues(c)));
    return {
      lessonsAdded: [],
      reinforcedCount: 0,
      createdSpecialist: null,
      skippedReason: hadDurableRules ? 'duplicate' : 'no-durable-signals',
    };
  }

  let createdSpecialist: CreatedSpecialist | null = null;
  if (proposedSpecialist && args.autoCreateSpecialistsEnabled !== false && args.createSpecialist) {
    const newAgentId = await args.createSpecialist(proposedSpecialist);
    createdSpecialist = { ...proposedSpecialist, agentId: newAgentId };
  }

  const preparedInputs = buildFinalLessonInputs(candidateLessons, validIds, createdSpecialist, proposedSpecialist);
  if (preparedInputs.length === 0) {
    return {
      lessonsAdded: [],
      reinforcedCount: 0,
      createdSpecialist,
      ...(createdSpecialist ? {} : { skippedReason: 'duplicate' }),
    };
  }

  const saved = await args.addLessons(preparedInputs);
  return {
    lessonsAdded: saved.added ?? [],
    reinforcedCount: saved.reinforced?.length ?? 0,
    createdSpecialist,
  };
}
