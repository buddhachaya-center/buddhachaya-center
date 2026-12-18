import { MAX_SLUG_LENGTH, SLUG_PATTERN } from '../slug'
import { requestedFields } from './geminiPrompt'
import type { TranslationFormKey, TranslationPart } from './geminiPrompt'

export type ParsedAnswer = {
  /** True when our own prompt was pasted instead of the answer. */
  isPrompt: boolean
  /** From the "Part 2 / 3" heading, if there is one. */
  part: { number: number; total: number } | null
  slug: string | null
  /** Text by form field name, for example "title_en". */
  values: Record<string, string>
  /** Fields that were asked for but are missing, empty or cut off. */
  missing: string[]
  /** The Burmese "📝 စစ်ဆေးရန်" section. */
  notes: string
}

const LANGUAGES = [
  { key: 'en', heading: 'English', pattern: 'English' },
  { key: 'de', heading: 'Deutsch', pattern: '(?:Deutsch|German)' },
]
// Words that Gemini shows around a code block. They come along when the answer
// is selected by hand instead of copied with the copy button.
const CODE_LABEL = /^(?:code snippet|plain ?text|text|markdown|code)$/i
const CODE_FOOTER = /\n+use code with caution\.?(?:\s*learn more)?\s*$/i

/** Matches a whole heading line. The #, ** and emoji may be lost while copying. */
function headingPattern(inner: string): RegExp {
  return new RegExp('^[^\\p{L}\\p{N}`]*' + inner + '[\\s*:]*$', 'iu')
}

/** Returns null when a code block was opened but never closed (answer cut off). */
function cleanBlock(raw: string): string | null {
  const text = raw.trim()
  const fence = text.match(/^(`{3,}|~{3,})[^\n]*(?:\n|$)/)
  if (fence) {
    const inner = text.slice(fence[0].length)
    const end = inner.lastIndexOf(fence[1])
    if (end === -1 || (end > 0 && inner[end - 1] !== '\n')) return null
    return inner.slice(0, end).trim()
  }
  const lines = text.split('\n')
  if (lines.length > 1 && CODE_LABEL.test(lines[0].trim())) lines.shift()
  return lines.join('\n').replace(CODE_FOOTER, '').trim()
}

export function parseAnswer(
  answer: string,
  formKey: TranslationFormKey,
  expectedPart: TranslationPart,
  includeSlug: boolean
): ParsedAnswer {
  const text = answer.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ')
  const lines = text.split('\n')
  const fields = requestedFields(formKey, expectedPart)
  const partPattern = headingPattern('Part\\s+(\\d+)\\s*/\\s*(\\d+)')

  const targets = [
    { id: 'slug', pattern: headingPattern('Slug') },
    { id: 'notes', pattern: headingPattern('စစ်ဆေးရန်') },
    { id: 'part', pattern: partPattern },
    ...fields.flatMap((field) =>
      LANGUAGES.map((language) => ({
        id: `${field.name}_${language.key}`,
        pattern: headingPattern(`${language.pattern}\\s*[–—:-]\\s*${field.label}`),
      }))
    ),
  ]

  const headings = lines.flatMap((line, index) => {
    const target = targets.find(({ pattern }) => pattern.test(line))
    return target ? [{ id: target.id, index }] : []
  })

  // If a heading comes twice, the last one counts: it is the newest answer.
  const sections: Record<string, string> = {}
  headings.forEach(({ id, index }, position) => {
    const end = headings[position + 1]?.index ?? lines.length
    sections[id] = lines.slice(index + 1, end).join('\n')
  })

  const partHeading = headings.filter(({ id }) => id === 'part').at(-1)
  const partMatch = partHeading ? lines[partHeading.index].match(partPattern) : null

  const values: Record<string, string> = {}
  const missing: string[] = []
  for (const language of LANGUAGES) {
    for (const field of fields) {
      const id = `${field.name}_${language.key}`
      const value = sections[id] === undefined ? null : cleanBlock(sections[id])
      if (value) values[id] = value
      else missing.push(`${language.heading} – ${field.label}`)
    }
  }

  let slug: string | null = null
  if (includeSlug && sections.slug !== undefined) {
    const candidate = (cleanBlock(sections.slug) ?? '').toLowerCase().replace(/\s+/g, '-')
    if (SLUG_PATTERN.test(candidate) && candidate.length <= MAX_SLUG_LENGTH) slug = candidate
  }

  return {
    isPrompt: text.includes('# Translation prompt for Buddhachaya Center') || text.includes('=== START ==='),
    part: partMatch ? { number: Number(partMatch[1]), total: Number(partMatch[2]) } : null,
    slug,
    values,
    missing,
    notes: (sections.notes ?? '').trim(),
  }
}
