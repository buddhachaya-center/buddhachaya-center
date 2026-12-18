// The slug is the last part of the web address. Writers never have to think
// about it: it comes from Gemini, from the title, or is made from the date.

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const MAX_SLUG_LENGTH = 80

const TITLE_SLUG_LENGTH = 60
const AUTO_SLUG_PATTERN = /^(?:teaching|blog)-\d{8}-[a-z0-9]{4}$/

/** A placeholder such as "teaching-20261218-k3f9", used until there is an English or German title. */
export function makeAutoSlug(postType: string): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const random = crypto.randomUUID().slice(0, 4)
  return `${postType === 'blog' ? 'blog' : 'teaching'}-${date}-${random}`
}

export function isAutoSlug(slug: string): boolean {
  return AUTO_SLUG_PATTERN.test(slug)
}

/** "Mettā: the Buddha's Path" becomes "metta-the-buddhas-path". Returns '' when no Latin letters or digits are left. */
export function slugFromTitle(title: string, language: 'en' | 'de'): string {
  let text = title.normalize('NFC').toLowerCase().replace(/ß/g, 'ss')
  if (language === 'de') {
    text = text.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
  }
  const slug = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/['’‘]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (slug.length <= TITLE_SLUG_LENGTH) return slug
  const cut = slug.slice(0, TITLE_SLUG_LENGTH + 1)
  const lastHyphen = cut.lastIndexOf('-')
  return lastHyphen > 0 ? cut.slice(0, lastHyphen) : cut.slice(0, TITLE_SLUG_LENGTH)
}

/** The same slug with a number, for when another post already uses it. */
export function numberedSlug(slug: string, number: number): string {
  const ending = `-${number}`
  return slug.slice(0, MAX_SLUG_LENGTH - ending.length).replace(/-+$/, '') + ending
}
