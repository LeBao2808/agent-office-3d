import type { Intent } from './planner';
import { toCamel, toPascal } from './text';

export interface GeneratedFile {
  path: string;
  language: 'ts' | 'md';
  content: string;
}

interface CodegenInput {
  prompt: string;
  intent: Intent;
  slug: string;
  hardened: boolean;
}

const BODY: Record<Intent, (fn: string) => string[]> = {
  feature: (fn) => [
    `  const items = Object.entries(input.payload);`,
    `  const data = items.map(([key, value]) => ({ key, value }));`,
    `  return { ok: true, message: \`${fn}: \${data.length} mục đã xử lý\`, data };`,
  ],
  fix: () => [
    `  // Trước đây: payload undefined làm crash ở đây.`,
    `  const payload = input.payload ?? {};`,
    `  const keys = Object.keys(payload);`,
    `  return { ok: true, message: \`Đã sửa: xử lý \${keys.length} trường an toàn\`, data: keys };`,
  ],
  refactor: () => [
    `  const normalized = normalize(input.payload);`,
    `  return { ok: true, message: 'Refactor xong, hành vi giữ nguyên', data: normalized };`,
  ],
  test: () => [
    `  const checks = Object.values(input.payload).map((v) => v !== undefined);`,
    `  return { ok: checks.every(Boolean), message: \`\${checks.length} kiểm tra\`, data: checks };`,
  ],
  review: () => [
    `  const issues = Object.keys(input.payload).filter((k) => k.startsWith('_'));`,
    `  return { ok: issues.length === 0, message: \`\${issues.length} vấn đề\`, data: issues };`,
  ],
  docs: () => [
    `  return { ok: true, message: 'Xem README để biết cách dùng', data: input.payload };`,
  ],
};

export function generateFiles({ prompt, intent, slug, hardened }: CodegenInput): GeneratedFile[] {
  const P = toPascal(slug);
  const fn = toCamel(slug);
  const safePrompt = prompt.replace(/\*\//g, '* /').replace(/\s+/g, ' ').trim();

  const guard = hardened
    ? [
        `  // Guard thêm sau góp ý của Code Review agent`,
        `  if (!input?.id) {`,
        `    return { ok: false, message: 'Thiếu id' };`,
        `  }`,
      ]
    : [];

  const helper =
    intent === 'refactor'
      ? [
          ``,
          `function normalize(payload: Record<string, unknown>): Record<string, unknown> {`,
          `  return Object.fromEntries(Object.entries(payload).sort(([a], [b]) => a.localeCompare(b)));`,
          `}`,
        ]
      : [];

  const source = [
    `/**`,
    ` * ${P}`,
    ` * Prompt: "${safePrompt}"`,
    ` * Viết bởi General agent · soát bởi Code Review · xác minh bởi Test Runner`,
    ` */`,
    `export interface ${P}Input {`,
    `  id: string;`,
    `  payload: Record<string, unknown>;`,
    `}`,
    ``,
    `export interface ${P}Result {`,
    `  ok: boolean;`,
    `  message: string;`,
    `  data?: unknown;`,
    `}`,
    ``,
    `export function ${fn}(input: ${P}Input): ${P}Result {`,
    ...guard,
    ...BODY[intent](fn),
    `}`,
    ...helper,
    ``,
  ].join('\n');

  const test = [
    `import { describe, expect, it } from 'vitest';`,
    `import { ${fn} } from './${slug}';`,
    ``,
    `describe('${fn}', () => {`,
    `  it('trả về kết quả hợp lệ', () => {`,
    `    const result = ${fn}({ id: 'a1', payload: { x: 1 } });`,
    `    expect(result.message).toBeTypeOf('string');`,
    `  });`,
    ...(hardened
      ? [
          ``,
          `  it('từ chối input thiếu id', () => {`,
          `    expect(${fn}({ id: '', payload: {} }).ok).toBe(false);`,
          `  });`,
        ]
      : []),
    `});`,
    ``,
  ].join('\n');

  const files: GeneratedFile[] = [
    { path: `src/features/${slug}.ts`, language: 'ts', content: source },
    { path: `src/features/${slug}.test.ts`, language: 'ts', content: test },
  ];

  if (intent === 'docs') {
    files.push({
      path: `docs/${slug}.md`,
      language: 'md',
      content: [
        `# ${P}`,
        ``,
        `> ${safePrompt}`,
        ``,
        `## Cách dùng`,
        ``,
        '```ts',
        `import { ${fn} } from './src/features/${slug}';`,
        `${fn}({ id: 'a1', payload: { x: 1 } });`,
        '```',
        ``,
      ].join('\n'),
    });
  }

  return files;
}
