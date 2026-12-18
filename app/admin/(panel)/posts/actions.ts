'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import type { PostFormState } from './form-state'
import type { PostActionState } from './form-state'
import { revalidatePublicPosts } from './revalidate'
import { MAX_SLUG_LENGTH, SLUG_PATTERN, isAutoSlug, makeAutoSlug, numberedSlug, slugFromTitle } from '@/lib/slug'

const MAX_SLUG_TRIES = 20

/** A slug that a person or Gemini chose stays. An empty or placeholder slug is made from the title. */
function chooseSlug(slug: string, postType: string, titleEn: string, titleDe: string): string {
  if (slug && !isAutoSlug(slug)) return slug
  return slugFromTitle(titleEn, 'en') || slugFromTitle(titleDe, 'de') || slug || makeAutoSlug(postType)
}

/** Runs the save again with -2, -3 and so on while another post already uses the slug. */
async function saveWithFreeSlug<T extends { error: { code?: string } | null }>(
  slug: string,
  save: (slug: string) => PromiseLike<T>
): Promise<T> {
  let result = await save(slug)
  for (let number = 2; result.error?.code === '23505' && number <= MAX_SLUG_TRIES; number++) {
    result = await save(numberedSlug(slug, number))
  }
  return result
}

export async function savePost(prev: PostFormState, formData: FormData): Promise<PostFormState> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'You are not signed in.', values: null }
  }

  const id = (formData.get('id') as string || '').trim()
  const post_type = (formData.get('post_type') as string || '').trim()
  const slug = (formData.get('slug') as string || '').trim()
  const author = (formData.get('author') as string || '').trim()
  const published_on = (formData.get('published_on') as string || '').trim()
  const status = (formData.get('status') as string || '').trim()
  const title_my = (formData.get('title_my') as string || '').trim()
  const title_en = (formData.get('title_en') as string || '').trim()
  const title_de = (formData.get('title_de') as string || '').trim()
  const excerpt_my = (formData.get('excerpt_my') as string || '').trim()
  const excerpt_en = (formData.get('excerpt_en') as string || '').trim()
  const excerpt_de = (formData.get('excerpt_de') as string || '').trim()
  const content_my = (formData.get('content_my') as string || '').trim()
  const content_en = (formData.get('content_en') as string || '').trim()
  const content_de = (formData.get('content_de') as string || '').trim()
  const cover = formData.get('cover')
  const removeCover = formData.get('remove_cover') === '1'

  const values: Record<string, string> = {
    id,
    post_type,
    slug,
    author,
    published_on,
    status,
    title_my,
    title_en,
    title_de,
    excerpt_my,
    excerpt_en,
    excerpt_de,
    content_my,
    content_en,
    content_de,
  }

  let postType: string
  let finalStatus: string
  let finalSlug: string

  if (id) {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (!uuidRegex.test(id)) {
      return { error: 'Invalid post ID.', values }
    }

    const { data: existing, error: loadError } = await supabase
      .from('posts')
      .select('id, post_type, status, slug')
      .eq('id', id)
      .maybeSingle()

    if (loadError || !existing) {
      return { error: 'Post not found.', values }
    }

    postType = existing.post_type
    if (existing.status === 'published') {
      finalStatus = 'published'
      finalSlug = existing.slug
    } else {
      finalStatus = (status === 'draft' || status === 'review') ? status : 'draft'
      finalSlug = chooseSlug(slug, postType, title_en, title_de)
    }
  } else {
    if (post_type !== 'teaching' && post_type !== 'blog') {
      return { error: 'Post type must be teaching or blog.', values }
    }
    postType = post_type
    finalStatus = (status === 'draft' || status === 'review') ? status : 'draft'
    finalSlug = chooseSlug(slug, postType, title_en, title_de)
  }
  if (!SLUG_PATTERN.test(finalSlug) || finalSlug.length > MAX_SLUG_LENGTH) {
    return { error: 'Web address: use lowercase English letters, digits and single hyphens only (for example mindfulness-in-daily-life), or leave it empty.', values }
  }

  if (postType === 'blog') {
    const hasTitle = title_my || title_en || title_de
    const hasContent = content_my || content_en || content_de
    if (!hasTitle || !hasContent) {
      return { error: 'A Blog post needs at least one title and one body text (Burmese, English or German).', values }
    }
  } else {
    if (!title_my || !content_my) {
      return { error: 'A Teaching needs a Burmese title and Burmese body text.', values }
    }
  }

  let published_at: string | null = null
  if (published_on) {
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/
    if (!dateRegex.test(published_on)) {
      return { error: 'Published date must be in YYYY-MM-DD format.', values }
    }
    const date = new Date(published_on)
    if (isNaN(date.getTime())) {
      return { error: 'Invalid published date.', values }
    }
    published_at = `${published_on}T00:00:00Z`
  }

  let coverBytes: Uint8Array | null = null
  if (cover instanceof File && cover.size > 0) {
    if (cover.type !== 'image/jpeg' || cover.size > 700 * 1024) {
      return { error: 'The picture must be a JPEG of at most 700 KB.', values }
    }
    const bytes = new Uint8Array(await cover.arrayBuffer())
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
      return { error: 'The picture must be a JPEG of at most 700 KB.', values }
    }
    coverBytes = bytes
  }

  const finalAuthor = author || 'Sayadaw Ashin Kusalasami'

  const row: Record<string, unknown> = {
    status: finalStatus,
    author: finalAuthor,
    published_at,
    title_my: title_my || null,
    title_en: title_en || null,
    title_de: title_de || null,
    excerpt_my: excerpt_my || null,
    excerpt_en: excerpt_en || null,
    excerpt_de: excerpt_de || null,
    content_my: content_my || null,
    content_en: content_en || null,
    content_de: content_de || null,
  }

  if (coverBytes) {
    const path = `posts/${crypto.randomUUID()}.jpg`
    const { error: uploadError } = await supabase
      .storage
      .from('dhamma-media')
      .upload(path, coverBytes, { contentType: 'image/jpeg', upsert: false })

    if (uploadError) {
      return { error: 'The picture could not be uploaded. Please try again.', values }
    }

    row.cover_image_url = supabase
      .storage
      .from('dhamma-media')
      .getPublicUrl(path)
      .data.publicUrl
  } else if (removeCover) {
    row.cover_image_url = null
  }

  if (id) {
    const { data: updated, error: updateError } = await saveWithFreeSlug(finalSlug, (freeSlug) =>
      supabase
        .from('posts')
        .update({ ...row, slug: freeSlug })
        .eq('id', id)
        .select('id')
    )

    if (updateError) {
      if (updateError.code === '23505') {
        return { error: 'This web address is already used by another post.', values }
      }
      if (updateError.code === '42501' || updateError.message?.toLowerCase().includes('row-level security')) {
        return { error: 'You do not have permission to save this post.', values }
      }
      return { error: 'Could not save the post. Please try again.', values }
    }

    if (!updated || updated.length === 0) {
      return { error: 'Not saved: the post was not found or you do not have permission.', values }
    }

    if (finalStatus === 'published') {
      revalidatePublicPosts()
    }
  } else {
    row.post_type = postType
    const { error: insertError } = await saveWithFreeSlug(finalSlug, (freeSlug) =>
      supabase.from('posts').insert({ ...row, slug: freeSlug })
    )

    if (insertError) {
      if (insertError.code === '23505') {
        return { error: 'This web address is already used by another post.', values }
      }
      if (insertError.code === '42501' || insertError.message?.toLowerCase().includes('row-level security')) {
        return { error: 'You do not have permission to save this post.', values }
      }
      return { error: 'Could not save the post. Please try again.', values }
    }
  }

  redirect('/admin/posts?saved=1')
}

