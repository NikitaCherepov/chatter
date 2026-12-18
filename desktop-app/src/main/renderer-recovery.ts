import type { WebContents } from "electron";

export type RendererRecoveryReason = "watchdog" | "renderer-gone";
export type RendererRecoveryState = {
  safeMode: boolean;
  reason: RendererRecoveryReason | null;
  recoveredAt: number | null;
};

export const normalRendererState: RendererRecoveryState = {
  safeMode: false,
  reason: null,
  recoveredAt: null,
};

/** One monitor per window, armed only while it hosts embedded widget code. */
export class RendererRecovery {
  private interval?: ReturnType<typeof setInterval>;
  private watching = false;
  private paused = false;
  private sequence = 0;
  private answered = 0;
  private state = normalRendererState;

  constructor(
    private contents: WebContents,
    private options: {
      onRecovery: (state: RendererRecoveryState) => void;
      intervalMs?: number;
    },
  ) {}

  getState = (): RendererRecoveryState => ({ ...this.state });
  enableCustomUi = () => {
    this.state = { ...this.state, safeMode: false };
    return this.getState();
  };

  watch() {
    if (this.watching || this.contents.isDestroyed()) return;
    this.watching = true;
    this.contents.on("render-process-gone", this.gone);
    this.contents.once("destroyed", this.dispose);
    this.contents.ipc.on("renderer:alive", this.alive);
    if (!this.paused) this.resume();
  }

  private alive = (event: Electron.IpcMainEvent, sequence: number) => {
    // A reply may be a tick late, but a previous mount cannot reset this watch.
    if (event.senderFrame === this.contents.mainFrame && Number.isSafeInteger(sequence)
      && sequence > this.answered && sequence <= this.sequence) this.answered = sequence;
  };

  private probe = () => {
    if (this.contents.isDestroyed()) return;
    // Count actual unanswered round trips, not elapsed wall time. One long
    // main-process stall or a slow document load cannot exhaust the budget.
    if (this.sequence - this.answered >= 4) {
      void this.fail("watchdog");
      return;
    }
    this.contents.send("renderer:probe", ++this.sequence);
  };

  private gone = () => { void this.fail("renderer-gone"); };

  private async fail(reason: RendererRecoveryReason) {
    if (!this.watching || this.contents.isDestroyed()) return;
    this.dispose();
    this.state = { safeMode: true, reason, recoveredAt: Date.now() };
    try {
      try {
        this.options.onRecovery(this.getState());
      } catch (error) {
        console.error("[renderer-recovery] optional UI cleanup failed", error);
      }
      if (reason !== "renderer-gone") {
        // Wait for the old process to exit before navigating the same window.
        await new Promise<void>((resolve) => {
          const finish = () => {
            clearTimeout(timer);
            this.contents.removeListener("render-process-gone", finish);
            resolve();
          };
          const timer = setTimeout(finish, 1000);
          this.contents.once("render-process-gone", finish);
          try {
            this.contents.forcefullyCrashRenderer();
          } catch {
            finish();
          }
        });
      }
      // Safe mode prevents a reload loop. Only an explicit retry mounts widgets again.
      if (!this.contents.isDestroyed()) this.contents.reload();
    } catch (error) {
      console.error("[renderer-recovery] recovery failed", error);
    }
  }

  pause = () => {
    this.paused = true;
    clearInterval(this.interval);
    this.interval = undefined;
  };
  resume = () => {
    this.paused = false;
    if (!this.watching || this.interval) return;
    this.answered = this.sequence;
    this.interval = setInterval(this.probe, this.options.intervalMs ?? 3000);
  };
  dispose = () => {
    if (!this.watching) return;
    this.watching = false;
    clearInterval(this.interval);
    this.interval = undefined;
    this.contents.removeListener("render-process-gone", this.gone);
    this.contents.removeListener("destroyed", this.dispose);
    this.contents.ipc.removeListener("renderer:alive", this.alive);
  };
}
