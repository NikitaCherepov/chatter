import type { WebContents } from "electron";

export type RendererRecoveryReason =
  "watchdog" | "renderer-gone" | "startup-timeout";
export type RendererRecoveryState = {
  safeMode: boolean;
  reason: RendererRecoveryReason | null;
  recoveredAt: number | null;
};

/** Owned by Electron main: a blocked renderer cannot block its own recovery timer. */
export class RendererRecovery {
  private interval?: ReturnType<typeof setInterval>;
  private deadline?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private loaded = false;
  private paused = false;
  private disposed = false;
  private recovering = false;
  private ownTermination = false;
  private automaticRestarts = 0;
  private state: RendererRecoveryState = {
    safeMode: false,
    reason: null,
    recoveredAt: null,
  };

  constructor(
    private contents: WebContents,
    private options: {
      onRecovery: (state: RendererRecoveryState) => void;
      requestRestart: () => Promise<boolean>;
      intervalMs?: number;
      timeoutMs?: number;
      startupMs?: number;
    },
  ) {
    contents.on("did-start-loading", this.loading);
    contents.on("did-finish-load", this.ready);
    contents.on("render-process-gone", this.gone);
    contents.on("unresponsive", this.probe);
    contents.on("destroyed", this.dispose);
    this.loading();
  }

  getState = (): RendererRecoveryState => ({ ...this.state });
  enableCustomUi = () => {
    this.state = { ...this.state, safeMode: false };
    return this.getState();
  };

  private clear() {
    this.generation++;
    clearInterval(this.interval);
    clearTimeout(this.deadline);
    this.interval = undefined;
    this.deadline = undefined;
  }
  private loading = () => {
    this.clear();
    this.loaded = false;
    if (this.disposed || this.paused) return;
    this.deadline = setTimeout(() => {
      void this.fail("startup-timeout");
    }, this.options.startupMs ?? 30000);
  };
  private ready = () => {
    this.clear();
    this.loaded = true;
    this.ownTermination = false;
    if (this.disposed || this.paused) return;
    this.interval = setInterval(this.probe, this.options.intervalMs ?? 3000);
  };
  private probe = () => {
    if (
      this.disposed ||
      this.paused ||
      this.recovering ||
      !this.loaded ||
      this.deadline ||
      this.contents.isDestroyed()
    )
      return;
    const generation = this.generation;
    this.deadline = setTimeout(() => {
      void this.fail("watchdog");
    }, this.options.timeoutMs ?? 10000);
    // Same health check as isolated shells. No application data/code is evaluated.
    void this.contents
      .executeJavaScript("void 0")
      .then(() => {
        if (this.generation !== generation || this.disposed) return;
        clearTimeout(this.deadline);
        this.deadline = undefined;
      })
      .catch(() => {
        if (this.generation === generation && !this.disposed)
          void this.fail("renderer-gone");
      });
  };
  private gone = () => {
    if (this.ownTermination) {
      this.ownTermination = false;
      return;
    }
    if (!this.paused && !this.disposed) void this.fail("renderer-gone");
  };
  private async fail(reason: RendererRecoveryReason) {
    if (
      this.disposed ||
      this.paused ||
      this.recovering ||
      this.contents.isDestroyed()
    )
      return;
    this.recovering = true;
    this.clear();
    this.loaded = false;
    this.state = { safeMode: true, reason, recoveredAt: Date.now() };
    try {
      try {
        this.options.onRecovery(this.getState());
      } catch (error) {
        console.error("[renderer-recovery] optional UI cleanup failed", error);
      }
      if (reason !== "renderer-gone") {
        this.ownTermination = true;
        // Termination is asynchronous. Reloading before the old renderer exits
        // can leave the replacement navigation stuck in the dying process.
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
      // One automatic retry per window lifetime. Repeated failures require a
      // native main-process dialog; a broken app cannot spin in a reload loop.
      const restart =
        this.automaticRestarts === 0 || (await this.options.requestRestart());
      if (this.disposed || this.contents.isDestroyed()) return;
      if (restart) {
        this.automaticRestarts++;
        this.contents.reload();
      }
    } catch (error) {
      console.error("[renderer-recovery] recovery failed", error);
    } finally {
      this.recovering = false;
    }
  }

  pause = () => {
    this.paused = true;
    this.clear();
  };
  resume = () => {
    if (!this.paused || this.disposed) return;
    this.paused = false;
    if (this.loaded) this.ready();
    else this.loading();
  };
  dispose = () => {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.contents.removeListener("did-start-loading", this.loading);
    this.contents.removeListener("did-finish-load", this.ready);
    this.contents.removeListener("render-process-gone", this.gone);
    this.contents.removeListener("unresponsive", this.probe);
    this.contents.removeListener("destroyed", this.dispose);
  };
}
