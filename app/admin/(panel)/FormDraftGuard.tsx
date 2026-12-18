'use client'

import { useEffect, useRef, useState } from 'react'
import { markSubmitted, readDraft, removeDraft, writeDraft } from './draft-storage'
import type { Draft } from './draft-storage'
import { fieldLabel, fillField, findField, readFields, readServerValues, textFields } from './form-fields'

type FormDraftGuardProps = {
  /** One backup per form and record, for example "teaching:new". */
  draftKey: string
}

type Found = {
  draft: Draft
  /** Names of the fields whose unsaved text differs from the server. */
  changed: string[]
  /** Labels of those fields that also changed on the server since then. */
  conflicts: string[]
  snippet: string
  hasPicture: boolean
}

const SAVE_DELAY = 500
const PRIMARY_BUTTON =
  'min-h-[44px] rounded bg-[#1E3F20] px-4 py-2 text-base text-white hover:bg-[#163318] focus:outline-none focus:ring-2 focus:ring-[#1E3F20] focus:ring-offset-2'

function formatTime(time: number): string {
  return new Date(time).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** Keeps a copy of everything typed in the surrounding form and offers it back after a lost page. */
export default function FormDraftGuard({ draftKey }: FormDraftGuardProps) {
  const anchorRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  // True while the user has not yet decided about a found draft.
  const waitingRef = useRef(false)
  const saveNowRef = useRef<() => void>(() => {})

  const [found, setFound] = useState<Found | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [storageFailed, setStorageFailed] = useState(false)

  useEffect(() => {
    const form = anchorRef.current?.closest('form')
    if (!form) return

    const base = readServerValues(form)
    let timer: number | undefined
    let submitting = false
    markSubmitted(null)

    const hasChanges = () => {
      const values = readFields(form)
      return Object.keys(values).some((name) => values[name] !== base[name])
    }

    const saveNow = () => {
      window.clearTimeout(timer)
      timer = undefined
      if (waitingRef.current) return
      if (!hasChanges()) {
        removeDraft(draftKey)
        setSavedAt(null)
        return
      }
      const now = Date.now()
      const stored = writeDraft(draftKey, { savedAt: now, base, values: readFields(form) })
      setStorageFailed(!stored)
      if (stored) setSavedAt(now)
    }
    saveNowRef.current = saveNow

    const flush = () => {
      if (timer !== undefined) saveNow()
    }
    const onInput = () => {
      if (submitting) {
        // Typed after Save was pressed: this text is not in the saved version.
        submitting = false
        markSubmitted(null)
      }
      window.clearTimeout(timer)
      timer = window.setTimeout(saveNow, SAVE_DELAY)
    }
    const onSubmit = () => {
      saveNow()
      submitting = true
      markSubmitted(draftKey)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      flush()
      if (!submitting && !waitingRef.current && hasChanges()) event.preventDefault()
    }

    form.addEventListener('input', onInput)
    form.addEventListener('change', onInput)
    form.addEventListener('submit', onSubmit)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', onBeforeUnload)

    const draft = readDraft(draftKey)
    if (draft) {
      const fields = textFields(form).filter(
        ({ name }) =>
          draft.values[name] !== undefined &&
          draft.values[name] !== draft.base[name] &&
          draft.values[name] !== base[name]
      )
      if (fields.length === 0) {
        removeDraft(draftKey)
      } else {
        // The Burmese text is what the writer recognises best.
        const burmese = fields.filter(({ name }) => name.endsWith('_my'))
        const longest = (burmese.length > 0 ? burmese : fields)
          .map(({ name }) => draft.values[name].trim())
          .reduce((a, b) => (b.length > a.length ? b : a), '')
        waitingRef.current = true
        setFound({
          draft,
          changed: fields.map(({ name }) => name),
          conflicts: fields.filter(({ name }) => draft.base[name] !== base[name]).map(fieldLabel),
          snippet: longest.length > 160 ? `${longest.slice(0, 160)}…` : longest,
          hasPicture: form.querySelector('input[type="file"]') !== null,
        })
      }
    }

    return () => {
      flush()
      form.removeEventListener('input', onInput)
      form.removeEventListener('change', onInput)
      form.removeEventListener('submit', onSubmit)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [draftKey])

  useEffect(() => {
    const dialog = dialogRef.current
    if (found && dialog && !dialog.open) dialog.showModal()
  }, [found])

  function finish() {
    waitingRef.current = false
    setFound(null)
    setConfirmDiscard(false)
  }

  function onRestore() {
    const form = anchorRef.current?.closest('form')
    if (!found || !form) return
    waitingRef.current = false
    for (const name of found.changed) {
      const field = findField(form, name)
      const readOnly = field && 'readOnly' in field && field.readOnly
      if (field && !readOnly) fillField(field, found.draft.values[name])
    }
    saveNowRef.current()
    finish()
  }

  function onDiscard() {
    removeDraft(draftKey)
    finish()
  }

  return (
    <div ref={anchorRef} lang="my" className="text-sm leading-relaxed">
      <p role="status" className="text-gray-600">
        {savedAt !== null &&
          !storageFailed &&
          `✓ ဤစက်ထဲတွင် ယာယီ သိမ်းထားပါသည် (${formatTime(savedAt)})။ ဝဘ်ဆိုက်တွင် သိမ်းရန် Save ကို နှိပ်ပါ။`}
      </p>
      {storageFailed && (
        <p role="alert" className="text-red-600">
          ဤ Browser တွင် အလိုအလျောက် သိမ်း၍ မရပါ။ စာမပျောက်စေရန် Save ကို မကြာခဏ နှိပ်ပါ။
        </p>
      )}

      {found && (
        <dialog
          ref={dialogRef}
          aria-labelledby="draft-guard-heading"
          onCancel={(event) => event.preventDefault()}
          onClose={() => {
            // Some browsers close on a second Esc. The choice must be made first.
            if (waitingRef.current) dialogRef.current?.showModal()
          }}
          className="m-auto w-[calc(100%-2rem)] max-w-lg rounded border border-[#1E3F20]/30 bg-white p-5 text-[#1E3F20] backdrop:bg-black/50"
        >
          <h2 id="draft-guard-heading" className="text-lg font-semibold leading-relaxed mb-2">
            မသိမ်းရသေးသော စာ တွေ့ပါသည်
          </h2>
          <p className="text-base leading-relaxed">
            {formatTime(found.draft.savedAt)} တွင် ရေးထားသော စာကို ပြန်ယူမလား။
          </p>
          {found.snippet && (
            <p className="mt-3 whitespace-pre-line break-words rounded bg-[#1E3F20]/5 p-3 text-gray-700">
              {found.snippet}
            </p>
          )}
          {found.conflicts.length > 0 && (
            <p className="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
              သတိပြုရန်: ဤအကွက်များကို နောက်ပိုင်းတွင် ပြင်ပြီး သိမ်းထားပါသည် ({found.conflicts.join(', ')})။ ပြန်ယူပါက Save
              မနှိပ်မီ သေချာ စစ်ပါ။
            </p>
          )}
          {found.hasPicture && <p className="mt-3 text-gray-600">ပုံကို အလိုအလျောက် မသိမ်းပါ။ လိုအပ်လျှင် ပြန်ရွေးပါ။</p>}

          {confirmDiscard ? (
            <div className="mt-4">
              <p className="mb-3 text-base text-red-700">ဤစာကို ဖျက်လျှင် ပြန်ယူ၍ မရတော့ပါ။ သေချာပါသလား။</p>
              <div className="flex flex-col sm:flex-row gap-3">
                <button type="button" onClick={() => setConfirmDiscard(false)} className={PRIMARY_BUTTON}>
                  မဖျက်ပါ
                </button>
                <button
                  type="button"
                  onClick={onDiscard}
                  className="min-h-[44px] rounded border border-red-700 px-4 py-2 text-base text-red-700 hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-700 focus:ring-offset-2"
                >
                  ဖျက်မည်
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 flex flex-col sm:flex-row gap-3">
              <button type="button" onClick={onRestore} className={PRIMARY_BUTTON}>
                စာကို ပြန်ယူမည်
              </button>
              <button
                type="button"
                onClick={() => setConfirmDiscard(true)}
                className="min-h-[44px] rounded border border-[#1E3F20] px-4 py-2 text-base hover:bg-[#1E3F20]/10 focus:outline-none focus:ring-2 focus:ring-[#1E3F20] focus:ring-offset-2"
              >
                မယူပါ
              </button>
            </div>
          )}
        </dialog>
      )}
    </div>
  )
}
