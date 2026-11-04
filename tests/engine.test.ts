import { describe, expect, it } from 'vitest';
import { Engine, TRAVEL } from '../src/sim/engine';
import { createPlan } from '../src/sim/planner';

describe('schedule', () => {
  it('starts a task only after its dependencies report back', () => {
    const engine = new Engine(createPlan('sửa lỗi đăng nhập'));
    const byId = new Map(engine.schedule.map((s) => [s.task.id, s]));
    for (const s of engine.schedule) {
      for (const d of s.task.deps) expect(s.dispatchAt).toBeGreaterThanOrEqual(byId.get(d)!.reportAt);
      expect(s.start - s.dispatchAt).toBeCloseTo(TRAVEL);
    }
  });

  it('runs review and test in parallel', () => {
    const engine = new Engine(createPlan('Thêm trang giỏ hàng'));
    const review = engine.schedule.find((s) => s.task.id === 'review')!;
    const test = engine.schedule.find((s) => s.task.id === 'test')!;
    expect(review.dispatchAt).toBe(test.dispatchAt);
  });

  it('never gives one agent two overlapping tasks', () => {
    const engine = new Engine(createPlan('fix crash'));
    const general = engine.schedule.filter((s) => s.task.agent === 'general');
    expect(general.length).toBe(2);
    expect(general[1].dispatchAt).toBeGreaterThanOrEqual(general[0].reportAt);
  });
});

describe('Engine', () => {
  it('fires every event exactly once, in time order, ending with complete', () => {
    const engine = new Engine(createPlan('dark mode'));
    const fired = [];
    while (!engine.done) fired.push(...engine.update(0.37));
    expect(fired).toHaveLength(engine.events.length);
    for (let i = 1; i < fired.length; i++) expect(fired[i].t).toBeGreaterThanOrEqual(fired[i - 1].t);
    expect(fired.at(-1)!.kind).toBe('complete');
    expect(engine.progress).toBe(1);
  });

  it('respects speed and pause', () => {
    const engine = new Engine(createPlan('dark mode'));
    engine.speed = 4;
    engine.update(0.5);
    expect(engine.time).toBeCloseTo(2);
    engine.paused = true;
    expect(engine.update(10)).toEqual([]);
    expect(engine.time).toBeCloseTo(2);
  });

  it('finish() returns the remaining events', () => {
    const engine = new Engine(createPlan('dark mode'));
    const first = engine.update(1);
    const rest = engine.finish();
    expect(first.length + rest.length).toBe(engine.events.length);
    expect(engine.done).toBe(true);
  });

  it('reports packets in flight', () => {
    const engine = new Engine(createPlan('dark mode'));
    const explore = engine.schedule[0];
    const mid = explore.dispatchAt + TRAVEL / 2;
    const [packet, ...others] = engine.packets(mid);
    expect(others).toEqual([]);
    expect(packet).toMatchObject({ taskId: 'explore', agent: 'explore', direction: 'out' });
    expect(packet.progress).toBeCloseTo(0.5);
    expect(engine.packets(explore.start + 0.1)).toEqual([]);
    expect(engine.packets(explore.end + TRAVEL / 4)[0].direction).toBe('back');
  });

  it('tracks typing progress of generated files', () => {
    const plan = createPlan('dark mode');
    const engine = new Engine(plan);
    const path = plan.files[0].path;
    expect(engine.fileProgress(path, 0)).toBeNull();
    expect(engine.fileProgress(path, engine.duration)).toBe(1);
  });
});
