import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins, Gamepad2, Loader2, RotateCw, Scissors, Sparkles, Ticket, Trophy } from "lucide-react";
import { toast } from "sonner";
import { CoinIcon } from "@/components/cupido/coin-icon";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAccount } from "@/lib/account";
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

  const balanceLabel = account.loading
    ? "..."
    : account.balanceUnavailable
      ? "—"
      : account.balance === Infinity
        ? "∞"
        : account.balance.toLocaleString("es");

  const refresh = async () => {
    if (account.userId) {
      void queryClient.invalidateQueries({ queryKey: ["account", account.userId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", account.userId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-transparency"] });
    }
    await account.refresh();
  };

  const play = async (game: string, payload: Record<string, unknown> = {}) => {
    if (!session) {
      toast.error("Inicia sesión para jugar y ganar monedas reales.");
      return;
    }
    setBusy(game);
    try {
      const { data, error } = await rpcClient.rpc("cupido_play_game", { _game: game, _payload: payload });
      if (error) {
        const message = error.message || "";
        if (error.code === "PGRST202" || /could not find the function/i.test(message)) {
          toast.error("Los juegos se están activando. Vuelve en un momento.");
          return;
        }
        if (message.includes("GAME_DAILY_LIMIT")) {
          toast.error("Alcanzaste el límite de partidas de hoy. Vuelve mañana.");
          return;
        }
        if (message.includes("NOT_AUTHENTICATED")) {
          toast.error("Inicia sesión para jugar.");
          return;
        }
        throw error;
      }
      const coins = Number(data ?? 0);
      setLastReward({ game, coins });
      if (coins > 0) {
        toast.success(`¡Ganaste +${coins} monedas!`);
        if (account.userId) {
          queryClient.setQueryData<AccountCache>(["account", account.userId], (current) =>
            current
              ? { ...current, balance: current.balance === -1 ? -1 : (Number(current.balance) || 0) + coins }
              : current,
          );
        }
      } else {
        toast.info("Esta vez no hubo monedas. ¡Intenta de nuevo!");
      }
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo jugar. Inténtalo de nuevo.");
    } finally {
      setBusy(null);
    }
  };

  const trivia = TRIVIA[triviaIndex]!;
  const answerTrivia = (index: number) => {
    if (picked !== null || busy) return;
    setPicked(index);
    void play("trivia", { correct: index === trivia.answer, qid: triviaIndex });
  };
  const nextTrivia = () => {
    setPicked(null);
    setTriviaIndex(Math.floor(Math.random() * TRIVIA.length));
  };

  const spinWheel = () => {
    if (busy) return;
    setWheelDeg((value) => value + 720 + Math.floor(Math.random() * 360));
    void play("ruleta");
  };

  const transparency = useQuery({
    queryKey: ["cupido-transparency"],
    retry: false,
    queryFn: async () => {
      const { data, error } = await (supabase as unknown as {
        rpc: (name: string) => Promise<{ data: TransparencyRow[] | null; error: { message: string } | null }>;
      }).rpc("cupido_transparency_feed");
      if (error) throw error;
      return Array.isArray(data) ? data : [];
    },
  });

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

        <section className="rounded-3xl border border-amber-300/25 bg-amber-500/[0.08] p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="grid size-10 place-items-center rounded-xl bg-amber-400/20 text-amber-200"><Coins className="size-5" /></span>
            <div>
              <h2 className="font-display text-lg text-white">Ofertas</h2>
              <p className="text-xs text-muted-foreground">Compra monedas o reclama recompensas diarias.</p>
            </div>
          </div>
          <p className="mb-4 text-sm text-white/70">Aprovecha los paquetes con descuento y las misiones para seguir jugando.</p>
          <Button asChild className="w-full">
            <Link to="/tienda">Ver ofertas</Link>
          </Button>
        </section>
      </div>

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
