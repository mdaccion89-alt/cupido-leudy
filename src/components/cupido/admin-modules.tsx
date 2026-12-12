import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image, Loader2, Plus, Save, Search, Trash2, Type, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { compressImageFile, safeExtension, uploadPublicImage } from "@/lib/storage";
import type { SiteBackground } from "@/lib/studio.functions";

const adminDb = supabase as unknown as {
  from: (table: string) => any;
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  auth: { getUser: () => Promise<{ data: { user: { id: string } | null } }> };
};

type CustomSections = Record<string, unknown>;

async function readCustomSections(): Promise<CustomSections> {
  const { data, error } = await adminDb.from("site_settings").select("custom_sections").eq("id", 1).maybeSingle();
  if (error) throw error;
  const sections = data?.custom_sections;
  return sections && typeof sections === "object" && !Array.isArray(sections) ? sections as CustomSections : {};
}

async function writeCustomSections(patch: CustomSections): Promise<void> {
  const current = await readCustomSections();
  const { error } = await adminDb
    .from("site_settings")
    .update({ custom_sections: { ...current, ...patch } })
    .eq("id", 1);
  if (error) throw error;
}

async function safeRead<T>(name: string, run: () => Promise<{ data: T | null; error: { message: string } | null }>, fallback: T): Promise<T> {
  try {
    const result = await run();
    if (result.error) throw result.error;
    return result.data ?? fallback;
  } catch (error) {
    console.warn(`[admin-audit] No se pudo cargar ${name}.`, error);
    return fallback;
  }
}

type AuditProfile = {
  id: string;
  email: string | null;
  display_name: string | null;
  full_name: string | null;
  withdrawable_balance: number | null;
  coins: number | null;
  credits: number | null;
  credits_balance: number | null;
};
type AuditCredit = { user_id: string; balance: number | null };
type AuditLogin = { user_id: string; country_code: string | null; last_ip: string | null; device_info: string | null };
type AuditWithdrawal = {
  id: string;
  user_id: string;
  amount: number;
  status: string;
  method: string | null;
  country_code: string | null;
  created_at: string;
};
type AuditOwner = { user_id: string };

type AuditRow = {
  userId: string;
  email: string;
  name: string;
  coins: number;
  withdrawable: number;
  paidUsd: number;
  pendingUsd: number;
  offerwalls: number;
  games: number;
  country: string;
  lastIp: string;
  device: string;
  withdrawals: AuditWithdrawal[];
};

function statusLabel(status: string): string {
  if (status === "pagado" || status === "approved") return "Pagado";
  if (status === "rejected") return "Rechazado";
  return "Pendiente";
}

