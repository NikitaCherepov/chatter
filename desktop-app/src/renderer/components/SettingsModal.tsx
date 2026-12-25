import { Loader } from './Loader';
import { backdropVariants, modalContentVariants, modalVariants } from '../lib/dialog-motion';
import { ChatVideoWallpaper } from './VideoWallpaper';
import {useUtilityGeneration,isGenerationCanceled} from '../lib/use-utility-generation';
import {UtilityGeneration} from './UtilityGeneration';
import { SegmentedControl } from './SegmentedControl';
import { readAnimationPreferences } from '../lib/animation-preferences';
import { animationOptions, APP_SETTING_KEYS } from '../lib/app-settings-fields';
import type { ChatLayoutProfile } from '../lib/chat-layout-schema';
import type { ChatLayouts } from '../lib/chat-layout-service';
import { useVirtualRows, VirtualRowsContext } from './VirtualRows';
import {ThemeEffectsControls} from './ThemeEffectsControls';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { useSettingsQueries } from '../lib/useSettingsQueries';
import appLayout from './AppSettings.module.scss';
import settingsRows from './RestrictionsSettings.module.scss';
import switchStyles from './MemoryPopover.module.scss';
import { useFeatureFlags } from '../lib/useFeatureFlags';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { queryOptions, useMutation, useMutationState, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, AnimatePresence, useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { diffLines } from 'diff';
import { toast } from 'sonner';
import { useAuth } from '../lib/auth';
import * as api from '../lib/api';
import { PromptCatalog, PromptSelection } from './PromptCatalog';
import promptStyles from './PromptCatalog.module.scss';
import { getTtsModels, getTtsSettings, isLocalSpeechEngine, isLocalTtsModel, setTtsSettings, supportsParallelSpeech, ttsPreview, getVoicesForModel, fetchRemoteTtsProviders, fetchLocalTtsModels } from '../lib/tts';
import type { TtsModel, TtsSettings } from '../lib/tts';
import { DEFAULT_LOCAL_VOICE, DOWNLOADABLE_SPEECH_IDS, isDownloadableSpeechId, type DownloadableSpeechId } from '../../main/local-speech-catalog';
import type { SpeechModelStatus } from '../../main/speech-models';
import { ModelActionButton } from './ModelActionButton';
import voiceStyles from './VoiceSettings.module.scss';
import { getRenderPerfLevel, type RenderPerfLevel } from '../lib/renderPerf';
import { getThemePreference, getThemeSchedule, type ThemePreference } from '../lib/theme';
import { parsePromptSections, serializePromptSections, type PromptSectionKey, type PromptSections } from '../lib/promptSections';
import { Select } from './Select';
import { TimePicker } from './TimePicker';
import type { SelectOption } from './Select';
import {
  getDetectedSystemLanguage,
  getLanguageDisplayName,
  getLanguagePreference,
  isLanguagePreference,
  SUPPORTED_LANGUAGES,
  type LanguagePreference,
} from '../i18n';
import Slider from './Slider';
import Checkbox from './Checkbox';
import { QuotaWidget } from './QuotaWidget';
import limitsStyles from './SettingsLimits.module.scss';
import agentsStyles from './AgentsSettings.module.scss';
import telegramIcon from '../assets/integrations/telegram.webp';
import { AccountModelControls } from './ChatModelControls';
import type { useModelCatalog } from '../lib/use-chat-models';
import s from './SettingsModal.module.scss';
import a from './AccountSettings.module.scss';
import { AvatarImage } from './AvatarImage';
import { Icon } from './Icon';
import { ConfirmDialog } from './ConfirmDialog';
import { SettingsNavigation } from './SettingsNavigation';
import { SettingsAssistant } from './SettingsAssistant';
import type { SettingsSection as Section, SettingsSearchResult } from '../lib/settings-navigation';
import { useSettingsSearchTarget } from '../lib/useSettingsSearchTarget';
import { APP_SETTINGS_CHANGED, saveAppLanguage, saveAppLocalSetting, saveAppUiSettings, setAppZoomPercent,
  ZOOM_STEP_PCT, ZOOM_MIN_PCT, ZOOM_MAX_PCT, zoomLevelToPercent, clampZoomPct } from '../lib/app-settings';

import { lazyView } from './LazyView';

const ChatLayoutPanel = lazyView(() => import('./ChatLayoutPanel').then(m => m.ChatLayoutPanel));
const WidgetsPanel = lazyView(() => import('./WidgetsPanel').then(m => m.WidgetsPanel));
const AppearancePanel = lazyView(() => import('./AppearancePanel').then(m => m.AppearancePanel));
const GlobalMemorySettings = lazyView(() => import('./GlobalMemorySettings').then(m => m.GlobalMemorySettings));
const IntuitionSettings = lazyView(() => import('./IntuitionSettings').then(m => m.IntuitionSettings));
const AutoConfirmationSettings = lazyView(() => import('./AutoConfirmationSettings').then(m => m.AutoConfirmationSettings));
const MacroSettings = lazyView(() => import('./MacroSettings').then(m => m.MacroSettings));
const PCSettings = lazyView(() => import('./PCSettings').then(m => m.PCSettings));
const McpSettings = lazyView(() => import('./McpSettings').then(m => m.McpSettings));
const SkillSettings = lazyView(() => import('./SkillSettings').then(m => m.SkillSettings));
const BrowserSettings = lazyView(() => import('./BrowserSettings').then(m => m.BrowserSettings));
const ServerSettings = lazyView(() => import('./ServerSettings').then(m => m.ServerSettings));
const RunbookSettings = lazyView(() => import('./RunbookSettings').then(m => m.RunbookSettings));
const StorageSettings = lazyView(() => import('./StorageSettings').then(m => m.StorageSettings));
const AgentSessions = lazyView(() => import('./AgentSessions').then(m => m.AgentSessions));
const SshKeySettings = lazyView(() => import('./SshKeySettings').then(m => m.SshKeySettings));
const SmartHomeSettings = lazyView(() => import('./SmartHomeSettings').then(m => m.SmartHomeSettings));
const MailSettings = lazyView(() => import('./MailSettings').then(m => m.MailSettings));
const RestrictionsSettings = lazyView(() => import('./RestrictionsSettings').then(m => m.RestrictionsSettings));
const SubagentModelSettings = lazyView(() => import('./SubagentModelSettings/SubagentModelSettings').then(m => m.SubagentModelSettings));
const ModelGenerationSettings = lazyView(() => import('./ModelGenerationSettings').then(m => m.ModelGenerationSettings));
const ChatGptSettings = lazyView(() => import('./ChatGptSettings').then(m => m.ChatGptSettings));
const LearningSettings = lazyView(() => import('./LearningSettings').then(m => m.LearningSettings));
const AboutSettings = lazyView(() => import('./AboutSettings/AboutSettings').then(m => m.AboutSettings));
const DictationSettings = lazyView(() => import('./DictationSettings').then(m => m.DictationSettings));
const AccountPersonaCards = lazyView(() => import('./AccountPersonaCards').then(m => m.AccountPersonaCards));
const ThemePackagesSetting = lazyView(() => import('./ThemePackagesSetting').then(m => m.ThemePackagesSetting));
const WakeWordSettings = lazyView(() => import('./WakeWordSettings').then(m => m.WakeWordSettings));
const TtsVoicePicker = lazyView(() => import('./TtsVoicePicker').then(m => m.TtsVoicePicker));
const LinkTelegramModal = lazyView(() => import('./LinkTelegramModal').then(m => m.LinkTelegramModal));
const PlayerInstructionsEditor = lazyView(() => import('./PlayerInstructionsEditor').then(m => m.PlayerInstructionsEditor));
const SillyTavernBackupImportDialog = lazyView(() => import('./SillyTavernBackupImportDialog').then(m => m.SillyTavernBackupImportDialog));
const SillyTavernChatImportDialog = lazyView(() => import('./SillyTavernChatImportDialog').then(m => m.SillyTavernChatImportDialog));
const PersonaImportDialog = lazyView(() => import('./PersonaImportDialog').then(m => m.PersonaImportDialog));
const PromptImageCropDialog = lazyView(() => import('./PromptImageCropDialog').then(m => m.PromptImageCropDialog));
const CharacterCardImportDialog = lazyView(() => import('./CharacterCardImportDialog').then(m => m.CharacterCardImportDialog));

const sectionPreloads: Partial<Record<Section, () => void>> = {
  chatLayout: ChatLayoutPanel.preload,
  widgets: WidgetsPanel.preload,
  themes: AppearancePanel.preload,
  shells: AppearancePanel.preload,
  memory: GlobalMemorySettings.preload,
  intuition: IntuitionSettings.preload,
  autoConfirmation: AutoConfirmationSettings.preload,
  macros: MacroSettings.preload,
  pc: PCSettings.preload,
  mcp: McpSettings.preload,
  skills: SkillSettings.preload,
  browser: BrowserSettings.preload,
  servers: ServerSettings.preload,
  runbooks: RunbookSettings.preload,
  storage: StorageSettings.preload,
  agentSessions: AgentSessions.preload,
  sshkeys: SshKeySettings.preload,
  smart_home: SmartHomeSettings.preload,
  mail: MailSettings.preload,
  restrictions: RestrictionsSettings.preload,
  agents: SubagentModelSettings.preload,
  models: ModelGenerationSettings.preload,
  admin: ChatGptSettings.preload,
  learning: LearningSettings.preload,
  about: AboutSettings.preload,
  voice: DictationSettings.preload,
  personas: AccountPersonaCards.preload,
};

type Props = {
  onClose: () => void;
  initialSection?: Section;
  initialTarget?: SettingsSearchResult;
  widgetProjectId?: string;
  layoutProfileId?: string;
  chatLayouts: ChatLayouts;
  modelCatalog: ReturnType<typeof useModelCatalog>;
  onEditLayout: (profile: ChatLayoutProfile) => void;
  initialAppearanceDraft?: AppearanceProfile;
  onAppearancePreview?: (profile: AppearanceProfile) => void;
  onAccountChanged?: () => void | Promise<void>;
  onOpenStorageMessage?: (chatId: number, messageId?: number) => void | Promise<void>;
  onChatCreated?: (chatId: number) => void | Promise<void>;
  onAskMcpHelp?: (message: string) => Promise<void>;
  /** Called when the user changed their password or login and server tokens
   *  were revoked — the parent must force a sign-out and close the modal. */
  onAuthInvalidated?: () => void;
};


const CUSTOM_PROMPT_ID = -1;
const NEW_PERSONA_ID = -1;

type PersonaInfo = {
  id: number;
  name: string;
  description: string;
  core_memory: string;
  image_url: string | null;
  allow_core_memory_update: number;
  is_primary: number;
  is_default: number;
};


const COMMON_TIMEZONE_OFFSETS = [
  -12, -11, -10, -9.5, -9, -8, -7, -6, -5, -4, -3.5, -3, -2, -1,
  0, 1, 2, 3, 3.5, 4, 4.5, 5, 5.5, 5.75, 6, 6.5, 7, 8, 8.75,
  9, 9.5, 10, 10.5, 11, 12, 12.75, 13, 13.75, 14,
];

const normalizeTimezoneOffset = (offset: number) => Math.min(14, Math.max(-12, Math.round(offset * 4) / 4));

const formatTimezoneOffset = (offset: number) => {
  const sign = offset >= 0 ? '+' : '-';
  const absolute = Math.abs(offset);
  const hours = Math.floor(absolute);
  const minutes = Math.round((absolute - hours) * 60);
  return `UTC${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
};



const windowsStartupKey = ['windows-startup'] as const;

function WindowsStartupSetting() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const startup = useQuery({
    queryKey: windowsStartupKey,
    queryFn: () => window.electronAPI.getWindowsStartup(),
    networkMode: 'always',
    retry: false,
  });
  const change = useMutation({
    mutationFn: (enabled: boolean) => window.electronAPI.setWindowsStartup(enabled),
    networkMode: 'always',
    onSuccess: enabled => client.setQueryData(windowsStartupKey, enabled),
    onError: () => {
      toast.error(t('settings.app.startupError'));
      void startup.refetch();
    },
  });
  const { refetch } = startup;
  useEffect(() => {
    const refresh = () => { void refetch(); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refetch]);
  return (
    <section className={settingsRows.group}>
      <h3>{t('settings.app.startup')}</h3>
      <div className={settingsRows.row}>
        <div className={settingsRows.text}>
          <label htmlFor="app-start-at-login" className={settingsRows.label}>{t('settings.app.startAtLogin')}</label>
          {startup.data === null && <p>{t('settings.app.startupInstalledOnly')}</p>}
          {startup.isError && <p role="alert">{t('settings.app.startupError')}{' '}
            <button type="button" className={settingsRows.details} onClick={() => void refetch()}>{t('common.tryAgain')}</button>
          </p>}
        </div>
        <button id="app-start-at-login" type="button" role="switch" aria-checked={startup.data === true}
          className={`${switchStyles.toggle} ${startup.data ? switchStyles.toggleActive : ''}`}
          disabled={typeof startup.data !== 'boolean' || startup.isError || change.isPending}
          onClick={() => change.mutate(!startup.data)}><span /></button>
      </div>
    </section>
  );
}

function ThemesPanel({ children }: { children: React.ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const viewport = useVirtualRows(scroller, 'themes', true);
  return <div ref={scroller} className={s.panel}>
    <VirtualRowsContext.Provider value={viewport}>{children}</VirtualRowsContext.Provider>
  </div>;
}

type LocalVoicePackageAction = { modelId: DownloadableSpeechId } & (
  { action: 'install'; activeAtStart: string } | { action: 'cancel' | 'remove' }
);

const localVoicePackageActionKey = ['tts', 'local-voice-package-action'] as const;
const localVoiceStatusKey = (modelId: DownloadableSpeechId) => ['tts', 'local-voice-package', modelId] as const;

function findTtsFallback(models: TtsModel[]): { modelId: string; voiceId: string } | undefined {
  const model = models.find(item => item.id === DEFAULT_LOCAL_VOICE.modelId && item.voices.length > 0)
    ?? models.find(item => item.id === 'builtin' && item.voices.length > 0);
  if (!model) return;
  const voice = model.voices.find(item => model.id === DEFAULT_LOCAL_VOICE.modelId && item.id === DEFAULT_LOCAL_VOICE.voiceId) ?? model.voices[0];
  return { modelId: model.id, voiceId: voice.id };
}

export function SettingsModal({
  onClose, chatLayouts, modelCatalog, onEditLayout, initialAppearanceDraft, onAppearancePreview, initialSection, initialTarget, widgetProjectId, layoutProfileId,
  onAccountChanged, onChatCreated, onOpenStorageMessage, onAuthInvalidated, onAskMcpHelp,
}: Props) {
  const { user, setUser } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin = user?.is_admin === 1 || user?.role === 'admin';
  const { t, i18n } = useTranslation();
  const present = useIsPresent();
  const [headerReady, setHeaderReady] = useState(false);
  const [section, setSection] = useState<Section>(initialAppearanceDraft ? (initialAppearanceDraft.shell ? 'shells' : 'themes')
    : initialSection === 'admin' && !isAdmin ? 'account' : initialSection ?? 'account');
  const [importedProfile, setImportedProfile] = useState<AppearanceProfile>();
  const profileDraft = importedProfile ?? initialAppearanceDraft;
  const openImportedProfile = (profile: AppearanceProfile) => {
    setImportedProfile(profile);
    setSection(profile.shell ? 'shells' : 'themes');
    selectTarget();
  };
  const { panelRef, selectTarget, unavailable } = useSettingsSearchTarget(section);
  const selectSettingsSection = (next: Section, result?: SettingsSearchResult) => {
    if (next !== section) setImportedProfile(undefined);
    setSection(next);
    selectTarget(result);
  };
  const appScope = JSON.stringify([api.API_BASE, user?.id]);
  const appScopeRef = useRef<string | null>(appScope); appScopeRef.current = appScope;
  useEffect(() => { appScopeRef.current = appScope; return () => { appScopeRef.current = null; }; }, [appScope]);
  useEffect(() => {
    if (initialAppearanceDraft) return;
    if (!initialSection || initialSection === 'admin' && !isAdmin) return;
    setImportedProfile(undefined);
    setSection(initialSection); selectTarget(initialTarget);
  }, [initialAppearanceDraft, initialSection, initialTarget, isAdmin]);

  // Account
  const [nameValue, setNameValue] = useState('');
  const [saving, setSaving] = useState(false);
  const detectedTimezoneOffset = useMemo(
    () => normalizeTimezoneOffset(-new Date().getTimezoneOffset() / 60),
    [],
  );
  const [timezoneValue, setTimezoneValue] = useState('');
  const [timezoneSaving, setTimezoneSaving] = useState(false);
  const timezoneOptions = useMemo<SelectOption[]>(() => {
    const offsets = COMMON_TIMEZONE_OFFSETS.includes(detectedTimezoneOffset)
      ? COMMON_TIMEZONE_OFFSETS
      : [...COMMON_TIMEZONE_OFFSETS, detectedTimezoneOffset].sort((a, b) => a - b);
    return offsets.map(offset => ({
      value: String(offset),
      label: formatTimezoneOffset(offset),
      hint: offset === detectedTimezoneOffset ? t('settings.account.timezoneDevice') : undefined,
    }));
  }, [detectedTimezoneOffset, t]);
  // Password & login change — keep separate states so the two forms do not
  // interact (clearing one must not clear the other).
  const [pwdCurrent, setPwdCurrent] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loginCurrent, setLoginCurrent] = useState('');
  const [newLogin, setNewLogin] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [loginSaving, setLoginSaving] = useState(false);

  // Prompt
  const [prompts, setPrompts] = useState<api.PromptInfo[]>([]);
  const [customPrompts, setCustomPrompts] = useState<api.CustomPromptInfo[]>([]);
  const [selectedPromptId, setSelectedPromptId] = useState<number | null>(null);
  const [pendingPromptSelection, setPendingPromptSelection] = useState<number | null>(null);
  const promptSelectionRef = useRef(false);
  const [customContent, setCustomContent] = useState('');
  const [promptName, setPromptName] = useState('');
  const [promptDesc, setPromptDesc] = useState('');
  const [promptEditorMode, setPromptEditorMode] = useState<'usual' | 'advanced'>('usual');
  const [promptSections, setPromptSections] = useState<PromptSections>(() => parsePromptSections(''));
  const [promptImageUrl, setPromptImageUrl] = useState<string | null>(null);
  const [pendingPromptImage, setPendingPromptImage] = useState<{ base64: string; mimeType: string; previewUrl: string } | null>(null);
  const [promptImageCropSource, setPromptImageCropSource] = useState<string | null>(null);
  const [promptImageRemoved, setPromptImageRemoved] = useState(false);
  const promptImageInputRef = useRef<HTMLInputElement>(null);
  /** Plan-derived custom prompt limit; 20000 fallback until the server responds. */
  const [maxPromptLength, setMaxPromptLength] = useState(20000);
  const [promptSaving, setPromptSaving] = useState(false);
  const [promptDeleting, setPromptDeleting] = useState(false);
  const [characterCardReading, setCharacterCardReading] = useState(false);
  const [characterCardImporting, setCharacterCardImporting] = useState(false);
  const [characterChatStarting, setCharacterChatStarting] = useState(false);
  const [characterCardDialog, setCharacterCardDialog] = useState<{
    file: api.CharacterCardFile;
    preview: api.CharacterCardPreview;
    imageUrl: string | null;
  } | null>(null);
  const characterCardInputRef = useRef<HTMLInputElement>(null);
  const [lastImportedPrompt, setLastImportedPrompt] = useState<{ id: number; name: string } | null>(null);

  // AI prompt generation
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiDetail, setAiDetail] = useState<string>('medium');
  const [aiGenerating, setAiGenerating] = useState(false);
  const promptGeneration = useUtilityGeneration(JSON.stringify([appScope, section, selectedPromptId]));
  const [aiGenerated, setAiGenerated] = useState<string | null>(null);

  // App zoom (stored as honest percentages)
  const [zoomPct, setZoomPct] = useState(100);
  const [zoomEditing, setZoomEditing] = useState(false);
  const [zoomInputValue, setZoomInputValue] = useState('100');

  // Voice / TTS
  const [ttsModels, setTtsModels] = useState(() => getTtsModels());
  const [ttsSettings, setTtsSettingsState] = useState<TtsSettings>(() => getTtsSettings());
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const previewRequest = useRef<AbortController | null>(null);
  const [localVoicesLoading, setLocalVoicesLoading] = useState(false);
  const [localVoicesReady, setLocalVoicesReady] = useState(false);
  const [remoteProvidersReady, setRemoteProvidersReady] = useState(false);
  const [localVoicePreview, setLocalVoicePreview] = useState<DownloadableSpeechId | null>(null);
  const localVoicePreviewRef = useRef<DownloadableSpeechId | null>(null);
  const pendingLocalVoiceActions = useMutationState({
    filters: { mutationKey: localVoicePackageActionKey, status: 'pending' },
    select: mutation => mutation.state.variables as LocalVoicePackageAction,
  });
  const localVoiceStatuses = useQueries({
    queries: DOWNLOADABLE_SPEECH_IDS.map(modelId => queryOptions({
      queryKey: localVoiceStatusKey(modelId),
      queryFn: () => window.electronAPI.localVoicePackageStatus(modelId),
      enabled: section === 'voice' && typeof window.electronAPI?.localVoicePackageStatus === 'function',
      networkMode: 'always',
      refetchInterval: query => query.state.data?.downloading
        || pendingLocalVoiceActions.some(item => item.modelId === modelId && item.action === 'install') ? 750 : false,
    })),
  });

  const localModelIsUsable = useCallback((modelId: string): boolean => {
    if (!isDownloadableSpeechId(modelId)) return true;
    const status = queryClient.getQueryData<SpeechModelStatus>(localVoiceStatusKey(modelId));
    const removing = queryClient.isMutating({
      mutationKey: localVoicePackageActionKey,
      predicate: mutation => {
        const item = mutation.state.variables as LocalVoicePackageAction | undefined;
        return item?.modelId === modelId && item.action === 'remove';
      },
    }) > 0;
    return status?.installed === true && status.runtimeAvailable !== false && !removing;
  }, [queryClient]);

  const localVoicePackage = useMutation({
    mutationKey: localVoicePackageActionKey,
    mutationFn: ({ action, modelId }: LocalVoicePackageAction) => window.electronAPI.localVoicePackageAction(modelId, action),
    networkMode: 'always',
    onSuccess: (_, item) => {
      if (item.action === 'cancel') return;
      const current = getTtsSettings();
      if (item.action === 'install') {
        if (localVoicePreviewRef.current === item.modelId && current.modelId === item.activeAtStart) applyTtsModel(item.modelId);
        return;
      }
      if (item.action !== 'remove' || current.modelId !== item.modelId) return;
      const fallback = findTtsFallback(getTtsModels());
      if (fallback) setTtsSettings({ ...current, ...fallback });
    },
    onError: (error: Error, { action }) => {
      if (error.message.includes('speech_download_cancelled')) return;
      const key = error.message.includes('speech_model_in_use') ? 'localVoiceModelInUse'
        : action === 'install' ? 'localVoiceInstallFailed' : action === 'remove' ? 'localVoiceRemoveFailed' : 'localVoiceCancelFailed';
      toast.error(t(`settings.voice.${key}`), { description: error.message });
    },
    onSettled: async (_, __, { modelId }) => {
      await queryClient.invalidateQueries({ queryKey: localVoiceStatusKey(modelId) });
      window.dispatchEvent(new Event('chatter-local-voice-packages-changed'));
    },
  });

  useEffect(() => {
    const sync = () => setTtsSettingsState(getTtsSettings());
    window.addEventListener('chatter-voice-settings-changed', sync);
    return () => window.removeEventListener('chatter-voice-settings-changed', sync);
  }, []);

  useEffect(() => {
    if (section !== 'voice') {
      setLocalVoicePreview(null);
      setPreviewPlaying(false);
    }
    return () => {
      localVoicePreviewRef.current = null;
      previewRequest.current?.abort();
      previewRequest.current = null;
    };
  }, [section]);

  const remoteProvidersQuery = useQuery({
    queryKey: ['tts', 'remote-providers'],
    queryFn: () => fetchRemoteTtsProviders(true),
    enabled: section === 'voice',
    staleTime: 10 * 60 * 1000,
    gcTime: Infinity,
  });

  const currentLocalModelReady = localModelIsUsable(ttsSettings.modelId);
  const syncAvailableTtsModels = useCallback(() => {
    const models = getTtsModels();
    setTtsModels(models);
    const current = getTtsSettings();
    const selectedModel = models.find(model => model.id === current.modelId);
    if (selectedModel?.voices.some(voice => voice.id === current.voiceId)) return;
    if (isLocalSpeechEngine(current.modelId) && (!selectedModel?.voices.length || !localModelIsUsable(current.modelId))) return;

    const fallback = selectedModel?.voices.length
      ? { modelId: selectedModel.id, voiceId: selectedModel.voices[0].id }
      : findTtsFallback(models);
    if (fallback) setTtsSettings({ ...current, ...fallback });
  }, [localModelIsUsable]);

  // Refresh the native voice catalog when voice settings open.
  useEffect(() => {
    if (section !== 'voice') {
      setLocalVoicesReady(false);
      return;
    }

    let cancelled = false;
    setTtsModels(getTtsModels());
    setLocalVoicesLoading(true);

    void fetchLocalTtsModels()
      .catch(() => undefined)
      .then(() => {
        if (cancelled) return;
        setTtsModels(getTtsModels());
        setLocalVoicesReady(true);
      })
      .finally(() => { if (!cancelled) setLocalVoicesLoading(false); });

    return () => {
      cancelled = true;
    };
  }, [section]);

  useEffect(() => {
    if (section !== 'voice' || !remoteProvidersQuery.data) return;
    setTtsModels(getTtsModels());
    setRemoteProvidersReady(true);
  }, [remoteProvidersQuery.data, section]);

  useEffect(() => {
    if (section !== 'voice' || !localVoicesReady || !remoteProvidersReady) return;
    syncAvailableTtsModels();
  }, [
    currentLocalModelReady,
    localVoicesReady,
    remoteProvidersReady,
    section,
    syncAvailableTtsModels,
  ]);

  const [coreMemory, setCoreMemory] = useState('');
  const [coreMemorySaving, setCoreMemorySaving] = useState(false);
  const [selectedPersonaId, setSelectedPersonaId] = useState<number | null>(null);
  const [personaName, setPersonaName] = useState('');
  const [personaDescription, setPersonaDescription] = useState('');
  const [allowCoreMemoryUpdate, setAllowCoreMemoryUpdate] = useState(true);
  const [personaDeleting, setPersonaDeleting] = useState(false);
  const [personaActivating, setPersonaActivating] = useState(false);
  const activatePersonaRef = useRef(false);
  const [pendingPersonaId, setPendingPersonaId] = useState<number | null>(null);
  const [confirmDeletePersona, setConfirmDeletePersona] = useState(false);
  const [personaInstructionsDirty, setPersonaInstructionsDirty] = useState(false);
  const [personaImageUrl, setPersonaImageUrl] = useState<string | null>(null);
  const [pendingPersonaImage, setPendingPersonaImage] = useState<{ base64: string; mimeType: string; previewUrl: string } | null>(null);
  const [personaImageCropSource, setPersonaImageCropSource] = useState<string | null>(null);
  const [personaImageRemoved, setPersonaImageRemoved] = useState(false);
  const personaImageInputRef = useRef<HTMLInputElement>(null);
  const personaImportInputRef = useRef<HTMLInputElement>(null);
  const [personaImportReading, setPersonaImportReading] = useState(false);
  const [personaImporting, setPersonaImporting] = useState(false);
  const [personaImportDialog, setPersonaImportDialog] = useState<{ file: api.CharacterCardFile; preview: api.PersonaImportPreview } | null>(null);
  const [lastPersonaImport, setLastPersonaImport] = useState<{ created: number; updated: number; activePersonaId: number | null } | null>(null);
  const sillyTavernBackupInputRef = useRef<HTMLInputElement>(null);
  const [sillyTavernBackupReading, setSillyTavernBackupReading] = useState(false);
  const [sillyTavernBackupImporting, setSillyTavernBackupImporting] = useState(false);
  const [sillyTavernBackupDialog, setSillyTavernBackupDialog] = useState<{
    importId: string;
    preview: api.SillyTavernBackupPreview;
  } | null>(null);
  const [backupImportProgress, setBackupImportProgress] = useState<api.BackupImportProgress | null>(null);
  const [lastBackupImport, setLastBackupImport] = useState<api.SillyTavernBackupImportResult | null>(null);
  const sillyTavernChatInputRef = useRef<HTMLInputElement>(null);
  const [sillyTavernChatsReading, setSillyTavernChatsReading] = useState(false);
  const [sillyTavernChatsImporting, setSillyTavernChatsImporting] = useState(false);
  const [sillyTavernChatDialog, setSillyTavernChatDialog] = useState<{ files: api.SillyTavernChatFile[]; previews: api.SillyTavernChatPreview[] } | null>(null);
  const [lastChatImport, setLastChatImport] = useState<Array<{ file_name: string; chat_id: number; status: 'created' | 'existing'; message_count: number }> | null>(null);
  const personaDraftSourceRef = useRef<number | null>(null);
  const personasQuery = useQuery({
    queryKey: ['memory-personas'],
    queryFn: () => api.apiFetch<{ personas: PersonaInfo[] }>('/api/v1/memory/personas'),
    enabled: section === 'personas',
    staleTime: 30_000,
  });
  // IDs follow creation order; activation must not rearrange the cards.
  const personas = useMemo(() => [...(personasQuery.data?.personas ?? [])].sort((left, right) => left.id - right.id), [personasQuery.data]);

  const { flags: featureFlags, loading: flagsLoading, saving: flagsSaving, loadFailed: flagsLoadFailed,
    setFlag, retry: retryFlags } = useFeatureFlags(section === 'restrictions');

  // Models (per-model generation settings)
  const [modelSettingsMap, setModelSettingsMap] = useState<api.ModelSettingsMap>({});
  const [modelsSavingId, setModelsSavingId] = useState<string | null>(null);
  const agentCatalogQuery = useQuery({ queryKey: ['subagent-catalog', api.API_BASE, user?.id, i18n.resolvedLanguage || i18n.language], queryFn: () => api.getSubagentCatalog(i18n.resolvedLanguage || i18n.language), enabled: section === 'agents' && Boolean(user), staleTime: 60_000, retry: 1 });

  // UI settings (app tab)
  const [uiSettings, setUiSettingsState] = useState<api.UiSettings>(user?.ui_settings ?? { show_tokens: true });
  const [uiSettingsSaving, setUiSettingsSaving] = useState(false);
  const [desktopBrowserSettings, setDesktopBrowserSettingsState] = useState({ concurrency: 2, searchEnabled: true, readerEnabled: true });
  const [desktopBrowserSettingsReady, setDesktopBrowserSettingsReady] = useState(false);
  const [desktopBrowserSettingsSaving, setDesktopBrowserSettingsSaving] = useState(false);
  const [languageSaving, setLanguageSaving] = useState(false);
  const [languagePreference, setLanguagePreferenceState] = useState<LanguagePreference>(
    () => getLanguagePreference(),
  );
  const [animations, setAnimations] = useState(readAnimationPreferences);
  const [renderPerf, setRenderPerfState] = useState<RenderPerfLevel>(() => getRenderPerfLevel());
  const [themeSchedule, setThemeScheduleState] = useState(getThemeSchedule);
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(() => getThemePreference());
  const languageOptions = useMemo<SelectOption[]>(() => {
    const currentSystemLanguage = getLanguageDisplayName(getDetectedSystemLanguage());
    return [
      { value: 'system', label: t('settings.language.systemWithLanguage', { language: currentSystemLanguage }) },
      ...SUPPORTED_LANGUAGES.map((language) => ({ value: language, label: getLanguageDisplayName(language) })),
    ];
  }, [i18n.language, t]);
  useEffect(() => {
    let mounted = true;
    const refresh = (event: Event) => {
      setLanguagePreferenceState(getLanguagePreference()); setThemePreferenceState(getThemePreference());
      setThemeScheduleState(getThemeSchedule()); setRenderPerfState(getRenderPerfLevel());
      setAnimations(readAnimationPreferences());
      const settings = (event as CustomEvent<Partial<api.UiSettings> | undefined>).detail;
      if (settings) setUiSettingsState(previous => ({ ...previous, ...settings }));
      void window.electronAPI.getZoomLevel().then(level => {
        if (mounted) { const percent = zoomLevelToPercent(level); setZoomPct(percent); if (!zoomEditing) setZoomInputValue(String(percent)); }
      }).catch(() => {});
    };
    window.addEventListener(APP_SETTINGS_CHANGED, refresh);
    return () => { mounted = false; window.removeEventListener(APP_SETTINGS_CHANGED, refresh); };
  }, [zoomEditing]);
  const [subagentModel, setSubagentModelState] = useState<string | null>(null);
  const [subagentModelSaving, setSubagentModelSaving] = useState(false);
  const [subagentReasoningLevel, setSubagentReasoningLevelState] = useState<api.ReasoningLevel | null>(null);
  const [subagentReasoningSaving, setSubagentReasoningSaving] = useState(false);
  const [contextTokenLimit, setContextTokenLimitState] = useState<api.ContextTokenLimit | null>(null);
  const [contextTokenLimitSaving, setContextTokenLimitSaving] = useState(false);
  const savedContextTokenLimitRef = useRef<number | null>(null);
  const [attachmentTokenLimit, setAttachmentTokenLimitState] = useState<api.AttachmentTokenLimit | null>(null);
  const [attachmentTokenLimitSaving, setAttachmentTokenLimitSaving] = useState(false);

  // Linked accounts
  const [linkStatus, setLinkStatus] = useState<api.LinkStatusResponse | null>(null);
  const [showTelegramLinkModal, setShowTelegramLinkModal] = useState(false);
  const [showTelegramUnlinkModal, setShowTelegramUnlinkModal] = useState(false);
  const [unlinkDataOwner, setUnlinkDataOwner] = useState<api.UnlinkDataOwner>('desktop');
  const [unlinkingTelegram, setUnlinkingTelegram] = useState(false);

  // Load account data
  useEffect(() => {
    if (user) {
      setNameValue(user.name || '');
      const savedOffset = Number(user.timezone_offset);
      setTimezoneValue(String(
        user.timezone_confirmed && Number.isFinite(savedOffset)
          ? normalizeTimezoneOffset(savedOffset)
          : detectedTimezoneOffset,
      ));
    }
  }, [user, detectedTimezoneOffset]);

  // Refresh core memory from server when account tab opens
  useEffect(() => {
    if (section === 'account' || section === 'personas') {
      api.apiFetch('/api/v1/auth/me')
        .then((res: any) => {
          if (user) {
            const updated = { ...user, ...res.user, core_memory: res.user.core_memory || '' };
            setUser(updated);
            localStorage.setItem('chatter_user', JSON.stringify(updated));
          }
        })
        .catch(() => {});
    }
  }, [user?.id]);

  const loadPersonas = useCallback(async (preferredId?: number) => {
    const refreshed = await personasQuery.refetch();
    const result = refreshed.data ?? { personas: [] };
    const selected = preferredId !== undefined
      ? result.personas.find(persona => persona.id === preferredId)
      : result.personas.find(persona => persona.is_default === 1);
    const persona = selected || result.personas[0];
    if (persona) {
      personaDraftSourceRef.current = null;
      setSelectedPersonaId(persona.id);
    }
  }, [personasQuery.refetch]);

  useEffect(() => {
    if (section !== 'personas' || !personas.length) return;
    if (selectedPersonaId === NEW_PERSONA_ID) return;
    if (selectedPersonaId === null || !personas.some(persona => persona.id === selectedPersonaId)) {
      const persona = personas.find(item => item.is_default === 1) || personas[0];
      personaDraftSourceRef.current = null;
      setSelectedPersonaId(persona.id);
    }
  }, [section, personas, selectedPersonaId]);

  useEffect(() => {
    if (selectedPersonaId === NEW_PERSONA_ID) {
      if (personaDraftSourceRef.current === NEW_PERSONA_ID) return;
      personaDraftSourceRef.current = NEW_PERSONA_ID;
      setPersonaName('');
      setPersonaDescription('');
      setCoreMemory('');
      setAllowCoreMemoryUpdate(true);
      setPersonaImageUrl(null);
      setPendingPersonaImage(null);
      setPersonaImageRemoved(false);
      return;
    }
    const persona = personas.find(item => item.id === selectedPersonaId);
    if (!persona) return;
    if (personaDraftSourceRef.current === persona.id) return;
    personaDraftSourceRef.current = persona.id;
    setPersonaName(persona.name);
    setPersonaDescription(persona.description || '');
    setCoreMemory(persona.core_memory || '');
    setAllowCoreMemoryUpdate(persona.allow_core_memory_update === 1);
    setPersonaImageUrl(persona.image_url || null);
    setPendingPersonaImage(null);
    setPersonaImageRemoved(false);
  }, [selectedPersonaId, personas]);

  const reads = useSettingsQueries(user?.id, section);
  const invalidateSettingsRead = (key: keyof typeof reads) => {
    void queryClient.invalidateQueries({ queryKey: ['settings', api.API_BASE, user?.id, key] });
  };

  const modelsCatalog = reads.models.data?.models ?? [];
  const autoReasoningLevels = reads.models.data?.auto_reasoning_levels ?? [];
  const modelsLoading = section === 'models'
    ? reads.models.isLoading || reads.modelSettings.isLoading
    : section === 'agents' && (reads.models.isLoading || reads.agentModel.isLoading || reads.agentReasoning.isLoading);
  useEffect(() => { if (reads.modelSettings.data) setModelSettingsMap(reads.modelSettings.data.model_settings); }, [reads.modelSettings.data]);
  useEffect(() => { if (reads.agentModel.data) setSubagentModelState(reads.agentModel.data.subagent_model); }, [reads.agentModel.data]);
  useEffect(() => { if (reads.agentReasoning.data) setSubagentReasoningLevelState(reads.agentReasoning.data.reasoning_level); }, [reads.agentReasoning.data]);
  useEffect(() => { if (reads.ui.data) setUiSettingsState(reads.ui.data.settings); }, [reads.ui.data]);
  useEffect(() => {
    if (reads.desktopBrowser.data) {
      setDesktopBrowserSettingsState(reads.desktopBrowser.data);
      setDesktopBrowserSettingsReady(true);
    }
  }, [reads.desktopBrowser.data]);
  React.useLayoutEffect(() => {
    setLinkStatus(reads.link.data ?? null);
  }, [reads.link.data]);
  useEffect(() => {
    if (reads.context.data) {
      setContextTokenLimitState(reads.context.data);
      savedContextTokenLimitRef.current = reads.context.data.max_context_tokens;
    }
  }, [reads.context.data]);
  useEffect(() => { if (reads.attachment.data) setAttachmentTokenLimitState(reads.attachment.data); }, [reads.attachment.data]);

  const handleLanguagePreferenceChange = async (value: string) => {
    if (!isLanguagePreference(value)) return;

    const previousPreference = languagePreference;
    const scope = appScopeRef.current, current = () => scope !== null && scope === appScopeRef.current;
    setLanguagePreferenceState(value);
    setLanguageSaving(true);

    try {
      const result = await saveAppLanguage(value, current);
      if (!current()) return;
      if (user) {
        setUser(previous => {
          if (!previous || !current() || previous.id !== user.id) return previous;
          const updatedUser = { ...previous, language: result.language };
          try { localStorage.setItem('chatter_user', JSON.stringify(updatedUser)); } catch { /* Session state remains current. */ }
          return updatedUser;
        });
      }
    } catch {
      if (!current()) return;
      setLanguagePreferenceState(previousPreference);
      toast.error(t('settings.toasts.saveSettingFailed'));
    } finally {
      if (current()) setLanguageSaving(false);
    }
  };

  const renderPerfOptions = useMemo<SelectOption[]>(() => [
    { value: 'low', label: t('settings.app.renderPerfLow') },
    { value: 'medium', label: t('settings.app.renderPerfMedium') },
    { value: 'high', label: t('settings.app.renderPerfHigh') },
    { value: 'ultra', label: t('settings.app.renderPerfUltra') },
  ], [t]);

  const themeOptions = useMemo<SelectOption[]>(() => [
    { value: 'system', label: t('settings.app.themeSystem') },
    { value: 'light', label: t('settings.app.themeLight') },
    { value: 'dark', label: t('settings.app.themeDark') },
    { value: 'schedule', label: t('settings.app.themeSchedule') },
  ], [t]);

  const handleThemeChange = (value: string) => {
    if (value !== 'system' && value !== 'light' && value !== 'dark' && value !== 'schedule') return;
    setThemePreferenceState(value);
    saveAppLocalSetting('theme', value);
  };

  const handleRenderPerfChange = (value: string) => {
    if (value !== 'low' && value !== 'medium' && value !== 'high' && value !== 'ultra') return;
    setRenderPerfState(value as RenderPerfLevel);
    saveAppLocalSetting('renderPerf', value);
    toast.success(t('settings.app.renderPerfSaved'));
  };

  const desktopBrowserConcurrencyOptions = useMemo<SelectOption[]>(() => [1, 2, 3, 4, 5, 6].map(value => ({
    value: String(value),
    label: String(value),
  })), []);

  const saveDesktopBrowserSettings = async (next: typeof desktopBrowserSettings) => {
    const previous = desktopBrowserSettings;
    setDesktopBrowserSettingsState(next);
    setDesktopBrowserSettingsSaving(true);
    try {
      setDesktopBrowserSettingsState(await window.electronAPI.setDesktopBrowserSettings(next));
      invalidateSettingsRead('desktopBrowser');
    } catch {
      setDesktopBrowserSettingsState(previous);
      toast.error(t('settings.toasts.saveSettingFailed'));
    } finally {
      setDesktopBrowserSettingsSaving(false);
    }
  };

  const handleTelegramLinked = async () => {
    setShowTelegramLinkModal(false);
    try {
      const [freshUser, status] = await Promise.all([
        api.fetchMe(),
        api.getLinkStatus(),
      ]);
      setUser(freshUser);
      localStorage.setItem('chatter_user', JSON.stringify(freshUser));
      setLinkStatus(status);
      invalidateSettingsRead('link');
      api.reconnectWebSocket();
      await onAccountChanged?.();
      toast.success(t('settings.connections.linked'));
    } catch {
      toast.error(t('settings.connections.refreshFailed'));
    }
  };

  const handleTelegramUnlink = async () => {
    setUnlinkingTelegram(true);
    try {
      const res = await api.unlinkTelegram(unlinkDataOwner);
      invalidateSettingsRead('link');
      setUser(res.user);
      localStorage.setItem('chatter_user', JSON.stringify(res.user));
      setLinkStatus({ linked: false });
      setShowTelegramUnlinkModal(false);
      api.reconnectWebSocket();
      await onAccountChanged?.();
      toast.success(t('settings.connections.unlinked'));
    } catch (error: any) {
      const code = error?.code || error?.message;
      if (code === 'password_identity_required') {
        toast.error(t('settings.connections.passwordRequired'));
      } else {
        toast.error(t('settings.connections.unlinkFailed'));
      }
    } finally {
      setUnlinkingTelegram(false);
    }
  };

  const toggleUiSetting = async (key: 'show_tokens' | 'dice_roll_enabled' | 'include_message_time') => {
    const scope = appScopeRef.current, current = () => scope !== null && scope === appScopeRef.current;
    const newValue = !(uiSettings[key] ?? (key === 'show_tokens'));
    const prev = uiSettings;
    setUiSettingsState({ ...prev, [key]: newValue });
    setUiSettingsSaving(true);
    try {
      const res = await saveAppUiSettings({ [key]: newValue }, current);
      if (!current()) return;
      invalidateSettingsRead('ui');
      setUiSettingsState(res.settings);
      // Обновляем user в AuthProvider чтобы ChatPage сразу перерисовался
      if (user) {
        setUser(previous => previous && current() && previous.id === user.id ? { ...previous, ui_settings: res.settings } : previous);
      }
    } catch {
      if (!current()) return;
      setUiSettingsState(prev); // rollback
      toast.error(t('settings.toasts.saveSettingFailed'));
    } finally {
      setUiSettingsSaving(false);
    }
  };

  const handleSubagentModelChange = async (value: string) => {
    const modelId = value || null;
    const prev = subagentModel;
    setSubagentModelState(modelId);
    setSubagentModelSaving(true);
    try {
      const res = await api.setSubagentModel(modelId);
      invalidateSettingsRead('agentModel');
      setSubagentModelState(res.subagent_model);
      if (user) {
        setUser({ ...user, subagent_model: res.subagent_model });
      }
    } catch {
      setSubagentModelState(prev);
      toast.error(t('settings.toasts.saveSubagentModelFailed'));
    } finally {
      setSubagentModelSaving(false);
    }
  };

  const subagentAvailableReasoningLevels = useMemo<(api.ReasoningLevel | null)[]>(() => {
    if (subagentModel) {
      const model = modelsCatalog.find(m => m.id === subagentModel);
      if (model?.reasoning_levels) return [null, ...model.reasoning_levels];
      return [null];
    }
    return [null, ...autoReasoningLevels];
  }, [subagentModel, modelsCatalog, autoReasoningLevels]);

  const handleSubagentReasoningCommit = async () => {
    const level = subagentReasoningLevel;
    setSubagentReasoningSaving(true);
    try {
      const res = await api.setSubagentReasoningLevel(level);
      invalidateSettingsRead('agentReasoning');
      setSubagentReasoningLevelState(res.reasoning_level);
      if (user) {
        setUser({ ...user, subagent_reasoning_level: res.reasoning_level });
      }
    } catch {
      toast.error(t('settings.toasts.saveSubagentReasoningFailed'));
    } finally {
      setSubagentReasoningSaving(false);
    }
  };

  // Context token limit handler
  const TOKEN_STEPS = [5000, 10000, 20000, 30000, 60000, 128000, 256000, 512000, 1000000];

  const handleContextTokenLimitChange = (value: number) => {
    if (!contextTokenLimit) return;
    const clamped = Math.min(value, contextTokenLimit.max_context_tokens_limit);
    setContextTokenLimitState({ ...contextTokenLimit, max_context_tokens: clamped });
  };

  const handleContextTokenLimitCommit = async (value?: number) => {
    if (!contextTokenLimit) return;
    const commitValue = value ?? contextTokenLimit.max_context_tokens;
    const prev = contextTokenLimit;
    setContextTokenLimitSaving(true);
    try {
      const res = await api.setContextTokenLimit(commitValue);
      invalidateSettingsRead('context');
      setContextTokenLimitState(res);
      if (savedContextTokenLimitRef.current !== null && res.max_context_tokens < savedContextTokenLimitRef.current) {
        toast.info(t('settings.toasts.contextLimitReduced'));
      }
      savedContextTokenLimitRef.current = res.max_context_tokens;
      // Refresh attachment limit too (hardCap depends on context tokens)
      invalidateSettingsRead('attachment');
    } catch {
      setContextTokenLimitState(prev);
      toast.error(t('settings.toasts.saveTokenLimitFailed'));
    } finally {
      setContextTokenLimitSaving(false);
    }
  };

  // ── Attachment token limit ──
  const handleAttachmentTokenLimitChange = (value: number) => {
    if (!attachmentTokenLimit) return;
    const clamped = Math.min(value, attachmentTokenLimit.attachment_max_tokens_limit);
    setAttachmentTokenLimitState({ ...attachmentTokenLimit, attachment_max_tokens: clamped });
  };

  const handleAttachmentTokenLimitCommit = async (value?: number) => {
    if (!attachmentTokenLimit) return;
    const commitValue = value ?? attachmentTokenLimit.attachment_max_tokens;
    const prev = attachmentTokenLimit;
    setAttachmentTokenLimitSaving(true);
    try {
      const res = await api.setAttachmentTokenLimit(commitValue);
      invalidateSettingsRead('attachment');
      setAttachmentTokenLimitState(res);
    } catch {
      setAttachmentTokenLimitState(prev);
      toast.error(t('settings.toasts.saveAttachmentLimitFailed'));
    } finally {
      setAttachmentTokenLimitSaving(false);
    }
  };

  // Save handler for a single model's settings
  const handleSaveModelSettings = async (modelId: string, settings: api.ModelSettings) => {
    setModelsSavingId(modelId);
    try {
      const res = await api.setModelSettings(modelId, settings);
      invalidateSettingsRead('modelSettings');
      setModelSettingsMap(res.model_settings);
    } catch {
      toast.error(t('settings.toasts.saveModelSettingsFailed'));
    } finally {
      setModelsSavingId(null);
    }
  };

  const handleToggleFlag = (key: keyof api.FeatureFlags) => setFlag(key, !featureFlags[key]);

  // Load zoom level on modal open
  useEffect(() => {
    window.electronAPI?.getZoomLevel().then((level) => {
      const pct = clampZoomPct(zoomLevelToPercent(level));
      setZoomPct(pct);
      setZoomInputValue(String(pct));
    });
  }, []);

  const promptsInitialized = useRef(false);
  React.useLayoutEffect(() => {
    const res = reads.prompts.data;
    if (!res || promptsInitialized.current) return;
    promptsInitialized.current = true;
    setPrompts(res.prompts);
    setCustomPrompts(res.custom_prompts || []);
    setSelectedPromptId(res.selected_prompt_id ?? res.prompts.find(p => p.is_default === 1)?.id ?? null);
    setCustomContent(res.custom_prompt_content || '');
    if (typeof res.max_custom_prompt_length === 'number' && res.max_custom_prompt_length >= 0) {
      setMaxPromptLength(res.max_custom_prompt_length);
    }
  }, [reads.prompts.data]);

  // Sync name/desc/content fields when selectedPromptId changes
  useEffect(() => {
    if (selectedPromptId !== null && selectedPromptId <= -1000) {
      const cp = customPrompts.find(p => p.id === selectedPromptId);
      if (cp) {
        setPromptName(cp.name);
        setPromptDesc(cp.description);
        setCustomContent(cp.content);
        setPromptSections(parsePromptSections(cp.content));
        setPromptImageUrl(cp.image_url);
        setPendingPromptImage(null);
        setPromptImageRemoved(false);
      }
    } else if (selectedPromptId === CUSTOM_PROMPT_ID) {
      // New prompt: blank fields
      setPromptName('');
      setPromptDesc('');
      setCustomContent('');
      setPromptSections(parsePromptSections(''));
      setPromptImageUrl(null);
      setPendingPromptImage(null);
      setPromptImageRemoved(false);
    }
  }, [selectedPromptId, customPrompts]);

  const handleSaveName = async () => {
    const trimmed = nameValue.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await api.setUserName(trimmed);
      const updated = { ...user!, name: trimmed };
      setUser(updated);
      localStorage.setItem('chatter_user', JSON.stringify(updated));
      toast.success(t('settings.toasts.nameSaved'));
    } catch (err) {
      console.error('Failed to save name:', err);
      toast.error(t('settings.toasts.nameSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleNameKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveName();
    }
  };

  const handleSaveTimezone = async () => {
    const timezoneOffset = Number(timezoneValue);
    if (!Number.isFinite(timezoneOffset)) return;
    setTimezoneSaving(true);
    try {
      const result = await api.setUserTimezone(timezoneOffset);
      const updated = {
        ...user!,
        timezone_offset: result.timezone_offset,
        timezone_confirmed: result.timezone_confirmed,
      };
      setUser(updated);
      localStorage.setItem('chatter_user', JSON.stringify(updated));
      toast.success(t('settings.toasts.timezoneSaved'));
    } catch {
      toast.error(t('settings.toasts.timezoneSaveFailed'));
    } finally {
      setTimezoneSaving(false);
    }
  };

  const handleChangePassword = async () => {
    if (!pwdCurrent || newPassword.length < 8) {
      toast.error(t('auth.forgot.passwordTooShort'));
      return;
    }
    setPasswordSaving(true);
    try {
      await api.changeAccountPassword(pwdCurrent, newPassword);
      setPwdCurrent('');
      setNewPassword('');
      toast.success(t('settings.toasts.passwordChanged'));
      // Server revoked all tokens — must re-login.
      onAuthInvalidated?.();
    } catch (err: any) {
      const code = err?.code || err?.message;
      if (code === 'wrong_current_password') {
        toast.error(t('settings.toasts.wrongPassword'));
      } else {
        toast.error(t('settings.toasts.passwordChangeFailed'));
      }
    } finally {
      setPasswordSaving(false);
    }
  };

  const handleChangeLogin = async () => {
    if (!loginCurrent || !newLogin.trim()) {
      toast.error(t('settings.toasts.loginRequired'));
      return;
    }
    setLoginSaving(true);
    try {
      const res = await api.changeAccountLogin(loginCurrent, newLogin.trim());
      setLoginCurrent('');
      setNewLogin('');
      toast.success(t('settings.toasts.loginChanged', { login: res.login }));
      // Server revoked all tokens — must re-login with new login.
      onAuthInvalidated?.();
    } catch (err: any) {
      const code = err?.code || err?.message;
      if (code === 'wrong_current_password') {
        toast.error(t('settings.toasts.wrongPassword'));
      } else if (code === 'login_already_exists') {
        toast.error(t('settings.toasts.loginAlreadyExists'));
      } else if (code === 'bad_login') {
        toast.error(t('settings.toasts.badLogin'));
      } else {
        toast.error(t('settings.toasts.loginChangeFailed'));
      }
    } finally {
      setLoginSaving(false);
    }
  };

  const selectPersonaForEditing = (personaId: number) => {
    setPersonaInstructionsDirty(false);
    personaDraftSourceRef.current = null;
    setSelectedPersonaId(personaId);
  };

  const choosePersona = async (personaId: number, openEditor = true) => {
    if (personaId === NEW_PERSONA_ID) { selectPersonaForEditing(personaId); return; }
    if (activatePersonaRef.current) return;
    activatePersonaRef.current = true;
    setPersonaActivating(true);
    await queryClient.cancelQueries({ queryKey: ['memory-personas'] });
    const previous = queryClient.getQueryData<{ personas: PersonaInfo[] }>(['memory-personas']);
    const previousEditorId = selectedPersonaId;
    queryClient.setQueryData<{ personas: PersonaInfo[] }>(['memory-personas'], current => current && ({
      ...current,
      personas: current.personas.map(persona => ({ ...persona, is_default: persona.id === personaId ? 1 : 0 })),
    }));
    // Keep unsaved fields when retrying activation of the currently edited persona.
    if (openEditor && personaId !== selectedPersonaId) selectPersonaForEditing(personaId);
    try {
      await api.apiFetch(`/api/v1/memory/personas/${personaId}/activate`, { method: 'POST' });
      window.dispatchEvent(new Event('chatter:personas-changed'));
      void personasQuery.refetch();
      toast.success(t('settings.account.redesign.defaultSaved'));
    } catch {
      if (previous) queryClient.setQueryData(['memory-personas'], previous);
      if (openEditor && personaId !== previousEditorId && previousEditorId !== null) selectPersonaForEditing(previousEditorId);
      toast.error(t('settings.account.personas.errors.select'));
    } finally {
      activatePersonaRef.current = false;
      setPersonaActivating(false);
    }
  };

  const handleSelectPersona = (personaId: number) => {
    if (personaBusy || activatePersonaRef.current) return;
    if (personaId === selectedPersonaId && (personaId === NEW_PERSONA_ID || selectedPersona?.is_default === 1)) return;
    if (personaId !== selectedPersonaId && (personaDirty || personaInstructionsDirty)) {
      setPendingPersonaId(personaId); return;
    }
    void choosePersona(personaId);
  };

  const handleSaveCoreMemory = async () => {
    const selectedPersona = personas.find(persona => persona.id === selectedPersonaId);
    const isPrimary = selectedPersona?.is_primary === 1;
    const name = personaName.trim().replace(/\s+/g, ' ');
    if (!name) {
      toast.error(t('settings.account.personas.errors.nameRequired'));
      return;
    }
    setCoreMemorySaving(true);
    try {
      const attemptedPersonaImage = pendingPersonaImage;
      const attemptedPersonaImageRemoval = personaImageRemoved;
      let personaId = selectedPersonaId;
      const isCreating = personaId === NEW_PERSONA_ID || personaId === null;
      if (personaId === NEW_PERSONA_ID || personaId === null) {
        const created = await api.apiFetch<{ persona: PersonaInfo }>('/api/v1/memory/personas', {
          method: 'POST',
          body: JSON.stringify({ name, description: personaDescription.trim(), core_memory: coreMemory, allow_core_memory_update: allowCoreMemoryUpdate }),
        });
        personaId = created.persona.id;
      } else {
        await api.apiFetch(`/api/v1/memory/personas/${personaId}`, {
          method: 'PATCH',
          body: JSON.stringify({ name, description: personaDescription.trim(), core_memory: coreMemory, allow_core_memory_update: allowCoreMemoryUpdate }),
        });
      }
      let imageSaveFailed = false;
      try {
        if (pendingPersonaImage) {
          const result = await api.setPersonaImage(personaId, { base64: pendingPersonaImage.base64, mime_type: pendingPersonaImage.mimeType });
          setPersonaImageUrl(result.image_url);
        } else if (personaImageRemoved) {
          await api.deletePersonaImage(personaId);
          setPersonaImageUrl(null);
        }
      } catch {
        imageSaveFailed = true;
      }
      setPersonaName(name);
      setPersonaDescription(personaDescription.trim());
      await loadPersonas(personaId);
      personaDraftSourceRef.current = personaId;
      window.dispatchEvent(new Event('chatter:personas-changed'));
      if (isPrimary) {
        const updated = { ...user!, core_memory: coreMemory };
        setUser(updated);
        localStorage.setItem('chatter_user', JSON.stringify(updated));
      }
      if (isCreating) await choosePersona(personaId, false);
      toast.success(t('settings.account.redesign.saved'));
      if (imageSaveFailed) toast.error(t('settings.account.personas.imageSaveError'));
      else {
        setPendingPersonaImage(null);
        setPersonaImageRemoved(false);
      }
      if (imageSaveFailed) {
        setPendingPersonaImage(attemptedPersonaImage);
        setPersonaImageRemoved(attemptedPersonaImageRemoval);
      }
    } catch {
      toast.error(t('settings.toasts.memorySaveFailed'));
    } finally {
      setCoreMemorySaving(false);
    }
  };

  const handlePersonaImageSelect = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast.error(t('settings.prompt.imageFormatError'));
    if (file.size > 10 * 1024 * 1024) return toast.error(t('settings.prompt.imageSizeError'));
    const reader = new FileReader();
    reader.onerror = () => toast.error(t('settings.prompt.imageReadError'));
    reader.onload = () => {
      const previewUrl = String(reader.result || '');
      if (!previewUrl.includes(',')) return toast.error(t('settings.prompt.imageReadError'));
      setPersonaImageCropSource(previewUrl);
      if (personaImageInputRef.current) personaImageInputRef.current.value = '';
    };
    reader.readAsDataURL(file);
  };

  const handlePersonaImportSelect = (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json')) return toast.error(t('settings.account.personas.import.errors.format'));
    if (file.size > 2 * 1024 * 1024) return toast.error(t('settings.account.personas.import.errors.size'));
    setPersonaImportReading(true);
    const reader = new FileReader();
    reader.onerror = () => { setPersonaImportReading(false); toast.error(t('settings.account.personas.import.errors.read')); };
    reader.onload = async () => {
      try {
        const base64 = String(reader.result || '').split(',', 2)[1] || '';
        const payload = { file_name: file.name, mime_type: file.type || 'application/json', base64 };
        const { preview } = await api.previewSillyTavernPersonas(payload);
        setPersonaImportDialog({ file: payload, preview });
      } catch {
        toast.error(t('settings.account.personas.import.errors.invalid'));
      } finally {
        setPersonaImportReading(false);
        if (personaImportInputRef.current) personaImportInputRef.current.value = '';
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePersonaImport = async () => {
    if (!personaImportDialog) return;
    setPersonaImporting(true);
    try {
      const result = await api.importSillyTavernPersonas(personaImportDialog.file);
      await loadPersonas(result.active_persona_id ?? undefined);
      window.dispatchEvent(new Event('chatter:personas-changed'));
      setLastPersonaImport({ created: result.created, updated: result.updated, activePersonaId: result.active_persona_id });
      setPersonaImportDialog(null);
      toast.success(t('settings.account.personas.import.success', { created: result.created, updated: result.updated }));
    } catch {
      toast.error(t('settings.account.personas.import.errors.import'));
    } finally {
      setPersonaImporting(false);
    }
  };

  const handleSillyTavernBackupSelect = async (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      toast.error(t('settings.data.backup.errors.format'));
      return;
    }
    if (file.size > 256 * 1024 * 1024) {
      toast.error(t('settings.data.backup.errors.size'));
      return;
    }
    setSillyTavernBackupReading(true);
    try {
      const { preview, import_id } = await api.previewSillyTavernBackup(file);
      setBackupImportProgress(null);
      setSillyTavernBackupDialog({ importId: import_id, preview });
    } catch (error) {
      toast.error(t(error instanceof api.ApiError && error.status === 507 ? 'settings.data.backup.insufficientSpace' : 'settings.data.backup.errors.invalid'));
    } finally {
      setSillyTavernBackupReading(false);
      if (sillyTavernBackupInputRef.current) sillyTavernBackupInputRef.current.value = '';
    }
  };

  const handleSillyTavernBackupImport = async () => {
    if (!sillyTavernBackupDialog) return;
    setSillyTavernBackupImporting(true);
    try {
      const { result } = await api.importSillyTavernBackup(sillyTavernBackupDialog.importId, setBackupImportProgress);
      invalidateSettingsRead('prompts');
      setLastBackupImport(result);
      setSillyTavernBackupDialog(null);
      await loadPersonas();
      const { data: promptData } = await reads.prompts.refetch({ throwOnError: true });
      if (promptData) setPrompts(promptData.prompts);
      setCustomPrompts(promptData?.custom_prompts || []);
      setSelectedPromptId(promptData?.selected_prompt_id ?? promptData?.prompts.find(prompt => prompt.is_default === 1)?.id ?? null);
      window.dispatchEvent(new Event('chatter:personas-changed'));
      await onAccountChanged?.();
      toast.success(t('settings.data.backup.success', {
        characters: result.characters.created,
        personas: result.personas.created + result.personas.updated,
        chats: result.chats.created + result.groups.created,
      }));
    } catch (error) {
      if (error instanceof Error && error.message === 'sillytavern_backup_import_cancelled') {
        setSillyTavernBackupDialog(null);
        await loadPersonas();
        const { data: promptData } = await reads.prompts.refetch({ throwOnError: true });
        if (promptData) setPrompts(promptData.prompts);
        setCustomPrompts(promptData?.custom_prompts || []);
        window.dispatchEvent(new Event('chatter:personas-changed'));
        await onAccountChanged?.();
        toast.info(t('settings.data.backup.cancelled'));
        return;
      }
      toast.error(t(error instanceof api.ApiError && error.status === 507 ? 'settings.data.backup.insufficientSpace' : 'settings.data.backup.errors.import'));
    } finally {
      setSillyTavernBackupImporting(false);
    }
  };

  const handleSillyTavernChatSelect = async (fileList: FileList | null) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (files.length > 20) {
      toast.error(t('settings.data.chats.errors.count'));
      return;
    }
    if (files.some(file => !file.name.toLowerCase().endsWith('.jsonl'))) {
      toast.error(t('settings.data.chats.errors.format'));
      return;
    }
    if (files.some(file => file.size > 16 * 1024 * 1024)) {
      toast.error(t('settings.data.chats.errors.size'));
      return;
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > 32 * 1024 * 1024) {
      toast.error(t('settings.data.chats.errors.totalSize'));
      return;
    }
    setSillyTavernChatsReading(true);
    try {
      const payload = await Promise.all(files.map(file => new Promise<api.SillyTavernChatFile>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('read_failed'));
        reader.onload = () => resolve({ file_name: file.name, base64: String(reader.result || '').split(',', 2)[1] || '' });
        reader.readAsDataURL(file);
      })));
      const { previews } = await api.previewSillyTavernChats(payload);
      setSillyTavernChatDialog({ files: payload, previews });
    } catch {
      toast.error(t('settings.data.chats.errors.invalid'));
    } finally {
      setSillyTavernChatsReading(false);
      if (sillyTavernChatInputRef.current) sillyTavernChatInputRef.current.value = '';
    }
  };

  const handleSillyTavernChatImport = async () => {
    if (!sillyTavernChatDialog) return;
    setSillyTavernChatsImporting(true);
    try {
      const { results } = await api.importSillyTavernChats(sillyTavernChatDialog.files);
      setLastChatImport(results);
      setSillyTavernChatDialog(null);
      await onAccountChanged?.();
      const created = results.filter(result => result.status === 'created').length;
      const existing = results.length - created;
      toast.success(t('settings.data.chats.success', { created, existing }));
    } catch {
      toast.error(t('settings.data.chats.errors.import'));
    } finally {
      setSillyTavernChatsImporting(false);
    }
  };

  const handleDeletePersona = async () => {
    if (selectedPersonaId === null || selectedPersonaId === NEW_PERSONA_ID) return;
    setPersonaDeleting(true);
    try {
      await api.apiFetch(`/api/v1/memory/personas/${selectedPersonaId}`, { method: 'DELETE' });
      await loadPersonas();
      window.dispatchEvent(new Event('chatter:personas-changed'));
      toast.success(t('settings.account.personas.deleted'));
    } catch {
      toast.error(t('settings.account.personas.errors.delete'));
    } finally {
      setPersonaDeleting(false);
    }
  };

  const handleSelectPrompt = async (promptId: number) => {
    if (promptSelectionRef.current || promptSaving || promptDeleting || aiGenerating) return;
    if (promptId === selectedPromptId) return;
    const previous = selectedPromptId;
    promptSelectionRef.current = true;
    setSelectedPromptId(promptId);
    setAiGenerated(null);
    setAiPanelOpen(false);
    setPromptSaving(true);
    try {
      await api.selectPrompt(promptId);
      invalidateSettingsRead('prompts');
      if (promptId !== CUSTOM_PROMPT_ID) toast.success(t('settings.toasts.promptSelected'));
    } catch (err) {
      setSelectedPromptId(previous);
      console.error('Failed to select prompt:', err);
      toast.error(t('settings.toasts.promptSelectFailed'));
    } finally {
      promptSelectionRef.current = false;
      setPromptSaving(false);
    }
  };

  const requestPromptSelection = (promptId: number) => {
    if (promptId === selectedPromptId || promptSaving || promptDeleting || aiGenerating || promptSelectionRef.current) return;
    const original = customPrompts.find(prompt => prompt.id === selectedPromptId);
    const editing = selectedPromptId === CUSTOM_PROMPT_ID || Boolean(original);
    const dirty = editing && (promptName !== (original?.name || '') || promptDesc !== (original?.description || '')
      || customContent !== (original?.content || '') || Boolean(pendingPromptImage) || promptImageRemoved);
    if (dirty || aiGenerated !== null) setPendingPromptSelection(promptId);
    else void handleSelectPrompt(promptId);
  };

  const handlePromptEditorModeChange = (mode: 'usual' | 'advanced') => {
    if (mode === 'advanced') setPromptSections(parsePromptSections(customContent));
    setPromptEditorMode(mode);
  };

  const handlePromptSectionChange = (key: PromptSectionKey, value: string) => {
    let next = { ...promptSections, [key]: value };
    let serialized = serializePromptSections(next);
    if (serialized.length > maxPromptLength) {
      const overflow = serialized.length - maxPromptLength;
      next = { ...next, [key]: value.slice(0, Math.max(0, value.length - overflow)) };
      serialized = serializePromptSections(next);
    }
    setPromptSections(next);
    setCustomContent(serialized);
  };

  const handlePromptImageSelect = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error(t('settings.prompt.imageFormatError'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error(t('settings.prompt.imageSizeError'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => toast.error(t('settings.prompt.imageReadError'));
    reader.onload = () => {
      const previewUrl = String(reader.result || '');
      if (!previewUrl.includes(',')) {
        toast.error(t('settings.prompt.imageReadError'));
        return;
      }
      setPromptImageCropSource(previewUrl);
      if (promptImageInputRef.current) promptImageInputRef.current.value = '';
    };
    reader.readAsDataURL(file);
  };

  const handlePromptImageRemove = () => {
    setPendingPromptImage(null);
    setPromptImageUrl(null);
    setPromptImageRemoved(true);
    if (promptImageInputRef.current) promptImageInputRef.current.value = '';
  };

  const handleCharacterCardSelect = (file: File | undefined) => {
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.json') && !lowerName.endsWith('.png')) {
      toast.error(t('settings.prompt.characterCard.errors.format'));
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast.error(t('settings.prompt.characterCard.errors.size'));
      return;
    }
    setCharacterCardReading(true);
    const reader = new FileReader();
    reader.onerror = () => {
      setCharacterCardReading(false);
      toast.error(t('settings.prompt.characterCard.errors.read'));
    };
    reader.onload = async () => {
      try {
        const dataUrl = String(reader.result || '');
        const base64 = dataUrl.split(',', 2)[1] || '';
        const payload = { file_name: file.name, mime_type: file.type, base64 };
        const { preview } = await api.previewCharacterCard(payload);
        setCharacterCardDialog({ file: payload, preview, imageUrl: lowerName.endsWith('.png') ? dataUrl : preview.avatar_data_url });
      } catch (error) {
        console.error('Failed to preview Character Card:', error);
        toast.error(t('settings.prompt.characterCard.errors.invalid'));
      } finally {
        setCharacterCardReading(false);
        if (characterCardInputRef.current) characterCardInputRef.current.value = '';
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCharacterCardImport = async () => {
    if (!characterCardDialog) return;
    setCharacterCardImporting(true);
    try {
      const { prompt } = await api.importCharacterCard(characterCardDialog.file);
      invalidateSettingsRead('prompts');
      setCustomPrompts(previous => [...previous.filter(item => item.id !== prompt.id), prompt]);
      setSelectedPromptId(prompt.id);
      setPromptName(prompt.name);
      setPromptDesc(prompt.description);
      setCustomContent(prompt.content);
      setPromptSections(parsePromptSections(prompt.content));
      setPromptEditorMode('advanced');
      setPromptImageUrl(prompt.image_url);
      setPendingPromptImage(null);
      setPromptImageRemoved(false);
      setLastImportedPrompt({ id: prompt.id, name: prompt.name });
      setCharacterCardDialog(null);
      toast.success(t('settings.prompt.characterCard.imported'));
    } catch (error) {
      console.error('Failed to import Character Card:', error);
      toast.error(t('settings.prompt.characterCard.errors.import'));
    } finally {
      setCharacterCardImporting(false);
    }
  };

  const handleStartCharacterChat = async () => {
    if (selectedPromptId === null || selectedPromptId > -1000 || characterChatStarting) return;
    setCharacterChatStarting(true);
    try {
      const result = await api.startCharacterCardChat(selectedPromptId);
      await onChatCreated?.(result.chat_id);
      onClose();
    } catch (error) {
      console.error('Failed to start Character Card chat:', error);
      toast.error(t('settings.prompt.characterCard.errors.startChat'));
    } finally {
      setCharacterChatStarting(false);
    }
  };

  const handleSaveCustomPrompt = async () => {
    const name = promptName.trim();
    if (!name) {
      toast.error(t('settings.toasts.enterPromptName'));
      return;
    }
    if (!customContent.trim()) {
      toast.error(t('settings.toasts.enterPromptText'));
      return;
    }
    setPromptSaving(true);
    try {
      let savedPromptId: number;
      if (selectedPromptId !== null && selectedPromptId <= -1000) {
        savedPromptId = selectedPromptId;
        await api.updateCustomPromptById(selectedPromptId, {
          name,
          description: promptDesc.trim(),
          content: customContent,
        });
      } else {
        const res = await api.createCustomPrompt({
          name,
          description: promptDesc.trim(),
          content: customContent,
        });
        savedPromptId = res.prompt_id;
      }

      let savedImageUrl = promptImageUrl;
      let imageSaveFailed = false;
      try {
        if (pendingPromptImage) {
          const imageResult = await api.setCustomPromptImage(savedPromptId, {
            base64: pendingPromptImage.base64,
            mime_type: pendingPromptImage.mimeType,
          });
          savedImageUrl = imageResult.image_url;
        } else if (promptImageRemoved) {
          await api.deleteCustomPromptImage(savedPromptId);
          savedImageUrl = null;
        }
      } catch {
        imageSaveFailed = true;
      }

      invalidateSettingsRead('prompts');
      const savedPrompt: api.CustomPromptInfo = {
        id: savedPromptId,
        name,
        description: promptDesc.trim(),
        content: customContent,
        image_url: savedImageUrl,
      };
      setCustomPrompts(prev => {
        const exists = prev.some(prompt => prompt.id === savedPromptId);
        return exists
          ? prev.map(prompt => prompt.id === savedPromptId ? savedPrompt : prompt)
          : [...prev, savedPrompt];
      });
      setSelectedPromptId(savedPromptId);
      setPromptImageUrl(savedImageUrl);
      if (!imageSaveFailed) {
        setPendingPromptImage(null);
        setPromptImageRemoved(false);
        if (promptImageInputRef.current) promptImageInputRef.current.value = '';
      }
      toast.success(selectedPromptId !== null && selectedPromptId <= -1000
        ? t('settings.toasts.promptUpdated')
        : t('settings.toasts.promptCreated'));
      if (imageSaveFailed) toast.error(t('settings.prompt.imageSaveError'));
    } catch (err) {
      console.error('Failed to save custom prompt:', err);
      toast.error(t('settings.toasts.promptSaveFailed'));
    } finally {
      setPromptSaving(false);
    }
  };

  const handleDeleteCustomPrompt = async () => {
    if (selectedPromptId === null || selectedPromptId > -1000) return;
    setPromptDeleting(true);
    try {
      await api.deleteCustomPrompt(selectedPromptId);
      invalidateSettingsRead('prompts');
      const deletedId = selectedPromptId;
      setCustomPrompts(prev => prev.filter(p => p.id !== deletedId));
      // Reset to default
      const def = prompts.find(p => p.is_default === 1);
      const fallbackId = def ? def.id : null;
      setSelectedPromptId(fallbackId);
      if (fallbackId !== null) {
        try { await api.selectPrompt(fallbackId); } catch { /* non-critical */ }
      }
      toast.success(t('settings.toasts.promptDeleted'));
    } catch (err) {
      console.error('Failed to delete custom prompt:', err);
      toast.error(t('settings.toasts.promptDeleteFailed'));
    } finally {
      setPromptDeleting(false);
    }
  };

  const handleAiGenerate = async () => {
    const instruction = aiInstruction.trim();
    if (!instruction) {
      toast.error(t('settings.toasts.describePrompt'));
      return;
    }
    setAiGenerating(true);
    setAiGenerated(null);
    try {
      const res = await promptGeneration.run(({signal,onProgress}) => api.generatePrompt({
        instruction,
        current_content: customContent,
        detail: aiDetail as 'minimal' | 'medium' | 'detailed' | 'none',
      },signal,onProgress));
      setAiGenerated(res.generated_prompt);
    } catch (err) {
      if (isGenerationCanceled(err)) return;
      console.error('AI prompt generation failed:', err);
      toast.error(api.getApiErrorMessage(err, t('settings.toasts.promptGenerateFailed')));
    } finally {
      setAiGenerating(false);
    }
  };

  const handleAiApply = () => {
    if (aiGenerated === null) return;
    setCustomContent(aiGenerated);
    setPromptSections(parsePromptSections(aiGenerated));
    setAiGenerated(null);
    toast.success(t('settings.toasts.promptApplied'));
  };

  const handleAiDismiss = () => {
    setAiGenerated(null);
  };

  // Diff between current content and AI-generated
  const aiDiff = useMemo(() => {
    if (aiGenerated === null) return null;
    return diffLines(customContent, aiGenerated);
  }, [aiGenerated, customContent]);

  const applyZoom = async (newPct: number) => {
    const previous = zoomPct;
    setZoomPct(newPct); setZoomInputValue(String(newPct));
    try { await setAppZoomPercent(newPct); }
    catch { setZoomPct(previous); setZoomInputValue(String(previous)); toast.error(t('settings.toasts.saveSettingFailed')); }
  };

  const handleZoomChange = (deltaPct: number) => {
    applyZoom(clampZoomPct(zoomPct + deltaPct));
  };

  const handleZoomInputBlur = () => {
    setZoomEditing(false);
    const num = Number(zoomInputValue.replace('%', '').trim());
    if (!Number.isFinite(num)) {
      setZoomInputValue(String(zoomPct));
      return;
    }
    applyZoom(clampZoomPct(num));
  };

  const handleZoomInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      (e.target as HTMLInputElement).blur();
    }
  };

  // ── Voice handlers ──

  const modelOptions: SelectOption[] = ttsModels.map(({ id, name, voices }) => {
    const isDownloadable = isDownloadableSpeechId(id);
    const status = isDownloadable ? localVoiceStatuses[DOWNLOADABLE_SPEECH_IDS.indexOf(id)].data : undefined;
    const downloading = status?.downloading
      || pendingLocalVoiceActions.some(item => item.modelId === id && item.action === 'install');
    return {
      value: id,
      label: name,
      hint: isDownloadable ? t(status?.runtimeAvailable === false ? 'settings.voice.dictationRuntimeUnavailable' : 'settings.voice.localVoicePackageHint') : undefined,
      disabled: status?.runtimeAvailable === false || (!isDownloadable && isLocalSpeechEngine(id) && voices.length === 0),
      badge: isDownloadable && (status || downloading) ? {
        color: status?.runtimeAvailable === false ? 'warning' : status?.installed ? 'success' : 'info',
        text: t(status?.runtimeAvailable === false ? 'settings.voice.dictationUnavailable' : downloading ? 'settings.voice.dictationDownloading'
          : status?.installed ? 'settings.voice.dictationInstalled' : 'settings.voice.dictationDownloadRequired'),
      } : undefined,
    };
  });

  const selectedVoiceListLoading = isLocalSpeechEngine(ttsSettings.modelId)
    ? localVoicesLoading
    : !isLocalTtsModel(ttsSettings.modelId) && remoteProvidersQuery.isPending;

  const shownTtsModel = localVoicePreview ?? ttsSettings.modelId;
  const selectedLocalVoiceId = isDownloadableSpeechId(shownTtsModel) ? shownTtsModel : null;
  const localVoiceStatus = selectedLocalVoiceId ? localVoiceStatuses[DOWNLOADABLE_SPEECH_IDS.indexOf(selectedLocalVoiceId)] : undefined;
  const selectedLocalVoice = localVoiceStatus?.data;
  const localVoiceUnavailable = selectedLocalVoice?.runtimeAvailable === false;
  const localVoiceInstalled = selectedLocalVoice?.installed === true && !localVoiceUnavailable;
  const localVoiceDownloading = selectedLocalVoice?.downloading
    || pendingLocalVoiceActions.some(item => item.modelId === selectedLocalVoiceId && item.action === 'install');
  const localVoiceManaging = pendingLocalVoiceActions.some(item => item.modelId === selectedLocalVoiceId && item.action !== 'install');
  const currentVoiceSelectable = !selectedLocalVoiceId || (localVoiceInstalled && !localVoicePreview && !localVoiceManaging);
  const localVoicePercent = selectedLocalVoice?.total
    ? Math.min(100, Math.floor(100 * selectedLocalVoice.received / selectedLocalVoice.total))
    : null;
  const localVoiceSize = selectedLocalVoice?.total
    ? new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 })
      .format(selectedLocalVoice.total / 1_000_000)
    : null;

  const applyTtsModel = (modelId: string) => {
    const voices = getVoicesForModel(modelId);
    if (isLocalSpeechEngine(modelId) && voices.length === 0) return;
    localVoicePreviewRef.current = null;
    setLocalVoicePreview(null);
    const current = getTtsSettings();
    const matchingVoice = isLocalSpeechEngine(modelId) && isLocalSpeechEngine(current.modelId)
      ? voices.find(voice => voice.id === current.voiceId) : undefined;
    const newSettings: TtsSettings = {
      ...current,
      modelId,
      voiceId: matchingVoice?.id ?? voices[0]?.id ?? '',
    };
    setTtsSettingsState(newSettings);
    setTtsSettings(newSettings);
    setPreviewPlaying(false);
  };

  const handleModelChange = (modelId: string) => {
    previewRequest.current?.abort();
    previewRequest.current = null;
    setPreviewPlaying(false);
    if (isDownloadableSpeechId(modelId) && !localModelIsUsable(modelId)) {
      localVoicePreviewRef.current = modelId;
      setLocalVoicePreview(modelId);
      return;
    }
    applyTtsModel(modelId);
  };

  const handleVoiceChange = (voiceId: string) => {
    const newSettings = { ...ttsSettings, voiceId };
    setTtsSettingsState(newSettings);
    setTtsSettings(newSettings);
    setPreviewPlaying(false);
  };

  const handleVolumeChange = (volume: number) => {
    const newSettings = { ...ttsSettings, volume };
    setTtsSettingsState(newSettings);
    setTtsSettings(newSettings);
  };

  const handleSfxVolumeChange = (sfxVolume: number) => {
    const newSettings = { ...ttsSettings, sfxVolume };
    setTtsSettingsState(newSettings);
    setTtsSettings(newSettings);
  };

  const handlePreview = () => {
    previewRequest.current?.abort();
    const request = new AbortController();
    previewRequest.current = request;
    const { modelId, voiceId } = getTtsSettings();
    setPreviewPlaying(true);
    void ttsPreview(modelId, voiceId, { signal: request.signal }).finally(() => {
      if (previewRequest.current === request) {
        previewRequest.current = null;
        setPreviewPlaying(false);
      }
    });
  };

  const selectedPersona = personas.find(persona => persona.id === selectedPersonaId);
  const personaBusy = coreMemorySaving || personaDeleting || personaActivating;
  const personaDirty = selectedPersonaId === NEW_PERSONA_ID
    ? Boolean(personaName || personaDescription || coreMemory || pendingPersonaImage || !allowCoreMemoryUpdate)
    : Boolean(selectedPersona && (
      personaName !== selectedPersona.name || personaDescription !== (selectedPersona.description || '') ||
      coreMemory !== (selectedPersona.core_memory || '') ||
      allowCoreMemoryUpdate !== (selectedPersona.allow_core_memory_update === 1) ||
      pendingPersonaImage || personaImageRemoved
    ));
  const selectedCharacterCard = customPrompts.find(prompt => prompt.id === selectedPromptId)?.character_card;

  return (
    <div className={s.overlay} data-show-decoration={present && headerReady} style={{ pointerEvents: present ? undefined : 'none' }}>
      {/* Fading the wrapper changes what backdrop-filter can see during opening. */}
      <motion.div
        className={s.backdrop}
        aria-hidden="true"
        variants={backdropVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
      />
      <motion.div
        className={s.frame}
        onClick={(e) => e.stopPropagation()}
        variants={modalVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
      >
        {present && <SettingsAssistant key={appScope} section={section} isAdmin={isAdmin} onSelect={selectSettingsSection} />}
        <div className={s.modal} data-appearance-part="settings" data-effect-target="settings" data-settling={!headerReady}>
        <motion.div className={s.header} data-appearance-part="settings-header" variants={modalContentVariants}
          onAnimationComplete={phase => { if (phase === 'visible') setHeaderReady(true); }}>
          <span className={s.title} data-appearance-part="settings-title">{t('settings.title')}</span>
          <span className={s.versionLabel}>v{(window as any).electronAPI?.appVersion || ''}</span>
          <button className={s.closeBtn} onClick={onClose} aria-label={t('common.close')}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </motion.div>

        <motion.div className={s.body} variants={modalContentVariants}>
          <SettingsNavigation section={section} isAdmin={isAdmin} preloads={sectionPreloads}
            searchEntries={agentCatalogQuery.data?.agents.map(agent => ({ section: 'agents' as const, key: `subagent:${agent.id}`, label: agent.name, relatedText: [agent.description] }))}
            onSelect={selectSettingsSection} />
          <div className={s.settingsContent} data-appearance-part="settings-content" data-effect-target={`settings.${section}`}>
            {unavailable && <div className={s.searchNotice} role="status">{t('settings.navigation.hiddenField')}</div>}
            {(section === 'themes' || section === 'chatLayout') && (
              <header className={`${s.panelTitle} ${s.appearanceHeader}`}>
                <span>{t('settings.app.layout.appearance')}</span>
                <SegmentedControl label={t('settings.app.layout.appearance')} value={section}
                  options={[{ value: 'themes', label: t('settings.sections.themes') },
                    { value: 'chatLayout', label: t('chatLayout.title') }]}
                  onChange={value => selectSettingsSection(value === 'chatLayout' ? 'chatLayout' : 'themes')} />
              </header>
            )}
            <div className={s.settingsPanelHost} ref={panelRef}>
          {/* Right panel */}
          {section === 'account' && (
            <div className={`${s.panel} ${a.accountPanel}`}>
              <div className={s.panelTitle}>
                {t('settings.sections.account')}
                <span className={s.planBadge}>{(user?.plan || 'free').toUpperCase()}</span>
              </div>
              <section className={a.accountFields}>
                  <label className={s.fieldLabel} htmlFor="account-display-name">{t('settings.account.personas.accountName')}</label>
                  <input id="account-display-name" className={s.fieldInput} type="text" value={nameValue} onChange={event => setNameValue(event.target.value)} onKeyDown={handleNameKeyDown} placeholder={t('settings.account.namePlaceholder')} disabled={saving} />
                  <span className={a.help}>{t('settings.account.redesign.accountNameHelp')}</span>
                  <button className={s.saveBtn} onClick={handleSaveName} disabled={saving || !nameValue.trim() || nameValue.trim() === user?.name}>{saving ? t('common.saving') : t('common.save')}</button>
              </section>
              <section className={a.preferences}>
                <div className={s.fieldGroup}>
                  <label className={s.fieldLabel}>{t('settings.account.timezone')}</label>
                  <span className={a.help}>{t('settings.account.timezoneHelp')}{!user?.timezone_confirmed ? ` ${t('settings.account.timezoneNotConfigured')}` : ''}</span>
                  <Select options={timezoneOptions} value={timezoneValue} onChange={setTimezoneValue} searchable maxVisibleItems={7} />
                  <button className={s.saveBtn} onClick={handleSaveTimezone} disabled={timezoneSaving || uiSettingsSaving || !timezoneValue}>{timezoneSaving ? t('common.saving') : t('common.save')}</button>
                </div>
                <div className={settingsRows.row}>
                  <div className={settingsRows.text}>
                    <span id="account-messageTime" className={settingsRows.label}>{t('settings.account.messageTime')}</span>
                    <p id="account-messageTime-help">{t('settings.account.messageTimeHelp')}{!user?.timezone_confirmed && ` ${t('settings.account.messageTimeNeedsTimezone')}`}</p>
                  </div>
                  <button type="button" role="switch" aria-labelledby="account-messageTime" aria-describedby="account-messageTime-help"
                    aria-checked={Boolean(uiSettings.include_message_time)}
                    className={`${switchStyles.toggle} ${uiSettings.include_message_time ? switchStyles.toggleActive : ''}`}
                    disabled={uiSettingsSaving || timezoneSaving || !user?.timezone_confirmed || reads.ui.isPending}
                    onClick={() => toggleUiSetting('include_message_time')}><span /></button>
                </div>
              </section>
              <section className={a.security}>
                <section className={a.accountFields}>
                  <h3 className={a.heading}>{t('settings.account.changePassword')}</h3>
                    <input className={s.fieldInput} type="password" value={pwdCurrent} onChange={event => setPwdCurrent(event.target.value)} placeholder={t('settings.account.currentPassword')} aria-label={t('settings.account.currentPassword')} autoComplete="current-password" disabled={passwordSaving} />
                    <input className={s.fieldInput} type="password" value={newPassword} onChange={event => setNewPassword(event.target.value)} placeholder={t('settings.account.newPassword')} aria-label={t('settings.account.newPassword')} minLength={8} autoComplete="new-password" disabled={passwordSaving} />
                    <button className={s.saveBtn} onClick={handleChangePassword} disabled={passwordSaving || !pwdCurrent || newPassword.length < 8}>{passwordSaving ? t('common.saving') : t('settings.account.changePassword')}</button>
                </section>
                <section className={a.accountFields}>
                  <h3 className={a.heading}>{t('settings.account.changeLogin')}</h3>
                    <input className={s.fieldInput} type="text" value={newLogin} onChange={event => setNewLogin(event.target.value)} placeholder={t('settings.account.newLogin')} aria-label={t('settings.account.newLogin')} autoComplete="username" disabled={loginSaving} />
                    <input className={s.fieldInput} type="password" value={loginCurrent} onChange={event => setLoginCurrent(event.target.value)} placeholder={t('settings.account.currentPassword')} aria-label={t('settings.account.currentPassword')} autoComplete="current-password" disabled={loginSaving} />
                    <button className={s.saveBtn} onClick={handleChangeLogin} disabled={loginSaving || !loginCurrent || !newLogin.trim()}>{loginSaving ? t('common.saving') : t('settings.account.changeLogin')}</button>
                </section>
              </section>
            </div>
          )}

          {section === 'personas' && (
            <div className={`${s.panel} ${a.accountPanel}`}>
              <div className={s.panelTitle}>{t('settings.sections.personas')}</div>
              <p className={a.intro}>{t('settings.account.redesign.intro')}</p>
              <div className={a.headingRow}>
                <span className={a.help}>{t('settings.account.redesign.selectHelp')}</span>
              </div>
              <AccountPersonaCards personas={personas} selectedId={selectedPersonaId} disabled={personaBusy}
                loading={personasQuery.isLoading} onSelect={handleSelectPersona} />
              {personasQuery.isError && <p className={a.help} role="alert">{t('settings.account.personas.errors.select')} <button className={a.textAction} onClick={() => void personasQuery.refetch()}>{t('playerInstructions.reload')}</button></p>}

              {selectedPersonaId !== null && <section className={a.personaEditor} aria-label={t('settings.account.redesign.editPersona')}>
                {selectedPersonaId === NEW_PERSONA_ID && <h3 className={a.heading}>{t('settings.account.redesign.newPersona')}</h3>}
                <div className={a.identity}>
                  <div className={a.avatarColumn}>
                    <button type="button" className={a.avatarButton} disabled={personaBusy} onClick={() => personaImageInputRef.current?.click()} aria-label={t('settings.prompt.imageChoose')} title={t('settings.prompt.imageChoose')}>
                      {(pendingPersonaImage?.previewUrl || personaImageUrl)
                        ? <AvatarImage src={pendingPersonaImage?.previewUrl || api.resolveImageUrl(personaImageUrl!, 320)} />
                        : <span aria-hidden="true">{personaName.trim().slice(0, 1).toLocaleUpperCase() || '+'}</span>}
                      <span className={a.camera} aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 7h5l2-3h4l2 3h5v14H3z"/><circle cx="12" cy="13" r="4"/></svg></span>
                    </button>
                    {(pendingPersonaImage || personaImageUrl) && <button type="button" className={a.textAction} disabled={personaBusy} onClick={() => {
                      setPendingPersonaImage(null); setPersonaImageUrl(null); setPersonaImageRemoved(true);
                    }}>{t('common.delete')}</button>}
                    <input ref={personaImageInputRef} className={s.promptImageInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" onChange={event => { handlePersonaImageSelect(event.target.files?.[0]); event.target.value = ''; }} />
                  </div>
                  <div className={a.identityFields}>
                    <div className={a.field}>
                      <label className={s.fieldLabel} htmlFor="persona-display-name">{t('settings.account.redesign.chatName')}</label>
                      <input id="persona-display-name" className={s.fieldInput} value={personaName} onChange={event => setPersonaName(event.target.value.slice(0, 80))} maxLength={80} placeholder={t('settings.account.personas.namePlaceholder')} disabled={personaBusy} />
                    </div>
                    <div className={a.field}>
                      <label className={s.fieldLabel} htmlFor="persona-description">{t('settings.account.redesign.description')}</label>
                      <input id="persona-description" className={s.fieldInput} value={personaDescription} onChange={event => setPersonaDescription(event.target.value.slice(0, 240))} maxLength={240} placeholder={t('settings.account.personas.descriptionPlaceholder')} disabled={personaBusy} />
                    </div>
                  </div>
                </div>
                <span className={a.help}>{t('settings.account.redesign.identityHelp')}</span>
                <div className={a.field}>
                  <div className={a.memoryHeading}>
                    <label className={a.sectionLabel} htmlFor="persona-core-memory">{t('settings.account.personas.coreMemory')}</label>
                    <span className={a.charCount}>{coreMemory.length.toLocaleString(i18n.language)}</span>
                  </div>
                  <span className={a.help}>{t('settings.account.redesign.memoryHelp')}</span>
                  <textarea id="persona-core-memory" className={s.textareaInput} value={coreMemory} onChange={event => setCoreMemory(event.target.value)} placeholder={t('settings.account.memoryPlaceholder')} rows={5} disabled={personaBusy} />
                  <Checkbox checked={allowCoreMemoryUpdate} onChange={setAllowCoreMemoryUpdate} label={t('settings.account.personas.allowCoreMemoryUpdate')} disabled={personaBusy} />
                </div>
                <div className={a.editorActions}>
                  <button className={s.saveBtn} onClick={handleSaveCoreMemory} disabled={personaBusy || !personaName.trim() || (selectedPersonaId !== NEW_PERSONA_ID && !personaDirty)}>
                    {coreMemorySaving ? t('common.saving') : selectedPersonaId === NEW_PERSONA_ID ? t('common.create') : t('common.save')}
                  </button>
                  {(personaDirty || personaInstructionsDirty) && <span className={a.dirty}>{t('settings.account.redesign.unsaved')}</span>}
                </div>
                <div className={a.instructions}>
                  {selectedPersonaId > 0 ? <PlayerInstructionsEditor key={selectedPersonaId} scope="persona" targetId={selectedPersonaId} onDirtyChange={setPersonaInstructionsDirty} appearance="settings" /> : <small className={a.help}>{t('playerInstructions.createPersonaFirst')}</small>}
                </div>
                {selectedPersonaId > 0 && personas.length > 2 && <div className={a.personaFooter}>
                  <button className={`${a.textAction} ${a.deletePersona}`} type="button" onClick={() => setConfirmDeletePersona(true)} disabled={personaBusy}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" /></svg>
                    {personaDeleting ? t('common.deleting') : t('common.delete')}
                  </button>
                </div>}
              </section>}

            </div>
          )}

          {section === 'memory' && <GlobalMemorySettings />}
          {section === 'intuition' && <IntuitionSettings />}
          {section === 'autoConfirmation' && <AutoConfirmationSettings />}

          {section === 'connections' && (
            <div className={s.panel}>
              <div className={s.panelTitle}>{t('settings.sections.connections')}</div>
              <div className={s.connectionsHelp}>{t('settings.connections.help')}</div>

              {reads.link.isLoading ? (
                <Loader>{t('common.loading')}</Loader>
              ) : (
                <div className={s.connectionCard}>
                  <div className={s.connectionIconWrap}>
                    <img className={s.connectionIcon} src={telegramIcon} alt="" />
                  </div>
                  <div className={s.connectionInfo}>
                    <div className={s.connectionTitleRow}>
                      <span className={s.connectionTitle}>Telegram</span>
                      <span className={`${s.connectionStatus} ${linkStatus?.linked ? s.connectionStatusLinked : ''}`}>
                        {linkStatus?.linked
                          ? t('settings.connections.connected')
                          : t('settings.connections.notConnected')}
                      </span>
                    </div>
                    <div className={s.connectionSubtitle}>
                      {linkStatus?.linked
                        ? (linkStatus.tg_username
                          ? `${linkStatus.tg_username.startsWith('@') ? '' : '@'}${linkStatus.tg_username}`
                          : t('settings.connections.telegramAccount'))
                        : t('settings.connections.telegramDescription')}
                    </div>
                  </div>

                  {linkStatus?.linked ? (
                    <button
                      className={s.connectionDangerBtn}
                      onClick={() => {
                        setUnlinkDataOwner('desktop');
                        setShowTelegramUnlinkModal(true);
                      }}
                      disabled={linkStatus.can_unlink === false}
                    >
                      {t('settings.connections.unlink')}
                    </button>
                  ) : (
                    <button
                      className={s.saveBtn}
                      onClick={() => setShowTelegramLinkModal(true)}
                    >
                      {t('settings.connections.link')}
                    </button>
                  )}
                </div>
              )}

              {linkStatus?.linked && (
                <div className={s.connectionNotice}>
                  {t('settings.connections.unlinkHelp')}
                </div>
              )}
            </div>
          )}

          {section === 'prompt' && (
            <div className={`${s.panel} ${promptStyles.panel}`}>
              <div className={s.panelTitle}>{t('settings.sections.prompt')}</div>
              <p className={agentsStyles.intro}>{t('settings.prompt.catalog.help')}</p>

              {reads.prompts.isLoading ? (
                <Loader>{t('common.loading')}</Loader>
              ) : (
                <div className={promptStyles.workspace}>
                  <PromptCatalog
                    options={[
                      ...prompts.map(prompt => ({ ...prompt, kind: 'default' as const })),
                      ...customPrompts.map(prompt => ({ ...prompt, kind: 'custom' as const })),
                    ]}
                    value={selectedPromptId} onChange={requestPromptSelection}
                    disabled={promptSaving || promptDeleting || aiGenerating} />

                  <div className={promptStyles.detail}>
                  <PromptSelection options={[
                    ...prompts.map(prompt => ({ ...prompt, kind: 'default' as const })),
                    ...customPrompts.map(prompt => ({ ...prompt, kind: 'custom' as const })),
                  ]} value={selectedPromptId} />
                  {(selectedPromptId === CUSTOM_PROMPT_ID || (selectedPromptId !== null && selectedPromptId <= -1000)) && (
                    <div className={s.fieldGroup}>
                      <label className={s.fieldLabel}>
                        {selectedPromptId === CUSTOM_PROMPT_ID ? t('settings.prompt.new') : t('settings.prompt.edit')}
                      </label>
                      <input
                        className={s.fieldInput}
                        value={promptName}
                        onChange={(e) => setPromptName(e.target.value.slice(0, 80))}
                        placeholder={t('settings.prompt.namePlaceholder')}
                        maxLength={80}
                      />
                      <input
                        className={s.fieldInput}
                        value={promptDesc}
                        onChange={(e) => setPromptDesc(e.target.value.slice(0, 200))}
                        placeholder={t('settings.prompt.descriptionPlaceholder')}
                        maxLength={200}
                      />
                      <div className={s.promptImageEditor}>
                        <div className={s.promptImagePreview}>
                          {(pendingPromptImage?.previewUrl || promptImageUrl) ? (
                            <img
                              src={pendingPromptImage?.previewUrl || api.resolveImageUrl(promptImageUrl!, 320)}
                              alt=""
                            />
                          ) : (
                            <span>{t('settings.prompt.imageEmpty')}</span>
                          )}
                        </div>
                        <div className={s.promptImageActions}>
                          <span className={s.fieldLabel}>{t('settings.prompt.image')}</span>
                          <span className={s.promptImageHelp}>{t('settings.prompt.imageHelp')}</span>
                          <div className={s.promptImageButtons}>
                            <button
                              className={s.cancelBtn}
                              type="button"
                              onClick={() => promptImageInputRef.current?.click()}
                            >
                              {t('settings.prompt.imageChoose')}
                            </button>
                            {(pendingPromptImage || promptImageUrl) && (
                              <button className={s.cancelBtn} type="button" onClick={handlePromptImageRemove}>
                                {t('common.delete')}
                              </button>
                            )}
                          </div>
                          <input
                            ref={promptImageInputRef}
                            className={s.promptImageInput}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                            onChange={(event) => handlePromptImageSelect(event.target.files?.[0])}
                          />
                        </div>
                      </div>

                      <div className={s.promptEditorModes}>
                        <button
                          type="button"
                          className={`${s.promptEditorMode} ${promptEditorMode === 'usual' ? s.promptEditorModeActive : ''}`}
                          onClick={() => handlePromptEditorModeChange('usual')}
                        >
                          {t('settings.prompt.modeUsual')}
                        </button>
                        <button
                          type="button"
                          className={`${s.promptEditorMode} ${promptEditorMode === 'advanced' ? s.promptEditorModeActive : ''}`}
                          onClick={() => handlePromptEditorModeChange('advanced')}
                        >
                          {t('settings.prompt.modeAdvanced')}
                        </button>
                      </div>

                      {promptEditorMode === 'usual' ? (
                        <textarea
                          className={s.textareaInput}
                          value={customContent}
                          onChange={(e) => setCustomContent(e.target.value.slice(0, maxPromptLength))}
                          placeholder={t('settings.prompt.textPlaceholder')}
                          rows={8}
                          maxLength={maxPromptLength}
                        />
                      ) : (
                        <div className={s.promptAdvancedFields}>
                          {(['description', 'personality', 'scenario', 'examples', 'other'] as const).map(key => (
                            <label className={s.promptAdvancedField} key={key}>
                              <span className={s.fieldLabel}>{t(`settings.prompt.sections.${key}`)}</span>
                              <textarea
                                className={s.textareaInput}
                                value={promptSections[key]}
                                onChange={(event) => handlePromptSectionChange(key, event.target.value)}
                                placeholder={t(`settings.prompt.sectionPlaceholders.${key}`)}
                                rows={key === 'examples' ? 5 : 3}
                              />
                            </label>
                          ))}
                        </div>
                      )}
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 'calc(8px * var(--appearance-density, 1))' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'calc(8px * var(--appearance-density, 1))' }}>
                          <button
                            className={s.saveBtn}
                            onClick={handleSaveCustomPrompt}
                            disabled={promptSaving}
                          >
                            {promptSaving ? t('common.saving') : (selectedPromptId === CUSTOM_PROMPT_ID ? t('common.create') : t('common.save'))}
                          </button>
                          {selectedCharacterCard && (
                            <button
                              className={s.saveBtn}
                              type="button"
                              onClick={() => void handleStartCharacterChat()}
                              disabled={promptSaving || characterChatStarting}
                            >
                              {characterChatStarting
                                ? t('settings.prompt.characterCard.startingChat')
                                : t('settings.prompt.characterCard.startChat')}
                            </button>
                          )}
                          {selectedPromptId !== null && selectedPromptId <= -1000 && (
                            <button
                              className={s.cancelBtn}
                              onClick={handleDeleteCustomPrompt}
                              disabled={promptDeleting}
                              style={{ color: '#e74c3c' }}
                            >
                              {promptDeleting ? t('common.deleting') : t('common.delete')}
                            </button>
                          )}
                        </div>
                        <span style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: customContent.length >= maxPromptLength ? '#e74c3c' : 'var(--text-hint)' }}>
                          {customContent.length} / {maxPromptLength}
                        </span>
                      </div>

                      {/* AI generation */}
                      <div className={s.fieldGroup}>
                        <div className={s.macroFormDivider} />
                        <button
                          onClick={() => setAiPanelOpen(v => !v)}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))',
                            background: 'transparent', border: 'none', cursor: 'pointer',
                            color: aiPanelOpen ? 'var(--accent_icon, var(--accent))' : 'var(--text-muted)',
                            fontSize: 'calc(13px * var(--appearance-ui-scale, 1))', fontWeight: 500, padding: 0,
                            transition: 'color 0.1s',
                          }}
                          type="button"
                        >
                          <span>{t('settings.prompt.ai')}</span>
                          <svg
                            width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                            style={{ transition: 'transform 0.15s', transform: aiPanelOpen ? 'rotate(180deg)' : 'none' }}
                          >
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </button>

                        <AnimatePresence initial={false}>
                          {aiPanelOpen && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto', transition: { duration: 0.2, ease: 'easeOut' } }}
                              exit={{ opacity: 0, height: 0, transition: { duration: 0.15 } }}
                              style={{ overflow: 'visible' }}
                            >
                              <div style={{ marginTop: '10px' }}>
                                <span className={s.fieldLabel} style={{ display: 'block', marginBottom: '6px' }}>
                                  {modelCatalog.data ? t('chat.model.inherit', {
                                    model: modelCatalog.data.models.find(model => model.id === modelCatalog.data?.preferred_model)?.name ?? t('chat.reasoning.auto'),
                                  }) : t('settings.prompt.primaryModelHelp')}
                                </span>
                                <textarea
                                  className={s.textareaInput}
                                  value={aiInstruction}
                                  onChange={(e) => setAiInstruction(e.target.value.slice(0, 50000))}
                                  placeholder={t('settings.prompt.aiPlaceholder')}
                                  rows={2}
                                  maxLength={50000}
                                />
                                <div style={{ marginTop: '8px' }}>
                                  <label className={s.fieldLabel} style={{ display: 'block', marginBottom: '4px' }}>
                                    {t('settings.prompt.detail')}
                                  </label>
                                  <Select
                                    options={[
                                      { value: 'minimal', label: t('settings.prompt.detailMinimal') },
                                      { value: 'medium', label: t('settings.prompt.detailMedium') },
                                      { value: 'detailed', label: t('settings.prompt.detailDetailed') },
                                      { value: 'none', label: t('settings.prompt.detailAny') },
                                    ]}
                                    value={aiDetail}
                                    onChange={setAiDetail}
                                  />
                                </div>
                                {!aiGenerating && <button
                                  className={s.saveBtn}
                                  onClick={handleAiGenerate}
                                  disabled={aiGenerating || !aiInstruction.trim()}
                                  style={{ marginTop: '8px' }}
                                  type="button"
                                >
                                  {t('settings.prompt.generate')}
                                </button>}

                                <UtilityGeneration generation={promptGeneration} />

                                {/* Diff preview */}
                                {aiDiff && (
                                  <div className={s.aiDiffWrap}>
                                    <div className={s.aiDiffHeader}>
                                      <span>{t('settings.prompt.preview')}</span>
                                      <div style={{ display: 'flex', gap: 'calc(6px * var(--appearance-density, 1))' }}>
                                        <button
                                          type="button"
                                          className={s.aiDiffApplyBtn}
                                          onClick={handleAiApply}
                                        >
                                          {t('common.apply')}
                                        </button>
                                        <button
                                          type="button"
                                          className={s.cancelBtn}
                                          onClick={handleAiDismiss}
                                        >
                                          {t('common.cancel')}
                                        </button>
                                      </div>
                                    </div>
                                    <div className={s.aiDiffBody}>
                                      {aiDiff.map((part, i) => (
                                        <div
                                          key={i}
                                          className={`${s.aiDiffLine} ${
                                            part.added ? s.aiDiffAdded :
                                            part.removed ? s.aiDiffRemoved : ''
                                          }`}
                                        >
                                          <span className={s.aiDiffPrefix}>
                                            {part.added ? '+' : part.removed ? '−' : ' '}
                                          </span>
                                          <span className={s.aiDiffText}>{part.value}</span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                  )}
                  </div>
                </div>
              )}
            </div>
          )}

          {section === 'data' && (
            <div className={s.panel}>
              <div className={s.panelTitle}>{t('settings.sections.data')}</div>
              <p className={s.connectionsHelp}>{t('settings.data.help')}</p>

              <div className={s.voiceSectionTitle}>{t('settings.data.sillyTavern.title')}</div>
              <p className={s.connectionsHelp}>{t('settings.data.sillyTavern.help')}</p>

              <div className={s.dataImportGrid}>
                <section className={`${s.dataImportCard} ${s.dataImportFeatured}`}>
                  <div>
                    <span className={s.dataImportIcon}><Icon name="database" size={18} /></span>
                    <h4>{t('settings.data.backup.title')}</h4>
                    <p>{t('settings.data.backup.help')}</p>
                  </div>
                  <div className={s.dataImportActions}>
                    <button
                      className={s.saveBtn}
                      type="button"
                      onClick={() => sillyTavernBackupInputRef.current?.click()}
                      disabled={sillyTavernBackupReading || sillyTavernBackupImporting}
                    >
                      {sillyTavernBackupReading ? t('settings.data.backup.reading') : t('settings.data.backup.button')}
                    </button>
                    <input
                      ref={sillyTavernBackupInputRef}
                      className={s.promptImageInput}
                      type="file"
                      accept=".zip,application/zip"
                      onChange={event => void handleSillyTavernBackupSelect(event.target.files?.[0])}
                    />
                  </div>
                  {lastBackupImport && (
                    <div className={s.dataImportResult}>
                      <span>{t('settings.data.backup.importedResult', {
                        characters: lastBackupImport.characters.created,
                        personas: lastBackupImport.personas.created + lastBackupImport.personas.updated,
                        chats: lastBackupImport.chats.created,
                      })}</span>
                      {lastBackupImport.chat_memory.detected > 0 && (
                        <span>{t('settings.data.backup.chatMemoryImportedResult', {
                          chats: lastBackupImport.chat_memory.indexed,
                          messages: lastBackupImport.chat_memory.messages_indexed,
                          errors: lastBackupImport.chat_memory.errors,
                        })}</span>
                      )}
                      <span>{t('settings.data.backup.mediaResult', lastBackupImport.media)}</span>
                      <span>{t('settings.data.backup.groupsResult', lastBackupImport.groups)}</span>
                      {lastBackupImport.warnings.map(warning => <span key={warning}>{t('settings.data.backup.warnings.' + warning)}</span>)}
                    </div>
                  )}
                </section>
              </div>

              <h3 className={s.dataImportHeading}>{t('settings.data.individualImports')}</h3>

              <div className={s.dataImportGrid}>
                <section className={s.dataImportCard}>
                  <div>
                    <span className={s.dataImportIcon}><Icon name="avatar" size={18} /></span>
                    <h4>{t('settings.data.character.title')}</h4>
                    <p>{t('settings.data.character.help')}</p>
                  </div>
                  <div className={s.dataImportActions}>
                    <button className={s.cancelBtn} type="button" onClick={() => characterCardInputRef.current?.click()} disabled={characterCardReading || characterCardImporting}>
                      {characterCardReading ? t('settings.prompt.characterCard.reading') : t('settings.data.character.button')}
                    </button>
                    <input
                      ref={characterCardInputRef}
                      className={s.promptImageInput}
                      type="file"
                      accept=".json,.png,application/json,image/png"
                      onChange={event => handleCharacterCardSelect(event.target.files?.[0])}
                    />
                  </div>
                  {lastImportedPrompt && (
                    <div className={s.dataImportResult}>
                      <span>{t('settings.data.character.imported', { name: lastImportedPrompt.name })}</span>
                      <button className={s.cancelBtn} type="button" onClick={() => setSection('prompt')}>{t('settings.data.openCharacter')}</button>
                    </div>
                  )}
                </section>

                <section className={s.dataImportCard}>
                  <div>
                    <span className={s.dataImportIcon}><Icon name="user" size={18} /></span>
                    <h4>{t('settings.data.personas.title')}</h4>
                    <p>{t('settings.data.personas.help')}</p>
                  </div>
                  <div className={s.dataImportActions}>
                    <button className={s.cancelBtn} type="button" onClick={() => personaImportInputRef.current?.click()} disabled={personaImportReading || personaImporting}>
                      {personaImportReading ? <Loader inline>{t('common.loading')}</Loader> : t('settings.data.personas.button')}
                    </button>
                    <input
                      ref={personaImportInputRef}
                      className={s.promptImageInput}
                      type="file"
                      accept="application/json,.json"
                      onChange={event => handlePersonaImportSelect(event.target.files?.[0])}
                    />
                  </div>
                  {lastPersonaImport && (
                    <div className={s.dataImportResult}>
                      <span>{t('settings.data.personas.imported', { created: lastPersonaImport.created, updated: lastPersonaImport.updated })}</span>
                      <button className={s.cancelBtn} type="button" onClick={() => setSection('account')}>{t('settings.data.openPersonas')}</button>
                    </div>
                  )}
                </section>

                <section className={s.dataImportCard}>
                  <div>
                    <span className={s.dataImportIcon}><Icon name="file" size={18} /></span>
                    <h4>{t('settings.data.chats.title')}</h4>
                    <p>{t('settings.data.chats.help')}</p>
                  </div>
                  <div className={s.dataImportActions}>
                    <button className={s.cancelBtn} type="button" onClick={() => sillyTavernChatInputRef.current?.click()} disabled={sillyTavernChatsReading || sillyTavernChatsImporting}>
                      {sillyTavernChatsReading ? <Loader inline>{t('common.loading')}</Loader> : t('settings.data.chats.button')}
                    </button>
                    <input
                      ref={sillyTavernChatInputRef}
                      className={s.promptImageInput}
                      type="file"
                      multiple
                      accept=".jsonl,application/json"
                      onChange={event => void handleSillyTavernChatSelect(event.target.files)}
                    />
                  </div>
                  {lastChatImport && (
                    <div className={s.dataImportResult}>
                      <span>{t('settings.data.chats.importedResult', {
                        created: lastChatImport.filter(result => result.status === 'created').length,
                        existing: lastChatImport.filter(result => result.status === 'existing').length,
                      })}</span>
                      <button
                        className={s.cancelBtn}
                        type="button"
                        onClick={async () => {
                          const target = lastChatImport[lastChatImport.length - 1];
                          if (!target) return;
                          await onChatCreated?.(target.chat_id);
                          onClose();
                        }}
                      >
                        {t('settings.data.openChat')}
                      </button>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {section === 'voice' && (
            <div className={s.panel}>
              <div className={s.panelTitle}>{t('settings.sections.voice')}</div>

              <WakeWordSettings />
              <DictationSettings />
              <section className={voiceStyles.block}>
              <h3>{t('settings.voice.synthesisTitle')}</h3>
              <div className={voiceStyles.grid}>

              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t('settings.voice.model')}</label>
                <div className={voiceStyles.modelRow}>
                  <Select
                    className={voiceStyles.modelSelect}
                    options={modelOptions}
                    value={shownTtsModel}
                    onChange={handleModelChange}
                    ariaLabel={t('settings.voice.model')}
                    placeholder={t('settings.voice.modelPlaceholder')}
                    disabled={modelOptions.length === 0}
                  />
                  {selectedLocalVoiceId && !localVoiceUnavailable && (selectedLocalVoice || localVoiceDownloading) && (
                    <div className={voiceStyles.modelActions}>
                      {localVoiceDownloading ? <>
                        <span className={voiceStyles.modelProgress} role="status" aria-label={t('settings.voice.dictationDownloading')}>
                          {localVoicePercent === null ? '…' : `${localVoicePercent}%`}
                        </span>
                        <ModelActionButton icon="close" label={t('settings.voice.dictationCancelDownload')}
                          disabled={!selectedLocalVoice?.downloading || localVoiceManaging}
                          onClick={() => localVoicePackage.mutate({ action: 'cancel', modelId: selectedLocalVoiceId })} />
                      </> : localVoiceInstalled ? <>
                        {localVoicePreview && <ModelActionButton icon="check" label={t('settings.voice.dictationUseModel')}
                          onClick={() => applyTtsModel(selectedLocalVoiceId)} />}
                        {!selectedLocalVoice?.bundled && <ModelActionButton icon="trash" label={t('settings.voice.dictationRemoveDownload')}
                          disabled={localVoiceManaging} onClick={() => localVoicePackage.mutate({ action: 'remove', modelId: selectedLocalVoiceId })} />}
                      </> : (
                        <ModelActionButton icon="download" caption={localVoiceSize ?? undefined}
                          label={localVoiceSize ? t('settings.voice.dictationDownloadWithSize', { size: localVoiceSize }) : t('settings.voice.dictationDownload')}
                          disabled={localVoiceManaging}
                          onClick={() => localVoicePackage.mutate({ action: 'install', modelId: selectedLocalVoiceId, activeAtStart: getTtsSettings().modelId })} />
                      )}
                    </div>
                  )}
                </div>
                {selectedLocalVoiceId && (
                  <div className={voiceStyles.hint}>
                    {localVoicePreview && ttsSettings.modelId !== localVoicePreview
                      ? t('settings.voice.dictationCurrentlyUsing', { model: ttsModels.find(model => model.id === ttsSettings.modelId)?.name ?? ttsSettings.modelId })
                      : shownTtsModel === 'piper' && selectedLocalVoice && !localVoiceInstalled
                      ? t('settings.voice.piperFallback')
                      : t(localVoiceUnavailable ? 'settings.voice.dictationRuntimeUnavailable' : 'settings.voice.localVoicePackageHint')}
                  </div>
                )}
                {selectedLocalVoiceId && localVoiceStatus?.isError && !selectedLocalVoice && (
                  <div className={voiceStyles.hint} role="status">{t('settings.voice.dictationStatusFailed')}</div>
                )}
              </div>

              {currentVoiceSelectable && <div className={s.fieldGroup} style={{gridColumn:'1 / -1'}}>
                <label className={s.fieldLabel}>{t('settings.sections.voice')}</label>
                {selectedVoiceListLoading ? (
                  <p className={voiceStyles.hint}><Loader inline>{t('settings.voice.loadingVoices')}</Loader></p>
                ) : <TtsVoicePicker key={ttsSettings.modelId}
                  voices={getVoicesForModel(ttsSettings.modelId)} value={ttsSettings.voiceId} onChange={handleVoiceChange}>
                  <button
                    className={`${s.previewBtn} ${previewPlaying ? s.previewBtnPlaying : ''}`}
                    onClick={handlePreview}
                    title={t('settings.voice.preview')}
                    type="button"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                    </svg>
                  </button>
                </TtsVoicePicker>}
              </div>}

              {supportsParallelSpeech(ttsSettings.modelId) && (
                <div className={s.fieldGroup} style={{ gridColumn: '1 / -1' }}>
                  <div className={settingsRows.row}>
                    <div className={settingsRows.text}>
                      <span id="voice-parallel-label" className={settingsRows.label}>{t('settings.voice.parallelPhrases')}</span>
                      <p id="voice-parallel-help">{t('settings.voice.parallelPhrasesHelp')}</p>
                    </div>
                    <button type="button" role="switch" aria-labelledby="voice-parallel-label" aria-describedby="voice-parallel-help"
                      aria-checked={ttsSettings.parallelPhrases} className={`${switchStyles.toggle} ${ttsSettings.parallelPhrases ? switchStyles.toggleActive : ''}`}
                      onClick={() => {
                        const current = getTtsSettings();
                        setTtsSettings({ ...current, parallelPhrases: !current.parallelPhrases });
                      }}><span /></button>
                  </div>
                </div>
              )}
              {currentVoiceSelectable && isLocalSpeechEngine(ttsSettings.modelId) && (
                <div className={s.fieldGroup} style={{ gridColumn: '1 / -1' }}>
                  <div className={settingsRows.row}>
                    <div className={settingsRows.text}>
                      <span id="voice-warmup-label" className={settingsRows.label}>{t('settings.voice.warmOnStartup')}</span>
                      <p id="voice-warmup-help">{t('settings.voice.warmOnStartupHelp')}</p>
                    </div>
                    <button type="button" role="switch" aria-labelledby="voice-warmup-label" aria-describedby="voice-warmup-help"
                      aria-checked={ttsSettings.warmOnStartup} className={`${switchStyles.toggle} ${ttsSettings.warmOnStartup ? switchStyles.toggleActive : ''}`}
                      onClick={() => {
                        const current = getTtsSettings();
                        setTtsSettings({ ...current, warmOnStartup: !current.warmOnStartup });
                      }}><span /></button>
                  </div>
                </div>
              )}

              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t('settings.voice.speechVolume')}</label>
                <div className={s.volumeRow}>
                  <input
                    type="range"
                    aria-label={t('settings.voice.speechVolume')}
                    className={s.volumeSlider}
                    min={0}
                    max={1}
                    step={0.05}
                    value={ttsSettings.volume}
                    onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                  />
                  <span className={s.volumeValue}>{Math.round(ttsSettings.volume * 100)}%</span>
                </div>
              </div>

              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t('settings.voice.effectsVolume')}</label>
                <div className={s.volumeRow}>
                  <input
                    type="range"
                    aria-label={t('settings.voice.effectsVolume')}
                    className={s.volumeSlider}
                    min={0}
                    max={1}
                    step={0.05}
                    value={ttsSettings.sfxVolume}
                    onChange={(e) => handleSfxVolumeChange(parseFloat(e.target.value))}
                  />
                  <span className={s.volumeValue}>{Math.round(ttsSettings.sfxVolume * 100)}%</span>
                </div>
              </div>
              </div>
              </section>
            </div>
          )}

          {section === 'macros' && (
            <MacroSettings />
          )}

          {section === 'pc' && (
            <PCSettings />
          )}

          {section === 'mcp' && <McpSettings onAskMcpHelp={onAskMcpHelp} />}
          {section === 'skills' && <SkillSettings />}
          {section === 'browser' && (
            <BrowserSettings />
          )}

          {section === 'servers' && (
            <ServerSettings />
          )}

          {section === 'runbooks' && (
            <RunbookSettings isAdmin={user?.is_admin || 0} />
          )}

          {section === 'storage' && user && <StorageSettings key={user.id} userId={user.id} onOpenMessage={onOpenStorageMessage} />}

          {section === 'sshkeys' && (
            <SshKeySettings />
          )}

          {section === 'smart_home' && (
            <SmartHomeSettings />
          )}

          {section === 'mail' && (
            <MailSettings />
          )}

          {section === 'restrictions' && (
            <RestrictionsSettings flags={featureFlags} loading={flagsLoading} saving={flagsSaving}
              loadFailed={flagsLoadFailed} onRetry={retryFlags} onToggle={handleToggleFlag} />
          )}

          {section === 'agentSessions' && user && <AgentSessions userId={user.id} key={user.id} />}

          {section === 'agents' && (
            <div className={s.panel}>
              <div className={s.panelTitle}>{t('settings.sections.agents')}</div>
              <p className={agentsStyles.intro}>{t('settings.agents.help')}</p>
              {modelsLoading ? <Loader>{t('common.loading')}</Loader> : <>
              <SubagentModelSettings
                models={modelsCatalog}
                model={subagentModel}
                modelSaving={subagentModelSaving}
                reasoningLevel={subagentReasoningLevel}
                reasoningLevels={subagentAvailableReasoningLevels}
                reasoningSaving={subagentReasoningSaving}
                onModelChange={handleSubagentModelChange}
                onReasoningChange={setSubagentReasoningLevelState}
                onReasoningCommit={handleSubagentReasoningCommit}
              />
              </>}
              <h3 className={agentsStyles.heading}>{t('settings.agents.specialists')}</h3>
              <p className={agentsStyles.hint}>{t('settings.agents.specialistsHelp')}</p>
              {!modelsLoading && agentCatalogQuery.isLoading && <Loader>{t('common.loading')}</Loader>}
              {agentCatalogQuery.isError && <div role="alert"><p className={agentsStyles.hint}>{t('settings.agents.catalogFailed')}</p><button className={s.cancelBtn} onClick={() => void agentCatalogQuery.refetch()}>{t('memoryMap.retry')}</button></div>}
              {agentCatalogQuery.isSuccess && <div className={agentsStyles.list}>
                {agentCatalogQuery.data.agents.length === 0 && <p className={agentsStyles.hint}>{t('settings.agents.empty')}</p>}
                {agentCatalogQuery.data.agents.map(agent => <article className={agentsStyles.agent} key={agent.id}>
                  <span className={agentsStyles.icon}><Icon name={agent.icon} /></span>
                  <div><h4>{agent.name}</h4>
                    <p>{agent.description}</p></div>
                </article>)}
              </div>}
            </div>
          )}

          {section === 'models' && (
            <div className={s.panel}>
              <div className={s.panelTitle}>{t('settings.models.title')}</div>
              <div className={s.modelDefaults}><AccountModelControls catalog={modelCatalog} /></div>
              <p className={agentsStyles.intro}>{t('settings.models.help')}</p>
              <ModelGenerationSettings models={modelsCatalog} settings={modelSettingsMap} loading={modelsLoading} savingId={modelsSavingId}
                onDraftChange={(id, settings) => setModelSettingsMap(previous => ({ ...previous, [id]: settings }))}
                onSave={(id, settings) => void handleSaveModelSettings(id, settings)}
                onReset={async id => {
                  setModelsSavingId(id);
                  try { const result = await api.deleteModelSettings(id); setModelSettingsMap(result.model_settings); invalidateSettingsRead('modelSettings'); }
                  catch { toast.error(t('settings.toasts.saveModelSettingsFailed')); }
                  finally { setModelsSavingId(null); }
                }} />
            </div>
          )}

          {section === 'billing' && (
            <div className={s.panel}>
              <div className={s.panelTitle}>{t('settings.sections.billing')}</div>
              <div className={s.promptLoading}>{t('common.inDevelopment')}</div>
            </div>
          )}

          {section === 'widgets' && <WidgetsPanel key={widgetProjectId} initialProjectId={widgetProjectId} onArrange={onClose}/>}
          {section === 'chatLayout' && (
            <div className={s.panel}>
              <ChatLayoutPanel layouts={chatLayouts} initialProfileId={layoutProfileId} onEdit={onEditLayout} />
            </div>
          )}
          {section === 'themes' && (
            <ThemesPanel>
              <section className={`${settingsRows.group} ${appLayout.colorMode}`}>
                <h3>{t('settings.app.theme')}</h3>
                <div className={appLayout.themes} role="group" aria-label={t('settings.app.theme')}>
                  {themeOptions.map(option => (
                    <button type="button" key={option.value} aria-pressed={themePreference === option.value}
                      onClick={() => handleThemeChange(option.value)}>
                      <span className={appLayout.preview} data-mode={option.value} aria-hidden="true">
                        <i /><i />
                        {option.value === 'schedule' && <Icon name="calendar" size={16} />}
                      </span>
                      <span>{option.label}</span>
                    </button>
                  ))}
                </div>
                {themePreference === 'schedule' && (
                  <>
                    <div className={appLayout.themeHours}>
                      {(['light', 'dark'] as const).map(mode => {
                        const label = t(mode === 'light' ? 'settings.app.themeLightFrom' : 'settings.app.themeDarkFrom');
                        return (
                          <div key={mode} className={appLayout.themeTime} role="group" aria-label={label}>
                            <span className={s.fieldLabel}>{label}</span>
                            <TimePicker value={themeSchedule[mode]}
                              hourLabel={t('settings.app.themeHour')}
                              minuteLabel={t('settings.app.themeMinute')}
                              onChange={value => {
                                const next = { ...themeSchedule, [mode]: value };
                                setThemeScheduleState(next);
                                saveAppLocalSetting(mode === 'light' ? 'lightFrom' : 'darkFrom', value);
                              }} />
                          </div>
                        );
                      })}
                    </div>
                    <p className={appLayout.hint}>{t('settings.app.themeScheduleHelp')}</p>
                  </>
                )}
              </section>

              <section className={settingsRows.group}>
                <h3>{t('settings.app.animations.title')}</h3>
                {(['modalAnimation', 'sendAnimation'] as const).map(field => (
                  <div key={field} className={[settingsRows.row, appLayout.animationRow].join(' ')} data-settings-field={field}>
                    <span className={settingsRows.label}>{t(APP_SETTING_KEYS[field])}</span>
                    <SegmentedControl accent label={t(APP_SETTING_KEYS[field])} value={animations[field]}
                      options={animationOptions(field, t)} onChange={value => {
                        try { saveAppLocalSetting(field, value); }
                        catch { toast.error(t('settings.toasts.saveSettingFailed')); }
                      }} />
                  </div>
                ))}
              </section>

              <ThemeEffectsControls visualOnly />
              <AppearancePanel initialDraft={profileDraft?.shell ? undefined : profileDraft}
                onImportOther={openImportedProfile} onShellPreview={onAppearancePreview} />
            </ThemesPanel>
          )}
          {section === 'shells' && (
            <ThemesPanel key="shells">
              <div className={s.panelTitle}>{t('settings.sections.shells')}</div>
              <AppearancePanel shells initialDraft={profileDraft?.shell ? profileDraft : undefined}
                onImportOther={openImportedProfile} onShellPreview={onAppearancePreview} />
              <ThemePackagesSetting />
              <ThemeEffectsControls />
            </ThemesPanel>
          )}
          {section === 'app' && (
            <div className={s.panel}>
              <div className={s.panelTitle}>{t('settings.sections.app')}</div>
              {window.electronAPI?.platform === 'win32' && <WindowsStartupSetting />}
              <section className={settingsRows.group}>
                <h3>{t('chatLayout.groups.interface')}</h3>

                <div className={s.fieldGroup}>
                  <label className={s.fieldLabel}>{t('settings.app.interfaceLanguage')}</label>
                  <Select
                    options={languageOptions}
                    value={languagePreference}
                    disabled={languageSaving}
                    onChange={handleLanguagePreferenceChange}
                    placeholder={t('settings.language.system')}
                  />
                </div>

                <div className={s.fieldGroup}>
                  <label className={s.fieldLabel}>{t('settings.app.zoom')}</label>
                  <div className={s.zoomControl}>
                    <button
                      className={s.zoomBtn}
                      onClick={() => handleZoomChange(-ZOOM_STEP_PCT)}
                      disabled={zoomPct <= ZOOM_MIN_PCT}
                      type="button"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <line x1="5" y1="12" x2="19" y2="12" />
                      </svg>
                    </button>
                    <input
                      className={s.zoomInput}
                      type="text"
                      value={zoomEditing ? zoomInputValue : `${zoomPct}%`}
                      onFocus={() => { setZoomEditing(true); setZoomInputValue(String(zoomPct)); }}
                      onChange={(e) => setZoomInputValue(e.target.value)}
                      onBlur={handleZoomInputBlur}
                      onKeyDown={handleZoomInputKeyDown}
                    />
                    <button
                      className={s.zoomBtn}
                      onClick={() => handleZoomChange(ZOOM_STEP_PCT)}
                      disabled={zoomPct >= ZOOM_MAX_PCT}
                      type="button"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <line x1="12" y1="5" x2="12" y2="19" />
                        <line x1="5" y1="12" x2="19" y2="12" />
                      </svg>
                    </button>
                  </div>
                </div>

              </section>
              <section className={settingsRows.group}>
                <h3>{t('settings.app.layout.chat')}</h3>
                <div className={s.fieldGroup}>
                  <label className={s.fieldLabel}>{t('settings.app.layout.history')}</label>
                  <Select
                    options={renderPerfOptions}
                    value={renderPerf}
                    onChange={handleRenderPerfChange}
                  />
                  <div style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-hint)', marginTop: 2 }}>
                    {t('settings.app.layout.renderHelp')}
                  </div>
                </div>


                <div className={settingsRows.row}>
                  <div className={settingsRows.text}>
                    <span id="app-showTokens" className={settingsRows.label}>{t('settings.app.showTokens')}</span>
                    <p>{t('settings.app.layout.tokensHelp')}</p>
                  </div>
                  <button type="button" role="switch" aria-labelledby="app-showTokens" aria-checked={uiSettings.show_tokens !== false}
                    className={`${switchStyles.toggle} ${uiSettings.show_tokens !== false ? switchStyles.toggleActive : ''}`}
                    disabled={uiSettingsSaving} onClick={() => toggleUiSetting('show_tokens')}><span /></button>
                </div>

                <div className={settingsRows.row}>
                  <div className={settingsRows.text}>
                    <span id="app-diceMode" className={settingsRows.label}>{t('settings.app.diceMode')}</span>
                    <p>{t('settings.app.diceHelp')}</p>
                  </div>
                  <button type="button" role="switch" aria-labelledby="app-diceMode" aria-checked={Boolean(uiSettings.dice_roll_enabled)}
                    className={`${switchStyles.toggle} ${Boolean(uiSettings.dice_roll_enabled) ? switchStyles.toggleActive : ''}`}
                    disabled={uiSettingsSaving} onClick={() => toggleUiSetting('dice_roll_enabled')}><span /></button>
                </div>
              </section>
            </div>
          )}

          {section === 'admin' && isAdmin && (
            <div className={s.panel}>
              <div className={s.panelTitle}>{t('settings.sections.admin')}</div>
              <ChatGptSettings />
            </div>
          )}

          {section === 'learning' && <LearningSettings />}

          {section === 'about' && (
            <div className={s.panel}>
              <div className={s.panelTitle}>{t('settings.sections.about')}</div>
              <AboutSettings />
            </div>
          )}

          {section === 'limits' && (
            <div className={`${s.panel} ${limitsStyles.panel}`}>
              <div className={s.panelTitle}>{t('settings.sections.limits')}</div>
              <QuotaWidget variant="full" hideDesktopNote={desktopBrowserSettingsReady} />
                {desktopBrowserSettingsReady && (
                  <section className={`${settingsRows.group} ${limitsStyles.webTools}`}>
                    <h3>{t('settings.app.layout.webTitle')}</h3>
                    <p className={appLayout.webQuotaHelp}>{t('settings.app.layout.webQuotaHelp')}</p>
                    <div className={`${s.fieldGroup} ${limitsStyles.webConcurrency}`}>
                      <label className={s.fieldLabel}>{t('settings.app.layout.desktopBrowserConcurrency')}</label>
                      <Select
                        options={desktopBrowserConcurrencyOptions}
                        value={String(desktopBrowserSettings.concurrency)}
                        onChange={value => void saveDesktopBrowserSettings({ ...desktopBrowserSettings, concurrency: Number(value) })}
                        disabled={desktopBrowserSettingsSaving}
                      />
                      <p className={appLayout.hint}>{t('settings.app.layout.desktopBrowserConcurrencyHelp')}</p>
                    </div>
                    {([
                      { key: 'searchEnabled', label: 'desktopSearch', icon: 'search' },
                      { key: 'readerEnabled', label: 'desktopReader', icon: 'file' },
                    ] as const).map(({ key, label, icon }) => (
                      <div className={settingsRows.row} key={key}>
                        <span className={settingsRows.icon}><Icon name={icon} size={18} /></span>
                        <div className={settingsRows.text}>
                          <span className={settingsRows.label} id={`browser-tool-${key}`}>{t(`settings.app.layout.${label}`)}</span>
                          <p id={`browser-tool-${key}-hint`}>{t(`settings.app.layout.${label}Help`)}</p>
                        </div>
                        <button type="button" role="switch" aria-checked={desktopBrowserSettings[key]}
                          aria-labelledby={`browser-tool-${key}`} aria-describedby={`browser-tool-${key}-hint`}
                          className={`${switchStyles.toggle} ${desktopBrowserSettings[key] ? switchStyles.toggleActive : ''}`}
                          disabled={desktopBrowserSettingsSaving}
                          onClick={() => void saveDesktopBrowserSettings({ ...desktopBrowserSettings, [key]: !desktopBrowserSettings[key] })}>
                          <span />
                        </button>
                      </div>
                    ))}
                  </section>
                )}

              {contextTokenLimit && <section className={limitsStyles.limitSection}>
                <div className={limitsStyles.heading}>
                  <label htmlFor="context-token-limit">{t('settings.app.contextLimit')}</label>
                  <input id="context-token-limit" className={`${s.fieldInput} ${limitsStyles.numberInput}`}
                    type="number" min={1000} max={contextTokenLimit.max_context_tokens_limit} step={1000}
                    value={contextTokenLimit.max_context_tokens} disabled={contextTokenLimitSaving}
                    onChange={event => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value) && value >= 1000) handleContextTokenLimitChange(value);
                    }}
                    onBlur={() => handleContextTokenLimitCommit()}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
                </div>
                <Slider mode="numeric" layout="standalone" label={t('settings.app.contextLimit')}
                  min={Math.min(...TOKEN_STEPS.filter(step => step <= contextTokenLimit.max_context_tokens_limit), 5000)}
                  max={contextTokenLimit.max_context_tokens_limit} step={1000} value={contextTokenLimit.max_context_tokens}
                  onChange={value => { if (value !== null) handleContextTokenLimitChange(value); }}
                  onCommit={handleContextTokenLimitCommit} disabled={contextTokenLimitSaving} />
                <p className={limitsStyles.help}>{t('settings.app.contextLimitHelp', { max: (contextTokenLimit.max_context_tokens_limit / 1000).toFixed(0) })}</p>
                <div className={limitsStyles.presets}>
                  {TOKEN_STEPS.filter(step => step <= contextTokenLimit.max_context_tokens_limit).map(step => (
                    <button type="button" key={step} className={`${s.cancelBtn} ${limitsStyles.preset}`}
                      aria-pressed={contextTokenLimit.max_context_tokens === step} disabled={contextTokenLimitSaving}
                      onClick={() => { handleContextTokenLimitChange(step); void handleContextTokenLimitCommit(step); }}>
                      {step / 1000}k
                    </button>
                  ))}
                </div>
              </section>}

              {attachmentTokenLimit && <section className={limitsStyles.limitSection}>
                <div className={limitsStyles.heading}>
                  <div className={limitsStyles.titleGroup}>
                    <label htmlFor="attachment-token-limit">{t('settings.app.attachmentLimit')}</label>
                    {attachmentTokenLimit.attachment_max_tokens === 0 && <span className={limitsStyles.autoCaption}>{t('settings.app.attachmentAuto')}</span>}
                  </div>
                  <input id="attachment-token-limit" className={`${s.fieldInput} ${limitsStyles.numberInput}`}
                    type="number" min={0} max={attachmentTokenLimit.attachment_max_tokens_limit} step={1000}
                    value={attachmentTokenLimit.attachment_max_tokens === 0 ? '' : attachmentTokenLimit.attachment_max_tokens}
                    placeholder={t('settings.reasoning.auto')} disabled={attachmentTokenLimitSaving}
                    onChange={event => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value) && value >= 0) handleAttachmentTokenLimitChange(value);
                    }}
                    onBlur={() => handleAttachmentTokenLimitCommit()}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
                </div>
                <Slider mode="numeric" layout="standalone" label={t('settings.app.attachmentLimit')}
                  min={0} max={attachmentTokenLimit.attachment_max_tokens_limit} step={1000}
                  value={attachmentTokenLimit.attachment_max_tokens}
                  onChange={value => { if (value !== null) handleAttachmentTokenLimitChange(value); }}
                  onCommit={handleAttachmentTokenLimitCommit} disabled={attachmentTokenLimitSaving} />
                <p className={limitsStyles.help}>{t('settings.app.attachmentLimitHelp', { max: (attachmentTokenLimit.attachment_max_tokens_limit / 1000).toFixed(0) })}</p>
                <div className={limitsStyles.presets}>
                  {[0, ...TOKEN_STEPS.filter(step => step <= attachmentTokenLimit.attachment_max_tokens_limit)].map(step => (
                    <button type="button" key={step} className={`${s.cancelBtn} ${limitsStyles.preset}`}
                      aria-pressed={attachmentTokenLimit.attachment_max_tokens === step} disabled={attachmentTokenLimitSaving}
                      onClick={() => { handleAttachmentTokenLimitChange(step); void handleAttachmentTokenLimitCommit(step); }}>
                      {step === 0 ? t('settings.reasoning.auto') : `${step / 1000}k`}
                    </button>
                  ))}
                </div>
              </section>}
            </div>
          )}
            </div>
          </div>
        </motion.div>
        </div>
      </motion.div>
      {/* Prepare the isolated layer during opening and keep it through the exit. */}
      <ChatVideoWallpaper overlay="SettingsOverlay" />

      <AnimatePresence>
        {pendingPromptSelection !== null && <ConfirmDialog open title={t('settings.prompt.catalog.discardTitle')}
          text={t('settings.prompt.catalog.discardHelp')} confirmLabel={t('settings.prompt.catalog.discard')}
          onCancel={() => setPendingPromptSelection(null)} onConfirm={() => {
            void handleSelectPrompt(pendingPromptSelection); setPendingPromptSelection(null);
          }} />}
        {pendingPersonaId !== null && <ConfirmDialog open title={t('settings.account.redesign.discardTitle')}
          text={t('settings.account.redesign.discardHelp')} confirmLabel={t('settings.account.redesign.discard')}
          onCancel={() => setPendingPersonaId(null)} onConfirm={() => {
            void choosePersona(pendingPersonaId); setPendingPersonaId(null);
          }} />}
        {confirmDeletePersona && <ConfirmDialog open title={t('settings.account.redesign.deleteTitle')}
          text={t('settings.account.redesign.deleteHelp', { name: selectedPersona?.name })}
          confirmDisabled={personaBusy} onCancel={() => !personaBusy && setConfirmDeletePersona(false)}
          onConfirm={() => { setConfirmDeletePersona(false); void handleDeletePersona(); }} />}
        {showTelegramLinkModal && (
          <LinkTelegramModal
            key="settings-telegram-link"
            onClose={() => setShowTelegramLinkModal(false)}
            onLinked={handleTelegramLinked}
          />
        )}

        {showTelegramUnlinkModal && (
          <motion.div
            key="settings-telegram-unlink"
            className={s.accountSplitOverlay}
            onClick={() => {
              if (!unlinkingTelegram) setShowTelegramUnlinkModal(false);
            }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.div
              className={s.accountSplitModal}
              onClick={(event) => event.stopPropagation()}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
            >
              <div className={s.accountSplitHeader}>
                <img className={s.accountSplitIcon} src={telegramIcon} alt="" />
                <div>
                  <div className={s.accountSplitTitle}>{t('settings.connections.unlinkTitle')}</div>
                  <div className={s.accountSplitText}>{t('settings.connections.unlinkQuestion')}</div>
                </div>
              </div>

              <div className={s.accountOwnerChoices}>
                <button
                  className={`${s.accountOwnerChoice} ${unlinkDataOwner === 'desktop' ? s.accountOwnerChoiceActive : ''}`}
                  onClick={() => setUnlinkDataOwner('desktop')}
                  disabled={unlinkingTelegram}
                >
                  <span className={s.accountOwnerRadio} />
                  <span>
                    <strong>{t('settings.connections.keepDesktop')}</strong>
                    <small>{t('settings.connections.keepDesktopHelp')}</small>
                  </span>
                </button>
                <button
                  className={`${s.accountOwnerChoice} ${unlinkDataOwner === 'telegram' ? s.accountOwnerChoiceActive : ''}`}
                  onClick={() => setUnlinkDataOwner('telegram')}
                  disabled={unlinkingTelegram}
                >
                  <span className={s.accountOwnerRadio} />
                  <span>
                    <strong>{t('settings.connections.keepTelegram')}</strong>
                    <small>{t('settings.connections.keepTelegramHelp')}</small>
                  </span>
                </button>
              </div>

              <div className={s.accountSplitWarning}>
                {t('settings.connections.unlinkWarning')}
              </div>

              <div className={s.accountSplitActions}>
                <button
                  className={s.cancelBtn}
                  onClick={() => setShowTelegramUnlinkModal(false)}
                  disabled={unlinkingTelegram}
                >
                  {t('common.cancel')}
                </button>
                <button
                  className={s.connectionDangerBtn}
                  onClick={handleTelegramUnlink}
                  disabled={unlinkingTelegram}
                >
                  {unlinkingTelegram
                    ? t('settings.connections.unlinking')
                    : t('settings.connections.unlink')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {promptImageCropSource && (
        <PromptImageCropDialog
          sourceUrl={promptImageCropSource}
          onCancel={() => setPromptImageCropSource(null)}
          onConfirm={image => {
            setPendingPromptImage(image);
            setPromptImageRemoved(false);
            setPromptImageCropSource(null);
          }}
        />
      )}
      {personaImageCropSource && (
        <PromptImageCropDialog
          sourceUrl={personaImageCropSource}
          onCancel={() => setPersonaImageCropSource(null)}
          onConfirm={image => {
            setPendingPersonaImage(image);
            setPersonaImageRemoved(false);
            setPersonaImageCropSource(null);
          }}
        />
      )}
      {personaImportDialog && (
        <PersonaImportDialog
          preview={personaImportDialog.preview}
          importing={personaImporting}
          onCancel={() => !personaImporting && setPersonaImportDialog(null)}
          onImport={handlePersonaImport}
        />
      )}
      {sillyTavernBackupDialog && (
        <SillyTavernBackupImportDialog
          preview={sillyTavernBackupDialog.preview}
          importing={sillyTavernBackupImporting}
          progress={backupImportProgress}
          onCancel={() => {
            void api.cancelSillyTavernBackup(sillyTavernBackupDialog.importId).catch(() => toast.error(t('settings.data.backup.errors.import')));
            if (!sillyTavernBackupImporting) setSillyTavernBackupDialog(null);
          }}
          onImport={handleSillyTavernBackupImport}
        />
      )}
      {sillyTavernChatDialog && (
        <SillyTavernChatImportDialog
          previews={sillyTavernChatDialog.previews}
          importing={sillyTavernChatsImporting}
          onCancel={() => !sillyTavernChatsImporting && setSillyTavernChatDialog(null)}
          onImport={handleSillyTavernChatImport}
        />
      )}
      {characterCardDialog && (
        <CharacterCardImportDialog
          preview={characterCardDialog.preview}
          imageUrl={characterCardDialog.imageUrl}
          importing={characterCardImporting}
          onCancel={() => !characterCardImporting && setCharacterCardDialog(null)}
          onImport={handleCharacterCardImport}
        />
      )}
    </div>
  );
}
