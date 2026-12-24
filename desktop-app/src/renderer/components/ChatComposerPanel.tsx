import type { ComponentProps } from 'react';
import type { ChatComposerOptions } from '../lib/use-chat-send';
import type { useChatDice } from '../lib/use-chat-dice';
import type { useChatFollowups } from '../lib/use-chat-followups';
import type { useChatVoice } from '../lib/useChatVoice';
import { ChatComposer, ChatComposerInput, ChatComposerTools, ChatConversationBar, ChatVoiceControls } from './ChatComposer';
import { ChatFollowupQueue } from './ChatFollowupQueue';
import { ChatSelectionAction } from './ChatSelectionAction';

type Props = Pick<ComponentProps<typeof ChatComposer>, 'mode' | 'drop' | 'confirmations'> & {
  chatId: number;
  composer: Pick<ChatComposerOptions, 'inputDraft' | 'textareaRef' | 'attachments' | 'roomCreated' | 'sending'>;
  voice: Pick<ReturnType<typeof useChatVoice>, 'conversationActive' | 'conversationBar' | 'voiceControls' | 'voiceQueue' | 'voicePreview'>;
  voicePreviewRef: ComponentProps<typeof ChatComposerInput>['voicePreviewRef'];
  conversationCaptionRef: ComponentProps<typeof ChatConversationBar>['captionRef'];
  followups: ReturnType<typeof useChatFollowups>;
  dice?: ReturnType<typeof useChatDice>;
  onAttach: () => void;
  onStop: () => void;
};

export function ChatComposerPanel({
  chatId, mode, drop, confirmations, composer, voice, voicePreviewRef, conversationCaptionRef,
  followups, dice, onAttach, onStop,
}: Props) {
  const { inputDraft, textareaRef, attachments, roomCreated, sending } = composer;
  const { conversationActive, conversationBar, voiceControls, voiceQueue, voicePreview } = voice;
  const { queueProps, canFollowUp, canQueue, handleKeyDown, sendFollowup, submitComposer, focusComposer } = followups;
  const confirmationComposer = confirmations.composer;

  return (
    <ChatComposer
      mode={mode}
      drop={drop}
      conversationActive={conversationActive}
      attachments={attachments.previews}
      confirmations={confirmations}
    >
      {!roomCreated && !confirmationComposer.comment && (
        <ChatFollowupQueue {...voiceQueue} {...queueProps} />
      )}
      {conversationActive && !confirmationComposer.comment ? (
        <ChatConversationBar {...conversationBar} captionRef={conversationCaptionRef} />
      ) : (
        <>
          {!confirmationComposer.comment && (
            <ChatSelectionAction key={chatId} inputDraft={inputDraft} textareaRef={textareaRef} />
          )}
          <ChatComposerTools
            chatId={chatId} allowImages={attachments.modal.maxTotalImageBytes > 0} onAttach={onAttach}
            busy={attachments.preparingAttachments}
            expiry={attachments.hasAttachments && !confirmationComposer.comment
              ? { days: attachments.previews.ttlDays, onChange: attachments.previews.setTtlDays } : undefined}
            dice={dice && {
              mode: dice.diceMode, status: dice.diceStatus, rolling: dice.diceStatus === 'rolling',
              value: dice.diceValue, onCycle: dice.cycleDiceMode,
            }}
          />
          <ChatComposerInput
            draft={inputDraft} textareaRef={textareaRef} voicePreview={voicePreview} voicePreviewRef={voicePreviewRef}
            confirmation={confirmationComposer} hasConfirmations={!!confirmations.items.length}
            hasAttachments={attachments.hasAttachments} preparing={attachments.preparingAttachments}
            sending={sending} canFollowUp={canFollowUp} canQueue={canQueue}
            onKeyDown={handleKeyDown} onPaste={attachments.handlePaste}
            onQueue={() => { void sendFollowup('next'); focusComposer(); }}
            onStop={onStop}
            onSubmit={() => { submitComposer(); focusComposer(); }}
          />
          <ChatVoiceControls {...voiceControls} />
        </>
      )}
    </ChatComposer>
  );
}
