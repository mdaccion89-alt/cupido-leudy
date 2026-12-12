import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Coins, Gift, Loader2, LockKeyhole, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAccount } from "@/lib/account";
import { useAuth } from "@/lib/auth-context";
import { DAILY_REWARDS, DAY_MS, coinsToUsd, formatCountdownClock, nextDailyDay } from "@/lib/rewards";
import { claimDailyReward } from "@/lib/rewards.functions";

export function DailyReward() {
  const account = useAccount();
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const claimDaily = useServerFn(claimDailyReward);
  const [now, setNow] = useState(() => Date.now());
  const [claiming, setClaiming] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const lastClaim = account.lastDailyClaim ? Date.parse(account.lastDailyClaim) : 0;
  const nextClaimAt = lastClaim > 0 ? lastClaim + DAY_MS : 0;
  const waitingMs = Math.max(0, nextClaimAt - now);
  const serverLocked = lastClaim > 0 && waitingMs > 0;
  const locked = serverLocked || claiming || account.loading;
  const nextDay = nextDailyDay(account.dailyStreak, lastClaim, now);
  const claimLabel = nextDay === 1 ? "Reclamar día 1" : `Reclamar día ${nextDay}`;

  const claim = async () => {
    const userId = session?.user.id;
    if (!userId) {
      toast.error("Inicia sesión para reclamar tu premio diario.");
      return;
    }
    if (claiming) return;
    // strict 24h client guard (server is source of truth too)
    const last = account.lastDailyClaim ? Date.parse(account.lastDailyClaim) : 0;
    if (last && Date.now() < last + DAY_MS) {
      setNow(Date.now());
      toast.info("Aún no pasan 24 horas. Espera la cuenta regresiva.");
      return;
    }
    setClaiming(true);
    const syncAfterClaim = async () => {
      await queryClient.invalidateQueries({ queryKey: ["account", userId] });
      await queryClient.invalidateQueries({ queryKey: ["cupido-balance", userId] });
      await queryClient.invalidateQueries({ queryKey: ["cupido-profile", userId] });
      await account.refresh();
      void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", userId] });
      setNow(Date.now());
    };
    try {
      let result: { awarded: number; day: number; streak: number; balance: number; withdrawable: number | null } | null = null;
      try {
        result = await claimDaily();
      } catch (serverError) {
        // Fallback seguro: ejecutar RPC directa en Supabase (validación 24h en DB) si la server fn falla / devuelve respuesta no-JSON.
        const { data, error } = await supabase.rpc("cupido_claim_daily_reward");
        if (error) throw serverError instanceof Error ? serverError : error;
        if (!data || typeof data !== "object") throw new Error("Respuesta inválida al reclamar premio.");
        const r = data as Record<string, unknown>;
        result = {
          awarded: Number(r["awarded"] ?? 0),
          day: Number(r["day"] ?? 0),
          streak: Number(r["streak"] ?? 0),
          balance: Number(r["balance"] ?? 0),
          withdrawable: r["withdrawable"] === null || r["withdrawable"] === undefined ? null : Number(r["withdrawable"]),
        };
        if (![result.awarded, result.day, result.streak, result.balance].every(Number.isFinite)) {
          throw new Error("No se pudo confirmar la recompensa.");
        }
      }
      const earnedUsd = coinsToUsd(result.awarded);
      const total = result.withdrawable !== null && Number.isFinite(result.withdrawable) ? ` · saldo retirable US$${result.withdrawable.toFixed(3)}` : "";
      toast.success(`Día ${result.day}: +${result.awarded} monedas (US$${earnedUsd.toFixed(3)})${total}`);
      await syncAfterClaim();
    } catch (error) {
      const message = error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? "No se pudo reclamar el premio.");
      if (message.includes("DAILY_REWARD_ALREADY_CLAIMED") || message.toLowerCase().includes("ya reclamaste") || message.includes("24")) {
        await account.refresh().catch(() => undefined);
        await queryClient.invalidateQueries({ queryKey: ["account", userId] });
        setNow(Date.now());
        toast.info("Premio diario bloqueado: debes esperar 24 horas exactas.");
      } else {
        toast.error(message || "No se pudo reclamar el premio.");
      }
    } finally {
      setClaiming(false);
    }
  };

  return (
    <section className="rounded-2xl border border-amber-300/25 bg-amber-400/[0.06] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gift className="size-4 text-amber-200" />
          <p className="text-sm font-medium text-white">Premio diario · 5 días</p>
        </div>
        <span className="rounded-full border border-amber-300/20 bg-black/20 px-2 py-0.5 text-[10px] font-semibold text-amber-100/80">24h estrictas</span>
      </div>
      <div className="mt-3 grid grid-cols-5 gap-1.5 sm:gap-2">
        {DAILY_REWARDS.map((amount, index) => {
          const day = index + 1;
          const done = day <= account.dailyStreak && day !== nextDay;
          return (
            <div
              key={day}
              className={`relative flex min-w-0 flex-col items-center rounded-xl border px-1 py-2 text-center text-[10px] sm:text-[11px] ${
                done
                  ? "border-amber-300/40 bg-amber-400/15 text-amber-100"
                  : day === nextDay
                    ? "border-amber-300/60 bg-amber-400/10 text-amber-100"
                    : "border-white/10 text-muted-foreground"
              }`}
            >
              <span className={`mb-1 grid size-8 place-items-center rounded-xl ${day === nextDay ? "bg-amber-300/20 text-amber-100 shadow-[0_0_20px_rgba(251,191,36,0.2)]" : done ? "bg-emerald-300/10 text-emerald-200" : "bg-white/[0.04] text-white/45"}`}>
                {done ? <Check className="size-4" /> : day === nextDay ? <Gift className="size-4" /> : <LockKeyhole className="size-3.5" />}
              </span>
              <p className="font-display text-xs text-amber-200 sm:text-sm"><Coins className="mr-0.5 inline size-3" />{amount}</p>
              <p className="mt-0.5 whitespace-nowrap">Día {day}</p>
              <p className="text-[9px] text-white/40">US${coinsToUsd(amount).toFixed(3)}</p>
            </div>
          );
        })}
      </div>
      <div className="mt-3 grid gap-2">
        <Button className="w-full gap-2" disabled={locked} onClick={() => void claim()}>
          {claiming ? <Loader2 className="size-4 animate-spin" /> : serverLocked ? <LockKeyhole className="size-4" /> : <Sparkles className="size-4" />}
          {claiming ? "Reclamando..." : serverLocked ? `Vuelve en ${formatCountdownClock(waitingMs)}` : account.loading ? "Cargando..." : claimLabel}
        </Button>
        <p className="text-center text-[11px] text-white/45">Cuenta regresiva real de 24h. El servidor valida cada reclamo y suma el premio a tu saldo retirable.</p>
        <Button asChild variant="outline" className="w-full gap-2 border-amber-200/25">
          <Link to="/juegos" search={{}}>
            Gana monedas gratis en Ofertas
          </Link>
        </Button>
      </div>
    </section>
  );
}
