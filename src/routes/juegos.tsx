import { useEffect, useMemo, useRef, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { ArrowUpRight, BadgeDollarSign, CheckCircle2, ClipboardList, Coins, Dices, ExternalLink, Gamepad2, Gift, Loader2, RefreshCw, RotateCw, Scissors, Sparkles, Ticket, Trophy, Zap } from "lucide-react";
import { toast } from "sonner";
import { CoinIcon } from "@/components/cupido/coin-icon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAccount } from "@/lib/account";
import { readableErrorMessage } from "@/lib/cupido";
import { useAuth } from "@/lib/auth-context";

export const Route = createFileRoute("/juegos")({
  head: () => ({ meta: [{ title: "Juegos — Cupido Leudy 👑" }] }),
  component: JuegosPage,
});

type RpcResult = { data: number | null; error: { message: string; code?: string } | null };
type TransparencyRow = { kind?: string | null; amount?: number | string | null; label?: string | null; masked_user?: string | null; created_at?: string | null };
const rpcClient = supabase as unknown as {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<RpcResult>;
};
const offerwallDb = supabase as unknown as { from: (table: string) => any };

type OfferwallCompletion = { id?: string | number | null; provider?: string | null; campaign_name?: string | null; coins?: number | string | null; payout?: number | string | null; status?: string | null; created_at?: string | null; };
type OfferwallLinks = { cpaleadUrl: string; cpxUrl: string };
type LeaderRow = { user_id?: string | null; display_name?: string | null; avatar_url?: string | null; tasks_completed?: number | string | null; coins_earned?: number | string | null; rank?: number | string | null };
type ProviderBrand = { name: string; description: string; logoUrl: string; enabled: boolean };
type CupidoTask = { id: string; label: string; reward: number; url: string; description: string; enabled: boolean };

const DEFAULT_CPALEAD_URL = "https://www.fastrsrvr.com/wall/j5weW47Y";
const WHEEL_SEGMENTS = [5, 10, 15, 20, 30, 50];
const WHEEL_SEG = 360 / WHEEL_SEGMENTS.length;
const THEOREMREACH_API_KEY = "3137989fa5f9b7174f4de02a5550";
const THEOREMREACH_URL = "https://theoremreach.com/respondent_entry/direct";
const MONETAG_URL = "https://uplcm.com/4/12472303";
const MONETAG_REWARD = 10;
const MONETAG_COOLDOWN_MS = 10 * 60 * 1000;
const CPX_APP_ID = "PENDING_APPROVAL";
const COINS_PER_USD_CENT = 125; // 125 monedas = $0.01 USD
const DICE_COOLDOWN_MS = 60_000;
const BITLABS_TOKEN = "b9d4165e-78e8-4838-a3d8-ab3d0d418881";
const BITLABS_WALL_BASE = "https://web.bitlabs.ai/";

function coinsToUsd(coins: number) {
  return (coins / COINS_PER_USD_CENT) * 0.01;
}

function readOfferwallLinks(sections: unknown): OfferwallLinks {
  const base = sections && typeof sections === "object" && !Array.isArray(sections) ? (sections as Record<string, unknown>).offerwall : undefined;
  const value = base && typeof base === "object" && !Array.isArray(base) ? (base as Record<string, unknown>) : {};
  const cpaleadUrl = typeof value.cpaleadUrl === "string" && value.cpaleadUrl.trim() ? value.cpaleadUrl.trim() : DEFAULT_CPALEAD_URL;
  return { cpaleadUrl, cpxUrl: typeof value.cpxUrl === "string" ? value.cpxUrl : "" };
}

const DEFAULT_PROVIDER_BRANDS: Record<string, ProviderBrand> = {
  cpalead: { name: "CPAlead", description: "Apps, misiones y ofertas rápidas con pago directo a tu billetera.", logoUrl: "", enabled: true },
  theoremreach: { name: "TheoremReach", description: "Encuestas de marcas reales. Responde y gana por cada estudio.", logoUrl: "", enabled: true },
  cpx: { name: "CPX Research", description: "Encuestas premium de alta calidad. Se activa al aprobar la app.", logoUrl: "", enabled: true },
  monetag: { name: "Monetag", description: "Abre el patrocinador y recibe bono instantáneo por visita válida.", logoUrl: "", enabled: true },
  bitlabs: { name: "BitLabs", description: "Encuestas y ofertas premium. Responde y cobra monedas al instante.", logoUrl: "", enabled: true },
};

function readProviderBranding(sections: unknown): Record<string, ProviderBrand> {
  const base = sections && typeof sections === "object" && !Array.isArray(sections) ? (sections as Record<string, unknown>).providerBranding : undefined;
  const value = base && typeof base === "object" && !Array.isArray(base) ? (base as Record<string, Record<string, unknown>>) : {};
  const merged: Record<string, ProviderBrand> = { ...DEFAULT_PROVIDER_BRANDS };
  for (const key of Object.keys(DEFAULT_PROVIDER_BRANDS)) {
    const item = value[key];
    if (!item || typeof item !== "object") continue;
    merged[key] = {
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : DEFAULT_PROVIDER_BRANDS[key].name,
      description: typeof item.description === "string" ? item.description : DEFAULT_PROVIDER_BRANDS[key].description,
      logoUrl: typeof item.logoUrl === "string" ? item.logoUrl : "",
      enabled: item.enabled !== false,
    };
  }
  return merged;
}

function readTasks(sections: unknown): CupidoTask[] {
  const raw = sections && typeof sections === "object" && !Array.isArray(sections)
    ? (sections as Record<string, unknown>).tasks
    : undefined;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    .map((item, index) => ({
      id: typeof item.id === "string" && item.id ? item.id : `task-${index + 1}`,
      label: typeof item.label === "string" ? item.label.trim() : "",
      reward: Number(item.reward ?? 0),
      url: typeof item.url === "string" ? item.url.trim() : "",
      description: typeof item.description === "string" ? item.description : "",
      enabled: item.enabled !== false,
    }))
    .filter((task) => task.enabled && task.label);
}

function withSubId(url: string, userId: string) {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (trimmed.includes("{subid}")) return trimmed.replaceAll("{subid}", encodeURIComponent(userId));
  const sep = trimmed.includes("?") ? "&" : "?";
  return `${trimmed}${sep}subid=${encodeURIComponent(userId)}`;
}

function bitlabsWallUrl(userId: string) {
  return `${BITLABS_WALL_BASE}?uid=${encodeURIComponent(userId)}&token=${encodeURIComponent(BITLABS_TOKEN)}`;
}

function updateLocalCredits(queryClient: ReturnType<typeof useQueryClient>, userId: string, balance: number) {
  queryClient.setQueryData(["account", userId], (current: any) => (current ? { ...current, balance } : current));
}

function readableError(error: unknown) {
  const message = readableErrorMessage(error, "No se pudo completar la acción. Intenta de nuevo.");
  if (message.includes("GAME_DAILY_LIMIT")) return "Llegaste al límite de 20 recompensas por hoy. Vuelve mañana.";
  if (message.includes("INVALID_REWARD") || message.includes("UNKNOWN_GAME")) return "Ese juego no está disponible ahora. Recarga la página.";
  if (message.includes("NOT_AUTHENTICATED")) return "Inicia sesión para jugar y ganar monedas.";
  return message;
}

const TRIVIA = [
  { q: "¿Qué moneda se usa en Estados Unidos?", options: ["Peso", "Dólar", "Euro"], answer: 1 },
  { q: "¿Cuántos días tiene una semana?", options: ["5", "7", "10"], answer: 1 },
  { q: "¿Cuál es el planeta más cercano al Sol?", options: ["Venus", "Mercurio", "Marte"], answer: 1 },
  { q: "¿Cuánto es 9 × 8?", options: ["72", "81", "64"], answer: 0 },
  { q: "¿Qué color sale de mezclar azul y amarillo?", options: ["Verde", "Rojo", "Morado"], answer: 0 },
];
function JuegosPage() {
  const { session } = useAuth();
  const account = useAccount();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [lastReward, setLastReward] = useState<{ game: string; coins: number } | null>(null);
  const [triviaIndex, setTriviaIndex] = useState(() => Math.floor(Math.random() * TRIVIA.length));
  const [picked, setPicked] = useState<number | null>(null);
  const [wheelDeg, setWheelDeg] = useState(0);
  const [offerwallOpen, setOfferwallOpen] = useState(false);
  const [cpxOpen, setCpxOpen] = useState(false);
  const [diceFace, setDiceFace] = useState(1);
  const [diceRolling, setDiceRolling] = useState(false);
  const [diceRot, setDiceRot] = useState({ x: 0, y: 0 });
  const [diceCooldownUntil, setDiceCooldownUntil] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const offerwallLinks = useQuery({
    queryKey: ["site-settings", "offerwall-links"],
    queryFn: async () => {
      const { data, error } = await offerwallDb.from("site_settings").select("custom_sections").eq("id", 1).maybeSingle();
      if (error) throw error;
      return { ...readOfferwallLinks((data as { custom_sections?: unknown } | null)?.custom_sections), branding: readProviderBranding((data as { custom_sections?: unknown } | null)?.custom_sections) };
    },
    staleTime: 60_000,
  });

  const adminTasks = useQuery({
    queryKey: ["site-settings", "tasks"],
    queryFn: async () => {
      const { data, error } = await offerwallDb.from("site_settings").select("custom_sections").eq("id", 1).maybeSingle();
      if (error) throw error;
      return readTasks((data as { custom_sections?: unknown } | null)?.custom_sections);
    },
    staleTime: 60_000,
  });

  const offerwallHistory = useQuery({
    queryKey: ["offerwall-history", account.userId],
    enabled: Boolean(account.userId),
    queryFn: async () => {
      const { data, error } = await offerwallDb.from("offerwall_completions").select("id, provider, campaign_name, coins, payout, status, created_at").eq("user_id", account.userId as string).order("created_at", { ascending: false }).limit(20);
      if (error) throw error;
      return (data ?? []) as OfferwallCompletion[];
    },
  });

  const transparency = useQuery({
    queryKey: ["cupido-transparency"],
    enabled: Boolean(account.userId),
    queryFn: async () => {
      const { data, error } = await rpcClient.rpc("cupido_transparency_feed");
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as unknown as TransparencyRow[];
    },
  });

  const weeklyRanking = useQuery({
    queryKey: ["weekly-tasks-leaderboard"],
    queryFn: async () => {
      const { data, error } = await rpcClient.rpc("get_weekly_tasks_leaderboard");
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as unknown as LeaderRow[];
    },
    refetchInterval: 30_000,
  });

  useEffect(() => {
    const channel = supabase
      .channel(`weekly-ranking-${account.userId ?? "guest"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "credit_transactions" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["weekly-tasks-leaderboard"] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [queryClient, account.userId]);

  const cpaLeadUrl = withSubId(offerwallLinks.data?.cpaleadUrl || DEFAULT_CPALEAD_URL, session?.user?.id ?? "");
  const brands = offerwallLinks.data?.branding ?? DEFAULT_PROVIDER_BRANDS;
  const cpaleadBrand = brands.cpalead ?? DEFAULT_PROVIDER_BRANDS.cpalead;
  const theoremBrand = brands.theoremreach ?? DEFAULT_PROVIDER_BRANDS.theoremreach;
  const cpxBrand = brands.cpx ?? DEFAULT_PROVIDER_BRANDS.cpx;
  const monetagBrand = brands.monetag ?? DEFAULT_PROVIDER_BRANDS.monetag;
  const bitlabsBrand = brands.bitlabs ?? DEFAULT_PROVIDER_BRANDS.bitlabs;
  const theoremReachUrl = session?.user?.id ? `${THEOREMREACH_URL}?api_key=${THEOREMREACH_API_KEY}&user_id=${encodeURIComponent(session.user.id)}` : THEOREMREACH_URL;

  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (!session?.user?.id) return;
    const last = Number(window.localStorage.getItem(`dice-last-${session.user.id}`) ?? 0);
    if (last) setDiceCooldownUntil(last + DICE_COOLDOWN_MS);
  }, [session?.user?.id]);

  const openOfferwall = async (rawUrl: string) => {
    if (!session?.user?.id) { toast.error("Inicia sesión para abrir las tareas."); return; }
    const url = withSubId(rawUrl, session.user.id);
    if (!url) return;
    try {
      if (Capacitor.isNativePlatform()) await Browser.open({ url });
      else window.open(url, "_blank", "noopener,noreferrer");
    } catch { window.open(url, "_blank", "noopener,noreferrer"); }
  };

  const openMonetag = async () => {
    if (!session?.user?.id) { toast.error("Inicia sesión para abrir las tareas."); return; }
    const key = `monetag-last-${session.user.id}`;
    const last = Number(window.localStorage.getItem(key) ?? 0);
    if (Date.now() - last < MONETAG_COOLDOWN_MS) {
      const mins = Math.ceil((MONETAG_COOLDOWN_MS - (Date.now() - last)) / 60000);
      toast.info(`Monetag disponible de nuevo en ~${mins} min.`);
      return;
    }
    window.localStorage.setItem(key, String(Date.now()));
    // Abrir primero de forma síncrona para conservar el gesto del usuario en la web
    // (evita que el navegador bloquee el popup). En móvil sigue usando Browser.open igual.
    const opening = openOfferwall(MONETAG_URL);
    try {
      const claim = await rpcClient.rpc("cupido_claim_game_reward", { _game_type: "monetag", _coins: MONETAG_REWARD, _label: "Monetag" });
      if (!claim.error) { setLastReward({ game: "monetag", coins: MONETAG_REWARD }); toast.success(`+${MONETAG_REWARD} monedas (US$${coinsToUsd(MONETAG_REWARD).toFixed(3)}) por abrir Monetag.`); void refresh(); }
      else toast.error("No se pudo acreditar la recompensa de Monetag. Intenta de nuevo.");
    } catch { /* best-effort credit */ }
    await opening;
  };

  const openBitlabs = async () => {
    if (!session?.user?.id) { toast.error("Inicia sesión para abrir las tareas."); return; }
    const url = bitlabsWallUrl(session.user.id);
    try {
      if (Capacitor.isNativePlatform()) await Browser.open({ url });
      else window.open(url, "_blank", "noopener,noreferrer");
    } catch { window.open(url, "_blank", "noopener,noreferrer"); }
  };

  const balanceNum = typeof account.balance === "number" && Number.isFinite(account.balance) ? account.balance : 0;
  const balanceLabel = account.loading ? "..." : account.balanceUnavailable ? "—" : account.balance === Infinity ? "∞" : balanceNum.toLocaleString("es");
  const usdLabel = account.balance === Infinity ? "∞" : coinsToUsd(balanceNum).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const withdrawLevel = balanceNum >= 1250000 ? "$100.00" : balanceNum >= 625000 ? "$50.00" : balanceNum >= 312500 ? "$25.00" : balanceNum >= 125000 ? "$10.00" : balanceNum >= 62500 ? "$5.00" : balanceNum >= 31250 ? "$2.50" : balanceNum >= 15000 ? "$1.20" : "Sin nivel";
  const trivia = TRIVIA[triviaIndex];

  const refresh = async () => {
    if (account.userId) {
      void queryClient.invalidateQueries({ queryKey: ["account", account.userId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", account.userId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-transparency"] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-balance", account.userId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-profile", account.userId] });
      void queryClient.invalidateQueries({ queryKey: ["offerwall-history", account.userId] });
    }
    await account.refresh();
  };

  useEffect(() => {
    if (!account.userId) return;
    const channel = supabase.channel(`offerwall-live-${account.userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "offerwall_completions", filter: `user_id=eq.${account.userId}` }, async () => { await refresh(); toast.success("Oferta completada: saldo actualizado."); })
      .on("postgres_changes", { event: "*", schema: "public", table: "user_credits", filter: `user_id=eq.${account.userId}` }, () => { void refresh(); })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [account.userId]);

  const play = async (game: string, payload: Record<string, unknown> = {}, options: { quiet?: boolean } = {}): Promise<number | null> => {
    if (!session) { toast.error("Inicia sesión para jugar y ganar monedas."); return null; }
    setBusy(game);
    try {
      let result: { ok?: boolean; reward?: number; awarded?: number; coins?: number; balance?: number; withdrawable?: number; already_played?: boolean; played?: boolean; message?: string } | null = null;
      let call = await rpcClient.rpc("cupido_play_game_plus", { _game: game, _payload: payload });
      if (call.error) call = await rpcClient.rpc("cupido_play_game", { _game: game, _payload: payload });
      if (call.error) throw call.error;
      const raw = call.data as any;
      result = typeof raw === "number" ? { ok: true, reward: raw, coins: raw } : ((raw ?? {}) as any);
      if (result?.already_played || result?.played) { toast.info(result?.message ?? "Ya jugaste en este periodo. Vuelve más tarde."); return null; }
      const reward = Number(result?.reward ?? result?.awarded ?? result?.coins ?? 0);
      setLastReward({ game, coins: reward });
      const nextBalance = typeof result?.balance === "number" ? result.balance : (typeof account.balance === "number" && Number.isFinite(account.balance) ? account.balance + reward : null);
      if (typeof nextBalance === "number") updateLocalCredits(queryClient, session.user.id, nextBalance);
      if (!options.quiet) {
        toast.success(result?.message ?? (reward > 0 ? "Ganaste " + reward + " monedas (US$" + coinsToUsd(reward).toFixed(3) + ")." : "Esta ronda no dio premio. ¡Sigue intentando!"));
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["account", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-balance", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-wallet", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-profile", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-transparency"] }),
      ]);
      void account.refresh();
      return reward;
    } catch (error) { toast.error(readableError(error)); return null; }
    finally { setBusy(null); }
  };

  const answerTrivia = async (index: number) => {
    if (picked !== null || busy) return;
    setPicked(index);
    if (index !== trivia.answer) { toast.error("Respuesta incorrecta. Intenta con la siguiente."); return; }
    await play("trivia", { correct: true });
  };
  const nextTrivia = () => { setPicked(null); setTriviaIndex((i) => (i + 1) % TRIVIA.length); };

  const spinWheel = async () => {
    if (busy) return;
    const reward = await play("ruleta");
    if (typeof reward === "number" && reward > 0) {
      const index = WHEEL_SEGMENTS.indexOf(reward);
      if (index >= 0) {
        const targetCenter = index * WHEEL_SEG + WHEEL_SEG / 2;
        const desiredMod = ((-targetCenter % 360) + 360) % 360;
        setWheelDeg((prev) => { const mod = ((prev % 360) + 360) % 360; let delta = desiredMod - mod; if (delta < 0) delta += 360; return prev + 5 * 360 + delta; });
        return;
      }
    }
    setWheelDeg((d) => d + 1080 + Math.floor(Math.random() * 360));
  };
  const diceFaceRot: Record<number, { x: number; y: number }> = {
    1: { x: 0, y: 0 }, 2: { x: 0, y: 180 }, 3: { x: 0, y: -90 }, 4: { x: 0, y: 90 }, 5: { x: -90, y: 0 }, 6: { x: 90, y: 0 },
  };

  const rollDice = async () => {
    if (busy || diceRolling) return;
    if (!session) { toast.error("Inicia sesión para jugar y ganar monedas."); return; }
    const now = Date.now();
    if (now < diceCooldownUntil) { const s = Math.ceil((diceCooldownUntil - now) / 1000); toast.info(`Espera ${s}s para lanzar de nuevo.`); return; }
    setDiceRolling(true);
    const rewarded = await play("dado", {}, { quiet: true });
    if (rewarded === null) { setDiceRolling(false); return; }
    const next = Math.min(6, Math.max(1, Math.round(rewarded)));
    const base = diceFaceRot[next];
    const extraX = 360 * (2 + Math.floor(Math.random() * 2));
    const extraY = 360 * (2 + Math.floor(Math.random() * 2));
    setDiceRot((r) => ({ x: r.x + extraX + ((((base.x - r.x) % 360) + 360) % 360), y: r.y + extraY + ((((base.y - r.y) % 360) + 360) % 360) }));
    window.setTimeout(() => {
      setDiceFace(next);
      setDiceRolling(false);
      const stamp = Date.now();
      setDiceCooldownUntil(stamp + DICE_COOLDOWN_MS);
      if (session?.user?.id) window.localStorage.setItem(`dice-last-${session.user.id}`, String(stamp));
      toast.success(`El dado cayó en ${next}. Ganaste ${next} ${next === 1 ? "moneda" : "monedas"} (US$${coinsToUsd(next).toFixed(3)}).`);
    }, 1600);
  };

  const diceCooldownLeft = Math.max(0, Math.ceil((diceCooldownUntil - nowTick) / 1000));

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <header className="mb-6 overflow-hidden rounded-3xl border border-fuchsia-300/20 bg-[radial-gradient(ellipse_at_top,_rgba(217,70,239,0.22),_transparent_55%),linear-gradient(180deg,rgba(255,255,255,0.06),rgba(255,255,255,0.02))] p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.24em] text-fuchsia-200/80">Zona de juegos</p>
            <h1 className="font-display text-3xl text-white sm:text-4xl">Juega y gana monedas reales</h1>
            <p className="mt-1 max-w-2xl text-sm text-white/65">Completa tareas, gira, raspa y lanza el dado. Cada recompensa se acredita a tu wallet real.</p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:min-w-[280px]">
            <div className="rounded-2xl border border-amber-300/30 bg-amber-500/10 px-4 py-3">
              <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-amber-200/80"><CoinIcon className="size-3.5" /> Mis monedas</p>
              <p className="mt-1 font-display text-2xl text-white">{balanceLabel}</p>
            </div>
            <div className="rounded-2xl border border-emerald-300/25 bg-emerald-500/10 px-4 py-3">
              <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-emerald-200/80"><BadgeDollarSign className="size-3.5" /> Equivalente</p>
              <p className="mt-1 font-display text-2xl text-white">{usdLabel}</p>
              <p className="mt-1 text-[10px] text-white/50">125 monedas = $0.01 USD</p>
            </div>
            <div className="col-span-2 rounded-2xl border border-white/10 bg-black/20 px-4 py-2.5 text-xs text-white/70">
              Nivel de retiro actual: <span className="font-semibold text-white">{withdrawLevel}</span>
              <span className="ml-2 text-white/45">· progreso en tiempo real</span>
            </div>
          </div>
        </div>
      </header>

      {!session && (
        <p className="mb-5 rounded-2xl border border-fuchsia-400/30 bg-fuchsia-500/10 p-4 text-sm text-fuchsia-100/80">
          <Link to="/auth" search={{ ref: "" }} className="font-semibold text-white underline">Inicia sesión</Link> para jugar y acumular monedas.
        </p>
      )}

      {lastReward && (
        <p role="status" className="mb-5 flex items-center gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-100">
          <Sparkles className="size-4" /> Última recompensa: +{lastReward.coins} monedas ({lastReward.game}).
        </p>
      )}

      <section className="mb-6 overflow-hidden rounded-[28px] border border-white/10 bg-[linear-gradient(180deg,rgba(18,10,28,0.96),rgba(8,8,14,0.96))] p-5 shadow-[0_20px_80px_rgba(0,0,0,0.35)]">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-fuchsia-500/30 to-amber-400/20 text-fuchsia-100 ring-1 ring-white/10"><ClipboardList className="size-6" /></span>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.22em] text-amber-200/90">Muro de recompensas</p>
              <h2 className="font-display text-2xl text-white sm:text-3xl">Tareas y encuestas que pagan</h2>
              <p className="text-sm text-white/60">Elige un proveedor, completa la oferta y recibe monedas reales en tu saldo.</p>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-300/20 bg-emerald-400/[0.07] px-4 py-2 text-sm text-emerald-100">
            <CheckCircle2 className="size-4 text-emerald-300" /> Acreditación automática
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {cpaleadBrand.enabled && (
          <button type="button" onClick={() => void openOfferwall(cpaLeadUrl)} disabled={!session} className="group relative overflow-hidden rounded-2xl border border-fuchsia-300/20 bg-[linear-gradient(160deg,rgba(168,85,247,0.22),rgba(18,10,24,0.8))] p-4 text-left transition hover:-translate-y-0.5 hover:border-fuchsia-300/40 disabled:opacity-60">
            <div className="mb-4 flex items-start justify-between gap-3">
              {cpaleadBrand.logoUrl
                ? <img src={cpaleadBrand.logoUrl} alt={cpaleadBrand.name} className="size-12 rounded-2xl border border-white/10 bg-black/30 object-cover" />
                : <div className="grid size-12 place-items-center rounded-2xl bg-[#7c3aed] text-lg font-black text-white shadow-lg shadow-fuchsia-900/30">CP</div>}
              <span className="rounded-full bg-white/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-white/70">Hot</span>
            </div>
            <p className="text-base font-bold text-white">{cpaleadBrand.name}</p>
            <p className="mt-1 text-xs leading-relaxed text-white/60">{cpaleadBrand.description}</p>
            <div className="mt-4 flex items-center justify-between text-xs font-semibold text-fuchsia-100">
              <span className="flex items-center gap-1"><Coins className="size-3.5" /> +100 a +5,000</span>
              <span className="flex items-center gap-1 opacity-80 group-hover:opacity-100">Abrir <ArrowUpRight className="size-3.5" /></span>
            </div>
          </button>
          )}

          {theoremBrand.enabled && (
          <button type="button" onClick={() => void openOfferwall(theoremReachUrl)} disabled={!session} className="group relative overflow-hidden rounded-2xl border border-emerald-300/20 bg-[linear-gradient(160deg,rgba(16,185,129,0.18),rgba(10,20,18,0.85))] p-4 text-left transition hover:-translate-y-0.5 hover:border-emerald-300/40 disabled:opacity-60">
            <div className="mb-4 flex items-start justify-between gap-3">
              {theoremBrand.logoUrl
                ? <img src={theoremBrand.logoUrl} alt={theoremBrand.name} className="size-12 rounded-2xl border border-white/10 bg-black/30 object-cover" />
                : <div className="grid size-12 place-items-center rounded-2xl bg-emerald-500 text-lg font-black text-emerald-950 shadow-lg shadow-emerald-900/30">TR</div>}
              <span className="rounded-full bg-emerald-400/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-200">Encuestas</span>
            </div>
            <p className="text-base font-bold text-white">{theoremBrand.name}</p>
            <p className="mt-1 text-xs leading-relaxed text-white/60">{theoremBrand.description}</p>
            <div className="mt-4 flex items-center justify-between text-xs font-semibold text-emerald-100">
              <span className="flex items-center gap-1"><Coins className="size-3.5" /> Pago por encuesta</span>
              <span className="flex items-center gap-1 opacity-80 group-hover:opacity-100">Abrir <ArrowUpRight className="size-3.5" /></span>
            </div>
          </button>
          )}

          {cpxBrand.enabled && (
          <button type="button" onClick={() => setCpxOpen(true)} className="group relative overflow-hidden rounded-2xl border border-sky-300/20 bg-[linear-gradient(160deg,rgba(14,165,233,0.18),rgba(8,16,24,0.85))] p-4 text-left transition hover:-translate-y-0.5 hover:border-sky-300/40">
            <div className="mb-4 flex items-start justify-between gap-3">
              {cpxBrand.logoUrl
                ? <img src={cpxBrand.logoUrl} alt={cpxBrand.name} className="size-12 rounded-2xl border border-white/10 bg-black/30 object-cover" />
                : <div className="grid size-12 place-items-center rounded-2xl bg-sky-500 text-lg font-black text-sky-950 shadow-lg shadow-sky-900/30">CX</div>}
              <span className="rounded-full bg-sky-400/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-sky-200">Premium</span>
            </div>
            <p className="text-base font-bold text-white">{cpxBrand.name}</p>
            <p className="mt-1 text-xs leading-relaxed text-white/60">{cpxBrand.description}</p>
            <div className="mt-4 flex items-center justify-between text-xs font-semibold text-sky-100">
              <span className="flex items-center gap-1"><Coins className="size-3.5" /> Premium</span>
              <span className="flex items-center gap-1 opacity-80 group-hover:opacity-100">Ver <ArrowUpRight className="size-3.5" /></span>
            </div>
          </button>
          )}

          {monetagBrand.enabled && (
          <button type="button" onClick={() => void openMonetag()} disabled={!session} className="group relative overflow-hidden rounded-2xl border border-amber-300/25 bg-[linear-gradient(160deg,rgba(245,158,11,0.22),rgba(24,16,6,0.85))] p-4 text-left transition hover:-translate-y-0.5 hover:border-amber-300/45 disabled:opacity-60">
            <div className="mb-4 flex items-start justify-between gap-3">
              {monetagBrand.logoUrl
                ? <img src={monetagBrand.logoUrl} alt={monetagBrand.name} className="size-12 rounded-2xl border border-white/10 bg-black/30 object-cover" />
                : <div className="grid size-12 place-items-center rounded-2xl bg-amber-400 text-lg font-black text-amber-950 shadow-lg shadow-amber-900/30">M</div>}
              <span className="rounded-full bg-amber-300/20 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-100">+10 monedas</span>
            </div>
            <p className="text-base font-bold text-white">{monetagBrand.name}</p>
            <p className="mt-1 text-xs leading-relaxed text-white/60">{monetagBrand.description}</p>
            <div className="mt-4 flex items-center justify-between text-xs font-semibold text-amber-100">
              <span className="flex items-center gap-1"><Zap className="size-3.5" /> Bono +10</span>
              <span className="flex items-center gap-1 opacity-80 group-hover:opacity-100">Abrir <ArrowUpRight className="size-3.5" /></span>
            </div>
          </button>
          )}

          {bitlabsBrand.enabled && (
          <button type="button" onClick={() => void openBitlabs()} disabled={!session} className="group relative overflow-hidden rounded-2xl border border-violet-300/20 bg-[linear-gradient(160deg,rgba(139,92,246,0.22),rgba(16,10,26,0.85))] p-4 text-left transition hover:-translate-y-0.5 hover:border-violet-300/40 disabled:opacity-60">
            <div className="mb-4 flex items-start justify-between gap-3">
              {bitlabsBrand.logoUrl
                ? <img src={bitlabsBrand.logoUrl} alt={bitlabsBrand.name} className="size-12 rounded-2xl border border-white/10 bg-black/30 object-cover" />
                : <div className="grid size-12 place-items-center rounded-2xl bg-violet-500 text-lg font-black text-white shadow-lg shadow-violet-900/30">BL</div>}
              <span className="rounded-full bg-violet-400/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-violet-200">Encuestas</span>
            </div>
            <p className="text-base font-bold text-white">{bitlabsBrand.name}</p>
            <p className="mt-1 text-xs leading-relaxed text-white/60">{bitlabsBrand.description}</p>
            <div className="mt-4 flex items-center justify-between text-xs font-semibold text-violet-100">
              <span className="flex items-center gap-1"><Coins className="size-3.5" /> Pago por encuesta</span>
              <span className="flex items-center gap-1 opacity-80 group-hover:opacity-100">Abrir <ArrowUpRight className="size-3.5" /></span>
            </div>
          </button>
          )}
        </div>

        {(adminTasks.data?.length ?? 0) > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-[10px] font-black uppercase tracking-[0.22em] text-amber-200/90">Tareas activas de la administración</p>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {(adminTasks.data ?? []).map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => {
                    if (!task.url) return;
                    if (/^https?:\/\//i.test(task.url)) void openOfferwall(task.url);
                    else window.location.assign(task.url);
                  }}
                  className="group flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/25 p-3 text-left transition hover:-translate-y-0.5 hover:border-amber-300/40"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-white">{task.label}</span>
                    {task.description && <span className="mt-0.5 block text-xs text-white/55">{task.description}</span>}
                  </span>
                  <span className="shrink-0 rounded-full bg-amber-400/15 px-2.5 py-1 text-xs font-bold text-amber-100">
                    +{task.reward.toLocaleString("es")}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-black/20 p-3">
          <p className="mr-auto text-xs text-white/60">¿Ya completaste una tarea? El saldo se acredita automático.</p>
          <Button size="sm" className="gap-2" variant="secondary" onClick={() => void refresh()} disabled={!account.userId || account.loading}>
            {account.loading ? <Loader2 className="size-4 animate-spin" /> : <Zap className="size-4" />} Comprobar pago
          </Button>
          <Button size="sm" className="gap-2" variant="outline" onClick={() => void offerwallHistory.refetch()} disabled={!account.userId || offerwallHistory.isFetching}>
            {offerwallHistory.isFetching ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Historial
          </Button>
        </div>
      </section>
      <Dialog open={offerwallOpen} onOpenChange={setOfferwallOpen}>
        <DialogContent className="max-w-5xl border-white/10 bg-[#0b0712] p-2 sm:p-3">
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <div>
              <p className="text-sm font-semibold text-white">Muro de Ofertas Dark Arcade</p>
              <p className="text-xs text-white/50">Completa la oferta y vuelve: tu saldo se actualiza en tiempo real.</p>
            </div>
            <Button size="sm" variant="outline" className="gap-2" onClick={() => window.open(cpaLeadUrl, "_blank", "noopener,noreferrer")} disabled={!session}><ExternalLink className="size-4" /> Abrir aparte</Button>
          </div>
          {cpaLeadUrl ? <iframe title="Dark Arcade Offerwall" src={cpaLeadUrl} className="h-[72vh] w-full rounded-xl border border-white/10 bg-white" /> : <p className="p-4 text-sm text-white/60">Inicia sesión para cargar tu muro personalizado.</p>}
        </DialogContent>
      </Dialog>

      <Dialog open={cpxOpen} onOpenChange={setCpxOpen}>
        <DialogContent className="max-w-md border-white/10 bg-[#0b0712]">
          <div className="space-y-2 p-1">
            <p className="text-sm font-semibold text-white">CPX Research — en revisión</p>
            <p className="text-sm text-white/60">La aplicación todavía no está aprobada (app_id pendiente). Cuando CPX valide el alta, este muro de encuestas se activará automáticamente.</p>
            <p className="text-xs text-white/40">ID de aplicación: {CPX_APP_ID}</p>
          </div>
        </DialogContent>
      </Dialog>

      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="grid size-10 place-items-center rounded-xl bg-sky-500/20 text-sky-200"><Trophy className="size-5" /></span>
            <div>
              <h2 className="font-display text-lg text-white">Trivia</h2>
              <p className="text-xs text-muted-foreground">Respuesta correcta = +15 monedas.</p>
            </div>
          </div>
          <p className="mb-3 text-sm font-semibold text-white">{trivia.q}</p>
          <div className="grid gap-2">
            {trivia.options.map((option, index) => {
              const isPicked = picked === index;
              const isCorrect = index === trivia.answer;
              const reveal = picked !== null;
              const tone = reveal && isCorrect ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-100" : isPicked ? "border-rose-400/50 bg-rose-500/15 text-rose-100" : "border-white/10 bg-white/[0.03] text-white hover:bg-white/[0.07]";
              return (
                <button key={option} type="button" disabled={picked !== null || busy !== null} onClick={() => void answerTrivia(index)} className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left text-sm transition disabled:opacity-80 ${tone}`}>
                  {option}
                  {reveal && isCorrect && <span className="text-xs font-bold">✓</span>}
                </button>
              );
            })}
          </div>
          {picked !== null && <Button variant="outline" className="mt-3 w-full" onClick={nextTrivia} disabled={busy !== null}>Siguiente pregunta</Button>}
        </section>

        <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="grid size-10 place-items-center rounded-xl bg-amber-500/20 text-amber-200"><RotateCw className="size-5" /></span>
            <div>
              <h2 className="font-display text-lg text-white">Ruleta</h2>
              <p className="text-xs text-muted-foreground">Gira y gana entre 5 y 50 monedas.</p>
            </div>
          </div>
          <div className="my-4 flex justify-center">
            <div className="relative size-56">
              <div className="absolute left-1/2 top-0 z-20 size-0 -translate-x-1/2 -translate-y-1.5 border-x-[10px] border-t-[18px] border-x-transparent border-t-amber-200 drop-shadow-[0_2px_6px_rgba(0,0,0,0.55)]" />
              <div className="relative size-full overflow-hidden rounded-full border-4 border-amber-300/50 shadow-[0_0_40px_rgba(245,158,11,0.35)] transition-transform duration-[1400ms] ease-[cubic-bezier(0.16,1,0.3,1)]" style={{ transform: `rotate(${wheelDeg}deg)`, background: "conic-gradient(from 0deg, #f43f5e 0deg 60deg, #f59e0b 60deg 120deg, #22c55e 120deg 180deg, #0ea5e9 180deg 240deg, #a855f7 240deg 300deg, #ec4899 300deg 360deg)" }}>
                {WHEEL_SEGMENTS.map((value, i) => (
                  <div key={value} className="absolute inset-0" style={{ transform: `rotate(${i * WHEEL_SEG + WHEEL_SEG / 2}deg)` }}>
                    <span className="absolute left-1/2 top-2.5 -translate-x-1/2 text-sm font-black text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]">{value}</span>
                  </div>
                ))}
              </div>
              <div className="absolute inset-0 m-auto grid size-16 place-items-center rounded-full border-2 border-amber-300/40 bg-[#0a080b] text-amber-200">
                {busy === "ruleta" ? <Loader2 className="size-6 animate-spin" /> : <Sparkles className="size-6" />}
              </div>
            </div>
          </div>
          <Button className="w-full gap-2" onClick={() => void spinWheel()} disabled={busy !== null || !session}>
            {busy === "ruleta" ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />} Girar ruleta
          </Button>
        </section>

        <ScratchCard busy={busy !== null} disabled={!session} onReveal={() => play("raspa")} />

        <section className="rounded-3xl border border-violet-300/25 bg-violet-500/[0.08] p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="grid size-10 place-items-center rounded-xl bg-violet-400/20 text-violet-200"><Gift className="size-5" /></span>
            <div>
              <h2 className="font-display text-lg text-white">Cofre Misterioso</h2>
              <p className="text-xs text-muted-foreground">Abre un cofre y gana monedas sorpresa.</p>
            </div>
          </div>
          <div className="my-4 grid place-items-center rounded-2xl border border-white/10 bg-black/20 py-8 text-5xl">🎁</div>
          <Button className="w-full gap-2" variant="secondary" onClick={() => void play("cofre")} disabled={busy !== null || !session}>
            {busy === "cofre" ? <Loader2 className="size-4 animate-spin" /> : <Gift className="size-4" />} Abrir cofre
          </Button>
        </section>

        <section className="rounded-3xl border border-cyan-300/25 bg-cyan-500/[0.08] p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="grid size-10 place-items-center rounded-xl bg-cyan-400/20 text-cyan-200"><Dices className="size-5" /></span>
            <div>
              <h2 className="font-display text-lg text-white">Dado de la Suerte</h2>
              <p className="text-xs text-muted-foreground">Giro real 3D y recompensa al caer.</p>
            </div>
          </div>
          <div className="my-4 grid place-items-center rounded-2xl border border-white/10 bg-black/20 py-6">
            <div className="h-28 w-28 [perspective:500px]">
              <div className="relative h-full w-full transition-transform duration-[1600ms] ease-[cubic-bezier(0.16,1,0.3,1)] [transform-style:preserve-3d]" style={{ transform: `rotateX(${diceRot.x}deg) rotateY(${diceRot.y}deg)` }}>
                <DiceFace value={1} className="[transform:translateZ(56px)]" />
                <DiceFace value={2} className="[transform:rotateY(180deg)_translateZ(56px)]" />
                <DiceFace value={3} className="[transform:rotateY(90deg)_translateZ(56px)]" />
                <DiceFace value={4} className="[transform:rotateY(-90deg)_translateZ(56px)]" />
                <DiceFace value={5} className="[transform:rotateX(90deg)_translateZ(56px)]" />
                <DiceFace value={6} className="[transform:rotateX(-90deg)_translateZ(56px)]" />
              </div>
            </div>
            <p className="mt-3 text-xs text-white/55">{diceRolling ? "Girando..." : `Último número: ${diceFace}`}</p>
          </div>
          <Button className="w-full gap-2" onClick={() => void rollDice()} disabled={busy !== null || diceRolling || !session || diceCooldownLeft > 0}>
            {busy === "dado" || diceRolling ? <Loader2 className="size-4 animate-spin" /> : <Dices className="size-4" />}
            {diceCooldownLeft > 0 ? `Espera ${diceCooldownLeft}s` : "Lanzar dado"}
          </Button>
        </section>
      </div>
      <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl text-white">Historial de tareas</h2>
            <p className="text-xs text-muted-foreground">Tus ofertas completadas y monedas acreditadas.</p>
          </div>
        </div>
        {!session ? (
          <p className="text-sm text-muted-foreground"><Link to="/auth" search={{ ref: "" }} className="font-semibold text-white underline">Inicia sesión</Link> para ver tu historial.</p>
        ) : offerwallHistory.isLoading ? (
          <p className="text-sm text-muted-foreground">Cargando tu historial...</p>
        ) : offerwallHistory.isError ? (
          <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/60">El historial se activará al aplicar el módulo de ofertas en el servidor.</p>
        ) : !offerwallHistory.data?.length ? (
          <p className="text-sm text-muted-foreground">Aún no tienes tareas completadas. ¡Abre un muro y gana tus primeras monedas!</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {offerwallHistory.data.map((row, index) => (
              <li key={row.id ?? index} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block truncate text-white">{row.campaign_name || row.provider || "Tarea completada"}</span>
                  <span className="block text-xs text-white/50">{[row.provider, row.created_at ? new Date(row.created_at).toLocaleString("es") : null].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-emerald-300">+{Number(row.coins ?? 0).toLocaleString("es")} monedas</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6 rounded-3xl border border-amber-300/20 bg-[linear-gradient(160deg,rgba(251,191,36,0.10),rgba(255,255,255,0.03))] p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Trophy className="size-5 text-amber-300" />
            <h2 className="font-display text-xl text-white">Ranking Semanal Top 3</h2>
          </div>
          <span className="rounded-full bg-amber-400/15 px-2 py-1 text-[10px] font-bold text-amber-100">Tiempo real</span>
        </div>
        <p className="mb-3 text-xs text-white/65">Premio semanal: <span className="font-semibold text-amber-200">100,000 monedas</span> al Top 1 con mínimo <span className="font-semibold text-white">15 tareas reales completadas</span>.</p>
        {weeklyRanking.isLoading ? (
          <p className="text-sm text-muted-foreground">Cargando ranking...</p>
        ) : weeklyRanking.isError ? (
          <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/60">El ranking se activará cuando el servidor tenga la función de leaderboard.</p>
        ) : !weeklyRanking.data?.length ? (
          <p className="text-sm text-muted-foreground">Aún no hay participantes esta semana. Completa tareas reales para entrar al Top 3.</p>
        ) : (
          <ul className="space-y-2">
            {weeklyRanking.data.slice(0, 3).map((row, index) => {
              const rank = Number(row.rank ?? index + 1);
              const tasks = Number(row.tasks_completed ?? 0);
              const coins = Number(row.coins_earned ?? 0);
              const eligible = tasks >= 15;
              return (
                <li key={`${row.user_id ?? "u"}-${index}`} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/20 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={`flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-black ${rank === 1 ? "bg-amber-400 text-black" : rank === 2 ? "bg-zinc-200 text-black" : "bg-orange-300 text-black"}`}>{rank}</span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-white">{row.display_name?.trim() || "Usuario"}</p>
                      <p className="text-[11px] text-white/55">{tasks} tareas reales · {coins.toLocaleString("es")} monedas</p>
                    </div>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${eligible ? "bg-emerald-400/15 text-emerald-200" : "bg-white/10 text-white/55"}`}>
                    {rank === 1 ? (eligible ? "Premio listo" : "Faltan tareas") : eligible ? "Elegible" : `${Math.max(0, 15 - tasks)} faltan`}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mt-6 rounded-3xl border border-white/10 bg-white/[0.04] p-5">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles className="size-5 text-emerald-300" />
          <h2 className="font-display text-xl text-white">Transparencia de pagos</h2>
        </div>
        <p className="mb-3 text-xs text-muted-foreground">Movimientos recientes de tu cuenta y retiros pagados (datos anonimizados).</p>
        {transparency.isLoading ? (
          <p className="text-sm text-muted-foreground">Cargando movimientos.</p>
        ) : transparency.isError ? (
          <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/60">El panel de transparencia se activará al aplicar el módulo en el servidor.</p>
        ) : !transparency.data?.length ? (
          <p className="text-sm text-muted-foreground">Aún no hay movimientos para mostrar.</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {transparency.data.slice(0, 20).map((row, index) => (
              <li key={`${row.created_at ?? ""}-${index}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate text-white">{row.label ?? (row.kind === "withdrawal" ? "Retiro pagado" : "Movimiento")}</span>
                  {row.masked_user && <span className="block text-xs text-white/50">{row.masked_user}</span>}
                </span>
                <span className={`shrink-0 font-semibold tabular-nums ${Number(row.amount) < 0 ? "text-rose-300" : "text-emerald-300"}`}>
                  {Number(row.amount) > 0 ? "+" : ""}{Number(row.amount ?? 0).toLocaleString("es")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

function DiceFace({ value, className }: { value: number; className: string }) {
  const dots: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  const on = new Set(dots[value] ?? []);
  return (
    <div className={`absolute inset-0 grid grid-cols-3 grid-rows-3 gap-2 rounded-2xl border border-cyan-200/30 bg-[linear-gradient(145deg,#f8fafc,#cbd5e1)] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] ${className}`} style={{ backfaceVisibility: "hidden" }}>
      {Array.from({ length: 9 }).map((_, i) => (
        <span key={i} className={`m-auto size-3.5 rounded-full ${on.has(i) ? "bg-slate-900 shadow-[inset_0_1px_2px_rgba(255,255,255,0.35)]" : "bg-transparent"}`} />
      ))}
    </div>
  );
}

function ScratchCard({ busy, disabled, onReveal }: { busy: boolean; disabled: boolean; onReveal: () => Promise<number | null> }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const revealedRef = useRef(false);
  const [percent, setPercent] = useState(0);
  const [won, setWon] = useState<number | null>(null);
  const [ready, setReady] = useState(false);

  const paintCover = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#d4d4d8");
    g.addColorStop(0.5, "#a1a1aa");
    g.addColorStop(1, "#71717a");
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.12})`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
    ctx.fillStyle = "rgba(24,24,27,0.75)";
    ctx.font = "bold 18px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("RASPA AQUÍ", w / 2, h / 2 - 4);
    ctx.font = "12px sans-serif";
    ctx.fillText("Descubre tu premio", w / 2, h / 2 + 18);
    setPercent(0);
    setWon(null);
    revealedRef.current = false;
    setReady(true);
  };

  useEffect(() => { paintCover(); }, []);

  const scratchAt = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas || revealedRef.current) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(x, y, 22, 0, Math.PI * 2);
    ctx.fill();
  };

  const measure = async () => {
    const canvas = canvasRef.current;
    if (!canvas || revealedRef.current) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let transparent = 0;
    for (let i = 3; i < data.length; i += 40) { if (data[i] < 80) transparent++; }
    const p = Math.min(100, Math.round((transparent / (data.length / 40)) * 100));
    setPercent(p);
    if (p >= 55 && !revealedRef.current) {
      revealedRef.current = true;
      const ctx2 = canvas.getContext("2d");
      if (ctx2) { ctx2.clearRect(0, 0, canvas.width, canvas.height); }
      const reward = await onReveal();
      if (typeof reward === "number") setWon(reward);
      else revealedRef.current = false; // allow retry if claim failed
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || busy || revealedRef.current) return;
    drawingRef.current = true;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    scratchAt(e.clientX, e.clientY);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    scratchAt(e.clientX, e.clientY);
  };
  const onPointerUp = () => { if (!drawingRef.current) return; drawingRef.current = false; void measure(); };

  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
      <div className="mb-3 flex items-center gap-2">
        <span className="grid size-10 place-items-center rounded-xl bg-fuchsia-500/20 text-fuchsia-200"><Scissors className="size-5" /></span>
        <div>
          <h2 className="font-display text-lg text-white">Raspa y gana</h2>
          <p className="text-xs text-muted-foreground">Raspa con el dedo o mouse. Se acredita al revelar &gt;55%.</p>
        </div>
      </div>
      <div className="relative my-4 overflow-hidden rounded-2xl border border-white/10 bg-[radial-gradient(circle_at_top,#f59e0b33,transparent_55%),linear-gradient(180deg,#1a1020,#0a080d)]">
        <div className="grid h-44 place-items-center px-6 text-center">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-200/80">Tu premio</p>
            <p className="mt-2 font-display text-4xl text-white">{won ? `+${won}` : "???"}</p>
            <p className="mt-1 text-sm text-white/60">{won ? "monedas acreditadas" : "monedas sorpresa"}</p>
          </div>
        </div>
        <canvas
          ref={canvasRef}
          width={480}
          height={220}
          className={`absolute inset-0 h-full w-full touch-none ${revealedRef.current ? "pointer-events-none opacity-0" : "cursor-crosshair"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
        />
      </div>
      <div className="flex items-center justify-between gap-3 text-xs text-white/55">
        <span>{revealedRef.current ? "Premio revelado" : ready ? `Raspado: ${percent}%` : "Listo para raspar"}</span>
        <Button size="sm" variant="outline" onClick={paintCover} disabled={busy || (!revealedRef.current && percent > 0 && percent < 55)}>Nueva tarjeta</Button>
      </div>
      {disabled && <p className="mt-2 text-xs text-fuchsia-200/70">Inicia sesión para raspar y ganar.</p>}
    </section>
  );
}
