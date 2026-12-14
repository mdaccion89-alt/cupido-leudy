import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe2, Hash, Loader2, Play, Plus, Upload, Users, Youtube } from "lucide-react";
import { toast } from "sonner";
import { MediaCard } from "@/components/cupido/media-card";
import { MediaComposer } from "@/components/cupido/media-composer";
import { MentionInput } from "@/components/cupido/mention-input";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import {
  createPost,
  fetchFeed,
  sharePost,
  deletePost,
  togglePostPinned,
  updatePost,
  togglePostDislike,
  togglePostLike,
  togglePostSave,
} from "@/lib/posts";
import { compressImageFile, isVideoFile, readVideoDuration, safeExtension, videoContentType, videoFileExtension } from "@/lib/storage";
import { mediaFilterCss, type MediaFilterId } from "@/lib/media-filters";
import { getYouTubeId, getYouTubeShortUrl } from "@/lib/youtube";

const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "gif", "webp", "heic", "avif"];

function errorMessage(value: unknown, fallback: string): string {
  if (value instanceof Error) return value.message || fallback;
  if (value && typeof value === "object" && "message" in value) {
    const message = String((value as { message?: unknown }).message ?? "");
    if (message) return message;
  }
  return fallback;
}

type WallFeedProps = {
  videoOnly?: boolean;
  galleryOnly?: boolean;
  onlyUserId?: string | null;
  savedOnly?: boolean;
  likedOnly?: boolean;
  hideUpload?: boolean;
  composerOnly?: boolean;
  emptyText?: string;
  initialFollowingOnly?: boolean;
  showScopeTabs?: boolean;
  searchTerm?: string | undefined;
  highlightPostId?: string | undefined;
  onOpenVideo?: ((postId: string) => void) | undefined;
};

