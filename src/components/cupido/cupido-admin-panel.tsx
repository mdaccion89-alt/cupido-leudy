import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Eye, EyeOff, Gift, Loader2, ShieldCheck, Wallet, X, Youtube } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { VerifiedBadge } from "@/components/cupido/verified-badge";
import { VerificationVideoPreview } from "@/components/cupido/verification-video-preview";
import { AdminBoostedViewsEditor } from "@/components/cupido/admin-boosted-views-editor";
import { supabase } from "@/integrations/supabase/client";
import { countryFlag, countryName } from "@/lib/cupido";
import { useAuth } from "@/lib/auth-context";
import { SUPREME_ADMIN_EMAIL, createPost } from "@/lib/posts";
import { getYouTubeId, getYouTubeShortUrl } from "@/lib/youtube";

const LIVE_POSES = ["Frente", "Derecha", "Izquierda"];

type PaypalBusinessInput = {
  email: string;
  businessName: string;
  clientId: string;
  secret: string;
  mode: "sandbox" | "live";
};

type VerificationRow = {
  id: string;
  display_name: string;
  avatar_url: string;
  selfie_path: string;
  verification_frames: string[];
  country_code: string;
  verification_status: string;
  is_verified_blue: boolean;
  email?: string | null;
};

type VerificationVideoRow = {
  id: string;
  user_id: string;
  video_path: string;
  created_at: string;
  display_name: string;
  avatar_url: string;
};

type WithdrawalRow = {
  id: string;
  user_id: string;
  amount: number;
  country_code: string;
  method: string;
  account_details: string;
  status: string;
  created_at: string;
  daily_request_number: number;
  delivery_priority: string;
};

type GiftRow = {
  id: string;
  sender_id: string;
  receiver_id: string;
  gift_id: string;
  credits: number;
  cash_value: number;
  created_at: string;
};

const paypalSettingsDb = supabase as unknown as {
  from: (table: string) => any;
};

function paypalText(...values: unknown[]) {
  return values.find((value): value is string => typeof value === "string" && value.trim().length > 0)?.trim() ?? "";
}

