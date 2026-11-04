import type { HookEvent } from './events';
import { type LiveAction, LiveTracker } from './tracker';

export interface Ingested {
  tracker: LiveTracker;
  actions: LiveAction[];
  /** True when this event made a different session the followed one. */
  switched: boolean;
}

/** All sessions seen by the bridge, and which one the viewer is following. */
export class LiveHub {
  readonly sessions = new Map<string, LiveTracker>();
  selected: string | null = null;
  /** Follow whichever session is active most recently, until the user picks one. */
  follow = true;
  private lastSeq = 0;

  ingest(ev: HookEvent): Ingested | null {
    if (!ev || !ev.session_id || ev.seq <= this.lastSeq) return null;
    this.lastSeq = ev.seq;
    let tracker = this.sessions.get(ev.session_id);
    if (!tracker) {
      tracker = new LiveTracker(ev.session_id);
      this.sessions.set(ev.session_id, tracker);
    }
    const actions = tracker.apply(ev);
    let switched = false;
    if (this.selected === null || (this.follow && this.selected !== ev.session_id && ev.hook_event_name !== 'SessionEnd')) {
      switched = this.selected !== ev.session_id;
      this.selected = ev.session_id;
    }
    return { tracker, actions, switched };
  }

  current(): LiveTracker | null {
    return this.selected ? (this.sessions.get(this.selected) ?? null) : null;
  }

  select(id: string | null): void {
    this.follow = id === null;
    if (id) this.selected = id;
    else this.selected = this.latest()?.sessionId ?? null;
  }

  latest(): LiveTracker | null {
    let best: LiveTracker | null = null;
    for (const t of this.sessions.values()) if (!best || t.lastTs > best.lastTs) best = t;
    return best;
  }

  /** Newest first. */
  list(): LiveTracker[] {
    return [...this.sessions.values()].sort((a, b) => b.lastTs - a.lastTs);
  }

  /** Forget everything (e.g. the bridge restarted and its sequence numbers reset). */
  reset(): void {
    this.sessions.clear();
    this.selected = null;
    this.lastSeq = 0;
  }
}
