import { useEffect, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { ClipboardList, Coins, Dices, ExternalLink, Gamepad2, Gift, Loader2, RefreshCw, RotateCw, Scissors, Sparkles, Ticket, Trophy, Zap } from "lucide-react";
import { toast } from "sonner";
import { CoinIcon } from "@/components/cupido/coin-icon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAccount } from "@/lib/account";
import { readableErrorMessage } from "@/lib/cupido";
import { useAuth } from "@/lib/auth-context";

export const Route = createFileRoute("/juegos")({
  head: () => ({ meta: [{ title: "Juegos — Cupido Leudy ❤️" }] }),
  component: JuegosPage,
});

type RpcResult = { data: number | null; error: { message: string; code?: string } | null };
type TransparencyRow = { kind?: string | null; amount?: number | string | null; label?: string | null; masked_user?: string | null; created_at?: string | null };
type AccountCache = { balance: number } & Record<string, unknown>;

const rpcClient = supabase as unknown as {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<RpcResult>;
};

const offerwallDb = supabase as unknown as {
  from: (table: string) => any;
};

type OfferwallCompletion = {
  id?: string | number | null;
  provider?: string | null;
  campaign_name?: string | null;
  coins?: number | string | null;
  payout?: number | string | null;
  status?: string | null;
  created_at?: string | null;
};

type OfferwallLinks = { cpaleadUrl: string; cpxUrl: string };

const DEFAULT_CPALEAD_URL = "https://www.fastrsrvr.com/wall/j5weW47Y";

const WHEEL_SEGMENTS = [5, 10, 15, 20, 30, 50];
const WHEEL_SEG = 360 / WHEEL_SEGMENTS.length;
const THEOREMREACH_API_KEY = "3137989fa5f9b7174f4de02a5550";
const THEOREMREACH_URL = "https://theoremreach.com/respondent_entry/direct";
const MONETAG_URL = "https://uplcm.com/4/12472303";
const MONETAG_REWARD = 10;
const MONETAG_COOLDOWN_MS = 10 * 60 * 1000;
const CPX_APP_ID = "PENDING_APPROVAL";

function readOfferwallLinks(sections: unknown): OfferwallLinks {
  const base =
    sections && typeof sections === "object" && !Array.isArray(sections)
      ? (sections as Record<string, unknown>).offerwall
      : undefined;
  const value =
    base && typeof base === "object" && !Array.isArray(base)
      ? (base as Record<string, unknown>)
      : {};
  const cpaleadUrl = typeof value.cpaleadUrl === "string" && value.cpaleadUrl.trim()
    ? value.cpaleadUrl.trim()
    : DEFAULT_CPALEAD_URL;
  return {
    cpaleadUrl,
    cpxUrl: typeof value.cpxUrl === "string" ? value.cpxUrl : "",
  };
}

function withSubId(url: string, userId: string) {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (trimmed.includes("{subid}")) return trimmed.replaceAll("{subid}", encodeURIComponent(userId));
  const sep = trimmed.includes("?") ? "&" : "?";
  return `${trimmed}${sep}subid=${encodeURIComponent(userId)}`;
}

function updateLocalCredits(queryClient: ReturnType<typeof useQueryClient>, userId: string, balance: number) {
  queryClient.setQueryData(["account", userId], (current: any) => (current ? { ...current, balance } : current));
}

function readableError(error: unknown) {
  return readableErrorMessage(error, "No se pudo completar la acci?n. Intenta de nuevo.");
}

const GAME_REWARDS: Record<string, { coins: number; label: string }> = {
  trivia: { coins: 15, label: "Trivia correcta" },
  ruleta: { coins: 20, label: "Premio de ruleta" },
  raspa: { coins: 10, label: "Raspa y gana" },
  cofre: { coins: 25, label: "Cofre misterioso" },
  dado: { coins: 15, label: "Dado de la suerte" },
};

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

  const offerwallLinks = useQuery({
    queryKey: ["site-settings", "offerwall-links"],
    queryFn: async () => {
      const { data, error } = await offerwallDb
        .from("site_settings")
        .select("custom_sections")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return readOfferwallLinks((data as { custom_sections?: unknown } | null)?.custom_sections);
    },
    staleTime: 60_000,
  });

  const offerwallHistory = useQuery({
    queryKey: ["offerwall-history", account.userId],
    enabled: Boolean(account.userId),
    queryFn: async () => {
      const { data, error } = await offerwallDb
        .from("offerwall_completions")
        .select("id, provider, campaign_name, coins, payout, status, created_at")
        .eq("user_id", account.userId as string)
        .order("created_at", { ascending: false })
        .limit(20);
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

  const cpaLeadUrl = withSubId(offerwallLinks.data?.cpaleadUrl || DEFAULT_CPALEAD_URL, session?.user?.id ?? "");
  const theoremReachUrl = session?.user?.id
    ? `${THEOREMREACH_URL}?api_key=${THEOREMREACH_API_KEY}&user_id=${encodeURIComponent(session.user.id)}`
    : THEOREMREACH_URL;

  const openOfferwall = async (rawUrl: string) => {
    if (!session?.user?.id) {
      toast.error("Inicia sesi?n para abrir las tareas.");
      return;
    }
    const url = withSubId(rawUrl, session.user.id);
    if (!url) return;
    try {
      if (Capacitor.isNativePlatform()) {
        await Browser.open({ url });
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch {
      toast.error("No se pudo abrir el muro. Intenta de nuevo.");
    }
  };

  const openMonetag = async () => {
    if (!session?.user?.id) {
      toast.error("Inicia sesión para abrir las tareas.");
      return;
    }
    try {
      const key = `monetag-last-${session.user.id}`;
      const last = Number(window.localStorage.getItem(key) ?? 0);
      if (Date.now() - last < MONETAG_COOLDOWN_MS) {
        const mins = Math.ceil((MONETAG_COOLDOWN_MS - (Date.now() - last)) / 60000);
        toast.info(`Monetag disponible de nuevo en ~${mins} min.`);
      } else {
        window.localStorage.setItem(key, String(Date.now()));
        // TODO(remote): swap for a dedicated Monetag credit RPC when provisioned.
        const claim = await rpcClient.rpc("cupido_claim_game_reward", { _game_type: "monetag", _coins: MONETAG_REWARD, _label: "Monetag" });
        if (!claim.error) {
          setLastReward({ game: "monetag", coins: MONETAG_REWARD });
          toast.success(`+${MONETAG_REWARD} monedas por abrir Monetag.`);
          void refresh();
        }
      }
    } catch {
      // Coin credit is best-effort; still open the sponsor.
    }
    await openOfferwall(MONETAG_URL);
  };

  const balanceLabel = account.loading
    ? "..."
    : account.balanceUnavailable
      ? "—"
      : account.balance === Infinity
        ? "∞"
        : account.balance.toLocaleString("es");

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
    const channel = supabase
      .channel(`offerwall-live-${account.userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "offerwall_completions", filter: `user_id=eq.${account.userId}` }, async () => {
        await refresh();
        toast.success("Oferta completada: saldo actualizado.");
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "user_credits", filter: `user_id=eq.${account.userId}` }, () => {
        void refresh();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [account.userId]);

  const answerTrivia = async (index: number) => {
    if (picked !== null || busy) return;
    setPicked(index);
    if (index !== trivia.answer) {
      toast.error("Respuesta incorrecta. Intenta con la siguiente.");
      return;
    }
    await play("trivia", { correct: true });
  };

  const nextTrivia = () => {
    setPicked(null);
    setTriviaIndex((i) => (i + 1) % TRIVIA.length);
  };

  const spinWheel = async () => {
    if (busy) return;
    const reward = await play("ruleta");
    if (typeof reward === "number" && reward > 0) {
      const index = WHEEL_SEGMENTS.indexOf(reward);
      if (index >= 0) {
        const targetCenter = index * WHEEL_SEG + WHEEL_SEG / 2;
        const desiredMod = ((-targetCenter % 360) + 360) % 360;
        setWheelDeg((prev) => {
          const mod = ((prev % 360) + 360) % 360;
          let delta = desiredMod - mod;
          if (delta < 0) delta += 360;
          return prev + 5 * 360 + delta;
        });
        return;
      }
    }
    setWheelDeg((d) => d + 1080 + Math.floor(Math.random() * 360));
  };

  const play = async (game: string, payload: Record<string, unknown> = {}): Promise<number | null> => {
    if (!session) {
      toast.error("Inicia sesi?n para jugar y ganar monedas.");
      return null;
    }
    const rewardConfig = GAME_REWARDS[game] ?? { coins: 10, label: "Juego" };
    setBusy(game);
    try {
      let result: { ok?: boolean; reward?: number; coins?: number; balance?: number; already_played?: boolean; played?: boolean; message?: string } | null = null;
      const claim = await rpcClient.rpc("cupido_claim_game_reward", { _game_type: game, _coins: rewardConfig.coins, _label: rewardConfig.label });
      if (!claim.error) {
        const raw = claim.data as any;
        result = typeof raw === "number" ? { ok: true, reward: raw, coins: raw } : ((raw ?? {}) as any);
      } else {
        const isNewGame = game === "cofre" || game === "dado";
        const fallback = await rpcClient.rpc(isNewGame ? "cupido_play_game_plus" : "cupido_play_game", { _game: game, _payload: payload });
        if (fallback.error) throw claim.error;
        result = ((fallback.data ?? {}) as any);
      }
      if (result?.already_played || result?.played) {
        toast.info(result?.message ?? "Ya jugaste en este periodo. Vuelve m?s tarde.");
        return null;
      }
      const reward = Number(result?.reward ?? result?.coins ?? rewardConfig.coins ?? 0);
      setLastReward({ game, coins: reward });
      const nextBalance = typeof result?.balance === "number"
        ? result.balance
        : (typeof account.balance === "number" && Number.isFinite(account.balance) ? account.balance + reward : null);
      if (typeof nextBalance === "number") {
        updateLocalCredits(queryClient, session.user.id, nextBalance);
      }
      toast.success(result?.message ?? ("Ganaste " + reward + " monedas."));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["account", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-balance", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-wallet", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-profile", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-transparency"] }),
      ]);
      void account.refresh();
      return reward;
    } catch (error) {
      toast.error(readableError(error));
      return null;
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.2em] text-fuchsia-200/80">Zona de juegos</p>
          <h1 className="font-display text-3xl text-white">Juega y gana monedas reales</h1>
          <p className="text-sm text-muted-foreground">Cada partida acredita monedas directo a tu wallet (con límite diario anti-abuso).</p>
        </div>
        <div className="rounded-2xl border border-amber-300/30 bg-amber-500/10 px-5 py-3 text-right">
          <p className="flex items-center justify-end gap-1.5 text-xs uppercase tracking-wide text-amber-200/80">
            <CoinIcon className="size-4" /> Mis monedas
          </p>
          <p className="font-display text-2xl text-white">{balanceLabel}</p>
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

      <div className="grid gap-4 sm:grid-cols-2">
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
              const tone = reveal && isCorrect
                ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-100"
                : isPicked
                  ? "border-rose-400/50 bg-rose-500/15 text-rose-100"
                  : "border-white/10 bg-white/[0.03] text-white hover:bg-white/[0.07]";
              return (
                <button
                  key={option}
                  type="button"
                  disabled={picked !== null || busy !== null}
                  onClick={() => answerTrivia(index)}
                  className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left text-sm transition disabled:opacity-80 ${tone}`}
                >
                  {option}
                  {reveal && isCorrect && <span className="text-xs font-bold">✓</span>}
                </button>
              );
            })}
          </div>
          {picked !== null && (
            <Button variant="outline" className="mt-3 w-full" onClick={nextTrivia} disabled={busy !== null}>
              Siguiente pregunta
            </Button>
          )}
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
              <div
                className="relative size-full overflow-hidden rounded-full border-4 border-amber-300/50 shadow-[0_0_40px_rgba(245,158,11,0.35)] transition-transform duration-[1400ms] ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{
                  transform: `rotate(${wheelDeg}deg)`,
                  background:
                    "conic-gradient(from 0deg, #f43f5e 0deg 60deg, #f59e0b 60deg 120deg, #22c55e 120deg 180deg, #0ea5e9 180deg 240deg, #a855f7 240deg 300deg, #ec4899 300deg 360deg)",
                }}
              >
                {WHEEL_SEGMENTS.map((value, i) => (
                  <div key={value} className="absolute inset-0" style={{ transform: `rotate(${i * WHEEL_SEG + WHEEL_SEG / 2}deg)` }}>
                    <span className="absolute left-1/2 top-2.5 -translate-x-1/2 text-sm font-black text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]">
                      {value}
                    </span>
                  </div>
                ))}
              </div>
              <div className="absolute inset-0 m-auto grid size-16 place-items-center rounded-full border-2 border-amber-300/40 bg-[#0a080b] text-amber-200">
                {busy === "ruleta" ? <Loader2 className="size-6 animate-spin" /> : <Sparkles className="size-6" />}
              </div>
            </div>
          </div>
          <Button className="w-full gap-2" onClick={spinWheel} disabled={busy !== null || !session}>
            {busy === "ruleta" ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />} Girar ruleta
          </Button>
        </section>

        <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="grid size-10 place-items-center rounded-xl bg-fuchsia-500/20 text-fuchsia-200"><Scissors className="size-5" /></span>
            <div>
              <h2 className="font-display text-lg text-white">Raspa y gana</h2>
              <p className="text-xs text-muted-foreground">Raspa la tarjeta y descubre tu premio.</p>
            </div>
          </div>
          <div className="my-4 grid grid-cols-3 gap-2">
            {[0, 1, 2].map((cell) => (
              <div key={cell} className="grid aspect-square place-items-center rounded-xl border border-white/10 bg-gradient-to-br from-zinc-800 to-zinc-900 text-2xl">
                <Ticket className="size-6 text-white/40" />
              </div>
            ))}
          </div>
          <Button className="w-full gap-2" variant="secondary" onClick={() => void play("raspa")} disabled={busy !== null || !session}>
            {busy === "raspa" ? <Loader2 className="size-4 animate-spin" /> : <Gamepad2 className="size-4" />} Raspar tarjeta
          </Button>
        </section>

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
              <p className="text-xs text-muted-foreground">Lanza el dado y gana según tu número.</p>
            </div>
          </div>
          <div className="my-4 grid place-items-center rounded-2xl border border-white/10 bg-black/20 py-8 text-5xl">🎲</div>
          <Button className="w-full gap-2" onClick={() => void play("dado")} disabled={busy !== null || !session}>
            {busy === "dado" ? <Loader2 className="size-4 animate-spin" /> : <Dices className="size-4" />} Lanzar dado
          </Button>
        </section>
      </div>

      <section className="mt-6 overflow-hidden rounded-3xl border border-fuchsia-300/25 bg-gradient-to-br from-fuchsia-600/20 via-[#12061a] to-amber-500/10 p-5 shadow-[0_0_40px_rgba(217,70,239,0.12)]">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-2xl bg-fuchsia-500/25 text-fuchsia-100 ring-1 ring-fuchsia-300/30"><ClipboardList className="size-6" /></span>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-200/90">Muro de recompensas</p>
              <h2 className="font-display text-2xl text-white">Tareas y Encuestas que Pagan</h2>
              <p className="text-sm text-white/70">Completa ofertas, gana monedas y retira tu saldo real.</p>
            </div>
          </div>
          <div className="rounded-2xl border border-amber-300/25 bg-black/20 px-4 py-2 text-right">
            <p className="text-[10px] uppercase tracking-wide text-amber-100/70">Potencial de monedas</p>
            <p className="font-display text-xl text-amber-200">+100 a +5,000</p>
          </div>
        </div>

        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-fuchsia-300/30 bg-[linear-gradient(135deg,rgba(88,28,135,0.45),rgba(0,0,0,0.25))] p-4">
            <p className="flex items-center gap-2 text-sm font-bold text-white"><Sparkles className="size-4 text-fuchsia-200" /> Dark Arcade (CPAlead)</p>
            <p className="mt-1 text-xs text-white/60">Encuestas, apps y misiones con pago directo a tu billetera.</p>
            <Button className="mt-3 w-full gap-2" onClick={() => session ? setOfferwallOpen(true) : toast.error("Inicia sesión para abrir las tareas.")}>
              <ExternalLink className="size-4" /> Abrir muro
            </Button>
          </div>

          <div className="rounded-2xl border border-emerald-300/25 bg-emerald-500/[0.08] p-4">
            <p className="flex items-center gap-2 text-sm font-bold text-white"><Zap className="size-4 text-emerald-200" /> TheoremReach</p>
            <p className="mt-1 text-xs text-white/60">Encuestas de marcas que pagan por cada respuesta.</p>
            <Button className="mt-3 w-full gap-2" variant="secondary" disabled={!session} onClick={() => void openOfferwall(theoremReachUrl)}>
              <ExternalLink className="size-4" /> Abrir encuestas
            </Button>
          </div>

          <div className="rounded-2xl border border-amber-300/25 bg-amber-500/[0.08] p-4">
            <p className="flex items-center gap-2 text-sm font-bold text-white"><Coins className="size-4 text-amber-200" /> Monetag</p>
            <p className="mt-1 text-xs text-white/60">Abre el patrocinador y gana +{MONETAG_REWARD} monedas (cada 10 min).</p>
            <Button className="mt-3 w-full gap-2" variant="secondary" disabled={!session} onClick={() => void openMonetag()}>
              <ExternalLink className="size-4" /> Abrir y ganar
            </Button>
          </div>

          <div className="rounded-2xl border border-sky-300/25 bg-sky-500/[0.08] p-4">
            <p className="flex items-center gap-2 text-sm font-bold text-white"><ClipboardList className="size-4 text-sky-200" /> CPX Research</p>
            <p className="mt-1 text-xs text-white/60">Encuestas premium. Disponible al aprobar la aplicación.</p>
            <Button className="mt-3 w-full gap-2" variant="secondary" onClick={() => setCpxOpen(true)}>
              <ClipboardList className="size-4" /> Ver estado
            </Button>
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-black/20 p-3">
          <p className="mr-auto text-xs text-white/60">¿Ya completaste una tarea? El saldo se acredita automático.</p>
          <Button size="sm" className="gap-2" variant="secondary" onClick={() => void refresh()} disabled={!account.userId || account.loading}>
            {account.loading ? <Loader2 className="size-4 animate-spin" /> : <Zap className="size-4" />} Comprobar pago
          </Button>
          <Button size="sm" className="gap-2" variant="outline" onClick={() => void offerwallHistory.refetch()} disabled={!account.userId || offerwallHistory.isFetching}>
            {offerwallHistory.isFetching ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Historial
          </Button>
        </div>

        <Dialog open={offerwallOpen} onOpenChange={setOfferwallOpen}>
          <DialogContent className="max-w-5xl border-white/10 bg-[#0b0712] p-2 sm:p-3">
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              <div>
                <p className="text-sm font-semibold text-white">Muro de Ofertas Dark Arcade</p>
                <p className="text-xs text-white/50">Completa la oferta y vuelve: tu saldo se actualiza en tiempo real.</p>
              </div>
              <Button size="sm" variant="outline" className="gap-2" onClick={() => window.open(cpaLeadUrl, "_blank", "noopener,noreferrer")} disabled={!session}><ExternalLink className="size-4" /> Abrir aparte</Button>
            </div>
            {cpaLeadUrl ? <iframe title="Dark Arcade Offerwall" src={cpaLeadUrl} className="h-[72vh] w-full rounded-xl border border-white/10 bg-white" /> : <p className="p-4 text-sm text-white/60">Inicia sesi?n para cargar tu muro personalizado.</p>}
          </DialogContent>
        </Dialog>

        <Dialog open={cpxOpen} onOpenChange={setCpxOpen}>
          <DialogContent className="max-w-md border-white/10 bg-[#0b0712]">
            <div className="space-y-2 p-1">
              <p className="text-sm font-semibold text-white">CPX Research — en revisión</p>
              <p className="text-sm text-white/60">
                La aplicación todavía no está aprobada (app_id pendiente). Cuando CPX valide el alta, este muro de encuestas se activará automáticamente.
              </p>
              <p className="text-xs text-white/40">ID de aplicación: {CPX_APP_ID}</p>
            </div>
          </DialogContent>
        </Dialog>

        {!session ? (
          <p className="text-sm text-muted-foreground">
            <Link to="/auth" search={{ ref: "" }} className="font-semibold text-white underline">Inicia sesi?n</Link> para abrir las tareas y ver tu historial.
          </p>
        ) : offerwallHistory.isLoading ? (
          <p className="text-sm text-muted-foreground">Cargando tu historial...</p>
        ) : offerwallHistory.isError ? (
          <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/60">El historial se activar? al aplicar el m?dulo de ofertas en el servidor.</p>
        ) : !offerwallHistory.data?.length ? (
          <p className="text-sm text-muted-foreground">A?n no tienes tareas completadas. ?Abre el muro y gana tus primeras monedas!</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {offerwallHistory.data.map((row, index) => (
              <li key={row.id ?? index} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate text-white">{row.campaign_name || row.provider || "Tarea completada"}</span>
                  <span className="block text-xs text-white/50">
                    {[row.provider, row.created_at ? new Date(row.created_at).toLocaleString("es") : null].filter(Boolean).join(" ? ")}
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-emerald-300">+{Number(row.coins ?? 0).toLocaleString("es")} monedas</span>
              </li>
            ))}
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
          <p className="text-sm text-muted-foreground">Cargando movimientos…</p>
        ) : transparency.isError ? (
          <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/60">
            El panel de transparencia se activará al aplicar el módulo en el servidor.
          </p>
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
