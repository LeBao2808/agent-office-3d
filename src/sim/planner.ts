import { type AgentId, type ToolName, TOOL_DURATION } from './agents';
import { type GeneratedFile, generateFiles } from './codegen';
import { hash, toSlug, tokenize } from './text';

export type Intent = 'feature' | 'fix' | 'refactor' | 'test' | 'review' | 'docs';

export interface ToolStep {
  tool: ToolName;
  arg: string;
  duration: number;
  /** Path of the generated file this step writes, if any. */
  file?: string;
}

export interface Task {
  id: string;
  agent: Exclude<AgentId, 'claude'>;
  title: string;
  deps: string[];
  steps: ToolStep[];
  result: string;
}

export interface Plan {
  prompt: string;
  intent: Intent;
  subject: string[];
  slug: string;
  /** True when review/test find a problem and a fix round is scheduled. */
  needsFix: boolean;
  thinking: string[];
  tasks: Task[];
  files: GeneratedFile[];
  summary: string;
}

/** Checked in order; first match wins. */
const INTENT_KEYWORDS: [Intent, string[]][] = [
  ['fix', ['fix', 'bug', 'error', 'crash', 'broken', 'lỗi', 'sửa', 'hỏng']],
  ['refactor', ['refactor', 'cleanup', 'optimize', 'tối ưu', 'dọn dẹp', 'cải thiện']],
  ['test', ['test', 'tests', 'testing', 'coverage', 'kiểm thử']],
  ['review', ['review', 'audit', 'đánh giá', 'soát']],
  ['docs', ['docs', 'doc', 'document', 'documentation', 'readme', 'tài liệu', 'hướng dẫn']],
  ['feature', ['add', 'create', 'build', 'implement', 'make', 'thêm', 'tạo', 'làm', 'xây']],
];

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'for', 'of', 'and', 'with', 'in', 'on', 'my', 'me', 'please', 'new', 'some', 'it', 'is',
  'cho', 'của', 'và', 'một', 'các', 'những', 'tôi', 'mình', 'giúp', 'hãy', 'mới', 'cái', 'này', 'đó', 'với',
  'trong', 'là', 'chức', 'tính', 'năng', 'phần', 'bị', 'đang', 'được', 'vào', 'ở', 'có', 'không', 'nữa', 'lại',
]);

const INTENT_WORDS = new Set(INTENT_KEYWORDS.flatMap(([, kws]) => kws.flatMap((k) => k.split(' '))));

const DOCS_HINTS = ['api', 'sdk', 'claude', 'docs', 'library', 'thư viện', 'tài liệu', 'readme'];

export function detectIntent(prompt: string): Intent {
  const lower = prompt.toLowerCase();
  const tokens = new Set(tokenize(prompt));
  for (const [intent, keywords] of INTENT_KEYWORDS) {
    if (keywords.some((k) => (k.includes(' ') ? lower.includes(k) : tokens.has(k)))) return intent;
  }
  return 'feature';
}

export function extractSubject(prompt: string): string[] {
  return tokenize(prompt)
    .filter((t) => !STOP_WORDS.has(t) && !INTENT_WORDS.has(t) && t.length > 1)
    .slice(0, 3);
}

const VERB: Record<Intent, string> = {
  feature: 'xây tính năng',
  fix: 'sửa lỗi',
  refactor: 'refactor',
  test: 'bổ sung test cho',
  review: 'review',
  docs: 'viết tài liệu cho',
};

function step(tool: ToolName, arg: string, file?: string): ToolStep {
  return file ? { tool, arg, duration: TOOL_DURATION[tool], file } : { tool, arg, duration: TOOL_DURATION[tool] };
}

export function createPlan(rawPrompt: string): Plan {
  const prompt = rawPrompt.trim() || 'Thêm tính năng mới';
  const intent = detectIntent(prompt);
  const subject = extractSubject(prompt);
  const slug = toSlug(subject.length ? subject : ['feature']);
  const topic = subject.join(' ') || 'tính năng';
  const h = hash(prompt.toLowerCase());
  const needsFix = intent === 'fix' || h % 2 === 0;
  const wantsDocs = intent === 'docs' || DOCS_HINTS.some((k) => prompt.toLowerCase().includes(k));

  const files = generateFiles({ prompt, intent, slug, hardened: needsFix });
  const [srcFile, testFile, docFile] = files;
  const relatedCount = 3 + (h % 9);

  const tasks: Task[] = [];
  tasks.push({
    id: 'explore',
    agent: 'explore',
    title: `Tìm code liên quan "${topic}"`,
    deps: [],
    steps: [step('Glob', 'src/**/*.ts'), step('Grep', subject[0] ?? slug), step('Read', `src/${subject[0] ?? 'index'}.ts`)],
    result: `Tìm thấy ${relatedCount} file liên quan`,
  });

  if (wantsDocs) {
    tasks.push({
      id: 'guide',
      agent: 'guide',
      title: 'Tra cứu tài liệu chính thức',
      deps: [],
      steps: [step('WebFetch', 'docs.claude.com'), step('Read', 'README.md')],
      result: 'Đã tổng hợp API & best practice',
    });
  }

  tasks.push({
    id: 'plan',
    agent: 'plan',
    title: `Thiết kế giải pháp: ${VERB[intent]} ${topic}`,
    deps: wantsDocs ? ['explore', 'guide'] : ['explore'],
    steps: [step('Read', srcFile.path.replace('features/', '')), step('TodoWrite', '3 bước triển khai')],
    result: 'Kế hoạch 3 bước: interface → logic → test',
  });

  const implSteps = [step('Write', srcFile.path, srcFile.path), step('Write', testFile.path, testFile.path)];
  if (docFile) implSteps.push(step('Write', docFile.path, docFile.path));
  implSteps.push(step('Edit', 'src/index.ts'));
  tasks.push({
    id: 'impl',
    agent: 'general',
    title: `Viết code ${slug}`,
    deps: ['plan'],
    steps: implSteps,
    result: `Đã tạo ${files.length} file`,
  });

  tasks.push({
    id: 'review',
    agent: 'review',
    title: 'Review thay đổi',
    deps: ['impl'],
    steps: [step('Read', srcFile.path), step('Grep', 'TODO|any')],
    result: needsFix ? '1 vấn đề: thiếu guard cho input rỗng' : 'LGTM — không có vấn đề',
  });

  tasks.push({
    id: 'test',
    agent: 'test',
    title: 'Chạy test suite',
    deps: ['impl'],
    steps: [step('Bash', `npm test -- ${slug}`)],
    result: needsFix ? '4 passed, 1 failed' : '5 passed',
  });

  if (needsFix) {
    tasks.push({
      id: 'fix',
      agent: 'general',
      title: 'Sửa theo góp ý review',
      deps: ['review', 'test'],
      steps: [step('Edit', srcFile.path), step('Edit', testFile.path)],
      result: 'Đã thêm guard + test case',
    });
    tasks.push({
      id: 'retest',
      agent: 'test',
      title: 'Chạy lại test',
      deps: ['fix'],
      steps: [step('Bash', 'npm test')],
      result: '6 passed',
    });
  }

  const thinking = [
    `Phân tích yêu cầu → intent: ${intent}`,
    `Chủ đề: ${topic}`,
    `Chia ${tasks.length} task cho ${new Set(tasks.map((t) => t.agent)).size} sub-agent`,
  ];

  const summary = `Hoàn tất: ${VERB[intent]} ${topic} — ${files.length} file, ${needsFix ? '1 vòng sửa, ' : ''}mọi test pass.`;

  return { prompt, intent, subject, slug, needsFix, thinking, tasks, files, summary };
}
