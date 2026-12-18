// Small helpers to read and fill the admin forms from outside their inputs.

export type TextField = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

const SKIPPED_TYPES = ['hidden', 'file', 'checkbox', 'radio', 'submit', 'button', 'password']

export function textFields(form: HTMLFormElement): TextField[] {
  return Array.from(form.elements).filter((element): element is TextField => {
    if (
      !(element instanceof HTMLInputElement) &&
      !(element instanceof HTMLTextAreaElement) &&
      !(element instanceof HTMLSelectElement)
    ) {
      return false
    }
    return element.name !== '' && !SKIPPED_TYPES.includes(element.type)
  })
}

export function findField(form: HTMLFormElement, name: string): TextField | undefined {
  return textFields(form).find((field) => field.name === name)
}

/** The database may hold \r\n while the browser gives \n. */
function normalise(value: string): string {
  return value.replace(/\r\n?/g, '\n')
}

export function readFields(form: HTMLFormElement): Record<string, string> {
  return Object.fromEntries(textFields(form).map((field) => [field.name, normalise(field.value)]))
}

/** The values the server sent, before anything was typed. */
export function readServerValues(form: HTMLFormElement): Record<string, string> {
  return Object.fromEntries(
    textFields(form).map((field) => {
      if (field instanceof HTMLSelectElement) {
        const option = Array.from(field.options).find((item) => item.defaultSelected) ?? field.options[0]
        return [field.name, option?.value ?? '']
      }
      return [field.name, normalise(field.defaultValue)]
    })
  )
}

/** Fills a field the way typing does, so React state and the auto-save see it. */
export function fillField(field: TextField, value: string): void {
  const prototype =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : field instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.dispatchEvent(new Event('change', { bubbles: true }))
}

const LANGUAGE_NAMES: Record<string, string> = { _my: 'Burmese', _en: 'English', _de: 'Deutsch' }

export function fieldLabel(field: TextField): string {
  const label = (field.labels?.[0]?.textContent ?? field.name).replace(/\((?:required|optional)\)/, '').trim()
  const language = LANGUAGE_NAMES[field.name.slice(-3)]
  return language ? `${language} – ${label}` : label
}
