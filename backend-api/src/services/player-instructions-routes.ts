import type express from 'express';
import { utilityAiStream } from './utility-ai-stream.js';
import { runPreferenceAgent } from './player-instructions-agent.js';
import {
  instructionTarget,
  getPlayerInstructions,
  setPlayerInstructions,
  listPlayerSurveys,
  createPlayerSurvey,
  answerPlayerSurvey,
  regeneratePlayerSurvey,
  retakePlayerSurvey,
  followUpPlayerSurvey,
  applyPlayerSurvey,
  deletePlayerSurvey,
} from './player-instructions.js';

export function registerPlayerInstructionRoutes(
  app: ReturnType<typeof express>,
  accountId: (req: any) => number,
  deps: { complete?: typeof runPreferenceAgent } = {},
) {
  const handle =
    (fn: (req: any, complete?: typeof runPreferenceAgent) => any) => async (req: any, res: any) => {
      const stream = utilityAiStream(req, res);
      const controller = new AbortController(),
        close = () => controller.abort();
      res.once('close', close);
      const complete: typeof runPreferenceAgent = async (
        userId,
        modelId,
        system,
        input,
        options,
      ) => {
        stream.send({ type: 'status', text: 'running' });
        const result = await (deps.complete ?? runPreferenceAgent)(userId, modelId, system, input, {
          ...options,
          signal: controller.signal,
          onProgress: stream.enabled ? stream.send : undefined,
        });
        controller.signal.throwIfAborted();
        return result;
      };
      try {
        res.setTimeout(600000);
        stream.done(await fn(req, complete));
      } catch (error: any) {
        const knownErrors = new Set([
          'bad_instruction_target',
          'bad_user_instructions',
          'bad_survey_request',
          'user_not_found',
          'user_not_approved',
          'chat_not_found',
          'persona_not_found',
          'survey_not_found',
          'survey_chat_required',
          'survey_busy',
          'survey_already_answered',
          'survey_not_answered',
          'instructions_changed',
          'questionnaire_invalid',
          'quota_exceeded',
          'model_not_available',
          'survey_context_too_large',
          'empty_survey_response',
          'survey_timeout',
          'survey_aborted',
        ]);
        // Do not expose upstream URLs, credentials or provider response bodies.
        const code = knownErrors.has(error?.message) ? error.message : 'player_instructions_failed';
        const status =
          code === 'survey_timeout'
            ? 504
            : code.endsWith('_not_found')
              ? 404
              : ['instructions_changed', 'survey_busy', 'survey_already_answered'].includes(code)
                ? 409
                : code === 'quota_exceeded'
                  ? 429
                  : 400;
        stream.error(code, status);
      } finally {
        stream.dispose();
        res.removeListener('close', close);
      }
    };
  const target = (req: any) =>
    instructionTarget({ scope: req.query.scope, target_id: Number(req.query.target_id) });
  app.get(
    '/api/v1/player-instructions',
    handle((req) => ({
      ...getPlayerInstructions(accountId(req), target(req)),
      surveys: listPlayerSurveys(accountId(req), target(req)),
    })),
  );
  app.patch(
    '/api/v1/player-instructions',
    handle((req) => {
      if (req.body?.enabled !== undefined && typeof req.body.enabled !== 'boolean')
        throw new Error('bad_instruction_target');
      if (req.body?.expected !== undefined && typeof req.body.expected !== 'string')
        throw new Error('bad_instruction_target');
      return setPlayerInstructions(
        accountId(req),
        instructionTarget(req.body),
        req.body.text,
        req.body.enabled,
        req.body.expected,
        req.body.mode,
      );
    }),
  );
  app.post(
    '/api/v1/player-instructions/surveys',
    handle(async (req, complete) => ({
      survey: await createPlayerSurvey(accountId(req), req.body, complete),
    })),
  );
  app.post(
    '/api/v1/player-instructions/surveys/:id/answers',
    handle(async (req, complete) => ({
      survey: await answerPlayerSurvey(
        accountId(req),
        String(req.params.id),
        req.body?.answers,
        complete,
      ),
    })),
  );
  app.post(
    '/api/v1/player-instructions/surveys/:id/retake',
    handle((req) => ({ survey: retakePlayerSurvey(accountId(req), String(req.params.id)) })),
  );
  app.post(
    '/api/v1/player-instructions/surveys/:id/regenerate',
    handle(async (req, complete) => ({
      survey: await regeneratePlayerSurvey(accountId(req), String(req.params.id), complete),
    })),
  );
  app.post(
    '/api/v1/player-instructions/surveys/:id/follow-up',
    handle(async (req, complete) => ({
      survey: await followUpPlayerSurvey(
        accountId(req),
        String(req.params.id),
        complete,
        req.body?.brief,
      ),
    })),
  );
  app.post(
    '/api/v1/player-instructions/surveys/:id/apply',
    handle((req) => applyPlayerSurvey(accountId(req), String(req.params.id), req.body?.text)),
  );
  app.delete(
    '/api/v1/player-instructions/surveys/:id',
    handle((req) =>
      deletePlayerSurvey(accountId(req), String(req.params.id), req.body?.remove_applied === true),
    ),
  );
}
