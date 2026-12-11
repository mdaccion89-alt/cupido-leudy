import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { ClipboardList, Coins, Dices, Gamepad2, Gift, Loader2, RefreshCw, RotateCw, Scissors, Sparkles, Ticket, Trophy } from "lucide-react";
import { toast } from "sonner";
import { CoinIcon } from "@/components/cupido/coin-icon";
import { Button } from "@/components/ui/button";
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

  const openOfferwall = async (rawUrl: string) => {
    if (!session?.user?.id) {
      toast.error("Inicia sesi\u00f3n para abrir las tareas.");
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
      window.location.href = url;
    }
  };

  const offerwallButtons = [
    { label: "Abrir CPAlead", url: offerwallLinks.data?.cpaleadUrl || DEFAULT_CPALEAD_URL },
    ...(offerwallLinks.data?.cpxUrl ? [{ label: "Abrir CPX Research", url: offerwallLinks.data.cpxUrl }] : []),
  ];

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
    }
    await account.refresh();
  };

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
    setWheelDeg((d) => d + 1080 + Math.floor(Math.random() * 360));
    await play("ruleta");
  };

  const play = async (game: string, payload: Record<string, unknown> = {}) => {
    if (!session) {
      toast.error("Inicia sesión para jugar y ganar monedas.");
      return;
    }
    setBusy(game);
    try {
      const isNewGame = game === "cofre" || game === "dado";
      const { data, error } = await rpcClient.rpc(isNewGame ? "cupido_play_game_plus" : "cupido_play_game", { _game: game, _payload: payload });
      if (error) throw error;
      const result = (data ?? {}) as { ok?: boolean; reward?: number; balance?: number; already_played?: boolean; played?: boolean; message?: string };
      if (result.already_played || result.played) {
        toast.info(result.message ?? "Ya jugaste en este periodo. Vuelve más tarde.");
        return;
      }
      const reward = Number(result.reward ?? 0);
      setLastReward({ game, coins: reward });
      if (typeof result.balance === "number") {
        updateLocalCredits(queryClient, session.user.id, result.balance);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["account", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-balance", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-wallet", session.user.id] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-profile", session.user.id] }),
      ]);
      void account.refresh();
      toast.success(result.message ?? ("Ganaste " + reward + " monedas."));
    } catch (error) {
      toast.error(readableError(error));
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
            <div
              className="grid size-32 place-items-center rounded-full border-4 border-amber-300/40 bg-[conic-gradient(from_0deg,#f43f5e_0deg,#f59e0b_60deg,#22c55e_120deg,#0ea5e9_180deg,#a855f7_240deg,#f43f5e_300deg,#f59e0b_360deg)] shadow-[0_0_40px_rgba(245,158,11,0.35)] transition-transform duration-[1200ms] ease-out"
              style={{ transform: `rotate(${wheelDeg}deg)` }}
            >
              <div className="grid size-14 place-items-center rounded-full bg-[#0a080b] text-amber-200">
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

      <section className="mt-6 rounded-3xl border border-fuchsia-300/25 bg-fuchsia-500/[0.07] p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="grid size-10 place-items-center rounded-xl bg-fuchsia-500/20 text-fuchsia-200"><ClipboardList className="size-5" /></span>
            <div>
              <h2 className="font-display text-xl text-white">Tareas y Encuestas que Pagan</h2>
              <p className="text-xs text-muted-foreground">Completa encuestas y ofertas para sumar monedas reales.</p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={() => void offerwallHistory.refetch()}
            disabled={!account.userId || offerwallHistory.isFetching}
          >
            {offerwallHistory.isFetching ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Actualizar
          </Button>
        </div>

        <div className="mb-4 grid gap-2 sm:grid-cols-2">
          {offerwallButtons.map((item) => {
            const configured = Boolean(item.url);
            return (
              <Button
                key={item.label}
                className="w-full gap-2"
                variant={configured ? "default" : "outline"}
                disabled={!configured || !session}
                onClick={() => void openOfferwall(item.url)}
              >
                <ClipboardList className="size-4" /> {item.label}
              </Button>
            );
          })}
        </div>

        {!session ? (
          <p className="text-sm text-muted-foreground">
            <Link to="/auth" search={{ ref: "" }} className="font-semibold text-white underline">Inicia sesión</Link> para abrir las tareas y ver tu historial.
          </p>
        ) : offerwallHistory.isLoading ? (
          <p className="text-sm text-muted-foreground">Cargando tu historial…</p>
        ) : offerwallHistory.isError ? (
          <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/60">El historial se activará al aplicar el módulo de ofertas en el servidor.</p>
        ) : !offerwallHistory.data?.length ? (
          <p className="text-sm text-muted-foreground">Aún no tienes tareas completadas. ¡Abre un muro y gana tus primeras monedas!</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {offerwallHistory.data.map((row, index) => (
              <li key={row.id ?? index} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate text-white">{row.campaign_name || row.provider || "Tarea completada"}</span>
                  <span className="block text-xs text-white/50">
                    {[row.provider, row.created_at ? new Date(row.created_at).toLocaleString("es") : null].filter(Boolean).join(" · ")}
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
