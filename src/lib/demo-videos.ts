import type { FeedPost } from "@/lib/posts";

const CDN = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample";

const SAMPLES: Array<{ file: string; title: string; caption: string; name: string }> = [
  { file: "BigBuckBunny.mp4", title: "Big Buck Bunny", caption: "Un clásico divertido para arrancar el feed 💫", name: "Cupido Clips" },
  { file: "ElephantsDream.mp4", title: "Elephants Dream", caption: "Video corto y fluido para descubrir contenido 🎬", name: "Video Destacado" },
  { file: "ForBiggerBlazes.mp4", title: "For Bigger Blazes", caption: "Energía pura en pocos segundos 🔥", name: "Trending Cupido" },
  { file: "ForBiggerEscapes.mp4", title: "For Bigger Escapes", caption: "Un escape rápido para tu día ✨", name: "Momentos" },
  { file: "ForBiggerFun.mp4", title: "For Bigger Fun", caption: "Diversión rápida y sin cortes 😄", name: "Diversión" },
  { file: "ForBiggerJoyrides.mp4", title: "For Bigger Joyrides", caption: "Súbete al ritmo del feed 🚀", name: "Joyrides" },
  { file: "ForBiggerMeltdowns.mp4", title: "For Bigger Meltdowns", caption: "Un momento intenso y divertido 💥", name: "Viral" },
  { file: "Sintel.mp4", title: "Sintel", caption: "Historia corta con gran vibra 🌟", name: "Cine Clip" },
  { file: "SubaruOutbackOnStreetAndDirt.mp4", title: "Street & Dirt", caption: "Movimiento suave y buena calidad 🛞", name: "En Ruta" },
  { file: "TearsOfSteel.mp4", title: "Tears of Steel", caption: "Acción y estilo en formato corto ⚡", name: "Action Clip" },
  { file: "VolkswagenGTIReview.mp4", title: "GTI Review", caption: "Clip rápido para el muro de videos 🎥", name: "Review" },
  { file: "WeAreGoingOnBullrun.mp4", title: "Bullrun", caption: "Aventura en segundos 🏁", name: "Aventura" },
  { file: "WhatCarCanYouGetForAGrand.mp4", title: "Car Challenge", caption: "Un reto divertido para ver y compartir 🚗", name: "Reto" },
  { file: "ForBiggerBlazes.mp4", title: "Blazes Remix", caption: "Más acción para tu feed 🔥", name: "Cupido Fire" },
  { file: "ForBiggerEscapes.mp4", title: "Escape Remix", caption: "Otro clip rápido para seguir viendo 🌊", name: "Escape" },
  { file: "ForBiggerFun.mp4", title: "Fun Remix", caption: "Sonríe y sigue deslizando 😊", name: "Fun" },
  { file: "BigBuckBunny.mp4", title: "Bunny Remix", caption: "Cierra el feed con un clásico 🐰", name: "Cupido Mix" },
];

export const DEMO_VIDEO_POSTS: FeedPost[] = SAMPLES.map((s, i) => {
  const n = i + 1;
  const seed = s.file.replace(/[^a-z0-9]/gi, "-").toLowerCase();
  return {
    id: `demo-video-${n}`,
    user_id: `demo-user-${((i % 6) + 1)}`,
    media_url: `${CDN}/${encodeURIComponent(s.file)}#t=${(i % 7) * 2}`,
    filter_name: "normal",
    emoji_overlay: "[]",
    kind: "video",
    caption: s.caption,
    title: s.title,
    is_pinned: false,
    shared_post_id: null,
    hide_likes: false,
    hide_comments: false,
    shared_post: null,
    likes_count: 12 + i * 7,
    dislikes_count: 0,
    comments_count: 2 + (i % 5),
    saves_count: 1 + (i % 4),
    views_count: 120 + i * 53,
    boosted_views: 0,
    shares_count: 1 + (i % 6),
    created_at: new Date(Date.now() - n * 3600_000).toISOString(),
    display_name: s.name,
    avatar_url: "",
    is_verified_blue: i % 4 === 0,
    is_gran_liga: i % 5 === 0,
    is_promoted: false,
    email: null,
    is_super_admin: false,
    start_time: null,
    end_time: null,
  } satisfies FeedPost;
});

export function isDemoPostId(postId?: string | null): boolean {
  return typeof postId === "string" && postId.startsWith("demo-video-");
}

export function mergeDemoVideos(real: FeedPost[], limit = 80): FeedPost[] {
  const videos = (real ?? []).filter((p) => p.kind === "video" && !!p.media_url);
  const seen = new Set<string>();
  const out: FeedPost[] = [];
  for (const p of [...videos, ...DEMO_VIDEO_POSTS]) {
    const key = p.media_url || p.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
    if (out.length >= Math.max(limit, 17)) break;
  }
  // Ensure at least 17 items by adding any remaining demos with unique ids.
  for (const demo of DEMO_VIDEO_POSTS) {
    if (out.length >= 17) break;
    if (out.some((p) => p.id === demo.id)) continue;
    out.push(demo);
  }
  return out.slice(0, Math.max(limit, 17));
}
