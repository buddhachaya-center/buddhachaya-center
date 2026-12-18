'use client'

import { useEffect, useRef, useState } from 'react'
import type { ClipboardEvent } from 'react'
import { TRANSLATION_FORMS, buildTranslationPrompt } from '@/lib/translation/geminiPrompt'
import type { TranslationFormKey, TranslationPart } from '@/lib/translation/geminiPrompt'
import { parseAnswer } from '@/lib/translation/parseAnswer'
import type { ParsedAnswer } from '@/lib/translation/parseAnswer'
import { buildParts } from '@/lib/translation/splitText'
import { isAutoSlug } from '@/lib/slug'
import { fieldLabel, fillField, findField } from './form-fields'

type TranslationHelperProps = {
  formKey: TranslationFormKey
  includeSlug: boolean
}

/** One translation in progress. The parts stay fixed from the first copy on, so no sentence gets lost between them. */
type Job = {
  sourceKey: string
  parts: TranslationPart[]
  copied: number[]
  /** Pasted answers by part number, then by form field name. */
  answers: Record<number, Record<string, string>>
}

type Change = { name: string; label: string; value: string; overwrites: boolean }
type Plan = { part: TranslationPart; parsed: ParsedAnswer; changes: Change[] }

type Result =
  | { kind: 'error'; message: string }
  | { kind: 'missing'; parsed: ParsedAnswer; part: TranslationPart }
  | { kind: 'confirm'; plan: Plan }
  | { kind: 'done'; count: number; notes: string; undo: { values: Record<string, string>; job: Job | null } }
  | { kind: 'undone' }

const STORAGE_PREFIX = 'buddhachaya-translation:v1:'
const COPIED_TEXT = '✓ ကူးပြီးပါပြီ'
const NOTHING_TO_CHECK = /^စစ်ဆေးရန်\s*မရှိပါ/

const STEPS = [
  'အထက်ပါ မြန်မာအကွက်များကို အရင် ဖြည့်ပါ။',
  '"Prompt ကူးရန်" ကို နှိပ်ပါ။ မြန်မာစာပါ တစ်ခါတည်း ပါသွားပါမည်။',
  '"Gemini ဖွင့်ရန်" ကို နှိပ်ပြီး Paste လုပ်ကာ ပို့ပါ (ကွန်ပျူတာ: Ctrl + V / ဖုန်း: ဖိထားပြီး Paste)။',
  'Gemini ၏ အဖြေအောက်ရှိ Copy ခလုတ်ဖြင့် အဖြေတစ်ခုလုံးကို ကူးပြီး အောက်ပါ အကွက်တွင် Paste လုပ်ပါ။',
]

const PRIMARY_BUTTON =
  'min-h-[44px] bg-[#1E3F20] text-white py-2 px-4 rounded hover:bg-[#163318] focus:outline-none focus:ring-2 focus:ring-[#1E3F20] focus:ring-offset-2 text-base disabled:opacity-50'
const SECONDARY_BUTTON =
  'min-h-[44px] border border-[#1E3F20] text-center py-2 px-4 rounded hover:bg-[#1E3F20]/10 focus:outline-none focus:ring-2 focus:ring-[#1E3F20] focus:ring-offset-2 text-base'

function burmeseNumber(value: number): string {
  return String(value).replace(/\d/g, (digit) => '၀၁၂၃၄၅၆၇၈၉'[Number(digit)])
}

