import { TRANSLATION_FORMS } from './geminiPrompt'
import type { TranslationFormKey, TranslationPart } from './geminiPrompt'

// Longest Burmese text, in characters, that goes to Gemini in one part.
// Burmese has no spaces between words, so characters are counted.
// Make this smaller if Gemini stops in the middle of an answer.
export const MAX_PART_LENGTH = 5000

// Tried in order: blank line, line break, Burmese full stop, space.
const BREAKS = [/\n[ \t]*\n\s*/g, /\n\s*/g, /။\s*/g, /\s+/g]

function findBreak(text: string, max: number): number {
  for (const pattern of BREAKS) {
    let best = 0
    for (const match of text.slice(0, max).matchAll(pattern)) {
      best = match.index + match[0].length
    }
    // A very early break would make many tiny parts.
    if (best >= max * 0.4) return best
  }
  return max
}

/** Cuts a long text at paragraph ends. Only blank space at the cuts is dropped. */
export function splitText(text: string, max: number = MAX_PART_LENGTH): string[] {
  const parts: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    const end = findBreak(rest, max)
    parts.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trim()
  }
  if (rest) parts.push(rest)
  return parts
}

/** Returns an empty list when there is no Burmese text at all. */
export function buildParts(formKey: TranslationFormKey, source: Record<string, string>): TranslationPart[] {
  const { fields, longField } = TRANSLATION_FORMS[formKey]
  const filled: Record<string, string> = {}
  for (const { name } of fields) {
    const text = (source[name] ?? '').replace(/\r\n?/g, '\n').trim()
    if (text) filled[name] = text
  }
  if (Object.keys(filled).length === 0) return []

  const chunks = filled[longField] ? splitText(filled[longField]) : []
  if (chunks.length <= 1) return [{ number: 1, total: 1, source: filled }]

  return chunks.map((chunk, index) => ({
    number: index + 1,
    total: chunks.length,
    source: index === 0 ? { ...filled, [longField]: chunk } : { [longField]: chunk },
  }))
}
