import { describe, expect, it } from 'vitest';
import { createPlan, detectIntent, extractSubject } from '../src/sim/planner';
import { toSlug } from '../src/sim/text';

describe('detectIntent', () => {
  it.each([
    ['Sửa lỗi đăng nhập bị crash', 'fix'],
    ['fix the login bug', 'fix'],
    ['Thêm trang giỏ hàng', 'feature'],
    ['refactor payment module', 'refactor'],
    ['viết tài liệu cho API', 'docs'],
    ['review pull request auth', 'review'],
    ['add tests for cart', 'test'],
    ['dark mode', 'feature'],
  ])('%s → %s', (prompt, intent) => {
    expect(detectIntent(prompt)).toBe(intent);
  });

  it('does not match keywords inside other words', () => {
    expect(detectIntent('address book')).toBe('feature');
    expect(detectIntent('debugger panel')).toBe('feature');
  });
});

describe('extractSubject / slug', () => {
  it('drops stop words and intent words', () => {
    expect(extractSubject('Thêm trang giỏ hàng cho tôi')).toEqual(['trang', 'giỏ', 'hàng']);
  });

  it('builds an ascii slug from Vietnamese', () => {
    expect(toSlug(['đăng', 'nhập'])).toBe('dang-nhap');
    expect(toSlug([])).toBe('feature');
  });
});

describe('createPlan', () => {
  it('always explores, plans, implements, reviews and tests', () => {
    const plan = createPlan('Thêm trang giỏ hàng');
    const agents = plan.tasks.map((t) => t.agent);
    expect(agents).toEqual(expect.arrayContaining(['explore', 'plan', 'general', 'review', 'test']));
  });

  it('schedules a fix round for bug prompts', () => {
    const plan = createPlan('sửa lỗi đăng nhập');
    expect(plan.needsFix).toBe(true);
    expect(plan.tasks.map((t) => t.id)).toEqual(expect.arrayContaining(['fix', 'retest']));
    expect(plan.files[0].content).toContain('Guard thêm sau góp ý');
  });

  it('consults the docs guide when the prompt mentions an API', () => {
    const plan = createPlan('thêm client cho Claude API');
    expect(plan.tasks.some((t) => t.agent === 'guide')).toBe(true);
    expect(plan.tasks.find((t) => t.id === 'plan')!.deps).toContain('guide');
  });

  it('only references dependencies that exist earlier', () => {
    for (const prompt of ['a', 'fix x', 'docs y', 'refactor z', 'test w', 'review v']) {
      const plan = createPlan(prompt);
      const seen = new Set<string>();
      for (const t of plan.tasks) {
        t.deps.forEach((d) => expect(seen.has(d)).toBe(true));
        seen.add(t.id);
      }
    }
  });

  it('writes every generated file in some step', () => {
    const plan = createPlan('viết docs cho thư viện upload');
    const written = plan.tasks.flatMap((t) => t.steps.map((s) => s.file).filter(Boolean));
    expect(written.sort()).toEqual(plan.files.map((f) => f.path).sort());
  });

  it('is deterministic', () => {
    expect(createPlan('dark mode toggle')).toEqual(createPlan('dark mode toggle'));
  });

  it('falls back on an empty prompt', () => {
    const plan = createPlan('   ');
    expect(plan.slug).toBe('feature');
    expect(plan.files[0].content).toContain('export function feature(');
  });

  it('generates a valid identifier when the subject starts with a digit', () => {
    const plan = createPlan('thêm 2fa');
    expect(plan.files[0].content).toMatch(/export function f2fa\(/);
  });
});
