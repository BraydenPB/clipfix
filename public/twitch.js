export function clipSlug(value) {
  let url;
  try { url = new URL(value.trim()); } catch { /* Show one short message for invalid links. */ }
  const path = url?.pathname.replace(/\/$/, '');
  let slug;
  if (url?.protocol === 'https:' && !url.port && !url.username && !url.password) {
    if (url.hostname === 'clips.twitch.tv') {
      slug = path === '/embed' ? url.searchParams.get('clip') : path.slice(1);
    } else if (['www.twitch.tv', 'm.twitch.tv', 'twitch.tv'].includes(url.hostname)) {
      slug = /^\/(?:[^/]+\/)?clip\/([^/]+)$/.exec(path)?.[1];
    }
  }
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(slug || '')) throw new Error('Paste a Twitch clip link from Share → Copy Link.');
  return slug;
}

export async function resolveClip(url, { signal } = {}) {
  const response = await fetch(`/api/twitch?slug=${encodeURIComponent(clipSlug(url))}`, { signal });
  let data;
  try { data = await response.json(); } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('The Twitch importer is unavailable. Try again shortly.');
  }
  if (!response.ok) throw new Error(data.error || 'Could not load this Twitch clip.');
  return data;
}
