import { describe, expect, it } from 'vitest';
import { ALL_AGENTS, type AgentId } from '../src/sim/agents';
import { DOORS, FURNITURE, roomAt, STATIONS, type StationId, WALLS } from '../src/office2d/layout';
import { NavGrid, officeGrid } from '../src/office2d/nav';
import { isToolCall, OfficeSim, stationForTool, type Walker } from '../src/office2d/sim';

const ids = ALL_AGENTS.map((a) => a.id);

function run(sim: OfficeSim, seconds: number, step = 1 / 30): void {
  for (let t = 0; t < seconds; t += step) sim.update(step);
}

const at = (w: Walker | undefined, station: StationId) => !!w && w.station === station && w.path.length === 0;

describe('office layout', () => {
  const grid = officeGrid();

  it('puts every station slot on a walkable cell inside a room (or the entrance)', () => {
    for (const [station, slots] of Object.entries(STATIONS)) {
      for (const s of slots) {
        expect(grid.walkablePt(s), `${station} @ ${s.x},${s.y}`).toBe(true);
        if (station !== 'entrance') expect(roomAt(s.x, s.y), `${station} @ ${s.x},${s.y}`).toBeDefined();
      }
    }
  });

  it('can reach every station from every desk', () => {
    const homes = [STATIONS.claudeDesk[0], ...ids.filter((i) => i !== 'claude').map((i) => STATIONS[`desk:${i}`][0])];
    for (const home of homes) {
      for (const [station, slots] of Object.entries(STATIONS)) {
        for (const s of slots) expect(grid.findPath(home, s), `${home.x},${home.y} → ${station}`).not.toBeNull();
      }
    }
  });

  it('routes through doors, never through walls', () => {
    const from = STATIONS['desk:explore'][0];
    const to = STATIONS.server[0];
    const path = grid.findPath(from, to)!;
    const pts = [from, ...path];
    for (let i = 1; i < pts.length; i++) expect(grid.lineOfSight(pts[i - 1], pts[i])).toBe(true);
    // Every crossing of the corridor's south wall (y = 420) happens inside a door gap.
    let crossings = 0;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      if ((a.y - 420) * (b.y - 420) > 0) continue;
      const x = a.x + ((420 - a.y) / (b.y - a.y)) * (b.x - a.x);
      crossings++;
      expect(DOORS.some((d) => d.axis === 'h' && d.y === 420 && Math.abs(x - d.x) < d.width / 2)).toBe(true);
    }
    expect(crossings).toBe(1);
  });

  it('has no solid furniture overlapping walls', () => {
    const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
      a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const f of FURNITURE.filter((x) => x.solid && x.kind !== 'whiteboard' && x.kind !== 'tv')) {
      for (const w of WALLS) expect(overlap(f, w), `${f.kind} @ ${f.x},${f.y}`).toBe(false);
    }
  });

  it('A* finds nothing through a sealed wall', () => {
    const g = new NavGrid([{ x: 90, y: 0, w: 20, h: 200 }], 200, 200, 0);
    expect(g.findPath({ x: 20, y: 100 }, { x: 180, y: 100 })).toBeNull();
    const open = new NavGrid([{ x: 90, y: 0, w: 20, h: 150 }], 200, 200, 0);
    const path = open.findPath({ x: 20, y: 100 }, { x: 180, y: 100 })!;
    expect(path.at(-1)).toEqual({ x: 180, y: 100 });
    expect(Math.max(...path.map((p) => p.y))).toBeGreaterThan(150);
  });
});

