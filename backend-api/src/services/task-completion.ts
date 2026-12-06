export type TaskCompletion = { notify_user: boolean; message: string };

export const finishTaskTool = {
  type: 'function' as const,
  function: {
    name: 'finish_task',
    description: 'Finish this scheduled run. Call once, alone, after all other tools. Save the final requested result in message. Set notify_user separately according to the configured delivery conditions. Exclude intermediate text and tool transcripts from the result.',
    parameters: {
      type: 'object',
      properties: {
        notify_user: { type: 'boolean', description: 'Whether to request delivery to the user according to the configured notification conditions.' },
        message: { type: 'string', description: 'Final user-facing result to save, including for a silent run. Use an empty string only for a silent run with no result.' },
      },
      required: ['notify_user', 'message'],
      additionalProperties: false,
    },
  },
};

export function parseTaskCompletion(raw: unknown): TaskCompletion {
  const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.notify_user !== 'boolean' || typeof value.message !== 'string'
    || Object.keys(value).some(key => key !== 'notify_user' && key !== 'message')) throw new Error('invalid_task_completion');
  const message = value.message.trim();
  if (message.length > 100_000 || (value.notify_user && !message)) throw new Error('invalid_task_completion_message');
  return { notify_user: value.notify_user, message };
}
