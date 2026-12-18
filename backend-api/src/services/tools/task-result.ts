import { getTaskResult } from '../tasks.js';
import type { Tool } from './types.js';

export const getTaskResultTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_task_result',
      description: 'Read an owned scheduled task result by its exact task ID from schedule_task or get_my_tasks. Returns the latest completed real run status and the most recent successful result, including after a later failure. Both run fields are null before the first completed real run.',
      parameters: {
        type: 'object',
        properties: { task_id: { type: 'integer', minimum: 1 } },
        required: ['task_id'],
        additionalProperties: false,
      },
    },
  },
  handler: async (args, { userId }) => {
    const taskId = args?.task_id;
    if (!Number.isSafeInteger(taskId) || taskId <= 0 || Object.keys(args).length !== 1)
      return JSON.stringify({ error: 'invalid_task_id' });
    return JSON.stringify(getTaskResult(userId, taskId) ?? { error: 'task_not_found' });
  },
};
