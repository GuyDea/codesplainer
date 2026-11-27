/**
 * Control questions of a story: create a quiz ("Test my understanding" / "Try another question"),
 * answer, reveal (also "Move on") and re-explain. Answer keys never leave the server: every
 * response is a change set built from the views.
 */
import type { FastifyInstance } from 'fastify';
import {
  createQuizBodySchema,
  quizAnswerBodySchema,
  storyRunOptionsSchema,
} from '@codesplainer/shared';
import type { AppContext } from '../context';
import { requireProfile } from '../http/profile';
import { parseWith } from '../http/validate';

type ChapterParams = { Params: { id: string; cid: string } };
type QuestionParams = { Params: { id: string; qid: string; qn: string } };

export function registerQuizRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post<ChapterParams>('/api/stories/:id/chapters/:cid/quizzes', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(createQuizBodySchema, request.body ?? {});
    return ctx.stories.createQuiz(space, request.params.id, request.params.cid, body);
  });
  app.post<QuestionParams>(
    '/api/stories/:id/quizzes/:qid/questions/:qn/answer',
    async (request) => {
      const space = requireProfile(request, ctx);
      const body = parseWith(quizAnswerBodySchema, request.body);
      const { id, qid, qn } = request.params;
      return ctx.stories.answer(space, id, qid, qn, body.answer);
    },
  );
  app.post<QuestionParams>(
    '/api/stories/:id/quizzes/:qid/questions/:qn/reveal',
    async (request) => {
      const { id, qid, qn } = request.params;
      return ctx.stories.reveal(requireProfile(request, ctx), id, qid, qn);
    },
  );
  app.post<QuestionParams>(
    '/api/stories/:id/quizzes/:qid/questions/:qn/reexplain',
    async (request) => {
      const space = requireProfile(request, ctx);
      const body = parseWith(storyRunOptionsSchema, request.body ?? {});
      const { id, qid, qn } = request.params;
      return ctx.stories.reexplain(space, id, qid, qn, body);
    },
  );
}
