export type BackgroundActivityStatus = 'working' | 'idle' | 'challenge';

export type BackgroundActivityOpenTarget =
  | { type: 'browser_session'; sessionId: string }
  | { type: 'app_tool'; toolId: string; title?: string; tabId?: number }
  | { type: 'speech_process'; engine: string; pid: number };

export type BackgroundActivity = {
  id: string;
  chatId: number | null;
  title: string;
  status: BackgroundActivityStatus;
  openTarget: BackgroundActivityOpenTarget;
  image?: string;
  updatedAt: number;
};

export type BackgroundActivitySnapshot = {
  activeChatId: number | null;
  activities: BackgroundActivity[];
};

export type ActiveBackgroundActivityPreview = {
  active: boolean;
  activityId?: string;
  chatId: number | null;
  image?: string;
};

type BackgroundActivityRegistryOptions = {
  emitState: (snapshot: BackgroundActivitySnapshot) => void;
  emitActivePreview: (payload: ActiveBackgroundActivityPreview) => void;
};

const normalizeChatId = (chatId: unknown): number | null => (
  Number.isInteger(chatId) && Number(chatId) > 0 ? Number(chatId) : null
);
const speechProcessPrefix = 'speech-process:';

export function isSpeechProcessActivityId(id: string): boolean {
  return id.startsWith(speechProcessPrefix);
}

export class BackgroundActivityRegistry {
  private readonly activities = new Map<string, BackgroundActivity>();
  private readonly speechProcesses = new Map<string, {
    activity: BackgroundActivity;
    pid: number;
    stop: () => void;
  }>();
  private activeChatId: number | null = null;

  constructor(private readonly options: BackgroundActivityRegistryOptions) {}

  setActiveChatId(chatId: unknown): BackgroundActivitySnapshot {
    this.activeChatId = normalizeChatId(chatId);
    return this.emit();
  }

  get(id: string): BackgroundActivity | undefined {
    return this.activities.get(id);
  }

  setSpeechProcess(engine: string, title: string, pid: number | undefined, stop: () => void): void {
    if (pid === undefined) {
      if (this.speechProcesses.delete(engine)) this.emit(false);
      return;
    }
    this.speechProcesses.set(engine, {
      pid,
      stop,
      activity: {
        id: speechProcessPrefix + engine, chatId: null, title, status: 'working',
        openTarget: { type: 'speech_process', engine, pid }, updatedAt: Date.now(),
      },
    });
    this.emit(false);
  }

  speechProcessIds(): number[] {
    return Array.from(this.speechProcesses.values(), ({ pid }) => pid);
  }

  stopSpeechProcess(engine: string, pid: number): { stopped: boolean } {
    const process = this.speechProcesses.get(engine);
    if (!process || process.pid !== pid) return { stopped: false };
    process.stop();
    return { stopped: true };
  }

  upsert(activity: Omit<BackgroundActivity, 'updatedAt'> & { updatedAt?: number }): BackgroundActivitySnapshot {
    const id = `${activity.id || ''}`.trim();
    if (!id) throw new Error('background_activity_id_required');
    const previous = this.activities.get(id);
    this.activities.set(id, {
      ...previous,
      ...activity,
      id,
      chatId: normalizeChatId(activity.chatId),
      updatedAt: activity.updatedAt ?? Date.now(),
    });
    return this.emit();
  }

  setStatus(
    id: string,
    status: BackgroundActivityStatus,
    details: Partial<Pick<BackgroundActivity, 'chatId' | 'title' | 'image' | 'openTarget'>> = {},
  ): BackgroundActivitySnapshot {
    const previous = this.activities.get(id);
    if (!previous) throw new Error(`background_activity_not_found:${id}`);
    return this.upsert({ ...previous, ...details, status });
  }

  remove(id: string): BackgroundActivitySnapshot {
    this.activities.delete(id);
    return this.emit();
  }

  clear(): BackgroundActivitySnapshot {
    this.activities.clear();
    return this.emit();
  }

  snapshot(): BackgroundActivitySnapshot {
    return {
      activeChatId: this.activeChatId,
      activities: [...this.activities.values(), ...Array.from(this.speechProcesses.values(), ({ activity }) => activity)]
        .filter((activity) => activity.chatId === null || activity.chatId === this.activeChatId)
        .sort((left, right) => right.updatedAt - left.updatedAt),
    };
  }

  private emit(includePreview = true): BackgroundActivitySnapshot {
    const snapshot = this.snapshot();
    this.options.emitState(snapshot);
    if (!includePreview) return snapshot;
    const active = snapshot.activities.find((activity) => activity.status === 'working' && activity.openTarget.type !== 'speech_process');
    this.options.emitActivePreview(active
      ? { active: true, activityId: active.id, chatId: active.chatId, image: active.image }
      : { active: false, chatId: this.activeChatId });
    return snapshot;
  }
}