describe('stationForTool', () => {
  it('sends tools to the matching room', () => {
    expect(stationForTool('Read(main.ts)')).toBe('archive');
    expect(stationForTool('Grep(class LiveTracker)')).toBe('archive');
    expect(stationForTool('Bash(npm run build)')).toBe('server');
    expect(stationForTool('Bash(npm test)')).toBe('qa');
    expect(stationForTool('Bash(Run the vitest suite)')).toBe('qa');
    expect(stationForTool('WebFetch(docs.example.com)')).toBe('library');
    expect(stationForTool('TodoWrite(3 todos)')).toBe('meeting');
    expect(stationForTool('Edit(main.ts)')).toBeNull();
    expect(stationForTool('Đang suy nghĩ…')).toBeNull();
    expect(stationForTool('')).toBeNull();
  });
});

describe('isToolCall', () => {
  it('tells tool calls from task titles', () => {
    expect(isToolCall('Read(main.ts)')).toBe(true);
    expect(isToolCall('github·create_issue(Bug)')).toBe(true);
    expect(isToolCall('TodoWrite')).toBe(true);
    expect(isToolCall('Find tracker')).toBe(false);
    expect(isToolCall('Tìm code liên quan')).toBe(false);
    expect(isToolCall('Agent → Explore')).toBe(false);
  });

  it('a task title does not send an agent anywhere', () => {
    const sim = new OfficeSim(ids);
    const w = sim.get('explore')!;
    sim.setStatus('explore', 'working', 'Find cart code');
    run(sim, 3);
    expect(at(w, 'desk:explore')).toBe(true);
    expect(w.visits).toEqual([]);
  });
});

