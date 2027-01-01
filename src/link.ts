import { PlanFileError, parsePlan } from './file.ts'
import type { Plan } from './model.ts'

// A whole plan in the part of the URL after #, which browsers never send to the server.
const PREFIX = '#p='
const MAX_BYTES = 5_000_000
const BROKEN = 'The link is incomplete or damaged. Ask for it again.'

export const planToHash = (plan: Plan) => textToHash(JSON.stringify(plan))

export async function textToHash(text: string): Promise<string> {
  const packed = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  const bytes = new Uint8Array(await new Response(packed).arrayBuffer())
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return PREFIX + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export const isPlanHash = (hash: string) => hash.startsWith(PREFIX)

export async function planFromHash(hash: string): Promise<Plan> {
  let json = ''
  try {
    const binary = atob(hash.slice(PREFIX.length).replaceAll('-', '+').replaceAll('_', '/'))
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
    const decoder = new TextDecoder()
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      // A tiny link can unpack to something enormous.
      if (size > MAX_BYTES) { await reader.cancel(); throw new Error('too big') }
      json += decoder.decode(value, { stream: true })
    }
    json += decoder.decode()
  } catch { throw new PlanFileError(BROKEN) }
  return parsePlan(json)
}
