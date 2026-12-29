// One scheduler per controller hook. All deadlines use simulation seconds.
type Duration = number | readonly [number, number];
type Task = {
  run: (signal: AbortSignal) => unknown;
  when?: () => boolean;
  priority?: number;
  cooldown?: Duration;
};
type Action = Task & { weight?: number | (() => number); resume?: boolean };
type Reaction = Task & { delay?: number; expires?: number; interrupt?: boolean };
type Offer = (name: string, weight: number, action: Task['run'] | Omit<Action, 'weight'>) => void;
export type Need = {
  initial?: number;
  min?: number;
  max?: number;
  rate?: number;
  thresholds?: readonly { at: number; direction?: 'up' | 'down'; run: (value: number) => void }[];
};
export type BehaviorOptions = {
  traits?: Readonly<Record<string, number>>;
  needs?: Record<string, Need>;
  actions?: Record<string, Action>;
  interval?: Duration;
  repeatPenalty?: number;
  memory?: number;
  ready?: () => boolean;
  clock?: () => number;
  onError?: (error: unknown, name: string) => void;
};

function seconds(value: Duration) {
  const n = typeof value === 'number' ? value : value[0] + Math.random() * (value[1] - value[0]);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

// One meter per declared key. Keep state outside React and read the latest
// callbacks on crossing, so rerenders never reset the simulation.
function meter(name: string, initial: Need, options: () => BehaviorOptions, report: (error: unknown, name: string) => void) {
  const min = Number.isFinite(initial.min) ? initial.min! : 0;
  const max = Math.max(min, Number.isFinite(initial.max) ? initial.max! : 1);
  const clamp = (n: number) => Math.max(min, Math.min(n, max));
  let value = Number.isFinite(initial.initial) ? clamp(initial.initial!) : min;
  let configured = initial.rate;
  let rate = Number.isFinite(configured) ? configured! : 0;
  let notifying = false;
  function set(n: number) {
    if (!Number.isFinite(n)) return;
    const before = value;
    const after = value = clamp(n);
    if (before === after || notifying) return;
    const thresholds = options().needs?.[name]?.thresholds;
    if (!thresholds) return;
    notifying = true;
    try {
      for (const { at, direction, run } of thresholds) {
        if (direction !== 'down' && before < at && after >= at ||
            direction !== 'up' && before > at && after <= at) {
          try { run(after); } catch (error) { report(error, name); }
        }
      }
    } finally { notifying = false; }
  }
  return {
    api: {
      get value() { return value; },
      get ratio() { return max > min ? (value - min) / (max - min) : 0; },
      get rate() { return rate; },
      set,
      add(delta: number) { set(value + delta); },
      setRate(next: number) { if (Number.isFinite(next)) rate = next; },
    },
    advance(dt: number) {
      const next = options().needs?.[name]?.rate;
      if (next !== configured) {
        configured = next;
        rate = Number.isFinite(next) ? next! : 0;
      }
      if (rate) set(value + dt * rate);
    },
    restore(n: number) { if (Number.isFinite(n)) value = clamp(n); },
  };
}

export function createBehavior(options: () => BehaviorOptions, clock: () => number) {
  type Job = { name: string; task: Action; priority: number; dynamic?: boolean };
  type Waiting = Job & { task: Reaction; due: number; until: number };
  const pending = new Map<string, Waiting>();
  const cooldowns = new Map<string, number>();
  const recent: string[] = [];
  let active: (Job & { controller: AbortController }) | undefined;
  let previous: string | undefined;
  let interrupted: { name: string; offered?: Action } | undefined;
  let nextAt = 0;
  let stopped = false;
  const meters = Object.entries(options().needs ?? {}).map(([name, spec]) =>
    [name, meter(name, spec, options, report)] as const);
  const needs = Object.fromEntries(meters.map(([name, m]) => [name, m.api]));
  const noTraits: Readonly<Record<string, number>> = {};
  let sampledAt = meters.length ? clock() : 0;

  function report(error: unknown, name: string) {
    const handler = options().onError;
    if (handler) handler(error, name);
    else console.error('useBehavior', name, error);
  }
  function cancel(name?: string) {
    if (name === undefined || name === interrupted?.name) interrupted = undefined;
    if (name === undefined) pending.clear();
    else pending.delete(name);
    if (active && (name === undefined || name === active.name)) {
      const current = active;
      active = undefined;
      current.controller.abort();
    }
  }
  function cooldown(name: string, duration: Duration) {
    const delay = seconds(duration);
    if (delay) cooldowns.set(name, clock() + delay);
    else cooldowns.delete(name);
  }
  function available(name: string) {
    return clock() >= (cooldowns.get(name) ?? 0);
  }
  function eligible({ name, task }: Job, resume = false) {
    if (!resume && !available(name)) return false;
    try { return !task.when || task.when(); }
    catch (error) { report(error, name); return false; }
  }
  function start(job: Job) {
    const { task, name } = job;
    const current = { ...job, controller: new AbortController() };
    const prior = active;
    if (prior?.task.resume) interrupted = { name: prior.name, offered: prior.dynamic ? prior.task : undefined };
    active = current;
    prior?.controller.abort();
    if (active !== current) return;
    if (task.cooldown !== undefined) cooldown(name, task.cooldown);
    // A cancelled trip can resolve after its replacement has started.
    function finish() { if (active === current) active = undefined; }
    function fail(error: unknown) {
      finish();
      if (!current.controller.signal.aborted) report(error, name);
    }
    try {
      const result = task.run(current.controller.signal);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function')
        Promise.resolve(result).then(finish, fail);
      else finish();
    } catch (error) { fail(error); }
  }
  function choose(build?: (offer: Offer) => void) {
    if (stopped || active || clock() < nextAt) return;
    const { repeatPenalty = 1, interval = 1, actions } = options();
    const pool: (Job & { weight: number })[] = [];
    let total = 0, highest = -Infinity;
    function add(name: string, task: Action) {
      const job = { name, task, priority: task.priority ?? 0 };
      if (job.priority < highest || !eligible(job)) return;
      let weight: number;
      try { weight = typeof task.weight === 'function' ? task.weight() : task.weight ?? 1; }
      catch (error) { report(error, name); return; }
      if (name === previous) weight *= repeatPenalty;
      if (!(weight > 0) || !Number.isFinite(weight)) return;
      if (job.priority > highest) {
        highest = job.priority;
        pool.length = total = 0;
      }
      total += weight;
      pool.push({ ...job, weight });
    }
    try {
      if (build) build((name, weight, action) =>
        add(name, typeof action === 'function' ? { weight, run: action } : { ...action, weight }));
      else for (const [name, task] of Object.entries(actions ?? {})) add(name, task);
    } catch (error) { report(error, 'choose'); }
    const draw = total && Math.random() * total;
    nextAt = clock() + seconds(interval);
    if (!total || active || stopped) return;
    let remaining = draw;
    const selected = pool.find(item => (remaining -= item.weight) <= 0) ?? pool[0];
    previous = selected.name;
    start({ ...selected, dynamic: !!build });
  }
  function step(ready = true) {
    if (stopped) return;
    const now = clock();
    if (meters.length && Number.isFinite(now)) {
      const dt = now - sampledAt;
      sampledAt = now;
      if (dt > 0) for (const entry of meters) entry[1].advance(dt);
    }
    for (const [name, until] of cooldowns) if (now >= until) cooldowns.delete(name);
    let next: Waiting | undefined;
    for (const [name, job] of pending) {
      if (now > job.until) { pending.delete(name); continue; }
      if (!ready || now < job.due || (next && next.priority >= job.priority)) continue;
      if (active && (!job.task.interrupt || job.priority <= active.priority)) continue;
      if (eligible(job)) next = job;
    }
    if (!ready) return;
    if (next) {
      pending.delete(next.name);
      start(next);
      return;
    }
    if (active || (!interrupted && (!options().actions || now < nextAt))) return;
    try { if (options().ready?.() === false) return; }
    catch (error) { report(error, 'ready'); return; }
    if (interrupted !== undefined) {
      // Named actions use their latest definition. A dynamic offer owns its
      // target ID and rechecks it in when/run without rerolling the whole pool.
      const { name, offered } = interrupted;
      interrupted = undefined;
      const task = offered ?? options().actions?.[name];
      if (task?.resume) {
        const job = { name, task, dynamic: !!offered, priority: task.priority ?? 0 };
        if (eligible(job, true)) { start(job); return; }
      }
    }
    if (options().actions) choose();
  }
  function react(name: string, task: Reaction) {
    if (stopped) return;
    const now = clock();
    const job = { name, task, priority: task.priority ?? 1 };
    const delay = seconds(task.delay ?? 0);
    // No lifetime means now or never. An invitation replaces only its own slot.
    pending.delete(name);
    if (task.expires === undefined && !delay) {
      if ((!active || task.interrupt && job.priority > active.priority) && eligible(job)) start(job);
      return;
    }
    pending.set(name, { ...job, due: now + delay, until: task.expires === undefined ? Infinity : now + seconds(task.expires) });
  }
  function remember(key: string) {
    const index = recent.indexOf(key);
    if (index >= 0) recent.splice(index, 1);
    recent.unshift(key);
    recent.length = Math.min(recent.length, Math.max(0, Math.floor(options().memory ?? 8)));
  }
  return {
    api: {
      get traits() { return options().traits ?? noTraits; },
      needs,
      snapshotNeeds() { return Object.fromEntries(meters.map(([name, m]) => [name, m.api.value])); },
      restoreNeeds(values: Record<string, number>) {
        for (const [name, m] of meters) if (Object.prototype.hasOwnProperty.call(values, name)) m.restore(values[name]);
      },
      react, cancel, choose, step, cooldown, available, remember,
      forget() { recent.length = 0; },
      remembers(key: string) { return recent.includes(key); },
      get active() { return active?.name; },
      get lastChoice() { return previous; },
      get nextAt() { return nextAt; },
      set nextAt(value: number) { nextAt = value; },
      get time() { return clock(); },
      pending(name: string) { return pending.has(name); },
    },
    mount() { stopped = false; },
    dispose() { stopped = true; cancel(); },
  };
}
