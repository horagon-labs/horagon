// The input check every OpenAPI route shares: a zod failure becomes INVALID_INPUT problem+json,
// told in words that name the field and never echo the value back.
import type { z } from '@hono/zod-openapi'
import type { Context } from 'hono'
import { ApiError, problemResponse } from './problem'

/** Where an input lives, in the words of the API docs. */
const TARGET_LABEL: Readonly<Record<string, string>> = {
  json: 'body',
  query: 'query',
  param: 'params',
}

export function zodDetail(error: z.ZodError, target: string): string {
  const label = TARGET_LABEL[target] ?? target
  return error.issues
    .slice(0, 3)
    .map((i) => `${[label, ...i.path].join('.')}: ${i.message}`)
    .join('; ')
}

/** The `defaultHook` of an OpenAPIHono app. */
export function validationHook(
  result: { success: true } | { success: false; error: z.ZodError; target: string },
  c: Context,
): Response | undefined {
  if (result.success) return undefined
  return problemResponse(
    new ApiError('INVALID_INPUT', zodDetail(result.error, result.target)),
    c.get('requestId'),
  )
}