export function WallFeed({
  videoOnly = false,
  galleryOnly = false,
  onlyUserId = null,
  savedOnly = false,
  likedOnly = false,
  hideUpload = false,
  composerOnly = false,
  emptyText,
  initialFollowingOnly = false,
  showScopeTabs = true,
  searchTerm,
  highlightPostId,
  onOpenVideo,
}: WallFeedProps) {
  const { session } = useAuth();
  const viewerId = session?.user.id ?? null;
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [caption, setCaption] = useState("");
  const [title, setTitle] = useState("");
  const [hideLikes, setHideLikes] = useState(false);
  const [hideComments, setHideComments] = useState(false);
  const [mediaFilter, setMediaFilter] = useState<MediaFilterId>("normal");
  const [draft, setDraft] = useState<{ file: File; filter: MediaFilterId } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(30);
  const [trimDuration, setTrimDuration] = useState(0);
  const trimVideoRef = useRef<HTMLVideoElement | null>(null);
  const [followingOnly, setFollowingOnly] = useState(initialFollowingOnly);
  const [feedLimit, setFeedLimit] = useState(24);
  const [uploading, setUploading] = useState(false);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [selectedHashtag, setSelectedHashtag] = useState("");
  const [youtubeLinks, setYoutubeLinks] = useState("");
  const [importingYoutube, setImportingYoutube] = useState(false);

  const feed = useQuery({
    enabled: !composerOnly,
    queryKey: ["cupido-media", viewerId, videoOnly, galleryOnly, onlyUserId, savedOnly, likedOnly, followingOnly, feedLimit, searchTerm, selectedHashtag, highlightPostId],
    queryFn: async () => {
      setLoadingPosts(true);
      try {
        return await fetchFeed({ viewerId, limit: feedLimit, videoOnly, photoOnly: galleryOnly, onlyUserId, savedOnly, likedOnly, followingOnly, searchTerm: selectedHashtag || searchTerm, onlyPostId: highlightPostId });
      } finally {
        setLoadingPosts(false);
      }
    },
  });

  const trending = useQuery({
    enabled: !composerOnly,
    queryKey: ["cupido-trending-hashtags"],
    queryFn: async () => {
      const { data, error } = await supabase.from("cupido_posts").select("caption").order("created_at", { ascending: false }).limit(1000);
      if (error) throw error;
      const counts = new Map<string, number>();
      for (const post of data ?? []) {
        for (const match of String(post.caption ?? "").matchAll(/#[\p{L}\p{N}_]+/gu)) {
          const key = match[0].toLowerCase();
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
      return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8);
    },
  });

  useEffect(() => {
    if (!draft) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(draft.file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [draft]);

  useEffect(() => {
    const channelName = `cupido-wall-live-${viewerId ?? "guest"}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const channel = supabase
      .channel((channelName) + "-" + crypto.randomUUID())
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_posts" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-historia"] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-trending-hashtags"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_post_likes" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-historia"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_post_dislikes" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-historia"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_post_saves" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_saved_posts" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_post_comments" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-post-comments"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_comment_likes" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-post-comments"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "creator_profiles" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-post-comments"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "follows", filter: `follower_id=eq.${viewerId ?? "00000000-0000-0000-0000-000000000000"}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient, viewerId]);

  const requireSession = () => {
    if (viewerId) return true;
    toast.error("Inicia sesión para interactuar en Cupido Leudy ❤️");
    return false;
  };

  const invalidateFeed = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["cupido-media"] }),
      queryClient.invalidateQueries({ queryKey: ["cupido-historia"] }),
      queryClient.invalidateQueries({ queryKey: ["cupido-tiktok-feed"] }),
    ]);
  };

  const handleLike = async (postId: string, liked: boolean) => {
    if (!requireSession()) return;
    try {
      const next = await togglePostLike(postId, liked);
      toast.success(next ? "❤️ Te gusta" : "Te gusta eliminado");
      await invalidateFeed();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo actualizar el me gusta.");
    }
  };

  const handleDislike = async (postId: string, disliked: boolean) => {
    if (!requireSession()) return;
    try {
      const next = await togglePostDislike(postId, disliked);
      toast.success(next ? "Voto negativo registrado" : "Voto negativo eliminado");
      await invalidateFeed();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo registrar tu voto.");
    }
  };

  const handleSave = async (postId: string, saved: boolean) => {
    if (!requireSession()) return;
    try {
      const next = await togglePostSave(postId, saved);
      toast.success(next ? "Guardado en favoritos 🔖" : "Quitado de favoritos");
      await invalidateFeed();
      void queryClient.invalidateQueries({ queryKey: ["cupido-saved-posts"] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo actualizar favoritos.");
    }
  };

  const handleShare = async (postId: string) => {
    const post = feed.data?.posts?.find((item) => item.id === postId);
    if (!post) return;
    try {
      const result = await sharePost(post);
      toast.success(result === "shared" ? "Publicación compartida ↗️" : "Enlace copiado al portapapeles ↗️");
      await invalidateFeed();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast.error("No se pudo compartir la publicación.");
    }
  };

  const handleEdit = async (postId: string, nextTitle: string, nextCaption: string, filter: MediaFilterId, emojiOverlay: string) => {
    try {
      await updatePost(postId, nextTitle, nextCaption, filter, emojiOverlay);
      await invalidateFeed();
      toast.success("Publicación actualizada.");
    } catch (error) { toast.error(errorMessage(error, "No se pudo editar la publicación.")); }
  };

  const handleDelete = async (postId: string) => {
    try {
      await deletePost(postId);
      await invalidateFeed();
      toast.success("Publicación eliminada.");
    } catch (error) { toast.error(errorMessage(error, "No se pudo eliminar la publicación.")); }
  };

  const handlePin = async (postId: string, pinned: boolean) => {
    try {
      await togglePostPinned(postId, pinned);
      await invalidateFeed();
      toast.success(pinned ? "Publicación desfijada." : "Publicación fijada en tu perfil.");
    } catch (error) { toast.error(errorMessage(error, "No se pudo actualizar el fijado.")); }
  };

  const handleRepost = async (postId: string) => {
    if (!requireSession()) return;
    const post = feed.data?.posts.find((item) => item.id === postId);
    if (!post || !viewerId) return;
    try {
      await createPost({ userId: viewerId, caption: `Republicó una publicación de ${post.display_name}`, title: post.title, kind: "text", sharedPostId: post.id });
      await invalidateFeed();
      toast.success("Publicación compartida en tu muro.");
    } catch (error) { toast.error(errorMessage(error, "No se pudo republicar.")); }
  };

  const handlePick = async (file: File | null) => {
    if (!file) return;
    setDraft({ file, filter: mediaFilter });
    if (fileRef.current) fileRef.current.value = "";
  };

  const handleTextPost = async () => {
    if (!viewerId) {
      requireSession();
      return;
    }
    if (!caption.trim()) return;
    setUploading(true);
    try {
      await createPost({ userId: viewerId, caption, title, kind: "text", filterName: mediaFilter, emojiOverlay: "[]", hideLikes, hideComments });
      setCaption("");
      setTitle("");
      setHideLikes(false);
      setHideComments(false);
      toast.success("Publicación compartida en el muro ❤️");
      await invalidateFeed();
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile-posts"] });
    } catch (error) {
      console.error("[muro] No se pudo publicar el texto.", error);
      toast.error(errorMessage(error, "No se pudo publicar. Inténtalo de nuevo."));
    } finally {
      setUploading(false);
    }
  };

  const handleImportYouTube = async () => {
    if (!viewerId) {
      requireSession();
      return;
    }
    const ids = [...new Set(youtubeLinks.split(/[\s,]+/).map((token) => getYouTubeId(token)).filter((id): id is string => Boolean(id)))];
    if (!ids.length) {
      toast.error("Pega al menos un enlace válido de YouTube Shorts.");
      return;
    }
    setImportingYoutube(true);
    try {
      let created = 0;
      for (const id of ids) {
        const url = getYouTubeShortUrl(id);
        if (!url) continue;
        await createPost({ userId: viewerId, caption, title, url, kind: "video", filterName: "normal", hideLikes, hideComments });
        created += 1;
      }
      setYoutubeLinks("");
      setCaption("");
      setTitle("");
      toast.success(created === 1 ? "Short de YouTube importado al muro ❤️" : `${created} shorts de YouTube importados al muro ❤️`);
      await invalidateFeed();
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile-posts"] });
    } catch (error) {
      console.error("[muro] No se pudieron importar los shorts de YouTube.", error);
      toast.error(errorMessage(error, "No se pudieron importar los shorts de YouTube."));
    } finally {
      setImportingYoutube(false);
    }
  };

  const handleUpload = async (file: File | null, filter = mediaFilter) => {
    if (!file || !viewerId) return;
    if (!requireSession()) return;
    const isVideo = isVideoFile(file);
    const extension = isVideo
      ? videoFileExtension(file)
      : safeExtension(file.name, file.type.startsWith("image/") ? (file.type.split("/")[1] ?? "jpg").replace(/^jpeg$/, "jpg") : "").toLowerCase();
    const isImage = file.type.startsWith("image/");
    if (galleryOnly && !isImage) {
      toast.error("En la galería del perfil solo se publican fotos.");
      return;
    }
    if (videoOnly && !isVideo) {
      toast.error("Solo se publican videos cortos en este formato.");
      return;
    }
    if (!isVideo && !isImage) {
      toast.error("Elige una foto o un video corto.");
      return;
    }
    if (!isVideo && !IMAGE_EXTENSIONS.includes(extension)) {
      toast.error("Formato de imagen no admitido.");
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      toast.error(isVideo ? "El video debe pesar menos de 50 MB." : "La foto debe pesar menos de 50 MB.");
      return;
    }

    setUploading(true);
    let uploadedPath: string | null = null;
    let uploadedBucket: "cupido-media" | "media" = "cupido-media";
    try {
      let uploadFile = file;
      if (isVideo) {
        const duration = await readVideoDuration(uploadFile);
        if (duration !== null && duration > 30) throw new Error("Los videos deben durar máximo 30 segundos.");
      } else {
        uploadFile = await compressImageFile(uploadFile, 200 * 1024);
      }
      const finalExtension = isVideo ? extension : safeExtension(uploadFile.name, extension);
      const path = `${viewerId}/${Date.now()}.${finalExtension}`;
      const contentType = isVideo
        ? videoContentType(uploadFile, finalExtension)
        : uploadFile.type || "image/jpeg";
      let uploadResult = await supabase.storage.from("cupido-media").upload(path, uploadFile, {
        contentType,
        upsert: true,
      });
      if (uploadResult.error) {
        uploadedBucket = "media";
        uploadResult = await supabase.storage.from("media").upload(path, uploadFile, { contentType, upsert: true });
      }
      if (uploadResult.error) throw uploadResult.error;
      uploadedPath = path;
      const { data: publicData } = supabase.storage.from(uploadedBucket).getPublicUrl(path);
      const url = publicData?.publicUrl ?? "";
      if (!url) throw new Error("No se pudo obtener la URL pública del archivo.");
      await createPost({ userId: viewerId, caption, title, url, isVideo, filterName: filter, emojiOverlay: "[]", hideLikes, hideComments, startTime: isVideo ? trimStart : null, endTime: isVideo ? trimEnd : null });
      setCaption("");
      setTitle("");
      setDraft(null);
      setHideLikes(false);
      setHideComments(false);
      toast.success(isVideo ? "Video publicado en tu muro ❤️" : "Foto publicada en tu muro ❤️");
      await invalidateFeed();
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile-posts"] });
    } catch (error) {
      if (uploadedPath) {
        void supabase.storage.from(uploadedBucket).remove([uploadedPath]);
      }
      toast.error(errorMessage(error, "No se pudo publicar. Inténtalo de nuevo."));
    } finally {
      if (fileRef.current) fileRef.current.value = "";
      setUploading(false);
    }
  };

  const postsRaw = feed.data?.posts;
  const posts = Array.isArray(postsRaw) ? postsRaw : [];
  const likedIds = feed.data?.liked instanceof Set ? feed.data.liked : new Set<string>();
  const dislikedIds = feed.data?.disliked instanceof Set ? feed.data.disliked : new Set<string>();
  const savedIds = feed.data?.saved instanceof Set ? feed.data.saved : new Set<string>();
  const showTabs = showScopeTabs && !videoOnly && !onlyUserId && !savedOnly;
  const [visibility, setVisibility] = useState<"public" | "followers">("public");
  const [uploadProgress, setUploadProgress] = useState(0);
  const progressTimer = useRef<number | null>(null);

  useEffect(() => {
    if (uploading) {
      setUploadProgress(8);
      if (progressTimer.current) window.clearInterval(progressTimer.current);
      progressTimer.current = window.setInterval(() => {
        setUploadProgress((p) => (p < 90 ? p + Math.max(1, Math.round((90 - p) * 0.12)) : p));
      }, 350);
    } else {
      if (progressTimer.current) { window.clearInterval(progressTimer.current); progressTimer.current = null; }
      setUploadProgress((p) => (p > 0 ? 100 : 0));
      const t = window.setTimeout(() => setUploadProgress(0), 500);
      return () => window.clearTimeout(t);
    }
    return () => { if (progressTimer.current) { window.clearInterval(progressTimer.current); progressTimer.current = null; } };
  }, [uploading]);

  const pickGallery = () => {
    if (fileRef.current) {
      fileRef.current.accept = videoOnly ? "video/*,.mp4,.mov,.webm,.mkv,.3gp,.m4v" : "image/*,video/*,.mp4,.mov,.webm,.mkv,.3gp,.m4v";
      fileRef.current.click();
    }
  };

  return (
    <div className="space-y-5 break-words pb-[calc(7rem+env(safe-area-inset-bottom))] md:pb-0">
      {!hideUpload && galleryOnly && (
        <div className="flex flex-col items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-zinc-300">Agrega una foto a tu galería</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-zinc-300">
            <label className="flex items-center gap-2"><input type="checkbox" checked={hideLikes} onChange={(event) => setHideLikes(event.target.checked)} />Ocultar recuento de Me gusta</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={hideComments} onChange={(event) => setHideComments(event.target.checked)} />Ocultar / desactivar comentarios</label>
          </div>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(event) => void handlePick(event.target.files?.[0] ?? null)} />
          <Button type="button" onClick={() => fileRef.current?.click()} disabled={uploading || !viewerId} className="gap-2 rounded-xl"><Plus className="size-4" /> Agregar foto</Button>
        </div>
      )}
      {!hideUpload && !galleryOnly && (
        <div className="flex flex-col gap-4 rounded-3xl border border-white/10 bg-[radial-gradient(circle_at_top,_rgba(244,63,94,0.18),_transparent_38%),linear-gradient(180deg,rgba(255,255,255,0.06),rgba(255,255,255,0.02))] p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-2 text-base font-semibold text-white">
                <Play className="h-4 w-4 text-pink-300" /> {videoOnly ? "Crear video" : "Crear publicación"}
              </p>
              <p className="mt-1 text-xs text-white/60">Estudio estilo TikTok/YouTube. MP4/WEBM/MOV hasta 50 MB (videos máx. 30s) o foto.</p>
            </div>
            <span className="rounded-full border border-amber-300/25 bg-amber-400/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-100">Creator Studio</span>
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
            <div className="space-y-3">
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) void handlePick(f); }}
                className="group relative flex min-h-52 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-pink-300/45 bg-black/25 px-4 py-6 text-center transition hover:border-pink-300/80 hover:bg-pink-500/[0.06]"
              >
                <input
                  ref={fileRef}
                  type="file"
                  accept={videoOnly ? "video/*,.mp4,.mov,.webm,.mkv,.3gp,.m4v" : "image/*,video/*,.mp4,.mov,.webm,.mkv,.3gp,.m4v"}
                  className="hidden"
                  onChange={(event) => void handlePick(event.target.files?.[0] ?? null)}
                />
                <div className="mb-3 grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-rose-500/30 to-fuchsia-500/20 text-pink-100 ring-1 ring-white/10 shadow-[0_0_0_6px_rgba(244,63,94,0.06)]">
                  <Upload className="size-6" />
                </div>
                <p className="text-sm font-semibold text-white">Arrastra tu video/foto aquí</p>
                <p className="mt-1 text-xs text-white/55">o toca para seleccionar desde tu dispositivo</p>
                <p className="mt-3 rounded-full bg-white/5 px-3 py-1 text-[11px] text-white/60">MP4 · WEBM · MOV · JPG · PNG</p>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={pickGallery} className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3 text-left transition hover:border-pink-300/35 hover:bg-white/[0.07] active:scale-[0.99]">
                  <span className="grid size-11 place-items-center rounded-xl bg-sky-500/15 text-sky-200 ring-1 ring-sky-300/20"><Upload className="size-5" /></span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-white">Subir de Galería</span>
                    <span className="block text-[11px] text-white/55">Video o foto</span>
                  </span>
                </button>
                <button type="button" onClick={() => document.getElementById('cupido-camera-block')?.scrollIntoView({behavior:'smooth', block:'center'})} className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3 text-left transition hover:border-pink-300/35 hover:bg-white/[0.07] active:scale-[0.99]">
                  <span className="grid size-11 place-items-center rounded-xl bg-rose-500/15 text-rose-200 ring-1 ring-rose-300/20"><Play className="size-5" /></span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-white">Grabar Video</span>
                    <span className="block text-[11px] text-white/55">Abre la cámara</span>
                  </span>
                </button>
              </div>

              <div id="cupido-camera-block" className="rounded-2xl border border-white/10 bg-black/20 p-3">
                <p className="mb-2 text-xs font-medium text-white/70">Cámara / filtro</p>
                <MediaComposer cameraOnly disabled={uploading} onFilterChange={setMediaFilter} onFile={(file, filter) => setDraft({ file, filter })} />
              </div>

              <div id="cupido-youtube-import" className="rounded-2xl border border-red-400/30 bg-red-500/[0.06] p-3">
                <div className="flex items-center gap-2">
                  <span className="grid size-9 place-items-center rounded-xl bg-red-500/15 text-red-200 ring-1 ring-red-300/25"><Youtube className="size-5" /></span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">Importar YouTube Shorts</p>
                    <p className="text-[11px] text-white/55">Pega los enlaces y se publican en el feed vertical.</p>
                  </div>
                </div>
                <textarea
                  value={youtubeLinks}
                  onChange={(event) => setYoutubeLinks(event.target.value)}
                  rows={3}
                  placeholder={"https://www.youtube.com/shorts/ID\nhttps://youtu.be/ID\nuno por línea o separados por coma"}
                  className="mt-3 w-full resize-y rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-white placeholder:text-white/35 outline-none focus:border-red-300/40"
                />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-white/50">Detecta shorts, watch y youtu.be. Usa el título y la descripción de la derecha.</p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleImportYouTube()}
                    disabled={importingYoutube || !viewerId || !youtubeLinks.trim()}
                    className="gap-2 rounded-xl bg-gradient-to-r from-red-500 to-rose-500 text-white hover:brightness-110"
                  >
                    {importingYoutube ? <Loader2 className="size-4 animate-spin" /> : <Youtube className="size-4" />}
                    {importingYoutube ? "Importando..." : "Importar Shorts"}
                  </Button>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="rounded-2xl border border-white/10 bg-black/25 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-white/55">Vista previa en vivo</p>
                  <span className="text-[11px] text-white/45">{draft ? (isVideoFile(draft.file) ? "Video" : "Imagen") : "Sin archivo"}</span>
                </div>
                <div className="relative overflow-hidden rounded-xl bg-[#09090F] aspect-[9/16] max-h-[420px] ring-1 ring-white/5">
                  {draft && previewUrl ? (
                    isVideoFile(draft.file) ? (
                      <video ref={trimVideoRef} src={previewUrl} controls playsInline webkit-playsinline="true" className="h-full w-full object-contain bg-black" style={{ filter: mediaFilterCss(draft.filter) }}
                        onLoadedMetadata={(e) => { const d = Math.floor(e.currentTarget.duration || 0); setTrimDuration(d); setTrimStart(0); setTrimEnd(Math.min(30, d || 30)); }}
                        onTimeUpdate={(e) => { const v = e.currentTarget; if (v.currentTime < trimStart) v.currentTime = trimStart; if (trimEnd > trimStart && v.currentTime >= trimEnd) { v.currentTime = trimStart; void v.play().catch(() => undefined); } }} />
                    ) : (
                      <img src={previewUrl} alt="Vista previa" className="h-full w-full object-contain bg-black" style={{ filter: mediaFilterCss(draft.filter) }} />
                    )
                  ) : (
                    <div className="absolute inset-0 grid place-items-center text-center p-6">
                      <div>
                        <div className="mx-auto mb-3 grid size-14 place-items-center rounded-2xl bg-white/5 text-white/60"><Play className="size-6" /></div>
                        <p className="text-sm font-medium text-white/80">Tu preview aparecerá aquí</p>
                        <p className="mt-1 text-xs text-white/45">Sube o graba para ver el resultado antes de publicar.</p>
                      </div>
                    </div>
                  )}
                </div>
                {draft && isVideoFile(draft.file) && (
                  <div className="mt-3 space-y-2 rounded-xl border border-white/10 bg-black/30 p-3 text-xs text-white">
                    <p className="font-semibold text-pink-100">Recortar video (máx. 30s)</p>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-white/70"><span>Inicio: {trimStart}s</span><span>Fin: {trimEnd}s</span><span>Duración: {Math.max(0, trimEnd - trimStart)}s</span></div>
                    <label className="block">Inicio
                      <input type="range" min={0} max={Math.max(0, trimDuration)} value={trimStart} onChange={(e) => { const v = Number(e.target.value); const nextStart = Math.min(v, Math.max(0, trimEnd - 1)); setTrimStart(Math.max(0,nextStart)); const minEnd = Math.max(0,nextStart) + 1; let nextEnd = trimEnd; if (nextEnd < minEnd) nextEnd = minEnd; if (nextEnd - Math.max(0,nextStart) > 30) nextEnd = Math.max(0,nextStart) + 30; if (trimDuration) nextEnd = Math.min(nextEnd, trimDuration); setTrimEnd(nextEnd); if (trimVideoRef.current) trimVideoRef.current.currentTime = Math.max(0,nextStart); }} className="mt-1 w-full" />
                    </label>
                    <label className="block">Fin
                      <input type="range" min={1} max={Math.max(1, trimDuration || 30)} value={trimEnd} onChange={(e) => { let v = Number(e.target.value); v = Math.max(trimStart + 1, v); v = Math.min(v, trimStart + 30); if (trimDuration) v = Math.min(v, trimDuration); setTrimEnd(v); }} className="mt-1 w-full" />
                    </label>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder="Título (opcional)" className="h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-white placeholder:text-white/35 outline-none focus:border-pink-300/40" />
                <div className="relative">
                  <MentionInput value={caption} onChange={(v) => setCaption(v.slice(0, 500))} placeholder={videoOnly ? "Describe tu video... Usa @ y #" : "Escribe una descripción... Usa @ para mencionar y # para etiquetar."} className="min-h-24 w-full resize-y rounded-xl border border-white/10 bg-black/20 px-3 py-2 pr-14 text-sm text-white placeholder:text-white/35" />
                  <span className="pointer-events-none absolute bottom-2 right-3 text-[11px] text-white/40">{caption.length}/500</span>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-white/70">Visibilidad</span>
                  <select value={visibility} onChange={(e) => setVisibility(e.target.value === "followers" ? "followers" : "public")} className="h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-white outline-none focus:border-pink-300/40">
                    <option value="public" className="bg-[#140f16]">Público / Normal</option>
                    <option value="followers" className="bg-[#140f16]">Solo seguidores</option>
                  </select>
                </label>
                <div className="rounded-xl border border-white/10 bg-black/20 px-3 py-2">
                  <span className="mb-2 block text-xs font-medium text-white/70">Opciones</span>
                  <div className="flex flex-col gap-2 text-xs text-zinc-200">
                    <label className="flex items-center justify-between gap-3"><span>Ocultar likes</span><input type="checkbox" className="h-4 w-4 accent-pink-500" checked={hideLikes} onChange={(event) => setHideLikes(event.target.checked)} /></label>
                    <label className="flex items-center justify-between gap-3"><span>Ocultar comentarios</span><input type="checkbox" className="h-4 w-4 accent-pink-500" checked={hideComments} onChange={(event) => setHideComments(event.target.checked)} /></label>
                  </div>
                </div>
              </div>

              {(uploading || uploadProgress > 0) && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-white/60"><span>{uploading ? "Subiendo contenido..." : "Completado"}</span><span>{Math.min(100, Math.round(uploadProgress))}%</span></div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-gradient-to-r from-rose-500 via-fuchsia-500 to-amber-400 transition-[width] duration-300" style={{ width: `${Math.min(100, Math.round(uploadProgress))}%` }} /></div>
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row">
                <Button type="button" onClick={() => { if (draft) void handleUpload(draft.file, draft.filter); else if (youtubeLinks.trim()) void handleImportYouTube(); else void handleTextPost(); }} disabled={uploading || importingYoutube || !viewerId || (!draft && !youtubeLinks.trim() && !caption.trim())} className="h-11 flex-1 gap-2 rounded-xl bg-gradient-to-r from-rose-500 via-fuchsia-500 to-pink-500 text-white shadow-[0_10px_30px_rgba(244,63,94,0.28)] hover:brightness-110">
                  <Upload className="size-4" /> {uploading || importingYoutube ? "Publicando..." : "Publicar ahora"}
                </Button>
                {draft && <Button type="button" variant="outline" onClick={() => setDraft(null)} disabled={uploading} className="h-11 rounded-xl border-white/15 bg-white/5 text-white hover:bg-white/10">Quitar</Button>}
              </div>
              <p className="text-[11px] text-white/40">{visibility === "followers" ? "Visibilidad: Solo seguidores (se aplicará cuando el backend lo soporte)." : "Visibilidad: Público / Normal."}</p>
            </div>
          </div>
        </div>
      )}
      {!composerOnly && <>
      {showTabs && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filtrar publicaciones">
          <button
            type="button"
            role="tab"
            aria-selected={!followingOnly}
            onClick={() => { setFollowingOnly(false); setFeedLimit(24); }}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm transition ${!followingOnly ? "border-pink-400/40 bg-pink-500/15 text-pink-100" : "border-white/10 bg-white/[0.03] text-muted-foreground hover:text-white"}`}
          >
            <Globe2 className="size-4" /> Para ti
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={followingOnly}
            onClick={() => { setFollowingOnly(true); setFeedLimit(24); }}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm transition ${followingOnly ? "border-pink-400/40 bg-pink-500/15 text-pink-100" : "border-white/10 bg-white/[0.03] text-muted-foreground hover:text-white"}`}
          >
            <Users className="size-4" /> Siguiendo
          </button>
        </div>
      )}

      {!videoOnly && !onlyUserId && !savedOnly && Boolean(trending.data?.length) && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Hashtags populares">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground"><Hash className="size-3.5" /> Tendencia</span>
          {trending.data?.map(([tag, count]) => (
            <button key={tag} type="button" onClick={() => setSelectedHashtag((current) => current === tag ? "" : tag)} className={`rounded-full border px-3 py-1 text-xs transition ${selectedHashtag === tag ? "border-pink-400/50 bg-pink-500/20 text-pink-100" : "border-white/10 bg-white/[0.04] text-muted-foreground hover:text-white"}`}>
              {tag} <span className="opacity-60">{count}</span>
            </button>
          ))}
        </div>
      )}

      {feed.isLoading || loadingPosts ? (
        <p className="text-sm text-muted-foreground">Cargando publicaciones reales…</p>
      ) : posts.length ? (
        <div translate="no" className={galleryOnly ? "grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3" : "grid gap-5 sm:grid-cols-2 lg:grid-cols-3"}>
          {posts.map((post) => (
            galleryOnly ? (
              <a key={post.id} href={post.media_url} target="_blank" rel="noreferrer" aria-label={post.caption || `Foto de ${post.display_name}`} className="group relative aspect-square overflow-hidden rounded-xl border border-white/10 bg-black">
                <img src={post.media_url} alt={post.caption || "Foto de la galería"} loading="lazy" className="size-full object-cover transition duration-300 group-hover:scale-105" />
                {post.caption && <span className="absolute inset-x-0 bottom-0 line-clamp-2 bg-gradient-to-t from-black/80 to-transparent px-2 pb-2 pt-5 text-[10px] text-white">{post.caption}</span>}
              </a>
            ) : <MediaCard
              key={post.id}
              media={post}
              liked={likedIds.has(post.id) ?? false}
              disliked={dislikedIds.has(post.id) ?? false}
              saved={savedIds.has(post.id)}
              onLike={() => void handleLike(post.id, likedIds.has(post.id) ?? false)}
              onDislike={() => void handleDislike(post.id, dislikedIds.has(post.id) ?? false)}
              onSave={() => void handleSave(post.id, savedIds.has(post.id))}
              onShare={() => void handleShare(post.id)}
              onEdit={(nextTitle, nextCaption, filter, emojiOverlay) => void handleEdit(post.id, nextTitle, nextCaption, filter, emojiOverlay)}
              onDelete={() => void handleDelete(post.id)}
              onPin={() => void handlePin(post.id, post.is_pinned)}
              onRepost={() => void handleRepost(post.id)}
              onHashtag={(tag) => setSelectedHashtag(tag.toLowerCase())}
              onOpenVideo={onOpenVideo}
              currentUserId={viewerId}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-8 text-center">
          <p className="text-sm text-muted-foreground">
            {followingOnly
              ? viewerId ? "Las personas que sigues todavía no han publicado." : "Inicia sesión para ver publicaciones de las personas que sigues."
              : emptyText ?? "Sé la primera persona en publicar una foto o video ❤️"}
          </p>
        </div>
      )}
      {posts.length >= feedLimit && (
        <div className="flex justify-center">
          <Button type="button" variant="outline" onClick={() => setFeedLimit((current) => current + 24)}>
            Cargar más publicaciones
          </Button>
        </div>
      )}
      </>}
    </div>
  );
}