async function requireAdmin(): Promise<{ supabase: Awaited<ReturnType<typeof createClient>>, error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { supabase, error: 'You are not signed in.' }
  }

  const { data: staffUser } = await supabase
    .from('staff_users')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  if (!staffUser || staffUser.role !== 'admin') {
    return { supabase, error: 'Only an admin can do this.' }
  }

  return { supabase, error: null }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function getId(formData: FormData): { id: string | null, error: string | null } {
  const id = (formData.get('id') as string || '').trim()
  if (!id || !UUID_RE.test(id)) {
    return { id: null, error: 'Invalid post ID.' }
  }
  return { id, error: null }
}

export async function publishPost(prev: PostActionState, formData: FormData): Promise<PostActionState> {
  const { supabase, error: authError } = await requireAdmin()
  if (authError) {
    return { error: authError }
  }

  const { id, error: idError } = getId(formData)
  if (idError) {
    return { error: idError }
  }

  const { data: post, error: loadError } = await supabase
    .from('posts')
    .select('id, status, published_at')
    .eq('id', id)
    .maybeSingle()

  if (loadError || !post) {
    return { error: 'Post not found.' }
  }

  if (post.status === 'published') {
    return { error: 'This post is already published.' }
  }

  const { data: updated, error: updateError } = await supabase
    .from('posts')
    .update({
      status: 'published',
      published_at: post.published_at ?? new Date().toISOString(),
    })
    .eq('id', id)
    .select('id')

  if (updateError) {
    return { error: 'Could not publish the post. Please try again.' }
  }

  if (!updated || updated.length === 0) {
    return { error: 'Not published: the post was not found or you do not have permission.' }
  }

  revalidatePublicPosts()
  redirect('/admin/posts?done=published')
}

export async function unpublishPost(prev: PostActionState, formData: FormData): Promise<PostActionState> {
  const { supabase, error: authError } = await requireAdmin()
  if (authError) {
    return { error: authError }
  }

  const { id, error: idError } = getId(formData)
  if (idError) {
    return { error: idError }
  }

  const { data: post, error: loadError } = await supabase
    .from('posts')
    .select('id, status')
    .eq('id', id)
    .maybeSingle()

  if (loadError || !post) {
    return { error: 'Post not found.' }
  }

  if (post.status !== 'published') {
    return { error: 'This post is not published.' }
  }

  const { data: updated, error: updateError } = await supabase
    .from('posts')
    .update({ status: 'draft' })
    .eq('id', id)
    .select('id')

  if (updateError) {
    return { error: 'Could not unpublish the post. Please try again.' }
  }

  if (!updated || updated.length === 0) {
    return { error: 'Not unpublished: the post was not found or you do not have permission.' }
  }

  revalidatePublicPosts()
  redirect('/admin/posts?done=unpublished')
}

export async function deletePost(prev: PostActionState, formData: FormData): Promise<PostActionState> {
  const { supabase, error: authError } = await requireAdmin()
  if (authError) {
    return { error: authError }
  }

  const { id, error: idError } = getId(formData)
  if (idError) {
    return { error: idError }
  }

  const { data: deleted, error: deleteError } = await supabase
    .from('posts')
    .delete()
    .eq('id', id)
    .select('id')

  if (deleteError) {
    return { error: 'Could not delete the post. Please try again.' }
  }

  if (!deleted || deleted.length === 0) {
    return { error: 'Not deleted: the post was not found or you do not have permission.' }
  }

  revalidatePublicPosts()
  redirect('/admin/posts?done=deleted')
}