describe('OfficeSim', () => {
  it('seats everyone at their own desk to start', () => {
    const sim = new OfficeSim(ids);
    expect(at(sim.get('claude'), 'claudeDesk')).toBe(true);
    for (const id of ids.filter((i) => i !== 'claude')) {
      expect(at(sim.get(id), `desk:${id}`)).toBe(true);
      expect(sim.get(id)!.activity).toBe('sit');
    }
  });

  it('a dispatched agent fetches the brief from Claude, then goes to work', () => {
    const sim = new OfficeSim(ids);
    sim.setStatus('explore', 'assigned', '📨 Find cart code');
    sim.setStatus('explore', 'working', 'Grep(cart)');
    const w = sim.get('explore')!;
    run(sim, 0.2);
    expect(w.station).toBe('brief');
    expect(w.activity).toBe('walk');
    // ~1000px to Claude's office, a short briefing, then ~1200px to the archive.
    run(sim, 20);
    expect(at(w, 'archive')).toBe(true);
    expect(w.carrying).toBe(false);
  });

  it('carries the brief back from Claude', () => {
    const sim = new OfficeSim(ids);
    sim.setStatus('plan', 'assigned', '📨 Plan it');
    const w = sim.get('plan')!;
    let sawCarry = false;
    for (let t = 0; t < 14; t += 1 / 30) {
      sim.update(1 / 30);
      if (w.carrying && w.activity === 'walk') sawCarry = true;
    }
    expect(sawCarry).toBe(true);
    expect(at(w, 'desk:plan')).toBe(true);
  });

  it('reports back in Claude’s office when done, then returns to its desk', () => {
    const sim = new OfficeSim(ids);
    const w = sim.get('test')!;
    sim.setStatus('test', 'working', 'Bash(npm test)');
    run(sim, 10);
    expect(at(w, 'qa')).toBe(true);
    sim.setStatus('test', 'done', '✓ 12 passed');
    let reported = false;
    for (let t = 0; t < 20; t += 1 / 30) {
      sim.update(1 / 30);
      if (at(w, 'brief')) reported = true;
    }
    expect(reported).toBe(true);
    expect(at(w, 'desk:test')).toBe(true);
  });

  it('Claude walks to tool rooms and back to the desk', () => {
    const sim = new OfficeSim(ids);
    const c = sim.get('claude')!;
    sim.setStatus('claude', 'working', 'Bash(git status)');
    run(sim, 12);
    expect(at(c, 'server')).toBe(true);
    sim.setStatus('claude', 'thinking', '');
    run(sim, 3);
    expect(at(c, 'server')).toBe(true); // between tool calls: stays put
    sim.setStatus('claude', 'thinking', 'Đang suy nghĩ…');
    run(sim, 12);
    expect(at(c, 'think')).toBe(true);
    sim.setStatus('claude', 'done', 'Xong');
    run(sim, 6);
    expect(at(c, 'claudeDesk')).toBe(true);
  });

  it('never lets two walkers claim the same slot while there is room', () => {
    const sim = new OfficeSim(ids);
    for (const id of ['explore', 'plan', 'general', 'review'] as AgentId[]) sim.setStatus(id, 'working', 'Read(x.ts)');
    run(sim, 12);
    const spots = ['explore', 'plan', 'general', 'review'].map((id) => {
      const w = sim.get(id)!;
      return `${w.x},${w.y}`;
    });
    expect(new Set(spots).size).toBe(4);
    expect(['explore', 'plan', 'general', 'review'].every((id) => at(sim.get(id), 'archive'))).toBe(true);
  });

  it('idle agents take breaks and come back', () => {
    const sim = new OfficeSim(ids, officeGrid(), 3);
    const w = sim.get('guide')!;
    let tookBreak = false;
    for (let t = 0; t < 120; t += 1 / 20) {
      sim.update(1 / 20);
      if (w.station === 'pantry' || w.station === 'lounge') tookBreak = true;
    }
    expect(tookBreak).toBe(true);
    // Work interrupts the break.
    sim.setStatus('guide', 'working', 'WebFetch(example.com)');
    run(sim, 14);
    expect(at(w, 'library')).toBe(true);
  });

  it('a visitor brings your prompt to Claude and leaves', () => {
    const sim = new OfficeSim(ids);
    const v = sim.userPrompt()!;
    expect(v.carrying).toBe(true);
    let visitedClaude = false;
    for (let t = 0; t < 40 && sim.get(v.id); t += 1 / 30) {
      sim.update(1 / 30);
      if (at(sim.get(v.id), 'brief')) visitedClaude = true;
    }
    expect(visitedClaude).toBe(true);
    expect(sim.get(v.id)).toBeUndefined();
  });

  it('still visits each room when tools change faster than it can walk', () => {
    const sim = new OfficeSim(ids);
    const w = sim.get('explore')!;
    // A whole demo task (brief, two tools, done) fires before Explore has taken a step.
    sim.setStatus('explore', 'assigned', '📨 Find code');
    sim.setStatus('explore', 'working', 'Glob(src/**/*.ts)');
    sim.setStatus('explore', 'working', 'Bash(git log)');
    sim.setStatus('explore', 'done', '✓ Found');
    const visited: string[] = [];
    for (let t = 0; t < 60; t += 1 / 30) {
      sim.update(1 / 30);
      if (!w.path.length && w.station && visited.at(-1) !== w.station) visited.push(w.station);
    }
    expect(visited).toEqual(['brief', 'archive', 'server', 'brief', 'desk:explore']);
  });

  it('keeps the backlog of room visits short', () => {
    const sim = new OfficeSim(ids);
    const w = sim.get('review')!;
    for (const tool of ['Read(a)', 'Bash(make)', 'WebFetch(x.io)', 'TodoWrite(2)', 'Bash(npm test)']) sim.setStatus('review', 'working', tool);
    expect(w.errands.filter((e) => e.station !== w.station).length).toBeLessThanOrEqual(3);
    expect(w.errands.at(-1)?.station).toBe('qa');
  });

  it('does not jitter on rapid tool switches', () => {
    const sim = new OfficeSim(ids);
    const w = sim.get('general')!;
    sim.setStatus('general', 'working', 'Read(a.ts)');
    run(sim, 10);
    expect(at(w, 'archive')).toBe(true);
    sim.setStatus('general', 'working', 'Edit(a.ts)');
    sim.update(0.1);
    sim.setStatus('general', 'working', 'Read(b.ts)');
    run(sim, 2);
    expect(at(w, 'archive')).toBe(true);
  });
});
