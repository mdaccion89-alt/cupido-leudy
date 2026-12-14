import { useEffect, useRef, useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Flag, Gift, Grid3X3, Heart, Loader2, MessageCircle, Plus, Save, Share2, ShieldCheck, Upload, UserPlus, Crown, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ReferralCard } from "@/components/cupido/referral-card";
import { AvatarFrameShop } from "@/components/cupido/avatar-frame-shop";
import { FaceSelfieVerification } from "@/components/cupido/live-face-verification";
import { ImageCropDialog } from "@/components/cupido/image-crop-dialog";
import { LegalLinks } from "@/components/cupido/legal-links";
import { CupidoGroupInvites, GranLigaGroups } from "@/components/cupido/gran-liga-groups";
import { CupidoStudioPanel } from "@/components/cupido/cupido-studio-panel";
import { SafeViewBoundary } from "@/components/cupido/safe-view-boundary";
import { WallFeed } from "@/components/cupido/wall-feed";
import { VerifiedBadge } from "@/components/cupido/verified-badge";
import { supabase } from "@/integrations/supabase/client";
import { displayedFollowerCount, useAccount, isSupremeAdminEmail } from "@/lib/account";
import { useAuth } from "@/lib/auth-context";
import { COUNTRIES, LOOKING_FOR, countryFlag, countryName } from "@/lib/cupido";
import { moderateCupidoPhoto } from "@/lib/cupido.functions";
import { extraField, saveAvatarDirect, saveProfileDirect } from "@/lib/profile-write";
import { compressImageFile } from "@/lib/storage";
import { blockUser, reportUser } from "@/lib/safety";

export const Route = createFileRoute("/perfil")({
  validateSearch: (search: { userId?: string }) => search,
  head: () => ({ meta: [{ title: "Perfil — Cupido Leudy ❤️" }] }),
  component: () => (
    <SafeViewBoundary label="tu perfil">
      <ProfilePage />
    </SafeViewBoundary>
  ),
});

function safeText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return fallback;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function limitProfileName(value: string): string {
  return Array.from(value).slice(0, 40).join("");
}

