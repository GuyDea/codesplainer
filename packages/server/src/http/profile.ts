/**
 * Profile scoping of story requests: the active profile comes in the `x-codesplainer-profile`
 * header. Profiles are not a security boundary (no password); the scoping keeps people's learning
 * progress apart and makes other profiles' stories invisible (404) through the API.
 */
import type { FastifyRequest } from 'fastify';
import { PROFILE_HEADER, SAFE_ID } from '@codesplainer/shared';
import type { AppContext } from '../context';
import { HttpError, badRequest } from '../errors';
import type { ProfileSpace } from '../storage/profiles';

/** The profile id of the header, or undefined when the header is absent. Invalid → 400. */
export function profileHeader(request: FastifyRequest): string | undefined {
  const raw = request.headers[PROFILE_HEADER];
  if (raw === undefined) return undefined;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !SAFE_ID.test(value)) throw badRequest('Missing profile.');
  return value;
}

/** The header profile's space: missing or invalid → 400 invalid_request, unknown → 400 unknown_profile. */
export function requireProfile(request: FastifyRequest, ctx: AppContext): ProfileSpace {
  const id = profileHeader(request);
  if (!id) throw badRequest('Missing profile.');
  return spaceOf(id, ctx);
}

/** The space of a present header (undefined without header; unknown → 400). */
export function optionalProfile(
  request: FastifyRequest,
  ctx: AppContext,
): ProfileSpace | undefined {
  const id = profileHeader(request);
  return id ? spaceOf(id, ctx) : undefined;
}

function spaceOf(id: string, ctx: AppContext): ProfileSpace {
  const space = ctx.stores.profiles.space(id);
  if (!space) throw new HttpError(400, 'unknown_profile', 'Unknown profile.');
  return space;
}
