import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dispatchAvatarState, type SetDisplayStatePayload } from '../components/PixelAvatar';
import * as api from './api';
import { useChatPromptSettings } from './chat-prompt-queries';

export function useChatAvatars(viewChatId: number | null) {
  const [effectivePersonaImageUrl, setEffectivePersonaImageUrl] = useState<string | null>(null);
  const { data: cachedPromptSettings } = useChatPromptSettings(viewChatId);
  const expectedPrompt = !cachedPromptSettings?.settings.room_enabled
    ? cachedPromptSettings?.settings.effective_prompt
    : null;
  const expectedTypingIdentity = useMemo(
    () =>
      expectedPrompt ? { name: expectedPrompt.name, imageUrl: expectedPrompt.image_url } : null,
    [expectedPrompt],
  );
  useEffect(() => {
    if (!expectedPrompt?.image_url) return;
    const image = new Image();
    image.src = api.resolveAuthenticatedAssetUrl(expectedPrompt.image_url, { width: 128 });
  }, [expectedPrompt?.image_url]);

  useEffect(() => {
    let cancelled = false;
    const loadPersona = async () => {
      if (!viewChatId) {
        setEffectivePersonaImageUrl(null);
        return;
      }
      try {
        const result = await api.apiFetch<{ persona: { image_url: string | null } }>(
          `/api/v1/chats/${viewChatId}/persona`,
        );
        if (!cancelled) setEffectivePersonaImageUrl(result.persona.image_url || null);
      } catch {
        if (!cancelled) setEffectivePersonaImageUrl(null);
      }
    };
    void loadPersona();
    const refresh = (event?: Event) => {
      const changedChatId = (event as CustomEvent<{ chatId?: number }> | undefined)?.detail?.chatId;
      if (changedChatId === undefined || changedChatId === viewChatId) void loadPersona();
    };
    window.addEventListener('chatter:personas-changed', refresh);
    window.addEventListener('chatter:chat-persona-changed', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('chatter:personas-changed', refresh);
      window.removeEventListener('chatter:chat-persona-changed', refresh);
    };
  }, [viewChatId]);

  const currentAvatarStateRef = useRef<SetDisplayStatePayload | null>(null);
  const applyAvatarState = useCallback((state: SetDisplayStatePayload) => {
    currentAvatarStateRef.current = {
      ...(currentAvatarStateRef.current || {}),
      ...state,
      ...(state.clear_loop ? { loop_reaction: undefined } : {}),
    };
    dispatchAvatarState(state);
  }, []);
  // Listen for avatar state from Electron main process (IPC)
  useEffect(() => {
    const unsub = window.electronAPI?.onAvatarState?.((payload) => {
      applyAvatarState(payload as SetDisplayStatePayload);
    });
    return () => unsub?.();
  }, [applyAvatarState]);

  return {
    effectivePersonaImageUrl,
    expectedTypingIdentity,
    currentAvatarStateRef,
    applyAvatarState,
  };
}
