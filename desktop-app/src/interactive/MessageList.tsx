import * as React from 'react';
import { VirtualList } from './VirtualList';
import { useChatterState } from './chatter-state';
import { chatScope } from './chat-store';
import type { ChatMessage, useConversation } from './chat-sdk';

type Conversation = ReturnType<typeof useConversation>;
type Props = {
  conversation: Pick<Conversation, 'chatId' | 'timeline' | 'loading'>;
  Message: React.ComponentType<{ id: number; message: ChatMessage }>;
  Summary?: React.ComponentType<{ summary: NonNullable<Conversation['summary']> }>;
  className?: string;
  virtualize?: boolean;
};

function Recap({ summary }: { summary: NonNullable<Conversation['summary']> }) {
  return <aside><h3>{summary.title}</h3><p style={{ whiteSpace: 'pre-wrap' }}>{summary.content}</p></aside>;
}

export function MessageList({ conversation, Message, Summary = Recap, className = '', virtualize = true }: Props) {
  const scope = useChatterState({ select: chatScope });
  const renderItem = React.useCallback((item: Conversation['timeline'][number]) =>
    item.kind === 'summary'
      ? <Summary summary={item.summary} />
      : <div data-message-id={item.message.id}><Message id={item.message.id} message={item.message} /></div>,
    [Message, Summary],
  );
  return <VirtualList
    key={scope}
    listKey={conversation.chatId}
    followEnd
    ready={!conversation.loading}
    virtualize={virtualize}
    className={'chatter-message-list ' + className}
    items={conversation.timeline}
    getKey={item => item.key}
    getRevision={item => item.kind === 'message' ? item.message : item.summary}
    keepMounted={item => item.kind === 'message' && item.message.streaming}
    renderItem={renderItem}
  />;
}