export function CupidoAdminPanel() {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const canManagePaypal = session?.user.email?.trim().toLowerCase() === SUPREME_ADMIN_EMAIL;
  const [paypalConfig, setPaypalConfig] = useState<PaypalBusinessInput>({
    email: "",
    businessName: "",
    clientId: "",
    secret: "",
    mode: "live",
  });
  const [paypalSaved, setPaypalSaved] = useState(false);
  const [paypalError, setPaypalError] = useState("");
  const [showPaypalSecret, setShowPaypalSecret] = useState(false);
  const [youtubeLinks, setYoutubeLinks] = useState("");
  const [importingYoutube, setImportingYoutube] = useState(false);

  const updatePaypal = (patch: Partial<PaypalBusinessInput>) => {
    setPaypalSaved(false);
    setPaypalError("");
    setPaypalConfig((current) => ({ ...current, ...patch }));
  };

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["cupido-admin"] });
    void queryClient.invalidateQueries({ queryKey: ["paypal-checkout-config"] });
  };

  const adminVideos = useQuery({
    queryKey: ["cupido-admin", "boosted-videos"],
    enabled: canManagePaypal,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cupido_posts")
        .select("id,user_id,caption,views_count,boosted_views,created_at")
        .eq("kind", "video")
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      const authorIds = [...new Set((data ?? []).map((row) => row.user_id))];
      const authors = authorIds.length
        ? await supabase.from("cupido_public_profiles").select("id,display_name").in("id", authorIds)
        : { data: [], error: null };
      if (authors.error) throw authors.error;
      const names = new Map((authors.data ?? []).map((row) => [row.id, row.display_name]));
      return (data ?? []).map((row) => ({ ...row, author_name: names.get(row.user_id) ?? "Miembro de Cupido" }));
    },
  });
  const [adminVideoSearch, setAdminVideoSearch] = useState("");
  const filteredAdminVideos = (adminVideos.data ?? []).filter((video) => {
    const query = adminVideoSearch.trim().toLocaleLowerCase();
    return !query || `${video.author_name} ${video.caption ?? ""}`.toLocaleLowerCase().includes(query);
  });

  const verifications = useQuery({
    queryKey: ["cupido-admin", "verifications"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("creator_profiles")
        .select("id,display_name,avatar_url,selfie_path,verification_frames,country_code,verification_status,is_verified_blue")
        .eq("verification_status", "pending")
        .order("display_name");
      if (error) throw error;
      const emails = data?.length
        ? await supabase.from("profiles").select("id,email").in("id", data.map((row) => row.id))
        : { data: [], error: null };
      if (emails.error) throw emails.error;
      const map = new Map((emails.data ?? []).map((row) => [row.id, row.email]));
      return (data ?? []).map((row) => ({ ...row, email: map.get(row.id) ?? null })) as VerificationRow[];
    },
  });

  const verificationVideos = useQuery({
    queryKey: ["cupido-admin", "verification-videos"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cupido_face_verification_videos")
        .select("id,user_id,video_path,created_at")
        .eq("status", "pending")
        .order("created_at", { ascending: true });
      if (error) throw error;
      const ids = (data ?? []).map((row) => row.user_id);
      const profiles = ids.length
        ? await supabase.from("cupido_public_profiles").select("id,display_name,avatar_url").in("id", ids)
        : { data: [], error: null };
      if (profiles.error) throw profiles.error;
      const profileById = new Map((profiles.data ?? []).map((row) => [row.id, row]));
      return (data ?? []).map((row) => {
        const profile = profileById.get(row.user_id);
        return { ...row, display_name: profile?.display_name?.trim() || "Miembro de Cupido", avatar_url: profile?.avatar_url ?? "" };
      }) as VerificationVideoRow[];
    },
  });

  useEffect(() => {
    const channel = supabase
      .channel(("cupido-admin-verification-queue") + "-" + crypto.randomUUID())
      .on("postgres_changes", { event: "*", schema: "public", table: "creator_profiles" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "verifications"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_face_verification_videos" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "verification-videos"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_posts" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "boosted-videos"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_withdrawals" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "withdrawals"] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [queryClient]);

  const withdrawals = useQuery({
    queryKey: ["cupido-admin", "withdrawals"],
    enabled: true,
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("cupido_withdrawals")
          .select("id,user_id,amount,country_code,method,account_details,status,created_at,daily_request_number,delivery_priority")
          .eq("status", "pending")
          .order("created_at", { ascending: false });
        if (error) throw error;
        return (data ?? []) as WithdrawalRow[];
      } catch (error) {
        console.warn("[admin] No se pudieron cargar los retiros pendientes.", error);
        throw error;
      }
    },
  });

  const gifts = useQuery({
    queryKey: ["cupido-admin", "gifts"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cupido_gift_sends")
        .select("id,sender_id,receiver_id,gift_id,credits,cash_value,created_at")
        .order("created_at", { ascending: false })
        .limit(12);
      if (error) throw error;
      return (data ?? []) as GiftRow[];
    },
  });

  const paypal = useQuery({
    queryKey: ["cupido-admin", "paypal"],
    enabled: canManagePaypal,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      let result = await paypalSettingsDb.from("payment_settings")
        .select("business_name,paypal_business_name,paypal_email,admin_paypal_email,paypal_client_id,paypal_secret,paypal_mode")
        .eq("id", 1).maybeSingle();
      if (result.error) {
        result = await paypalSettingsDb.from("payment_settings")
          .select("paypal_business_name,paypal_email,paypal_client_id,paypal_secret,paypal_mode")
          .eq("id", 1).maybeSingle();
      }
      if (result.error) throw result.error;
      const row = result.data as Record<string, unknown> | null;
      const clientId = paypalText(row?.["paypal_client_id"], import.meta.env["VITE_PAYPAL_CLIENT_ID"]);
      const next = {
        email: paypalText(row?.["paypal_email"], row?.["admin_paypal_email"]),
        businessName: paypalText(row?.["business_name"], row?.["paypal_business_name"]),
        clientId,
        secret: paypalText(row?.["paypal_secret"]),
        mode: paypalText(row?.["paypal_mode"]) === "sandbox" ? "sandbox" as const : "live" as const,
        configured: Boolean(clientId),
        source: row?.["paypal_client_id"] ? "supabase" as const : clientId ? "environment" as const : "missing" as const,
      };
      setPaypalConfig({
        email: next.email,
        businessName: next.businessName,
        clientId: next.clientId,
        secret: next.secret,
        mode: next.mode,
      });
      return next;
    },
  });

  const reviewVerification = useMutation({
    mutationFn: async ({ userId, approve }: { userId: string; approve: boolean }) => {
      const { error } = await supabase.rpc("cupido_review_verification", {
        _user_id: userId,
        _approve: approve,
      });
      if (error) throw error;
    },
    onSuccess: (_data, variables) => {
      toast.success(variables.approve ? "Insignia azul aprobada." : "Verificación rechazada.");
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile", variables.userId] });
    },
    onError: (error) => {
      console.error("[admin] No se pudo revisar la verificación.", error);
      const details = error && typeof error === "object" && "message" in error ? String(error.message) : "Error desconocido de Supabase.";
      toast.error(`No se pudo revisar la verificación: ${details}`);
    },
  });

  const reviewVerificationVideo = useMutation({
    mutationFn: async ({ requestId, userId, approve }: { requestId: string; userId: string; approve: boolean }) => {
      const { error } = await supabase.rpc("cupido_review_face_verification_video", {
        _request: requestId,
        _approve: approve,
      });
      if (error) throw error;
    },
    onSuccess: (_data, variables) => {
      toast.success(variables.approve ? "Insignia azul habilitada y usuario notificado." : "Video rechazado y usuario notificado.");
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile", variables.userId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "No se pudo revisar el video."),
  });

  const reviewWithdrawal = useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) => {
      const { error } = await supabase.rpc("cupido_review_withdrawal", { _id: id, _approve: approve });
      if (error) throw error;
    },
    onSuccess: (_data, variables) => {
      toast.success(variables.approve ? "Marcado como pagado. Se envió la notificación." : "Retiro rechazado; saldo devuelto.");
      invalidate();
    },
    onError: () => toast.error("No se pudo revisar el retiro."),
  });

  const savePaypalConfig = useMutation({
    mutationFn: async () => {
      const email = paypalConfig.email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Escribe un correo PayPal válido.");
      const shared = {
        id: 1,
        paypal_email: email,
        admin_paypal_email: email,
        paypal_client_id: paypalConfig.clientId.trim(),
        paypal_secret: paypalConfig.secret.trim(),
        paypal_mode: paypalConfig.mode,
      };
      let result = await paypalSettingsDb.from("payment_settings").upsert({
        ...shared,
        business_name: paypalConfig.businessName.trim(),
        paypal_business_name: paypalConfig.businessName.trim(),
      }, { onConflict: "id" });
      if (result.error) {
        result = await paypalSettingsDb.from("payment_settings").upsert({
          id: 1,
          paypal_email: email,
          paypal_business_name: paypalConfig.businessName.trim(),
          paypal_client_id: paypalConfig.clientId.trim(),
          paypal_secret: paypalConfig.secret.trim(),
          paypal_mode: paypalConfig.mode,
        }, { onConflict: "id" });
      }
      if (result.error) throw result.error;
    },
    onSuccess: () => {
      setPaypalSaved(true);
      setPaypalError("");
      toast.success("PayPal Business guardado correctamente");
      void queryClient.invalidateQueries({ queryKey: ["paypal-checkout-config"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "paypal"] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "No se pudo guardar PayPal.";
      setPaypalError(message);
      toast.error(message);
    },
  });

  const selfieUrl = async (path: string) => {
    if (!path) return "";
    const { data } = await supabase.storage.from("cupido-private").createSignedUrl(path, 300);
    return data?.signedUrl ?? "";
  };

  const pendingYouTubeIds = [...new Set(
    youtubeLinks
      .split(/[\s,]+/)
      .map((token) => getYouTubeId(token))
      .filter((id): id is string => Boolean(id)),
  )];

  const importYouTubeShorts = async () => {
    const userId = session?.user.id;
    if (!userId) {
      toast.error("Inicia sesión para importar shorts.");
      return;
    }
    if (!pendingYouTubeIds.length) {
      toast.error("Pega al menos un enlace válido de YouTube Shorts.");
      return;
    }
    setImportingYoutube(true);
    let created = 0;
    const failed: string[] = [];
    try {
      for (const id of pendingYouTubeIds) {
        const url = getYouTubeShortUrl(id);
        if (!url) continue;
        try {
          await createPost({ userId, caption: "", title: "", url, kind: "video" });
          created += 1;
        } catch (error) {
          console.error("[admin] No se pudo importar el short de YouTube.", id, error);
          failed.push(id);
        }
      }
      if (created) {
        toast.success(created === 1 ? "Short publicado en el feed vertical." : `${created} shorts publicados en el feed vertical.`);
        setYoutubeLinks("");
        void queryClient.invalidateQueries({ queryKey: ["cupido-tiktok-feed"] });
        void queryClient.invalidateQueries({ queryKey: ["cupido-media"] });
      }
      if (failed.length) toast.error(`${failed.length} enlace(s) no se pudieron publicar.`);
    } finally {
      setImportingYoutube(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-red-400/25 bg-gradient-to-br from-red-500/[0.10] to-white/[0.02] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Youtube className="size-5 text-red-300" />
            <div>
              <h2 className="font-display text-lg text-white">Importar YouTube Shorts</h2>
              <p className="text-xs text-muted-foreground">Pega uno o varios enlaces (uno por línea) y publícalos todos de una vez en el feed vertical.</p>
            </div>
          </div>
          <span className="rounded-full bg-red-400/15 px-3 py-1 text-xs font-semibold text-red-200">
            {pendingYouTubeIds.length ? `${pendingYouTubeIds.length} enlace(s) detectados` : "Sin enlaces"}
          </span>
        </div>
        <textarea
          value={youtubeLinks}
          onChange={(event) => setYoutubeLinks(event.target.value)}
          rows={6}
          placeholder={"https://www.youtube.com/shorts/ID\nhttps://www.youtube.com/watch?v=ID\nhttps://youtu.be/ID"}
          className="mt-4 w-full resize-y rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-white placeholder:text-white/35 outline-none focus:border-red-300/40"
        />
        <p className="mt-2 text-[11px] text-muted-foreground">Detecta enlaces de shorts, watch y youtu.be. Los duplicados se publican una sola vez.</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button onClick={() => void importYouTubeShorts()} disabled={importingYoutube || !pendingYouTubeIds.length}>
            {importingYoutube ? <Loader2 className="size-4 animate-spin" /> : <Youtube className="size-4" />}
            {importingYoutube ? "Publicando..." : "Publicar todos"}
          </Button>
        </div>
      </section>
      {canManagePaypal && (
        <section id="cupido-paypal-live-settings" className="rounded-3xl border border-emerald-300/30 bg-gradient-to-br from-emerald-500/[0.08] to-white/[0.03] p-5 shadow-lg shadow-emerald-950/15">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Wallet className="size-5 text-emerald-300" />
              <div>
                <h2 className="font-display text-lg text-white">Configuración de Pagos PayPal Business Live</h2>
                <p className="text-xs text-muted-foreground">Credenciales privadas; solo el Admin Supremo puede verlas y editarlas.</p>
              </div>
            </div>
            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${paypal.data?.configured ? "bg-emerald-400/15 text-emerald-200" : "bg-amber-400/15 text-amber-200"}`}>
              {paypal.isLoading ? "Leyendo configuración…" : paypal.data?.configured ? `Activo · ${paypal.data.source === "environment" ? "variables de entorno" : "Supabase"}` : "Sin configurar"}
            </span>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            La tienda usa primero las credenciales guardadas en Supabase y recurre a <code>PAYPAL_CLIENT_ID</code> / <code>PAYPAL_SECRET</code> del servidor cuando corresponda. El secreto nunca se entrega a la tienda.
          </p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="cupido-paypal-business">Nombre del negocio</Label>
              <Input id="cupido-paypal-business" value={paypalConfig.businessName} onChange={(event) => updatePaypal({ businessName: event.target.value })} placeholder="Cupido Leudy" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cupido-paypal-email">Correo Business</Label>
              <Input id="cupido-paypal-email" type="email" value={paypalConfig.email} onChange={(event) => updatePaypal({ email: event.target.value })} placeholder="pagos@cupidoleudy.com" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cupido-paypal-client">PAYPAL_CLIENT_ID Live</Label>
              <Input id="cupido-paypal-client" autoComplete="off" value={paypalConfig.clientId} onChange={(event) => updatePaypal({ clientId: event.target.value })} placeholder="Client ID de la aplicación PayPal Live" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cupido-paypal-secret">PAYPAL_SECRET Live</Label>
              <div className="flex gap-2">
                <Input id="cupido-paypal-secret" type={showPaypalSecret ? "text" : "password"} autoComplete="new-password" value={paypalConfig.secret} onChange={(event) => updatePaypal({ secret: event.target.value })} placeholder="Secreto de la aplicación PayPal Live" />
                <Button type="button" variant="outline" size="icon" aria-label={showPaypalSecret ? "Ocultar secreto" : "Mostrar secreto"} onClick={() => setShowPaypalSecret((visible) => !visible)}>
                  {showPaypalSecret ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="cupido-paypal-mode">Entorno de cobro</Label>
              <select id="cupido-paypal-mode" value={paypalConfig.mode} onChange={(event) => updatePaypal({ mode: event.target.value === "sandbox" ? "sandbox" : "live" })} className="h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm">
                <option value="live">Live (producción)</option>
                <option value="sandbox">Sandbox (pruebas)</option>
              </select>
            </div>
          </div>
          {(paypal.isError || paypalError) && <p className="mt-3 break-words text-xs text-red-300" role="alert">{paypalError || (paypal.error instanceof Error ? paypal.error.message : "No se pudo leer la configuración PayPal.")}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button disabled={savePaypalConfig.isPending || paypal.isLoading} onClick={() => savePaypalConfig.mutate()}>
              {savePaypalConfig.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Guardar y activar PayPal Business
            </Button>
            {paypalSaved && <p className="text-sm font-medium text-emerald-300">Credenciales guardadas; la tienda ya puede verificar los paquetes y acreditar pagos confirmados.</p>}
          </div>
        </section>
      )}
      {canManagePaypal && <section className="rounded-3xl border border-amber-300/20 bg-amber-500/[0.05] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg text-white">Editar / sumar vistas de impulso</h2>
            <p className="text-xs text-muted-foreground">El contador público suma vistas reales e impulsadas; el impulso no cuenta para monetización.</p>
          </div>
          <Input value={adminVideoSearch} onChange={(event) => setAdminVideoSearch(event.target.value)} placeholder="Buscar por creador o descripción" className="h-10 w-full sm:max-w-xs" aria-label="Buscar video para editar vistas" />
        </div>
        {adminVideos.isError && <p role="alert" className="mt-3 text-sm text-rose-200">{adminVideos.error instanceof Error ? adminVideos.error.message : "No se pudo cargar el catálogo de videos."}</p>}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filteredAdminVideos.map((video) => (
            <article key={video.id} className="min-w-0 rounded-2xl border border-white/10 bg-black/20 p-3">
              <p className="truncate text-sm font-semibold text-white">{video.author_name}</p>
              <p className="mt-1 line-clamp-2 min-h-8 break-words text-xs text-white/60">{video.caption || "Video sin descripción"}</p>
              <p className="mt-2 text-[11px] text-white/75">{Number(video.views_count ?? 0).toLocaleString("es")} reales + {Number(video.boosted_views ?? 0).toLocaleString("es")} impulso</p>
              <AdminBoostedViewsEditor
                postId={video.id}
                boostedViews={Number(video.boosted_views ?? 0)}
                className="mt-2"
                onSaved={() => {
                  void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "boosted-videos"] });
                  void queryClient.invalidateQueries({ queryKey: ["cupido-tiktok-feed"] });
                }}
              />
            </article>
          ))}
          {!adminVideos.isLoading && !filteredAdminVideos.length && <p className="col-span-full py-5 text-center text-sm text-muted-foreground">No hay videos que coincidan.</p>}
        </div>
      </section>}
      <section className="rounded-3xl border border-sky-400/20 bg-sky-500/[0.06] p-5">
        <div className="flex items-center gap-3">
          <ShieldCheck className="size-5 text-sky-300" />
          <div>
            <h2 className="font-display text-lg text-white">Mensajes · videos para habilitar insignia</h2>
            <p className="text-xs text-muted-foreground">Videos faciales recibidos para revisión del Administrador Oficial.</p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {(verificationVideos.data ?? []).map((row) => (
            <div key={row.id} className="rounded-2xl border border-white/10 bg-black/20 p-4">
              <div className="mb-3 flex items-center gap-3">
                <img src={row.avatar_url || "/favicon.ico"} alt="" className="size-10 rounded-full object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">{row.display_name}</p>
                  <p className="text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString("es")}</p>
                </div>
              </div>
              <VerificationVideoPreview path={row.video_path} />
              <div className="mt-3 flex gap-2">
                <Button size="sm" className="flex-1" disabled={reviewVerificationVideo.isPending} onClick={() => reviewVerificationVideo.mutate({ requestId: row.id, userId: row.user_id, approve: true })}>
                  <Check className="size-4" /> Aceptar
                </Button>
                <Button size="sm" variant="glass" className="flex-1" disabled={reviewVerificationVideo.isPending} onClick={() => reviewVerificationVideo.mutate({ requestId: row.id, userId: row.user_id, approve: false })}>
                  <X className="size-4" /> Rechazar
                </Button>
              </div>
            </div>
          ))}
          {!verificationVideos.isLoading && !verificationVideos.data?.length && <p className="text-sm text-muted-foreground">No hay videos de verificación pendientes.</p>}
        </div>
      </section>
      <section className="rounded-3xl border border-pink-400/20 bg-pink-500/[0.06] p-5">
        <div className="flex items-center gap-3">
          <ShieldCheck className="size-5 text-pink-300" />
          <div>
            <h2 className="font-display text-lg text-white">Selfies pendientes / Revisiones</h2>
            <p className="text-xs text-muted-foreground">
              Revisa la selfie o capturas faciales de cada usuario y decide quién recibe la insignia azul.
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {(verifications.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay verificaciones pendientes.</p>
          ) : (
            verifications.data!.map((row) => (
              <div key={row.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <div className="flex items-center gap-3">
                  <div className="flex size-12 items-center justify-center overflow-hidden rounded-full bg-pink-500/20 text-sm text-pink-100">
                    {row.avatar_url ? (
                      <img src={row.avatar_url} alt="" className="size-full object-cover" />
                    ) : (
                      row.display_name.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1 truncate text-sm font-medium text-white">
                      {row.display_name}
                      <VerifiedBadge email={row.email} verified={row.is_verified_blue} className="size-4" />
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {countryFlag(row.country_code)} {countryName(row.country_code)}
                    </p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  {((row.verification_frames ?? []).length === 3 ? row.verification_frames : [row.selfie_path]).map(
                    (path, index) => (
                      <div key={`${row.id}-${index}`}>
                        <p className="mb-1 text-center text-[11px] text-sky-200">
                          {LIVE_POSES[index] ?? "Captura"}
                        </p>
                        <SelfiePreview path={path} load={selfieUrl} compact />
                      </div>
                    ),
                  )}
                </div>
                <div className="mt-3 flex gap-2">
                  <Button
                    size="sm"
                    className="flex-1"
                    disabled={reviewVerification.isPending}
                    onClick={() => reviewVerification.mutate({ userId: row.id, approve: true })}
                  >
                    <Check className="size-4" /> Aprobar
                  </Button>
                  <Button
                    size="sm"
                    variant="glass"
                    className="flex-1"
                    disabled={reviewVerification.isPending}
                    onClick={() => reviewVerification.mutate({ userId: row.id, approve: false })}
                  >
                    <X className="size-4" /> Rechazar
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-3xl border border-amber-400/20 bg-amber-500/[0.06] p-5">
        <div className="flex items-center gap-3">
          <Wallet className="size-5 text-amber-300" />
          <div>
            <h2 className="font-display text-lg text-white">Retiros pendientes</h2>
            <p className="text-xs text-muted-foreground">Saldo generado por regalos recibidos.</p>
          </div>
        </div>
        <div className="mt-4 space-y-3">
          {withdrawals.isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando retiros pendientes…</p>
          ) : withdrawals.isError ? (
            <p role="alert" className="text-sm text-rose-300">No se pudieron cargar los retiros. Revisa los permisos y el esquema de Supabase.</p>
          ) : (withdrawals.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay retiros pendientes.</p>
          ) : (
            withdrawals.data!.map((row) => (
              <div
                key={row.id}
                className="w-full max-w-full overflow-x-hidden rounded-2xl border border-white/10 bg-white/[0.03] p-4"
              >
                <div className="min-w-0 break-words">
                  <p className="text-sm font-medium text-white">
                    US${Number(row.amount).toFixed(2)} · {row.method}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {countryFlag(row.country_code)} {countryName(row.country_code)}
                  </p>
                  <p className="mt-1 text-xs font-medium text-amber-200">
                    {row.delivery_priority === "additional_1_2_days"
                      ? `⏳ Retiros adicionales del día: entrega estimada de 1 a 2 días · solicitud ${row.daily_request_number}`
                      : "⚡ Primer retiro: se procesa y paga hoy mismo"}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-white/80">
                    Destino: {row.account_details}
                  </p>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={reviewWithdrawal.isPending}
                    onClick={() => reviewWithdrawal.mutate({ id: row.id, approve: true })}
                  >
                    <Check className="size-4" /> Pagar
                  </Button>
                  <Button
                    size="sm"
                    variant="glass"
                    disabled={reviewWithdrawal.isPending}
                    onClick={() => reviewWithdrawal.mutate({ id: row.id, approve: false })}
                  >
                    <X className="size-4" /> Rechazar
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-5">
          <div className="flex items-center gap-3">
            <Gift className="size-5 text-violet-300" />
            <h2 className="font-display text-lg text-white">Últimos regalos</h2>
          </div>
          <div className="mt-4 space-y-2">
            {(gifts.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">Aún no hay regalos enviados.</p>
            ) : (
              gifts.data!.map((gift) => (
                <div key={gift.id} className="flex justify-between gap-3 rounded-xl bg-black/20 px-3 py-2 text-xs">
                  <span className="truncate text-muted-foreground">
                    {gift.gift_id} · {gift.sender_id.slice(0, 8)} → {gift.receiver_id.slice(0, 8)}
                  </span>
                  <span className="shrink-0 text-white">
                    {gift.credits.toLocaleString("es")} cr · US${Number(gift.cash_value).toFixed(2)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function SelfiePreview({
  path,
  load,
  compact = false,
}: {
  path: string;
  load: (path: string) => Promise<string>;
  compact?: boolean;
}) {
  const [url, setUrl] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!path || ready) return;
    setReady(true);
    void load(path).then(setUrl);
  }, [path, ready, load]);

  return (
    <div className={`${compact ? "h-24" : "mt-3 h-32"} flex items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/30`}>
      {url ? (
        <img src={url} alt="Selfie de verificación" className="h-full object-contain" />
      ) : (
        <span className="px-3 text-center text-xs text-muted-foreground">
          {path ? "Selfie privada disponible para revisión." : "El usuario no envió selfie."}
        </span>
      )}
    </div>
  );
}
