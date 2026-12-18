'use client'

import { useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { removeSubmittedDraft } from './draft-storage'

/** The save actions redirect to a list page with ?saved=1. Only then is the backup copy no longer needed. */
export default function DraftSavedCleaner() {
  const saved = useSearchParams().get('saved') === '1'

  useEffect(() => {
    if (saved) removeSubmittedDraft()
  }, [saved])

  return null
}