function copyWithTextarea(text: string): boolean {
  const previousFocus = document.activeElement
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.readOnly = true
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.left = '-9999px'
  document.body.appendChild(textarea)
  try {
    textarea.select()
    textarea.setSelectionRange(0, text.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea.remove()
    if (previousFocus instanceof HTMLElement) previousFocus.focus()
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return copyWithTextarea(text)
  }
}

function loadJob(formKey: TranslationFormKey, sourceKey: string): Job | null {
  try {
    const job = JSON.parse(localStorage.getItem(STORAGE_PREFIX + formKey) ?? 'null')
    return job && job.sourceKey === sourceKey && Array.isArray(job.parts) && job.answers && job.copied ? job : null
  } catch {
    return null
  }
}

/** Only long texts are stored: there the work goes on over several answers. */
function storeJob(formKey: TranslationFormKey, job: Job | null): void {
  try {
    if (job && job.parts.length > 1) localStorage.setItem(STORAGE_PREFIX + formKey, JSON.stringify(job))
    else if (!job) localStorage.removeItem(STORAGE_PREFIX + formKey)
  } catch {
    // The translation still works, only the progress is not kept after a reload.
  }
}

function joinAnswers(answers: Job['answers'], name: string): string {
  return Object.keys(answers)
    .map(Number)
    .sort((a, b) => a - b)
    .map((number) => answers[number][name])
    .filter(Boolean)
    .join('\n\n')
}

export default function TranslationHelper({ formKey, includeSlug }: TranslationHelperProps) {
  const sectionRef = useRef<HTMLElement>(null)
  const resetTimer = useRef<number | undefined>(undefined)

  const [source, setSource] = useState<Record<string, string>>({})
  const [job, setJob] = useState<Job | null>(null)
  const [justCopied, setJustCopied] = useState<number | null>(null)
  const [copyProblem, setCopyProblem] = useState<'empty' | { prompt: string } | null>(null)
  const [answer, setAnswer] = useState('')
  const [result, setResult] = useState<Result | null>(null)

  const { longField } = TRANSLATION_FORMS[formKey]
  const sourceKey = JSON.stringify(source)
  const liveParts = buildParts(formKey, source)
  const sourceChanged = job !== null && job.sourceKey !== sourceKey
  const isLongJob = job !== null && job.parts.length > 1
  const parts = job && (!sourceChanged || isLongJob || liveParts.length === 1) ? job.parts : liveParts
  const answers = job?.answers ?? {}
  const nextPart = parts.find((part) => !answers[part.number]) ?? parts.at(-1)
  const allAnswered = parts.length > 1 && parts.every((part) => answers[part.number])

  function getForm(): HTMLFormElement | null {
    return sectionRef.current?.closest('form') ?? null
  }

  // The form inputs keep their own text, so the Burmese text is read from the form.
  useEffect(() => {
    const form = sectionRef.current?.closest('form')
    if (!form) return
    const readSource = () => {
      const next = Object.fromEntries(
        TRANSLATION_FORMS[formKey].fields.map(({ name }) => [name, (findField(form, `${name}_my`)?.value ?? '').trim()])
      )
      setSource(next)
      setJob((current) => current ?? loadJob(formKey, JSON.stringify(next)))
    }
    readSource()
    form.addEventListener('input', readSource)
    return () => {
      form.removeEventListener('input', readSource)
      window.clearTimeout(resetTimer.current)
    }
  }, [formKey])

  function updateJob(next: Job | null) {
    setJob(next)
    storeJob(formKey, next)
  }

  async function onCopy(partNumber: number) {
    window.clearTimeout(resetTimer.current)
    setJustCopied(null)
    setCopyProblem(null)
    if (parts.length === 0 || (!isLongJob && liveParts.length === 0)) {
      setCopyProblem('empty')
      return
    }
    const base: Job = job && isLongJob ? job : { sourceKey, parts: liveParts, copied: [], answers: {} }
    const part = base.parts[partNumber - 1]
    const prompt = buildTranslationPrompt(formKey, part, { includeSlug })
    const copied = await copyText(prompt)
    updateJob({ ...base, copied: [...new Set([...base.copied, partNumber])] })
    if (copied) {
      setJustCopied(partNumber)
      resetTimer.current = window.setTimeout(() => setJustCopied(null), 2000)
    } else {
      setCopyProblem({ prompt })
    }
  }

  function onRestart() {
    updateJob(null)
    setResult(null)
    setCopyProblem(null)
  }

  function makePlan(parsed: ParsedAnswer, part: TranslationPart): Plan {
    const form = getForm()
    const changes: Change[] = []
    if (!form) return { part, parsed, changes }

    const slugField = findField(form, 'slug')
    const currentSlug = slugField?.value.trim() ?? ''
    if (parsed.slug && slugField && (currentSlug === '' || isAutoSlug(currentSlug))) {
      changes.push({ name: 'slug', label: 'Slug', value: parsed.slug, overwrites: false })
    }

    for (const [name, text] of Object.entries(parsed.values)) {
      const field = findField(form, name)
      if (!field) continue
      const current = field.value.replace(/\r\n?/g, '\n')
      let value = text
      let overwrites = current.trim() !== '' && current !== text

      if (part.total > 1 && name.slice(0, -3) === longField) {
        const before = joinAnswers(answers, name)
        value = joinAnswers({ ...answers, [part.number]: { [name]: text } }, name)
        const answered = Object.keys(answers).map(Number)
        const isNext = answered.length > 0 && answered.every((number) => number < part.number)
        if (current === before || current === value) {
          overwrites = false
        } else if (current.trim() !== '' && isNext) {
          // The earlier parts were corrected by hand: keep them and add this part.
          value = `${current.trimEnd()}\n\n${text}`
          overwrites = false
        }
      }
      changes.push({ name, label: fieldLabel(field), value, overwrites })
    }
    return { part, parsed, changes }
  }

  function applyPlan({ part, parsed, changes }: Plan) {
    const form = getForm()
    if (!form) return
    const undoValues: Record<string, string> = {}
    for (const { name, value } of changes) {
      const field = findField(form, name)
      if (!field) continue
      undoValues[name] = field.value
      fillField(field, value)
    }
    const base: Job = job && parts === job.parts ? job : { sourceKey, parts, copied: [], answers: {} }
    updateJob({ ...base, answers: { ...base.answers, [part.number]: parsed.values } })
    setAnswer('')
    setResult({ kind: 'done', count: changes.length, notes: parsed.notes, undo: { values: undoValues, job } })
  }

  function reviewPlan(plan: Plan) {
    if (plan.changes.some((change) => change.overwrites)) setResult({ kind: 'confirm', plan })
    else applyPlan(plan)
  }

  function onAnswer(text: string) {
    const fail = (message: string) => setResult({ kind: 'error', message })

    if (!text.trim()) return fail('Gemini ၏ အဖြေကို အရင် Paste လုပ်ပါ။')
    if (!nextPart) return fail('မြန်မာအကွက်များ ဗလာ ဖြစ်နေပါသည်။ မြန်မာစာကို အရင် ဖြည့်ပါ။')

    let part = nextPart
    let parsed = parseAnswer(text, formKey, part, includeSlug)
    if (parsed.isPrompt) {
      return fail(
        'ဤစာတွင် Prompt ပါနေပါသည်။ Gemini ထဲတွင် အဖြေအောက်ရှိ Copy ခလုတ်ကို နှိပ်ပြီး အဖြေကိုသာ ကူးပါ။'
      )
    }
    if (parts.length > 1 && parsed.part) {
      const { number, total } = parsed.part
      const named = parts.find((item) => item.number === number)
      if (total !== parts.length || !named) {
        return fail('ဤအဖြေသည် ယခု စာနှင့် အပိုင်းအရေအတွက် မကိုက်ပါ။ အပိုင်းကို ပြန်ကူးပြီး Gemini တွင် ထပ်လုပ်ပါ။')
      }
      part = named
      parsed = parseAnswer(text, formKey, part, includeSlug)
    }
    if (Object.keys(parsed.values).length === 0) {
      return fail(
        'အဖြေထဲတွင် English နှင့် Deutsch အကွက်များကို မတွေ့ပါ။ ဘာမှ မထည့်ရသေးပါ။ Gemini ၏ အဖြေတစ်ခုလုံးကို Copy ခလုတ်ဖြင့် ပြန်ကူးပါ။'
      )
    }
    if (parsed.missing.length > 0) return setResult({ kind: 'missing', parsed, part })
    reviewPlan(makePlan(parsed, part))
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const text = event.clipboardData.getData('text/plain')
    if (!text || answer.trim()) return
    event.preventDefault()
    setAnswer(text)
    onAnswer(text)
  }

  function onUndo(undo: { values: Record<string, string>; job: Job | null }) {
    const form = getForm()
    if (!form) return
    for (const [name, value] of Object.entries(undo.values)) {
      const field = findField(form, name)
      if (field) fillField(field, value)
    }
    updateJob(undo.job)
    setResult({ kind: 'undone' })
  }

  const buttonParts = parts.length > 0 ? parts : [{ number: 1, total: 1, source: {} }]

  return (
    <section
      ref={sectionRef}
      lang="my"
      aria-labelledby="translation-helper-heading"
      className="rounded border border-[#1E3F20]/30 bg-[#1E3F20]/5 p-4 text-sm leading-relaxed text-[#1E3F20]"
    >
      <h3 id="translation-helper-heading" className="text-lg font-semibold leading-relaxed mb-3">
        🌐 English / Deutsch ဘာသာပြန်ရန် (Gemini)
      </h3>

      <ol className="list-decimal pl-6 mb-4 space-y-1">
        {STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>

      {parts.length > 1 && (
        <p className="mb-3">
          စာရှည်သဖြင့် အပိုင်း {burmeseNumber(parts.length)} ပိုင်း ခွဲထားပါသည်။ Gemini Chat တစ်ခုတည်းတွင် တစ်ပိုင်းချင်း
          လုပ်ပါ။ အပိုင်းတစ်ခု၏ အဖြေကို ပြန်ထည့်ပြီးမှ နောက်တစ်ပိုင်းကို ကူးပါ။
        </p>
      )}

      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3">
        {buttonParts.map(({ number }) => {
          const label = parts.length > 1 ? `အပိုင်း ${burmeseNumber(number)} ကူးရန်` : 'Prompt ကူးရန်'
          const isNext = number === (nextPart?.number ?? 1) && !allAnswered
          const mark = parts.length > 1 && answers[number] ? '✅ ' : parts.length > 1 && job?.copied.includes(number) ? '✓ ' : '📋 '
          return (
            <button
              key={number}
              type="button"
              onClick={() => onCopy(number)}
              className={isNext ? PRIMARY_BUTTON : SECONDARY_BUTTON}
            >
              {justCopied === number ? COPIED_TEXT : mark + label}
            </button>
          )
        })}
        <a
          href="https://gemini.google.com/app"
          target="_blank"
          rel="noopener noreferrer"
          className={SECONDARY_BUTTON}
        >
          Gemini ဖွင့်ရန် ↗
        </a>
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {justCopied !== null ? COPIED_TEXT : ''}
      </span>
      {parts.length > 1 && <p className="mt-2 text-gray-600">✓ = ကူးပြီး၊ ✅ = အဖြေ ထည့်ပြီး</p>}

      {copyProblem === 'empty' && (
        <p role="alert" className="mt-3 text-base text-red-700">
          မြန်မာအကွက်များ ဗလာ ဖြစ်နေပါသည်။ မြန်မာစာကို အရင် ဖြည့်ပါ။
        </p>
      )}
      {copyProblem !== null && copyProblem !== 'empty' && (
        <div className="mt-3">
          <p id="translation-helper-failed" role="alert" className="text-red-700 mb-2">
            ကူး၍မရပါ။ အောက်ပါစာကို ကိုယ်တိုင် ရွေးပြီး ကူးပါ။
          </p>
          <textarea
            readOnly
            rows={8}
            value={copyProblem.prompt}
            aria-labelledby="translation-helper-failed"
            onFocus={(event) => event.currentTarget.select()}
            className="text-base border border-gray-300 rounded p-2 w-full bg-white text-gray-800"
          />
        </div>
      )}

      {sourceChanged && isLongJob && (
        <div className="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
          <p>
            အပိုင်းခွဲပြီးနောက် မြန်မာစာကို ပြင်ထားပါသည်။ ပြင်ထားသော စာကို ဘာသာပြန်လိုလျှင် အစမှ ပြန်စပါ။ ထည့်ပြီးသော English
            နှင့် Deutsch စာများ မပျက်ပါ။
          </p>
          <button type="button" onClick={onRestart} className={`${SECONDARY_BUTTON} mt-2 bg-white`}>
            အပိုင်းများကို အစမှ ပြန်စရန်
          </button>
        </div>
      )}

      <div className="mt-5">
        <label htmlFor="translation-helper-answer" className="block text-base font-medium mb-1">
          {parts.length > 1 && nextPart && !allAnswered
            ? `အပိုင်း ${burmeseNumber(nextPart.number)} ၏ အဖြေတစ်ခုလုံးကို ဤနေရာတွင် Paste လုပ်ပါ`
            : 'Gemini ၏ အဖြေတစ်ခုလုံးကို ဤနေရာတွင် Paste လုပ်ပါ'}
        </label>
        <textarea
          id="translation-helper-answer"
          rows={4}
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          onPaste={onPaste}
          className="text-base border border-gray-300 rounded p-2 w-full bg-white text-gray-800"
        />
        <div className="mt-2 flex flex-col sm:flex-row gap-3">
          <button type="button" onClick={() => onAnswer(answer)} disabled={!answer.trim()} className={PRIMARY_BUTTON}>
            အကွက်များထဲ ထည့်ရန်
          </button>
          {answer.trim() && (
            <button
              type="button"
              onClick={() => {
                setAnswer('')
                setResult(null)
              }}
              className={SECONDARY_BUTTON}
            >
              ရှင်းရန်
            </button>
          )}
        </div>
      </div>

      <div aria-live="polite" className="text-base leading-relaxed">
        {result?.kind === 'error' && (
          <p className="mt-3 rounded border border-red-200 bg-red-50 p-3 text-red-800">{result.message}</p>
        )}

        {result?.kind === 'missing' && (
          <div className="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <p>အဖြေ မပြည့်စုံပါ။ ဘာမှ မထည့်ရသေးပါ။ မတွေ့ရသော အကွက်များ: {result.parsed.missing.join(', ')}</p>
            <p className="mt-1">Gemini ၏ အဖြေ ပြီးဆုံးအောင် စောင့်ပြီး အဖြေတစ်ခုလုံးကို ပြန်ကူးပါ။</p>
            <button
              type="button"
              onClick={() => reviewPlan(makePlan(result.parsed, result.part))}
              className={`${SECONDARY_BUTTON} mt-2 bg-white`}
            >
              တွေ့ရသော အကွက်များကိုသာ ထည့်မည်
            </button>
          </div>
        )}

        {result?.kind === 'confirm' && (
          <div className="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <p>
              ဤအကွက်များတွင် စာရှိပြီးသား ဖြစ်ပါသည်:{' '}
              {result.plan.changes
                .filter((change) => change.overwrites)
                .map((change) => change.label)
                .join(', ')}
              ။ အဖြေအသစ်ဖြင့် အစားထိုးမလား။
            </p>
            <div className="mt-2 flex flex-col sm:flex-row sm:flex-wrap gap-3">
              <button type="button" onClick={() => applyPlan(result.plan)} className={PRIMARY_BUTTON}>
                အစားထိုးမည်
              </button>
              {result.plan.changes.some((change) => !change.overwrites) && (
                <button
                  type="button"
                  onClick={() =>
                    applyPlan({ ...result.plan, changes: result.plan.changes.filter((change) => !change.overwrites) })
                  }
                  className={`${SECONDARY_BUTTON} bg-white`}
                >
                  ရှိပြီးသားစာကို မထိဘဲ ကျန်တာသာ ထည့်မည်
                </button>
              )}
              <button type="button" onClick={() => setResult(null)} className={`${SECONDARY_BUTTON} bg-white`}>
                မထည့်ပါ
              </button>
            </div>
          </div>
        )}

        {result?.kind === 'done' && (
          <div className="mt-3 rounded border border-[#1E3F20]/30 bg-white p-3">
            <p className="font-medium">
              ✅ အကွက် {burmeseNumber(result.count)} ခု ထည့်ပြီးပါပြီ။{' '}
              {parts.length > 1 && !allAnswered && nextPart
                ? `အပိုင်း ${burmeseNumber(nextPart.number)} ကို ဆက်လုပ်ပါ။`
                : 'အောက်ပါ English နှင့် Deutsch စာများကို စစ်ပြီး Save ကို နှိပ်ပါ။'}
            </p>
            {result.notes && !NOTHING_TO_CHECK.test(result.notes) && (
              <div className="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
                <p className="font-medium">📝 စစ်ဆေးရန် (Gemini မသေချာသော စာများ)</p>
                <p className="mt-1 whitespace-pre-line break-words">{result.notes}</p>
                <p className="mt-2">Save မလုပ်မီ ဆရာတော်ထံ မေးပါ။</p>
              </div>
            )}
            <button type="button" onClick={() => onUndo(result.undo)} className={`${SECONDARY_BUTTON} mt-3`}>
              ↩ ထည့်ထားတာကို ပြန်ဖျက်ရန်
            </button>
          </div>
        )}

        {result?.kind === 'undone' && (
          <p className="mt-3 rounded border border-[#1E3F20]/30 bg-white p-3">ယခင်အတိုင်း ပြန်ထားပြီးပါပြီ။</p>
        )}
      </div>

      {parts.length > 1 && !allAnswered && Object.keys(answers).length > 0 && (
        <p className="mt-3 text-base text-amber-900">
          ဘာသာပြန် မပြည့်စုံသေးပါ။ အပိုင်း {burmeseNumber(parts.length)} ပိုင်းတွင်{' '}
          {burmeseNumber(parts.filter((part) => answers[part.number]).length)} ပိုင်းသာ ပြီးပါသေးသည်။
        </p>
      )}
    </section>
  )
}