function safeCount(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function ageFromBirthDate(value: string): number | null {
  if (!value) return null;
  const birth = new Date(`${value}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let years = now.getFullYear() - birth.getFullYear();
  if (now.getMonth() < birth.getMonth() || (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate())) years -= 1;
  return years;
}

function errorMessage(value: unknown, fallback: string): string {
  if (value instanceof Error) return value.message || fallback;
  if (value && typeof value === "object" && "message" in value) {
    const message = String((value as { message?: unknown }).message ?? "");
    if (message) return message;
  }
  return fallback;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(file);
  });
}

function extensionOf(file: File, fallback: string): string {
  return file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || fallback;
}

function CreatorClubPanel({ creatorId, creatorName, viewerId, own }: { creatorId: string | null; creatorName: string; viewerId: string | null; own: boolean }) {
  const account = useAccount();
  const queryClient = useQueryClient();
  const [price, setPrice] = useState(1000);
  const club = useQuery({
    queryKey: ["cupido-creator-club", creatorId],
    enabled: Boolean(creatorId && viewerId),
    queryFn: async () => {
      const { data, error } = await supabase.from("cupido_creator_clubs").select("monthly_price,updated_at").eq("creator_id", creatorId!).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const subscription = useQuery({
    queryKey: ["cupido-creator-club-subscription", creatorId, viewerId],
    enabled: Boolean(creatorId && viewerId && !own),
    queryFn: async () => {
      const { data, error } = await supabase.from("cupido_creator_club_subscriptions").select("expires_at").eq("creator_id", creatorId!).eq("fan_id", viewerId!).gt("expires_at", new Date().toISOString()).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  useEffect(() => {
    if (club.data?.monthly_price) setPrice(club.data.monthly_price);
  }, [club.data?.monthly_price]);
  useEffect(() => {
    if (!creatorId) return;
    const channel = supabase.channel(`cupido-creator-club-${creatorId}-${viewerId ?? "guest"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_creator_clubs", filter: `creator_id=eq.${creatorId}` }, () => { void queryClient.invalidateQueries({ queryKey: ["cupido-creator-club", creatorId] }); })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_creator_club_subscriptions", filter: `creator_id=eq.${creatorId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-creator-club-subscription", creatorId] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-creator-club-subscription", creatorId, viewerId] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [creatorId, queryClient, viewerId]);

  const savePrice = async () => {
    const { error } = await supabase.rpc("cupido_set_creator_club_price", { _monthly_price: price });
    if (error) { toast.error(error.message); return; }
    await queryClient.invalidateQueries({ queryKey: ["cupido-creator-club", creatorId] });
    toast.success("Precio mensual del Club VIP actualizado.");
  };
  const subscribe = async () => {
    if (!creatorId) return;
    const { error } = await supabase.rpc("cupido_subscribe_creator_club", { _creator: creatorId });
    if (error) { toast.error(error.message); return; }
    await Promise.all([account.refresh(), queryClient.invalidateQueries({ queryKey: ["cupido-creator-club-subscription", creatorId, viewerId] })]);
    toast.success(`Ya eres VIP de ${creatorName}. Tu insignia se verá en el chat.`);
  };

  if (!creatorId || (!club.data && !own)) return null;
  return <section className="mt-5 w-full max-w-full rounded-2xl border border-amber-300/25 bg-gradient-to-r from-amber-500/10 to-transparent p-4">
    <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-400/15 text-amber-200"><Crown className="size-5" /></span><div className="min-w-0 flex-1"><h2 className="font-semibold text-amber-100">Club VIP de {creatorName}</h2><p className="mt-1 text-xs text-muted-foreground">Insignia VIP en el chat y prioridad al solicitar silla.</p>
      {own ? <div className="mt-3 flex flex-wrap items-center gap-2"><label className="sr-only" htmlFor="creator-club-price">Precio mensual en monedas</label><select id="creator-club-price" value={price} onChange={(event) => setPrice(Number(event.target.value))} className="h-10 min-w-0 flex-1 rounded-xl border border-white/15 bg-zinc-900 px-3 text-sm text-white">{[500, 1000, 2500, 5000, 10000].map((amount) => <option key={amount} value={amount}>{amount.toLocaleString("es")} monedas/mes</option>)}</select><Button size="sm" onClick={() => void savePrice()} disabled={club.isLoading}>Guardar precio</Button></div>
        : viewerId ? <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-sm font-bold text-amber-100">{Number(club.data?.monthly_price ?? 0).toLocaleString("es")} monedas / mes</span><Button size="sm" variant={subscription.data ? "secondary" : "default"} disabled={Boolean(subscription.data) || account.loading || account.balanceUnavailable} onClick={() => void subscribe()}>{subscription.data ? "Ya eres VIP" : "Unirme al Club"}</Button></div>
        : <p className="mt-3 text-xs text-muted-foreground">Inicia sesión para unirte al Club VIP.</p>}
      {subscription.data?.expires_at && <p className="mt-2 text-[11px] text-amber-100/70">Activo hasta {new Date(subscription.data.expires_at).toLocaleDateString("es")}</p>}
    </div></div>
  </section>;
}

function ProfilePage() {
  const { session, loading: authLoading, onlineUserIds } = useAuth();
  const account = useAccount();
  const navigate = useNavigate();
  const { userId: searchId } = Route.useSearch();
  const viewerId = safeText(session?.user.id) || null;
  const searchProfileId = safeText(searchId);
  const profileId = searchProfileId || viewerId;
  const queryClient = useQueryClient();
  const avatarInput = useRef<HTMLInputElement>(null);
  const moderatePhoto = useServerFn(moderateCupidoPhoto);

  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [fullName, setFullName] = useState("");
  const [bio, setBio] = useState("");
  const [age, setAge] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [phone, setPhone] = useState("");
  const [gender, setGender] = useState("");
  const [countryCode, setCountryCode] = useState("DO");
  const [lookingFor, setLookingFor] = useState("amistad");
  const [drinks, setDrinks] = useState(false);
  const [hasKids, setHasKids] = useState(false);
  const [zodiac, setZodiac] = useState("");
  const [smokes, setSmokes] = useState(false);
  const [hobbies, setHobbies] = useState("");
  const [followersOpen, setFollowersOpen] = useState(false);
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [avatarCropFile, setAvatarCropFile] = useState<File | null>(null);
  const [profileTab, setProfileTab] = useState<"posts" | "saved" | "favorites">("posts");
  const [frameShopOpen, setFrameShopOpen] = useState(false);

  const profile = useQuery({
    queryKey: ["cupido-profile", profileId, viewerId],
    enabled: Boolean(profileId),
    queryFn: async () => {
      const friendsRpc = supabase as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: number | null; error: { message: string } | null }> };
      const [creator, privateProfile, follow, friendA, friendB, friendTotal, followerTotal, watchSeconds, followingTotal, postStats] = await Promise.all([
        supabase
          .from("cupido_public_profiles")
          .select("id,display_name,avatar_url,bio,country_code,age,gender,looking_for,zodiac,smokes,hobbies,survey_completed,drinks,has_kids,is_verified_blue,is_gran_liga,is_super_admin,is_official,is_cupido_active,hide_followers,verification_status,friend_count,follower_count,created_at")
          .eq("id", profileId!)
          .maybeSingle(),
        viewerId === profileId
          ? supabase
              .from("profiles")
              .select("display_name,full_name,email,phone,birth_date,country_code,terms_accepted_at,avatar_url,bio,age,gender,looking_for,drinks,has_kids,zodiac,smokes,hobbies,survey_completed,hide_followers,is_verified,verification_status")
              .eq("id", profileId!)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        viewerId
          ? supabase
              .from("follows")
              .select("follower_id")
              .eq("follower_id", viewerId)
              .eq("following_id", profileId!)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        viewerId
          ? supabase
              .from("friend_requests")
              .select("status")
              .eq("requester_id", viewerId)
              .eq("addressee_id", profileId!)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        viewerId
          ? supabase
              .from("friend_requests")
              .select("status")
              .eq("requester_id", profileId!)
              .eq("addressee_id", viewerId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        friendsRpc.rpc("cupido_get_friend_count", { _user: profileId! }),
        supabase.rpc("cupido_count_followers", { _following: profileId! }),
        viewerId === profileId
          ? supabase.rpc("cupido_get_video_watch_seconds", { _user: profileId! })
          : Promise.resolve({ data: 0, error: null }),
        supabase.from("follows").select("following_id", { count: "exact", head: true }).eq("follower_id", profileId!),
        supabase.from("cupido_posts").select("likes_count,hide_likes").eq("user_id", profileId!).limit(500),
      ]);
      if (creator.error) {
        console.error("[perfil] Falló la consulta del perfil público.", creator.error);
        throw creator.error;
      }
      if (privateProfile.error) {
        console.error("[perfil] No se pudieron leer los datos privados del propietario.", privateProfile.error);
        throw privateProfile.error;
      }
      return {
        creator: creator.data,
        privateProfile: privateProfile.data,
        following: Boolean(follow.data),
        actualFollowerCount: followerTotal.data ?? 0,
        actualFollowingCount: followingTotal.count ?? 0,
        friendCount: friendTotal.error ? safeCount(creator.data?.friend_count) : Math.max(0, Number(friendTotal.data ?? 0)),
        profileLikesCount: (postStats.data ?? []).reduce((total, row) => total + (viewerId === profileId || !row.hide_likes ? safeCount(row.likes_count) : 0), 0),
        videoWatchSeconds: watchSeconds.data ?? 0,
        friendStatus: friendA.data?.status ?? friendB.data?.status ?? null,
      };
    },
    staleTime: 0,
    refetchOnMount: "always",
  });

  useEffect(() => {
    if (!profileId) return;
    const channelName = `cupido-profile-followers-${profileId}-${viewerId ?? "guest"}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const channel = supabase
      .channel((channelName) + "-" + crypto.randomUUID())
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "cupido_follower_count_events", filter: `user_id=eq.${profileId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ["cupido-profile", profileId] });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [profileId, queryClient, viewerId]);

  useEffect(() => {
    if (!profileId) return;
    const channel = supabase
      .channel((`cupido-profile-live-${profileId}`) + "-" + crypto.randomUUID())
      .on("postgres_changes", { event: "*", schema: "public", table: "creator_profiles", filter: `id=eq.${profileId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-profile", profileId] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: `id=eq.${profileId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-profile", profileId] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "follows", filter: `following_id=eq.${profileId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-profile", profileId] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-followers", profileId] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-friends", profileId] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "follows", filter: `follower_id=eq.${profileId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-profile", profileId] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-friends", profileId] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "friend_requests" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-profile", profileId] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-friends", profileId] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [profileId, queryClient]);

  const followersList = useQuery({
    queryKey: ["cupido-followers", profileId],
    enabled: Boolean(profileId && followersOpen && !profile.data?.creator?.is_official && !profile.data?.creator?.is_super_admin && !profile.data?.creator?.hide_followers),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("cupido_list_followers", { _following: profileId! });
      if (error) throw error;
      return data ?? [];
    },
  });

  const friendsList = useQuery({
    queryKey: ["cupido-friends", profileId],
    enabled: Boolean(profileId && friendsOpen),
    queryFn: async () => {
      const { data, error } = await (supabase as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: Array<{ friend_id: string; display_name: string; avatar_url: string }> | null; error: { message: string } | null }> })
        .rpc("cupido_list_friends", { _user: profileId! });
      if (error) throw error;
      return data ?? [];
    },
  });

  useEffect(() => {
    const creator = profile.data?.creator;
    const privateProfile = profile.data?.privateProfile;
    setDisplayName(safeText(creator?.display_name, safeText(privateProfile?.display_name)));
    setFullName(safeText(privateProfile?.full_name));
    setBirthDate(safeText(privateProfile?.birth_date));
    setPhone(safeText(privateProfile?.phone));
    setBio(safeText(creator?.bio, safeText(privateProfile?.bio)));
    setAge(safeText(extraField(creator, "age"), safeText(privateProfile?.age)));
    setGender(safeText(extraField(creator, "gender"), safeText(privateProfile?.gender)));
    setCountryCode(safeText(creator?.country_code, safeText(privateProfile?.country_code, "DO")) || "DO");
    setLookingFor(safeText(creator?.looking_for, safeText(privateProfile?.looking_for, "amistad")) || "amistad");
    setDrinks(Boolean(creator?.drinks ?? privateProfile?.drinks));
    setHasKids(Boolean(creator?.has_kids ?? privateProfile?.has_kids));
    setZodiac(safeText(creator?.zodiac, safeText(privateProfile?.zodiac)));
    setSmokes(Boolean(creator?.smokes ?? privateProfile?.smokes));
    setHobbies(safeText(creator?.hobbies, safeText(privateProfile?.hobbies)));
  }, [profile.data]);

  const save = useMutation({
    mutationFn: async () => {
      if (!viewerId || viewerId !== profileId) throw new Error("Inicia sesión para editar tu perfil.");
      const publicName = displayName.trim() || safeText(creator?.display_name) || safeText(privateProfile?.display_name) || "Miembro de Cupido";
      const personalName = fullName.trim() || safeText(privateProfile?.full_name) || publicName;
      if (Array.from(publicName).length > 40 || Array.from(personalName).length > 40) {
        throw new Error("Los nombres deben tener hasta 40 caracteres.");
      }
      const birthdayAge = ageFromBirthDate(birthDate);
      const parsedAge = birthdayAge && birthdayAge >= 18 && birthdayAge <= 120 ? birthdayAge : Number.parseInt(age, 10);
      await saveProfileDirect(profileId, {
        displayName: publicName,
        fullName: personalName,
        bio: bio.trim(),
        age: Number.isFinite(parsedAge) && parsedAge >= 18 && parsedAge <= 100 ? parsedAge : null,
        gender: gender.trim() || null,
        countryCode,
        lookingFor,
        drinks,
        hasKids,
        birthDate,
        phone: phone.trim(),
        zodiac,
        smokes,
        hobbies: hobbies.trim(),
        surveyCompleted: true,
      });
    },
    onSuccess: () => {
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-post-comments"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-people"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-profiles"] });
      toast.success("Perfil actualizado ❤️");
    },
    onError: (error) => toast.error(errorMessage(error, "No se pudo guardar.")),
  });

  const avatarUpload = useMutation({
    mutationFn: async (file: File) => {
      if (!viewerId) throw new Error("Inicia sesión.");
      if (!file.type.startsWith("image/")) throw new Error("Elige una imagen válida.");
      if (file.size > 25 * 1024 * 1024) throw new Error("La imagen debe pesar menos de 25 MB.");
      const uploadFile = await compressImageFile(file);
      const dataUrl = await readFileAsBase64(uploadFile);
      const verdict = await moderatePhoto({ data: { dataUrl } });
      if (!verdict.ok) throw new Error(verdict.message);
      if (!verdict.safe && !verdict.needsReview) throw new Error(verdict.reason);
      const path = `${viewerId}/${Date.now()}.${extensionOf(uploadFile, "jpg")}`;
      const { error: uploadError } = await supabase.storage.from("media").upload(path, uploadFile, {
        contentType: uploadFile.type || "image/jpeg",
        upsert: true,
      });
      if (uploadError) throw new Error(uploadError.message);
      const { data: publicData } = supabase.storage.from("media").getPublicUrl(path);
      const url = publicData?.publicUrl ?? "";
      if (!url) throw new Error("No se pudo obtener la URL pública de la imagen.");
      await saveAvatarDirect(viewerId, url, verdict.needsReview ? "pending" : "approved");
      return verdict;
    },
    onSuccess: (verdict) => {
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile"] });
      if (verdict.needsReview) toast.info("Foto subida. El Admin Supremo la revisará.");
      else toast.success("Foto aprobada y actualizada ❤️");
    },
    onError: (error) => toast.error(errorMessage(error, "No se pudo subir la foto.")),
  });

  const liveVerification = useMutation({
    mutationFn: async (selfie: Blob) => {
      if (!viewerId) throw new Error("Inicia sesión.");
      if (selfie.size < 1 || selfie.size > 10 * 1024 * 1024) throw new Error("La selfie debe pesar menos de 10 MB.");
      const path = `${viewerId}/verification/${Date.now()}.jpg`;
      const { error: uploadError } = await supabase.storage.from("cupido-private").upload(path, selfie, {
        contentType: "image/jpeg",
        upsert: false,
      });
      if (uploadError) throw uploadError;
      const { error: rpcError } = await (supabase as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }> })
        .rpc("cupido_submit_face_verification_selfie", { _selfie_path: path });
      if (rpcError) {
        void supabase.storage.from("cupido-private").remove([path]);
        throw rpcError;
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile"] });
      setVerificationOpen(false);
      toast.success("Selfie enviada. Tu solicitud está en aprobación.");
    },
    onError: (error) => toast.error(errorMessage(error, "No se pudo enviar la verificación.")),
  });

  const toggleHideFollowers = useMutation({
    mutationFn: async (hidden: boolean) => {
      if (!viewerId || viewerId !== profileId) throw new Error("Solo puedes cambiar tu propia privacidad.");
      const profileUpdate = await supabase.from("profiles").update({ hide_followers: hidden }).eq("id", viewerId);
      if (profileUpdate.error) throw profileUpdate.error;
      const creatorUpdate = await supabase.from("creator_profiles").update({ hide_followers: hidden }).eq("id", viewerId);
      if (creatorUpdate.error) throw creatorUpdate.error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile", profileId] });
      toast.success("Privacidad de seguidores actualizada.");
    },
    onError: (error) => toast.error(errorMessage(error, "No se pudo actualizar la privacidad.")),
  });

  const toggleFollow = useMutation({
    mutationFn: async () => {
      if (!viewerId || !profileId) return;
      if (Boolean(profile.data?.following)) {
        const { error } = await supabase
          .from("follows")
          .delete()
          .eq("follower_id", viewerId)
          .eq("following_id", profileId);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("follows")
          .insert({ follower_id: viewerId, following_id: profileId });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-people"] });
    },
    onError: (error) => toast.error(errorMessage(error, "No se pudo actualizar el seguidor.")),
  });

  const requestFriend = useMutation({
    mutationFn: async () => {
      if (!viewerId || !profileId) return;
      const { error } = await supabase.from("friend_requests").upsert(
        { requester_id: viewerId, addressee_id: profileId, status: "pending" },
        { onConflict: "requester_id,addressee_id", ignoreDuplicates: true },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile"] });
      toast.success("Solicitud de amistad enviada ❤️");
    },
    onError: (error) => toast.error(errorMessage(error, "No se pudo enviar la solicitud.")),
  });

  if (authLoading || profile.isLoading)
    return <div className="flex min-h-[60vh] items-center justify-center text-muted-foreground">Cargando perfil…</div>;

  if (profile.isError) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center px-5">
        <div className="panel grain max-w-md p-8 text-center">
          <h1 className="text-xl font-semibold">No se pudo cargar este perfil</h1>
          <pre className="mt-2 break-words whitespace-pre-wrap text-left font-mono text-xs text-red-300">
            {errorMessage(profile.error, "Error desconocido al cargar el perfil.")}
          </pre>
          <p className="mt-2 text-sm text-muted-foreground">Intenta recargar la página en unos segundos.</p>
          <Button className="mt-5" onClick={() => void profile.refetch()}>Reintentar</Button>
        </div>
      </main>
    );
  }

  if (!profileId) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center px-5">
        <div className="panel grain max-w-md p-8 text-center">
          <h1 className="text-xl font-semibold">Inicia sesión para ver tu perfil</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Tu perfil público se crea automáticamente con tu cuenta.
          </p>
          <Button asChild className="mt-5">
            <Link to="/auth" search={{ ref: "" }}>Iniciar sesión</Link>
          </Button>
        </div>
      </main>
    );
  }

  const creator = profile.data?.creator ?? null;
  const privateProfile = profile.data?.privateProfile ?? null;
  const own = Boolean(viewerId && viewerId === profileId);
  const isSupremeAdmin = isSupremeAdminEmail(session?.user.email);
  const isAdmin = isSupremeAdmin && own;
  const profileIsOnline = Boolean(profileId && onlineUserIds.includes(profileId));
  const verificationStatus = privateProfile?.verification_status ?? creator?.verification_status;
  const verified = Boolean(
    privateProfile?.is_verified ||
    extraField(privateProfile, "verified") === true ||
    privateProfile?.verification_status === "approved" ||
    creator?.is_verified_blue ||
    creator?.verification_status === "approved",
  );
  const profileEmail = safeText(privateProfile?.email) || undefined;
  const officialProfile = Boolean(creator?.is_official || creator?.is_super_admin || isSupremeAdminEmail(profileEmail));
  const displayLabel = displayName || (officialProfile ? "Cupido Leudy Cuenta Oficial" : "Miembro de Cupido");
  const actualFollowerCount = safeCount(profile.data?.actualFollowerCount);
  const isAdminProfile = isSupremeAdminEmail(profileEmail) || Boolean(creator?.is_super_admin);
  const followers = displayedFollowerCount(actualFollowerCount, profileEmail, isAdminProfile);
  const friends = safeCount(profile.data?.friendCount);
  const countryForDisplay = safeText(creator?.country_code, safeText(privateProfile?.country_code, "DO")) || "DO";
  const avatarUrl = safeText(creator?.avatar_url).trim();
  const verificationProfile = privateProfile;
  const verificationFieldsComplete = [
    Boolean(verificationProfile?.avatar_url?.trim()),
    Boolean(verificationProfile?.full_name?.trim()),
    Boolean(verificationProfile?.birth_date && ageFromBirthDate(verificationProfile.birth_date) !== null && ageFromBirthDate(verificationProfile.birth_date)! >= 18),
    Boolean(verificationProfile?.country_code?.trim()),
    Boolean(verificationProfile?.phone?.trim()),
    Boolean(verificationProfile?.bio?.trim()),
    verificationProfile?.survey_completed === true,
  ].filter(Boolean).length;
  const verificationEligible = own && !officialProfile && verificationFieldsComplete >= 6;
  const publicAge = safeText(extraField(creator, "age"), safeText(privateProfile?.age)) || "—";
  const publicGender = safeText(extraField(creator, "gender"), safeText(privateProfile?.gender)) || "—";

  return (
    <main className="mx-auto w-full max-w-4xl overflow-x-hidden px-3 pb-24 pt-4 sm:px-8 sm:pt-8">
      {isSupremeAdmin && (
        <Button asChild className="mb-5 h-14 w-full justify-center gap-3 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-pink-600 text-base font-bold text-white shadow-lg shadow-orange-950/30 hover:brightness-110">
          <Link to="/admin"><ShieldCheck className="size-5" /> Panel Admin Supremo (/admin)</Link>
        </Button>
      )}
      <section className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04]">
        <div className={`relative h-32 bg-gradient-to-r ${creator?.is_gran_liga ? "animate-pulse from-amber-400/70 via-orange-600/35 to-red-600/30" : "from-pink-600/40 via-fuchsia-600/20 to-transparent"}`}>
          {creator?.is_gran_liga && <span className="absolute bottom-3 right-5 rounded-full border border-amber-200/50 bg-black/50 px-3 py-1 text-xs font-bold tracking-wide text-amber-100">🔥 Portada VIP · GRAN LIGA 🔥</span>}
        </div>
        <div className="px-4 pb-6 sm:px-6 sm:pb-8">
          <div className="-mt-12 flex flex-col items-center gap-4 text-center sm:flex-row sm:items-end sm:text-left">
            <div className="relative shrink-0">
              <button type="button" onClick={() => own && avatarInput.current?.click()} disabled={!own || avatarUpload.isPending} aria-label={own ? "Cambiar y encuadrar foto de perfil" : "Foto de perfil"} className={`relative flex size-24 items-center justify-center rounded-full bg-pink-500/20 text-2xl font-bold ${profileIsOnline ? "ring-2 ring-emerald-400" : ""} ${creator?.is_gran_liga ? "ring-2 ring-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.75)]" : ""} ${own ? "cursor-pointer" : "cursor-default"}`}>
                <Avatar userId={profileId} className="size-full border-4 border-background bg-pink-500/20 text-2xl font-bold">
                  <AvatarImage src={avatarUrl} alt={displayName || "Perfil"} className="object-cover" />
                  <AvatarFallback>{(displayName || "C").slice(0, 1).toUpperCase()}</AvatarFallback>
                </Avatar>
                {own && <span className="absolute bottom-0 right-0 grid size-7 place-items-center rounded-tl-xl bg-pink-500 text-white shadow-lg"><Plus className="size-4" /></span>}
              </button>
              {own && <Button type="button" size="sm" variant="outline" className="mt-2 h-8 gap-1 rounded-full border-amber-300/30 px-3 text-[10px] text-amber-100" onClick={() => setFrameShopOpen(true)}><Crown className="size-3.5" /> Marcos</Button>}
              {creator?.is_gran_liga && <span className="absolute -top-3 left-1/2 -translate-x-1/2 text-2xl drop-shadow-[0_0_9px_rgba(251,191,36,0.95)] animate-bounce" aria-label="Estrella de Gran Liga">⭐</span>}
            </div>
            <div className="w-full min-w-0 pb-1 sm:flex-1">
              <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                <h1 className="font-display text-2xl text-white">{displayLabel}</h1>
                <VerifiedBadge
                  email={profileEmail}
                  official={officialProfile}
                  granLiga={Boolean(creator?.is_gran_liga)}
                  verified={
                    verified ||
                    Boolean(creator?.is_official) ||
                    officialProfile
                  }
                  className="size-6"
                />
                {officialProfile && (
                  <Badge className="gap-1 bg-gradient-to-r from-pink-500 to-violet-500">
                    <VerifiedBadge verified official className="size-3.5" /> Cuenta Oficial
                  </Badge>
                )}
                {!verified && verificationStatus === "pending" && <Badge variant="secondary">Verificación pendiente</Badge>}
                {!verified && verificationStatus === "rejected" && <Badge variant="destructive">Verificación rechazada</Badge>}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {countryFlag(countryForDisplay)} {countryName(countryForDisplay)} ·{" "}
                {publicAge} años ·{" "}
                {publicGender} ·{" "}
                <span className="text-white">{followers.toLocaleString("es")} seguidores</span> · <button type="button" className="text-white hover:underline" onClick={() => setFriendsOpen(true)}>{friends.toLocaleString("es")} amigos</button>
              </p>
              <p className={`mt-1 flex items-center gap-1.5 text-xs ${profileIsOnline ? "text-emerald-300" : "text-muted-foreground"}`}>
                <span className={`size-1.5 rounded-full ${profileIsOnline ? "animate-pulse bg-emerald-400" : "bg-zinc-500"}`} />
                {profileIsOnline ? "En línea" : "Desconectado"}
              </p>
              <div className="mx-auto mt-4 grid w-full max-w-sm grid-cols-3 divide-x divide-white/10 rounded-2xl border border-white/10 bg-black/15 py-2 sm:mx-0 sm:max-w-md">
                <button type="button" disabled={Boolean(officialProfile || (creator?.hide_followers && !own))} onClick={() => setFollowersOpen(true)} className="px-2 text-center disabled:cursor-default"><span className="block text-sm font-bold text-white">{followers.toLocaleString("es")}</span><span className="text-[10px] text-muted-foreground">Seguidores</span></button>
                <div className="px-2 text-center"><span className="block text-sm font-bold text-white">{safeCount(profile.data?.actualFollowingCount).toLocaleString("es")}</span><span className="text-[10px] text-muted-foreground">Siguiendo</span></div>
                <div className="px-2 text-center"><span className="block text-sm font-bold text-white">{safeCount(profile.data?.profileLikesCount).toLocaleString("es")}</span><span className="text-[10px] text-muted-foreground">Me gusta</span></div>
              </div>
              {officialProfile ? (
                <p className="mt-2 text-xs text-muted-foreground">La lista de seguidores de la Cuenta Oficial es privada</p>
              ) : creator?.hide_followers && !own ? (
                <p className="mt-2 text-xs text-muted-foreground">Esta persona mantiene privada su lista de seguidores.</p>
              ) : (
                <Button variant="link" className="mt-1 h-auto px-0 text-xs text-pink-300" onClick={() => setFollowersOpen(true)}>
                  Ver quién sigue este perfil ({actualFollowerCount.toLocaleString("es")})
                </Button>
              )}

            </div>
          </div>

          <Dialog open={followersOpen} onOpenChange={setFollowersOpen}>
            <DialogContent className="max-w-sm">
              <DialogHeader><DialogTitle>Seguidores reales</DialogTitle></DialogHeader>
              {officialProfile ? <p className="py-6 text-center text-sm text-muted-foreground">La lista de seguidores de la Cuenta Oficial es privada</p> : null}
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {followersList.isLoading ? <p className="py-6 text-center text-sm text-muted-foreground">Cargando seguidores...</p> : null}
                {followersList.data?.map((follower) => (
                  <div key={follower.follower_id} className="flex items-center gap-2 rounded-xl p-2 hover:bg-accent">
                    <Link to="/perfil" search={{ userId: follower.follower_id }} onClick={() => setFollowersOpen(false)} className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="relative"><Avatar userId={follower.follower_id} className="size-10"><AvatarImage src={follower.avatar_url ?? ""} alt={safeText(follower.display_name, "Miembro")} /><AvatarFallback>{safeText(follower.display_name, "M").slice(0, 1)}</AvatarFallback></Avatar><span className={`absolute bottom-0 right-0 size-3 rounded-full border-2 border-background ${onlineUserIds.includes(follower.follower_id) ? "bg-emerald-400" : "bg-zinc-500"}`} /></span>
                      <span className="min-w-0"><span className="block truncate text-sm font-medium">{safeText(follower.display_name, "Miembro")}</span><span className={`text-[10px] ${onlineUserIds.includes(follower.follower_id) ? "text-emerald-300" : "text-muted-foreground"}`}>{onlineUserIds.includes(follower.follower_id) ? "En línea" : "Desconectado"}</span></span>
                    </Link>
                    {viewerId !== follower.follower_id && (
                      <Link to="/chat" search={{ userId: follower.follower_id }} onClick={() => setFollowersOpen(false)} aria-label={`Enviar mensaje a ${safeText(follower.display_name, "Miembro")}`} title="Enviar mensaje" className="grid size-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/5 text-pink-200 transition hover:bg-white/10">
                        <MessageCircle className="size-4" />
                      </Link>
                    )}
                  </div>
                ))}
                {!followersList.isLoading && !followersList.data?.length ? <p className="py-6 text-center text-sm text-muted-foreground">Todavía no hay seguidores activos.</p> : null}
              </div>
            </DialogContent>
          </Dialog>
          <Dialog open={friendsOpen} onOpenChange={setFriendsOpen}>
            <DialogContent className="max-w-sm">
              <DialogHeader><DialogTitle>Amigos reales</DialogTitle></DialogHeader>
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {friendsList.isLoading && <p className="py-6 text-center text-sm text-muted-foreground">Cargando amigos...</p>}
                {(friendsList.data ?? []).map((friend) => (
                  <div key={friend.friend_id} className="flex items-center gap-2 rounded-xl p-2 hover:bg-accent">
                    <Link to="/perfil" search={{ userId: friend.friend_id }} onClick={() => setFriendsOpen(false)} className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="relative"><Avatar userId={friend.friend_id} className="size-10"><AvatarImage src={friend.avatar_url ?? ""} alt={safeText(friend.display_name, "Miembro")} /><AvatarFallback>{safeText(friend.display_name, "M").slice(0, 1)}</AvatarFallback></Avatar><span className={`absolute bottom-0 right-0 size-3 rounded-full border-2 border-background ${onlineUserIds.includes(friend.friend_id) ? "bg-emerald-400" : "bg-zinc-500"}`} /></span>
                      <span className="min-w-0"><span className="block truncate text-sm font-medium">{safeText(friend.display_name, "Miembro")}</span><span className={`text-[10px] ${onlineUserIds.includes(friend.friend_id) ? "text-emerald-300" : "text-muted-foreground"}`}>{onlineUserIds.includes(friend.friend_id) ? "En línea" : "Desconectado"}</span></span>
                    </Link>
                    {viewerId !== friend.friend_id && (
                      <Link to="/chat" search={{ userId: friend.friend_id }} onClick={() => setFriendsOpen(false)} aria-label={`Enviar mensaje a ${safeText(friend.display_name, "Miembro")}`} title="Enviar mensaje" className="grid size-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/5 text-pink-200 transition hover:bg-white/10">
                        <MessageCircle className="size-4" />
                      </Link>
                    )}
                  </div>
                ))}
                {!friendsList.isLoading && !friendsList.data?.length && <p className="py-6 text-center text-sm text-muted-foreground">Todavía no hay amigos activos.</p>}
              </div>
            </DialogContent>
          </Dialog>
          <p className="mt-5 max-w-2xl break-words text-sm text-foreground/80">
            {bio || "Todavía no escribió su biografía."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-emerald-200">Creador Gamer</span>
            <span className="rounded-full bg-sky-500/15 px-3 py-1 text-sky-200">{verified || isAdmin ? "Insignia Azul verificada" : "Miembro activo"}</span>
          </div>

          <div className="mt-6 flex flex-wrap gap-2">
            {own ? (
              <>
                <Button onClick={() => setEditing((value) => !value)}>{editing ? "Cancelar" : "Editar perfil"}</Button>
                <Button asChild variant="outline"><Link to="/tienda"><Gift className="size-4" /> Monedas / Billetera</Link></Button>
                <Button variant="outline" onClick={() => {
                  const url = `${window.location.origin}/perfil?userId=${encodeURIComponent(profileId!)}`;
                  if (navigator.share) void navigator.share({ title: displayLabel, text: `Mira el perfil de ${displayLabel} en Cupido Leudy`, url }).then(() => toast.success("Perfil compartido.")).catch((error: unknown) => { if (!(error instanceof DOMException && error.name === "AbortError")) void navigator.clipboard.writeText(url).then(() => toast.success("Enlace del perfil copiado.")).catch(() => toast.error("No se pudo compartir el perfil.")); });
                  else void navigator.clipboard.writeText(url).then(() => toast.success("Enlace del perfil copiado.")).catch(() => toast.error("No se pudo copiar el enlace."));
                }}><Share2 className="size-4" /> Compartir perfil</Button>
              </>
            ) : viewerId ? (
              <>
                <Button variant={Boolean(profile.data?.following) ? "outline" : "default"} onClick={() => toggleFollow.mutate()} disabled={toggleFollow.isPending}>
                  {toggleFollow.isPending && <Loader2 className="animate-spin" />}
                  {Boolean(profile.data?.following) ? "Dejar de seguir" : "Seguir"}
                </Button>
                <Button variant="outline" onClick={() => requestFriend.mutate()} disabled={requestFriend.isPending || Boolean(profile.data?.friendStatus)}>
                  <UserPlus /> {profile.data?.friendStatus === "pending" ? "Solicitud enviada" : profile.data?.friendStatus === "accepted" ? "Amigos" : "Agregar amigo"}
                </Button>
                <Button asChild>
                  <Link to="/chat" search={{ userId: profileId }}>
                    <MessageCircle /> Chatear
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link to="/tienda" search={{ userId: profileId }}>
                    <Gift /> Enviar regalo
                  </Link>
                </Button>
                <Button variant="outline" onClick={() => void reportUser(profileId!, "Perfil reportado desde su página").then(() => toast.success("Reporte enviado al equipo de moderación.")).catch((error: unknown) => toast.error(errorMessage(error, "No se pudo enviar el reporte.")))}>
                  <Flag /> Reportar
                </Button>
                <Button variant="destructive" onClick={() => void blockUser(profileId!).then(() => { toast.success("Usuario bloqueado. Sus publicaciones se ocultarán."); void navigate({ to: "/muro" }); }).catch((error: unknown) => toast.error(errorMessage(error, "No se pudo bloquear al usuario.")))}>
                  <Ban /> Bloquear
                </Button>
              </>
            ) : (
              <Button asChild>
                <Link to="/auth" search={{ ref: "" }}>Inicia sesión para conectar</Link>
              </Button>
            )}
          </div>

          <section className="mt-5 w-full max-w-full rounded-2xl border border-emerald-300/25 bg-gradient-to-r from-emerald-500/10 to-transparent p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-200/80">Perfil Gamer</p>
                <h2 className="mt-1 font-semibold text-white">Bio del creador</h2>
                <p className="mt-1 break-words text-sm text-white/75">{bio || "Comparte tu bio gamer para que te conozcan."}</p>
                <p className="mt-2 text-xs text-emerald-100/80">Nivel/insignia: {verified || isAdmin ? "Verificado (Insignia Azul)" : "Miembro activo"}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline" className="border-emerald-300/30 bg-emerald-500/10 text-emerald-50"><Link to="/tienda"><Gift className="size-4" /> Monedas / Billetera</Link></Button>
                <Button asChild variant="outline" className="border-fuchsia-300/30 bg-fuchsia-500/10 text-fuchsia-50"><Link to="/tienda" hash="creador"><Sparkles className="size-4" /> Billetera Creador</Link></Button>
              </div>
            </div>
            <div className="mt-4">
              <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-emerald-100/80">
                <span>Progreso de retiro (desde US$3.00 = 37,500 monedas)</span>
                <span>{Math.max(0, Math.round((((account as any).walletBalance ?? (account as any).balance) ?? 0) * 12500)).toLocaleString("es")} / 37,500 monedas</span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-black/30 ring-1 ring-emerald-300/20">
                <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-lime-300 to-amber-300" style={{ width: `${Math.min(100, ((((account as any).walletBalance ?? (account as any).balance) ?? 0) / 3.0) * 100)}%` }} />
              </div>
              <p className="mt-2 text-[10px] text-white/55">$3.00=37,500 · $5.00=62,500 · $10.00=125,000 · $25.00=312,500 · $50.00=625,000 · $100.00=1,250,000</p>
            </div>
          </section>

          {own && !isAdmin && (
            <div className="mt-4">
              {verified ? (
                <p className="rounded-xl border border-sky-300/25 bg-sky-500/10 p-4 text-sm font-medium text-sky-100">Cuenta verificada con Insignia Azul</p>
              ) : (
                <>
                  <div className="mb-3 rounded-xl border border-sky-300/20 bg-sky-500/10 p-4 text-sm text-sky-50">
                    <p className="font-semibold">Insignia Azul (nuevas reglas)</p>
                    <p className="mt-1 text-xs break-words text-sky-100/90">Se obtiene al verificar tu correo + enviar/recibir 5 Likes Azules, o al comprar Cofre Pro / Bóveda Suprema, o por asignación manual del Admin Supremo.</p>
                  </div>
                  {creator?.verification_status === "pending" && <p className="mb-3 rounded-xl border border-amber-300/20 bg-amber-500/10 p-4 text-sm text-amber-100">Solicitud de insignia: En aprobación.</p>}
                  {!verificationEligible && <p className="mb-3 rounded-xl border border-white/10 p-4 text-sm text-muted-foreground break-words">Completa al menos 6 de estos 7 datos: foto, nombre completo, fecha de nacimiento (18+), país, teléfono, biografía y encuesta.</p>}
                  <Button type="button" onClick={() => setVerificationOpen(true)} disabled={!verificationEligible}>
                    Solicitar insignia verificada
                  </Button>
                  <Dialog open={verificationOpen} onOpenChange={setVerificationOpen}>
                    <DialogContent className="max-w-sm">
                      <DialogHeader><DialogTitle>Solicitar insignia verificada</DialogTitle></DialogHeader>
                      <FaceSelfieVerification onComplete={(selfie) => liveVerification.mutateAsync(selfie)} />
                    </DialogContent>
                  </Dialog>
                </>
              )}
            </div>
          )}
          <LegalLinks className="mt-5 justify-start" />

          {own && editing && (
            <div className="mt-8 grid gap-5 rounded-2xl border border-white/10 bg-black/20 p-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>{isAdmin ? "Nombre público (Cuenta Oficial)" : "Nombre público"}</Label>
                <Input
                  value={displayName}
                  onChange={(event) => setDisplayName(limitProfileName(event.target.value))}
                />
              </div>
              <div className="space-y-2">
                <Label>Nombre completo</Label>
                <Input value={fullName} onChange={(event) => setFullName(limitProfileName(event.target.value))} />
              </div>
              <div className="space-y-2">
                <Label>Fecha de nacimiento (solo visible para ti)</Label>
                <Input
                  type="date"
                  max={new Date(new Date().setFullYear(new Date().getFullYear() - 18)).toISOString().slice(0, 10)}
                  value={birthDate}
                  onChange={(event) => setBirthDate(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Teléfono (privado)</Label>
                <Input type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Género</Label>
                <Select value={gender || "prefiero-no-decirlo"} onValueChange={(value) => setGender(value === "prefiero-no-decirlo" ? "" : value)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mujer">Mujer</SelectItem>
                    <SelectItem value="hombre">Hombre</SelectItem>
                    <SelectItem value="no-binario">No binario</SelectItem>
                    <SelectItem value="prefiero-no-decirlo">Prefiero no decirlo</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Biografía</Label>
                <Textarea value={bio} maxLength={300} onChange={(event) => setBio(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>País</Label>
                <Select value={countryCode} onValueChange={setCountryCode}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    {COUNTRIES.map(([code, name]) => (
                      <SelectItem key={code} value={code}>{countryFlag(code)} {name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Qué busca</Label>
                <Select value={lookingFor} onValueChange={setLookingFor}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {LOOKING_FOR.map((item) => (
                      <SelectItem key={item.value} value={item.value}>{item.emoji} {item.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={drinks} onCheckedChange={(value) => setDrinks(Boolean(value))} />
                Toma alcohol
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={hasKids} onCheckedChange={(value) => setHasKids(Boolean(value))} />
                Tiene hijos
              </label>
              <div className="space-y-2">
                <Label>Signo zodiacal</Label>
                <Select value={zodiac || "sin-especificar"} onValueChange={(value) => setZodiac(value === "sin-especificar" ? "" : value)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["Aries", "Tauro", "Géminis", "Cáncer", "Leo", "Virgo", "Libra", "Escorpio", "Sagitario", "Capricornio", "Acuario", "Piscis"].map((sign) => <SelectItem key={sign} value={sign}>{sign}</SelectItem>)}
                    <SelectItem value="sin-especificar">Prefiero omitirlo</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={smokes} onCheckedChange={(value) => setSmokes(Boolean(value))} />
                Fuma
              </label>
              <div className="space-y-2 sm:col-span-2">
                <Label>Pasatiempos favoritos (visibles en el perfil)</Label>
                <Input value={hobbies} maxLength={240} onChange={(event) => setHobbies(event.target.value)} placeholder="Música, baile, senderismo…" />
              </div>
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <Button onClick={() => save.mutate()} disabled={save.isPending}>
                  {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} Guardar
                </Button>
                <Button variant="outline" onClick={() => avatarInput.current?.click()} disabled={avatarUpload.isPending}>
                  {avatarUpload.isPending ? <Loader2 className="animate-spin" /> : <Upload />} Cambiar foto
                </Button>
                <input
                  ref={avatarInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) avatarUpload.mutate(file);
                    event.currentTarget.value = "";
                  }}
                />
              </div>
            </div>
          )}

          {own && viewerId && <ReferralCard userId={viewerId} />}

          {own && viewerId && (
            <div className="mt-6 space-y-3">
              {!officialProfile && (
                <label className="flex items-center gap-3 rounded-xl border border-white/10 p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(creator?.hide_followers ?? privateProfile?.hide_followers)}
                    disabled={toggleHideFollowers.isPending}
                    onChange={(event) => toggleHideFollowers.mutate(event.target.checked)}
                  />
                  Ocultar mi lista de seguidores
                </label>
              )}
              <div className="flex justify-end">
                <Button asChild variant="outline">
                  <Link to="/ajustes">Abrir ajustes</Link>
                </Button>
              </div>
            </div>
          )}
        </div>
      </section>

      <input
        ref={avatarInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) setAvatarCropFile(file);
          event.currentTarget.value = "";
        }}
      />
      <ImageCropDialog
        file={avatarCropFile}
        title="Ajusta tu foto de perfil"
        onOpenChange={(open) => { if (!open) setAvatarCropFile(null); }}
        onApply={(file) => { setAvatarCropFile(null); avatarUpload.mutate(file); }}
      />

      <section className="mt-8 space-y-8">
        {own && viewerId && (
          <CupidoStudioPanel userId={viewerId} followerCount={actualFollowerCount} />
        )}
        {own && viewerId && <CupidoGroupInvites userId={viewerId} />}
        {own && viewerId && creator?.is_gran_liga && <GranLigaGroups userId={viewerId} />}
        {own ? (
          <>
            <div className="grid grid-cols-3 border-y border-white/10" role="tablist" aria-label="Contenido del perfil">
              <button
                type="button"
                role="tab"
                aria-selected={profileTab === "posts"}
                onClick={() => setProfileTab("posts")}
                className={`flex min-h-12 items-center justify-center gap-2 border-b-2 px-2 text-xs transition sm:text-sm ${profileTab === "posts" ? "border-pink-300 text-pink-100" : "border-transparent text-muted-foreground hover:text-white"}`}
              >
                <Grid3X3 className="size-4" /> Publicaciones
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={profileTab === "saved"}
                onClick={() => setProfileTab("saved")}
                className={`flex min-h-12 items-center justify-center gap-2 border-b-2 px-2 text-xs transition sm:text-sm ${profileTab === "saved" ? "border-pink-300 text-pink-100" : "border-transparent text-muted-foreground hover:text-white"}`}
              >
                <Save className="size-4" /> Guardados
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={profileTab === "favorites"}
                onClick={() => setProfileTab("favorites")}
                className={`flex min-h-12 items-center justify-center gap-2 border-b-2 px-2 text-xs transition sm:text-sm ${profileTab === "favorites" ? "border-pink-300 text-pink-100" : "border-transparent text-muted-foreground hover:text-white"}`}
              >
                <Heart className="size-4" /> Favoritos
              </button>
            </div>
            {profileTab === "posts" ? (
              <div>
                <h2 className="mb-4 font-display text-xl text-white">Publicaciones de {displayName || "este perfil"}</h2>
                <WallFeed galleryOnly onlyUserId={profileId}
                  hideUpload={!own}
                  emptyText="Esta persona todavía no tiene fotos ni videos publicados."
                />
              </div>
            ) : profileTab === "saved" ? (
              <div>
                <h2 className="mb-4 font-display text-xl text-white">Guardados 🔖</h2>
                <WallFeed galleryOnly savedOnly
                  hideUpload
                  emptyText="Aún no guardaste publicaciones. Toca 🔖 en cualquier foto o video."
                />
              </div>
            ) : (
              <div>
                <h2 className="mb-4 font-display text-xl text-white">Favoritos ❤️</h2>
                <WallFeed galleryOnly likedOnly hideUpload emptyText="Todavía no marcaste publicaciones como favoritas." />
              </div>
            )}
          </>
        ) : (
          <div>
            <h2 className="mb-4 font-display text-xl text-white">Publicaciones de {displayName || "este perfil"}</h2>
            <WallFeed galleryOnly onlyUserId={profileId}
              hideUpload
              emptyText="Esta persona todavía no tiene fotos ni videos publicados."
            />
          </div>
        )}
      </section>
      {own && viewerId && <AvatarFrameShop open={frameShopOpen} onOpenChange={setFrameShopOpen} userId={viewerId} avatarUrl={avatarUrl} displayName={displayLabel} />}
      <footer className="mt-10 flex justify-center pb-4">
        <span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[11px] text-muted-foreground">
          Build v3.0 · {import.meta.env["VITE_BUILD_HASH"] || "local"}
        </span>
      </footer>
    </main>
  );
}