export function WithdrawalAuditPanel() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);

  const audit = useQuery({
    queryKey: ["cupido-admin", "audit"],
    queryFn: async (): Promise<AuditRow[]> => {
      const [profiles, credits, logins, withdrawals, offerwalls, games] = await Promise.all([
        safeRead<AuditProfile[]>("los perfiles", () => adminDb
          .from("profiles")
          .select("id,email,display_name,full_name,withdrawable_balance,coins,credits,credits_balance")
          .order("created_at", { ascending: false })
          .limit(500), []),
        safeRead<AuditCredit[]>("los saldos", () => adminDb.from("user_credits").select("user_id,balance").limit(2000), []),
        safeRead<AuditLogin[]>("los accesos", () => adminDb
          .from("cupido_login_metadata")
          .select("user_id,country_code,last_ip,device_info")
          .limit(2000), []),
        safeRead<AuditWithdrawal[]>("los retiros", () => adminDb
          .from("cupido_withdrawals")
          .select("id,user_id,amount,status,method,country_code,created_at")
          .order("created_at", { ascending: false })
          .limit(1000), []),
        safeRead<AuditOwner[]>("las ofertas completadas", () => adminDb
          .from("offerwall_completions")
          .select("user_id")
          .limit(5000), []),
        safeRead<AuditOwner[]>("los juegos", () => adminDb
          .from("credit_transactions")
          .select("user_id")
          .like("reason", "Juego:%")
          .limit(5000), []),
      ]);

      const creditsByUser = new Map(credits.map((row) => [row.user_id, Number(row.balance ?? 0)]));
      const loginByUser = new Map(logins.map((row) => [row.user_id, row]));
      const withdrawalsByUser = new Map<string, AuditWithdrawal[]>();
      for (const row of withdrawals) {
        withdrawalsByUser.set(row.user_id, [...(withdrawalsByUser.get(row.user_id) ?? []), row]);
      }
      const countByUser = (rows: AuditOwner[]) => {
        const counts = new Map<string, number>();
        for (const row of rows) counts.set(row.user_id, (counts.get(row.user_id) ?? 0) + 1);
        return counts;
      };
      const offerwallCounts = countByUser(offerwalls);
      const gameCounts = countByUser(games);

      return profiles.map((profile) => {
        const rows = withdrawalsByUser.get(profile.id) ?? [];
        const login = loginByUser.get(profile.id);
        return {
          userId: profile.id,
          email: profile.email ?? "",
          name: profile.display_name || profile.full_name || "Usuario",
          coins: creditsByUser.get(profile.id) ?? Number(profile.coins ?? profile.credits_balance ?? profile.credits ?? 0),
          withdrawable: Number(profile.withdrawable_balance ?? 0),
          paidUsd: rows.filter((row) => row.status === "pagado" || row.status === "approved").reduce((sum, row) => sum + Number(row.amount ?? 0), 0),
          pendingUsd: rows.filter((row) => row.status !== "pagado" && row.status !== "approved" && row.status !== "rejected").reduce((sum, row) => sum + Number(row.amount ?? 0), 0),
          offerwalls: offerwallCounts.get(profile.id) ?? 0,
          games: gameCounts.get(profile.id) ?? 0,
          country: login?.country_code ?? "",
          lastIp: login?.last_ip ?? "",
          device: login?.device_info ?? "",
          withdrawals: rows,
        };
      });
    },
  });

  useEffect(() => {
    const channel = adminDb
      .channel(`cupido-admin-audit-${crypto.randomUUID()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => { void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "audit"] }); })
      .on("postgres_changes", { event: "*", schema: "public", table: "user_credits" }, () => { void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "audit"] }); })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_withdrawals" }, () => { void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "audit"] }); })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_login_metadata" }, () => { void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "audit"] }); })
      .on("postgres_changes", { event: "*", schema: "public", table: "offerwall_completions" }, () => { void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "audit"] }); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [queryClient]);

  const rows = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    const data = audit.data ?? [];
    return term
      ? data.filter((row) => `${row.name} ${row.email} ${row.country} ${row.lastIp} ${row.device}`.toLocaleLowerCase().includes(term))
      : data;
  }, [audit.data, search]);

  return (
    <section className="panel grain w-full max-w-full min-w-0 space-y-4 overflow-x-hidden p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">Auditoría de usuarios y retiros</h2>
          <p className="mt-1 text-xs text-muted-foreground">Saldo, tareas, retiros, IP y dispositivo en tiempo real.</p>
        </div>
        <span className="rounded-full border border-white/10 px-3 py-1 text-xs text-muted-foreground">{rows.length} cuentas</span>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar por nombre, correo, país, IP o dispositivo"
          className="h-11 w-full rounded-xl pl-9"
        />
      </div>
      {audit.isLoading && <p className="py-8 text-center text-sm text-muted-foreground">Cargando auditoría…</p>}
      {audit.isError && <p role="alert" className="rounded-xl border border-rose-300/20 bg-rose-400/5 p-3 text-sm text-rose-100">No se pudo cargar la auditoría.</p>}
      <div className="space-y-2">
        {rows.map((row) => {
          const open = expanded === row.userId;
          return (
            <article key={row.userId} className="min-w-0 rounded-2xl border border-white/10 bg-black/20">
              <button
                type="button"
                onClick={() => setExpanded(open ? null : row.userId)}
                className="grid w-full grid-cols-2 gap-3 p-3 text-left sm:grid-cols-5"
              >
                <div className="col-span-2 sm:col-span-2">
                  <p className="truncate text-sm font-semibold text-white">{row.name}</p>
                  <p className="break-all text-xs text-muted-foreground">{row.email || "Sin correo"}</p>
                  <p className="mt-1 text-[11px] text-white/50">{row.country || "—"} · {row.lastIp || "sin IP"}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-amber-200/70">Monedas</p>
                  <p className="text-sm font-bold text-amber-100">{row.coins.toLocaleString("es")}</p>
                  <p className="text-[11px] text-emerald-200">US${row.withdrawable.toFixed(2)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-sky-200/70">Tareas</p>
                  <p className="text-sm font-bold text-sky-100">{row.offerwalls + row.games}</p>
                  <p className="text-[11px] text-white/50">{row.offerwalls} ofertas · {row.games} juegos</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-fuchsia-200/70">Retiros</p>
                  <p className="text-sm font-bold text-white">US${row.paidUsd.toFixed(2)}</p>
                  <p className="text-[11px] text-amber-200">Pendiente US${row.pendingUsd.toFixed(2)}</p>
                </div>
              </button>
              {open && (
                <div className="space-y-3 border-t border-white/10 p-3">
                  <p className="break-all text-xs text-white/60"><span className="text-white/40">Dispositivo:</span> {row.device || "No registrado"}</p>
                  <div>
                    <p className="mb-2 text-xs font-semibold text-white/70">Historial de retiros</p>
                    {!row.withdrawals.length && <p className="text-xs text-muted-foreground">Sin retiros registrados.</p>}
                    <div className="space-y-1">
                      {row.withdrawals.map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2">
                          <div>
                            <p className="text-sm text-white">US${Number(item.amount).toFixed(2)}</p>
                            <p className="text-[11px] text-muted-foreground">{item.method ?? "—"} · {item.country_code ?? "—"} · {new Date(item.created_at).toLocaleString("es")}</p>
                          </div>
                          <Badge variant={item.status === "pagado" || item.status === "approved" ? "default" : item.status === "rejected" ? "destructive" : "secondary"}>
                            {statusLabel(item.status)}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </article>
          );
        })}
        {!audit.isLoading && !rows.length && <p className="py-8 text-center text-sm text-muted-foreground">No hay cuentas que coincidan.</p>}
      </div>
    </section>
  );
}

const DEFAULT_BACKGROUND: SiteBackground = { kind: "color", value: "", overlay: 40, enabled: false };

export function LiveBackgroundCard() {
  const queryClient = useQueryClient();
  const [background, setBackground] = useState<SiteBackground>(DEFAULT_BACKGROUND);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const loaded = useQuery({
    queryKey: ["cupido-admin", "background"],
    queryFn: async () => {
      const sections = await readCustomSections();
      const raw = sections.background as Partial<SiteBackground> | undefined;
      return {
        kind: raw?.kind === "image" ? "image" as const : "color" as const,
        value: typeof raw?.value === "string" ? raw.value : "",
        overlay: Math.min(90, Math.max(0, Number(raw?.overlay ?? 40))),
        enabled: raw?.enabled === true,
      } satisfies SiteBackground;
    },
  });

  useEffect(() => {
    if (loaded.data) setBackground(loaded.data);
  }, [loaded.data]);

  const save = useMutation({
    mutationFn: () => writeCustomSections({ background }),
    onSuccess: () => {
      toast.success("Fondo en vivo actualizado.");
      void queryClient.invalidateQueries({ queryKey: ["site-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "background"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "No se pudo guardar el fondo."),
  });

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Selecciona un archivo de imagen.");
      return;
    }
    setUploading(true);
    try {
      const { data: authData } = await adminDb.auth.getUser();
      if (!authData.user) throw new Error("Inicia sesión para subir la imagen.");
      const compressed = await compressImageFile(file);
      const extension = safeExtension(compressed.name, "jpg");
      const { url } = await uploadPublicImage(authData.user.id, compressed, "site-background", extension);
      setBackground((current) => ({ ...current, kind: "image", value: url, enabled: true }));
      toast.success("Imagen subida. Guarda para publicarla.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo subir la imagen.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <section className="panel grain space-y-4 p-6">
      <div className="flex items-center gap-2">
        <Image className="size-5 text-fuchsia-300" />
        <div>
          <h2 className="font-semibold">Fondo en vivo</h2>
          <p className="text-xs text-muted-foreground">Se aplica a toda la app para todos los usuarios.</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>Tipo de fondo</Label>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant={background.kind === "color" ? "hero" : "outline"} onClick={() => setBackground((current) => ({ ...current, kind: "color" }))}>Color</Button>
            <Button type="button" variant={background.kind === "image" ? "hero" : "outline"} onClick={() => setBackground((current) => ({ ...current, kind: "image" }))}>Imagen</Button>
          </div>
        </div>
        <div className="space-y-2">
          <Label>{background.kind === "image" ? "URL de la imagen" : "Color de fondo"}</Label>
          {background.kind === "image" ? (
            <div className="flex gap-2">
              <Input value={background.value} onChange={(event) => setBackground((current) => ({ ...current, value: event.target.value }))} placeholder="https://…" />
              <Button type="button" size="icon" variant="glass" disabled={uploading} onClick={() => fileInput.current?.click()}>
                {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              </Button>
              <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={(event) => upload(event.target.files?.[0])} />
            </div>
          ) : (
            <Input type="color" value={background.value || "#0b0616"} onChange={(event) => setBackground((current) => ({ ...current, value: event.target.value }))} className="h-10 w-full cursor-pointer" />
          )}
        </div>
        <div className="space-y-2">
          <Label>Opacidad del velo ({background.overlay}%)</Label>
          <input
            type="range"
            min={0}
            max={90}
            value={background.overlay}
            onChange={(event) => setBackground((current) => ({ ...current, overlay: Number(event.target.value) }))}
            className="w-full"
          />
        </div>
        <div className="space-y-2">
          <Label>Estado</Label>
          <Button type="button" variant={background.enabled ? "hero" : "outline"} onClick={() => setBackground((current) => ({ ...current, enabled: !current.enabled }))}>
            {background.enabled ? "Activo" : "Desactivado"}
          </Button>
        </div>
      </div>
      <div
        className="h-32 rounded-2xl border border-white/10 bg-cover bg-center"
        style={{
          backgroundColor: background.kind === "color" ? (background.value || "#0b0616") : undefined,
          backgroundImage: background.kind === "image" && background.value ? `url("${background.value}")` : undefined,
        }}
      >
        <div className="flex h-full items-center justify-center rounded-2xl" style={{ backgroundColor: `rgba(0,0,0,${background.overlay / 100})` }}>
          <span className="text-xs text-white/70">Vista previa del fondo</span>
        </div>
      </div>
      <Button variant="hero" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} Guardar fondo
      </Button>
    </section>
  );
}

type CupidoTask = {
  id: string;
  label: string;
  reward: number;
  url: string;
  description: string;
  enabled: boolean;
};

export function TasksAdminCard() {
  const queryClient = useQueryClient();
  const [tasks, setTasks] = useState<CupidoTask[]>([]);

  const loaded = useQuery({
    queryKey: ["cupido-admin", "tasks"],
    queryFn: async () => {
      const sections = await readCustomSections();
      const raw = Array.isArray(sections.tasks) ? sections.tasks : [];
      return raw
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item, index) => ({
          id: typeof item.id === "string" && item.id ? item.id : `task-${index + 1}`,
          label: typeof item.label === "string" ? item.label : "Tarea",
          reward: Number(item.reward ?? 0),
          url: typeof item.url === "string" ? item.url : "",
          description: typeof item.description === "string" ? item.description : "",
          enabled: item.enabled !== false,
        } satisfies CupidoTask));
    },
  });

  useEffect(() => {
    if (loaded.data) setTasks(loaded.data);
  }, [loaded.data]);

  const save = useMutation({
    mutationFn: () => writeCustomSections({ tasks }),
    onSuccess: () => {
      toast.success("Tareas y ofertas actualizadas.");
      void queryClient.invalidateQueries({ queryKey: ["site-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "tasks"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "No se pudieron guardar las tareas."),
  });

  const updateTask = (id: string, patch: Partial<CupidoTask>) => {
    setTasks((current) => current.map((task) => task.id === id ? { ...task, ...patch } : task));
  };

  const addTask = () => {
    setTasks((current) => [
      ...current,
      {
        id: `task-${Date.now().toString(36)}`,
        label: "",
        reward: 0,
        url: "",
        description: "",
        enabled: true,
      },
    ]);
  };

  return (
    <section className="panel grain mt-6 space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Tareas y offerwalls</h2>
          <p className="text-xs text-muted-foreground">Activa, edita o elimina las tareas que ven los usuarios.</p>
        </div>
        <Button type="button" size="sm" variant="glass" onClick={addTask}>
          <Plus className="size-4" /> Agregar tarea
        </Button>
      </div>
      {loaded.isLoading && <p className="text-sm text-muted-foreground">Cargando tareas…</p>}
      {!tasks.length && !loaded.isLoading && (
        <p className="rounded-xl border border-white/10 bg-black/20 p-4 text-sm text-muted-foreground">No hay tareas configuradas. Agrega la primera.</p>
      )}
      <div className="space-y-3">
        {tasks.map((task) => (
          <article key={task.id} className="space-y-3 rounded-2xl border border-white/10 bg-black/20 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Título</Label>
                <Input value={task.label} onChange={(event) => updateTask(task.id, { label: event.target.value })} placeholder="Ej. Completa una oferta" />
              </div>
              <div className="space-y-2">
                <Label>Recompensa (monedas)</Label>
                <Input type="number" min={0} value={task.reward} onChange={(event) => updateTask(task.id, { reward: Number(event.target.value) })} />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Enlace</Label>
                <Input value={task.url} onChange={(event) => updateTask(task.id, { url: event.target.value })} placeholder="https://… o /juegos" />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Descripción</Label>
                <Textarea value={task.description} onChange={(event) => updateTask(task.id, { description: event.target.value })} maxLength={400} />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" size="sm" variant={task.enabled ? "hero" : "outline"} onClick={() => updateTask(task.id, { enabled: !task.enabled })}>
                {task.enabled ? "Activa" : "Inactiva"}
              </Button>
              <Button type="button" size="sm" variant="destructive" onClick={() => setTasks((current) => current.filter((item) => item.id !== task.id))}>
                <Trash2 className="size-4" /> Eliminar
              </Button>
            </div>
          </article>
        ))}
      </div>
      <Button variant="hero" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} Guardar tareas
      </Button>
    </section>
  );
}

export const GOOGLE_FONTS = [
  "Inter", "Poppins", "Montserrat", "Roboto", "Open Sans", "Lato", "Oswald",
  "Raleway", "Nunito", "Playfair Display", "Merriweather", "Rubik", "Work Sans",
  "Quicksand", "Bebas Neue", "Anton", "Lobster", "Pacifico", "Orbitron",
  "Rajdhani", "Exo 2", "Space Grotesk", "Syne", "Plus Jakarta Sans", "DM Sans",
  "Manrope", "Outfit", "Sora", "Urbanist", "Lexend", "Figtree", "Chakra Petch",
  "Audiowide", "Press Start 2P", "Permanent Marker", "Caveat", "Dancing Script",
  "Great Vibes", "Cinzel", "Cormorant Garamond", "Libre Baskerville",
  "DM Serif Display", "Abril Fatface", "Righteous", "Fredoka", "Comfortaa",
  "Varela Round", "Kanit", "Titillium Web", "Barlow", "Mulish", "Karla",
  "Josefin Sans", "Arvo", "Bitter", "Crimson Text",
] as const;

type Appearance = { fontFamily: string; fontScale: number };
const DEFAULT_APPEARANCE: Appearance = { fontFamily: "Figtree", fontScale: 100 };

export function AppearanceAdminCard() {
  const queryClient = useQueryClient();
  const [appearance, setAppearance] = useState<Appearance>(DEFAULT_APPEARANCE);

  const loaded = useQuery({
    queryKey: ["cupido-admin", "appearance"],
    queryFn: async () => {
      const sections = await readCustomSections();
      const raw = sections.appearance as Partial<Appearance> | undefined;
      const requested = typeof raw?.fontFamily === "string" && raw.fontFamily.trim() ? raw.fontFamily.trim() : "Figtree";
      const fontFamily = (GOOGLE_FONTS as readonly string[]).includes(requested) ? requested : "Figtree";
      return {
        fontFamily,
        fontScale: Math.min(130, Math.max(85, Number(raw?.fontScale ?? 100))),
      } satisfies Appearance;
    },
  });

  useEffect(() => {
    if (loaded.data) setAppearance(loaded.data);
  }, [loaded.data]);

  const save = useMutation({
    mutationFn: () => writeCustomSections({ appearance }),
    onSuccess: () => {
      toast.success("Tipografia actualizada para toda la app.");
      void queryClient.invalidateQueries({ queryKey: ["site-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "appearance"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "No se pudo guardar la tipografia."),
  });

  return (
    <section className="panel grain mt-6 space-y-4 p-6">
      <div className="flex items-center gap-2">
        <Type className="size-5 text-fuchsia-300" />
        <div>
          <h2 className="font-semibold">Tipografia global</h2>
          <p className="text-xs text-muted-foreground">Fuente y tamano base para toda la aplicacion.</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>Fuente</Label>
          <select
            value={appearance.fontFamily}
            onChange={(event) => setAppearance((current) => ({ ...current, fontFamily: event.target.value }))}
            className="h-10 w-full rounded-md border border-white/10 bg-black/40 px-3 text-sm text-white outline-none focus:border-fuchsia-300/50"
          >
            {GOOGLE_FONTS.map((font) => <option key={font} value={font}>{font}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <Label>Tamano base ({appearance.fontScale}%)</Label>
          <input
            type="range"
            min={85}
            max={130}
            step={1}
            value={appearance.fontScale}
            onChange={(event) => setAppearance((current) => ({ ...current, fontScale: Number(event.target.value) }))}
            className="w-full"
          />
          <p className="text-xs text-muted-foreground">100% = 16 px. Se aplica a toda la interfaz.</p>
        </div>
      </div>
      <div
        className="rounded-2xl border border-white/10 bg-black/30 p-5 text-white"
        style={{
          fontFamily: `"${appearance.fontFamily}", sans-serif`,
          fontSize: `${(1.6 * appearance.fontScale / 100).toFixed(2)}rem`,
        }}
      >
        Cupido Leudy
        <p className="mt-1 opacity-70" style={{ fontSize: `${(0.9 * appearance.fontScale / 100).toFixed(2)}rem` }}>
          Asi se vera el texto en la app con {appearance.fontFamily}.
        </p>
      </div>
      <Button variant="hero" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} Guardar tipografia
      </Button>
    </section>
  );
}

type ProviderBrand = { name: string; description: string; logoUrl: string; enabled: boolean };
const PROVIDER_FIELDS = ["cpalead", "theoremreach", "cpx", "monetag"] as const;

const DEFAULT_PROVIDER_BRANDS: Record<string, ProviderBrand> = {
  cpalead: { name: "CPAlead", description: "Apps, misiones y ofertas rapidas con pago directo a tu billetera.", logoUrl: "", enabled: true },
  theoremreach: { name: "TheoremReach", description: "Encuestas de marcas reales. Responde y gana por cada estudio.", logoUrl: "", enabled: true },
  cpx: { name: "CPX Research", description: "Encuestas premium de alta calidad. Se activa al aprobar la app.", logoUrl: "", enabled: true },
  monetag: { name: "Monetag", description: "Abre el patrocinador y recibe bono instantaneo por visita valida.", logoUrl: "", enabled: true },
};

export function ProviderBrandingAdminCard() {
  const queryClient = useQueryClient();
  const [brands, setBrands] = useState<Record<string, ProviderBrand>>(DEFAULT_PROVIDER_BRANDS);
  const [uploading, setUploading] = useState<string | null>(null);
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

  const loaded = useQuery({
    queryKey: ["cupido-admin", "provider-branding"],
    queryFn: async () => {
      const sections = await readCustomSections();
      const raw = sections.providerBranding as Record<string, Partial<ProviderBrand>> | undefined;
      const merged: Record<string, ProviderBrand> = { ...DEFAULT_PROVIDER_BRANDS };
      for (const key of PROVIDER_FIELDS) {
        const value = raw?.[key];
        if (!value || typeof value !== "object") continue;
        merged[key] = {
          name: typeof value.name === "string" && value.name.trim() ? value.name.trim() : DEFAULT_PROVIDER_BRANDS[key].name,
          description: typeof value.description === "string" ? value.description : DEFAULT_PROVIDER_BRANDS[key].description,
          logoUrl: typeof value.logoUrl === "string" ? value.logoUrl : "",
          enabled: value.enabled !== false,
        };
      }
      return merged;
    },
  });

  useEffect(() => {
    if (loaded.data) setBrands(loaded.data);
  }, [loaded.data]);

  const save = useMutation({
    mutationFn: () => writeCustomSections({ providerBranding: brands }),
    onSuccess: () => {
      toast.success("Logos de proveedores actualizados.");
      void queryClient.invalidateQueries({ queryKey: ["site-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-admin", "provider-branding"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "No se pudieron guardar los logos."),
  });

  const update = (key: string, patch: Partial<ProviderBrand>) => {
    setBrands((current) => ({ ...current, [key]: { ...current[key], ...patch } }));
  };

  const upload = async (key: string, file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Selecciona un archivo de imagen.");
      return;
    }
    setUploading(key);
    try {
      const { data: authData } = await adminDb.auth.getUser();
      if (!authData.user) throw new Error("Inicia sesion para subir la imagen.");
      const compressed = await compressImageFile(file);
      const extension = safeExtension(compressed.name, "png");
      const { url } = await uploadPublicImage(authData.user.id, compressed, "provider-logo", extension);
      update(key, { logoUrl: url });
      toast.success("Logo subido. Guarda para publicarlo.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo subir el logo.");
    } finally {
      setUploading(null);
    }
  };

  return (
    <section className="panel grain mt-6 space-y-4 p-6">
      <div className="flex items-center gap-2">
        <Image className="size-5 text-fuchsia-300" />
        <div>
          <h2 className="font-semibold">Logos y textos de proveedores</h2>
          <p className="text-xs text-muted-foreground">Personaliza las tarjetas de CPAlead, TheoremReach, CPX y Monetag.</p>
        </div>
      </div>
      <div className="space-y-3">
        {PROVIDER_FIELDS.map((key) => {
          const brand = brands[key];
          return (
            <article key={key} className="space-y-3 rounded-2xl border border-white/10 bg-black/20 p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-black uppercase tracking-[0.18em] text-fuchsia-200/90">{key}</p>
                <Button type="button" size="sm" variant={brand.enabled ? "hero" : "outline"} onClick={() => update(key, { enabled: !brand.enabled })}>
                  {brand.enabled ? "Visible" : "Oculto"}
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Nombre</Label>
                  <Input value={brand.name} onChange={(event) => update(key, { name: event.target.value })} maxLength={60} />
                </div>
                <div className="space-y-2">
                  <Label>Logo</Label>
                  <div className="flex gap-2">
                    <Input value={brand.logoUrl} onChange={(event) => update(key, { logoUrl: event.target.value })} placeholder="https://…" />
                    <Button type="button" size="icon" variant="glass" disabled={uploading === key} onClick={() => fileInputs.current[key]?.click()}>
                      {uploading === key ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                    </Button>
                    <input
                      ref={(node) => { fileInputs.current[key] = node; }}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(event) => void upload(key, event.target.files?.[0])}
                    />
                  </div>
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label>Descripcion</Label>
                  <Textarea value={brand.description} onChange={(event) => update(key, { description: event.target.value })} maxLength={300} />
                </div>
              </div>
              {brand.logoUrl && (
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/30 p-3">
                  <img src={brand.logoUrl} alt={brand.name} className="size-10 rounded-lg object-cover" />
                  <span className="text-xs text-muted-foreground">Vista previa del logo</span>
                </div>
              )}
            </article>
          );
        })}
      </div>
      <Button variant="hero" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} Guardar proveedores
      </Button>
    </section>
  );
}
