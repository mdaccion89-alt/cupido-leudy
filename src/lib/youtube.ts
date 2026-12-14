const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

function idFromPath(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  const id = segments[1] ?? "";
  return YOUTUBE_ID.test(id) ? id : null;
}

export function getYouTubeId(url: string | null | undefined): string | null {
  const value = (url ?? "").trim();
  if (!value) return null;
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^(www|m)\./, "");
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    return YOUTUBE_ID.test(id) ? id : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (
      parsed.pathname.startsWith("/shorts/") ||
      parsed.pathname.startsWith("/embed/") ||
      parsed.pathname.startsWith("/live/")
    ) {
      return idFromPath(parsed.pathname);
    }
    if (parsed.pathname === "/watch") {
      const id = parsed.searchParams.get("v") ?? "";
      return YOUTUBE_ID.test(id) ? id : null;
    }
  }
  return null;
}

export function getYouTubeEmbedUrl(url: string | null | undefined): string | null {
  const id = getYouTubeId(url);
  return id
    ? `https://www.youtube.com/embed/${id}?playsinline=1&rel=0&loop=1&playlist=${id}&modestbranding=1`
    : null;
}

export function getYouTubeShortUrl(url: string | null | undefined): string | null {
  const id = getYouTubeId(url);
  return id ? `https://www.youtube.com/shorts/${id}` : null;
}

export function getYouTubeThumbnailUrl(url: string | null | undefined): string | null {
  const id = getYouTubeId(url);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
}
