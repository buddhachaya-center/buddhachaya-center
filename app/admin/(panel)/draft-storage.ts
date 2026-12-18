// Backup copies of unsaved form text, kept only in this browser (localStorage).

const DRAFT_PREFIX = 'buddhachaya-draft:v1:'
const SUBMITTED_KEY = 'buddhachaya-draft-submitted'

export type Draft = {
  savedAt: number
  /** What the server had when this draft was written. */
  base: Record<string, string>
  /** What was in the form. */
  values: Record<string, string>
}

export function readDraft(key: string): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + key)
    if (!raw) return null
    const draft = JSON.parse(raw)
    return draft && typeof draft.savedAt === 'number' && draft.base && draft.values ? draft : null
  } catch {
    return null
  }
}

/** Returns false when the browser refuses to store it (blocked or full). */
export function writeDraft(key: string, draft: Draft): boolean {
  try {
    localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

export function removeDraft(key: string): void {
  try {
    localStorage.removeItem(DRAFT_PREFIX + key)
  } catch {
    // Nothing to remove when storage is blocked.
  }
}

/** Remembers, for this tab only, which draft was just sent with Save. */
export function markSubmitted(key: string | null): void {
  try {
    if (key === null) sessionStorage.removeItem(SUBMITTED_KEY)
    else sessionStorage.setItem(SUBMITTED_KEY, key)
  } catch {
    // Then the draft stays, which is the safe side.
  }
}

/** Called on the list page after the server confirmed the save. */
export function removeSubmittedDraft(): void {
  try {
    const key = sessionStorage.getItem(SUBMITTED_KEY)
    if (!key) return
    sessionStorage.removeItem(SUBMITTED_KEY)
    removeDraft(key)
  } catch {
    // Then the draft stays, which is the safe side.
  }
}
