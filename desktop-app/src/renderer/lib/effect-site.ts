// Stable Chromium site per running extension, shared by its layers. Never use a
// project name or a user-controlled string as a protocol authority.
const sites = new WeakMap<object, EffectSite>();
function newSite() {
  return 'chatter-effect://fx-' + crypto.randomUUID() + '.invalid/';
}
export function effectSite(owner: object) {
  let site = sites.get(owner);
  if (!site) sites.set(owner, site = new EffectSite());
  return site;
}

class EffectSite {
  private url = newSite();
  private restartedAt = -Infinity;
  private listeners = new Set<() => void>();
  private probes = new Map<MessagePort, number>();
  private timer?: number;
  private sequence = 0;
  snapshot = () => this.url;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };
  private replace(url: string) {
    this.url = url;
    this.probes.clear();
    window.clearInterval(this.timer);
    this.timer = undefined;
    for (const notify of this.listeners) notify();
  }
  retry = () => {
    if (this.url) return;
    this.restartedAt = performance.now();
    this.replace(newSite());
  };
  // A probe is a port round trip, independent of the animation clock. Count
  // missed replies rather than elapsed wall time across sleep or host stalls.
  watch(port: MessagePort, stopped: () => void) {
    this.probes.set(port, this.sequence);
    this.timer ??= window.setInterval(() => {
      for (const reply of this.probes.values()) {
        if (this.sequence - reply >= 4) {
          const now = performance.now();
          if (now - this.restartedAt < 60000) {
            this.replace('');
            stopped();
          } else {
            this.restartedAt = now;
            this.replace(newSite());
          }
          return;
        }
      }
      this.sequence++;
      for (const channel of this.probes.keys()) channel.postMessage({ probe: this.sequence });
    }, 1000);
    return () => {
      this.probes.delete(port);
      if (!this.probes.size) {
        window.clearInterval(this.timer);
        this.timer = undefined;
      }
    };
  }
  alive(port: MessagePort, sequence: number) {
    const previous = this.probes.get(port);
    if (previous !== undefined && Number.isSafeInteger(sequence) && sequence > previous && sequence <= this.sequence)
      this.probes.set(port, sequence);
  }
}
