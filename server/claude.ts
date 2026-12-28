import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { z } from 'zod'
import { WriterError, type Writer } from '../src/api/app.ts'

export function claudeWriter(model: string): Writer {
  const client = new Anthropic({ timeout: 120_000 })
  return {
    label: 'Claude',
    async json<T>({ system, user }: { system: string; user: string }, schema: z.ZodType<T>): Promise<T> {
      try {
        const res = await client.beta.messages.parse({
          model,
          max_tokens: 16000,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: { effort: 'medium', format: betaZodOutputFormat(schema) },
          // If the safety check declines a harmless brief, the API retries it on another model in the same call.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        })
        if (res.stop_reason === 'refusal') throw new WriterError('Claude declined this brief. Reword the direction and try again.')
        if (res.stop_reason !== 'end_turn' || !res.parsed_output) throw new WriterError('Claude returned an incomplete answer. Try again.')
        return res.parsed_output as T
      } catch (e) {
        if (e instanceof WriterError) throw e
        console.error('claude', e)
        if (e instanceof Anthropic.AuthenticationError) throw new WriterError('The Claude key on the server was rejected.')
        if (e instanceof Anthropic.RateLimitError) throw new WriterError('Claude is rate limited right now. Try again in a minute.')
        if (e instanceof Anthropic.APIConnectionError) throw new WriterError('Could not reach Claude. Try again.')
        throw new WriterError('Claude could not finish this request. Try again.')
      }
    },
  }
}
