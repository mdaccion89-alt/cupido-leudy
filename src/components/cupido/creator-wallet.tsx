import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useAccount } from "@/lib/account";
import { useAuth } from "@/lib/auth-context";
import {
  COUNTRIES,
  GRAN_LIGA_MIN_WITHDRAWAL,
  MIN_WITHDRAWAL,
  countryFlag,
  countryName,
  isValidCryptoWithdrawalDestination,
  isValidWithdrawalEmail,
  isValidWithdrawalPhone,
  readableErrorMessage,
  withdrawalDestinationKind,
  withdrawalMethods,
} from "@/lib/cupido";
import { savePayoutAccount, usePayoutAccount } from "@/lib/payout-account";

const CREATOR_TIERS_USD = [3, 5, 10, 25, 50, 100, 250] as const;
const COINS_PER_USD = 12500;
const CREATOR_TIER_COINS: Record<number, number> = {
  3: 37_500,
  5: 62_500,
  10: 125_000,
  25: 312_500,
  50: 625_000,
  100: 1_250_000,
  250: 3_125_000,
};

type CreatorWithdrawal = {
  id: string;
  amount: number;
  status: string;
  method: string | null;
  country_code: string | null;
  created_at: string;
};

export function CreatorWalletPanel() {
  const { session } = useAuth();
  const viewerId = session?.user.id ?? null;
  const account = useAccount();
  const queryClient = useQueryClient();
  const minimumWithdrawal = account.isGranLiga ? GRAN_LIGA_MIN_WITHDRAWAL : MIN_WITHDRAWAL;

  const [amount, setAmount] = useState(String(minimumWithdrawal));
  const [country, setCountry] = useState("DO");
  const [method, setMethod] = useState("PayPal");
  const [destination, setDestination] = useState("");
  const destinationKind = withdrawalDestinationKind(method);

  const payoutAccount = usePayoutAccount(viewerId);
  const payoutPrefilledRef = useRef(false);
  useEffect(() => {
    const saved = payoutAccount.data;
    if (!saved || payoutPrefilledRef.current) return;
    payoutPrefilledRef.current = true;
    setCountry(saved.country_code || "DO");
    setMethod(saved.method || "PayPal");
    setDestination(saved.account_details);
  }, [payoutAccount.data]);

  const balance = useQuery({
    queryKey: ["cupido-creator-balance", viewerId],
    enabled: Boolean(viewerId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cupido_creator_balances")
        .select("balance")
        .eq("user_id", viewerId!)
        .maybeSingle();
      if (error) throw error;
      return Number(data?.balance ?? 0);
    },
  });

  const history = useQuery({
    queryKey: ["cupido-creator-withdrawals", viewerId],
    enabled: Boolean(viewerId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cupido_withdrawals")
        .select("id,amount,status,method,country_code,created_at")
        .eq("user_id", viewerId!)
        .eq("wallet_type", "creator")
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      return (data ?? []) as CreatorWithdrawal[];
    },
  });

  useEffect(() => {
    if (!viewerId) return;
    const channel = supabase
      .channel(`cupido-creator-${viewerId}-${crypto.randomUUID()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_creator_balances", filter: `user_id=eq.${viewerId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-creator-balance", viewerId] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_withdrawals", filter: `user_id=eq.${viewerId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-creator-withdrawals", viewerId] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [queryClient, viewerId]);

  const withdraw = useMutation({
    mutationFn: async () => {
      const value = Number(amount);
      const target = destination.trim();
      if (!Number.isFinite(value) || value < minimumWithdrawal) {
        throw new Error(`El retiro mínimo desde la Billetera Creador es US$${minimumWithdrawal.toFixed(2)}.`);
      }
      if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-7) throw new Error("El monto debe tener como máximo dos decimales.");
      if (destinationKind === "email" && !isValidWithdrawalEmail(target)) throw new Error("Ingresa un correo electrónico válido para el método seleccionado.");
      if (destinationKind === "email-or-phone" && !isValidWithdrawalEmail(target) && !isValidWithdrawalPhone(target)) throw new Error("Ingresa un correo válido o un teléfono con código de país.");
      if (destinationKind === "crypto" && !isValidCryptoWithdrawalDestination(target)) throw new Error("Ingresa una dirección de billetera válida, sin espacios.");
      if (destinationKind === "generic" && !target) throw new Error("Completa los datos de destino del retiro.");
      const rpcClient = supabase as unknown as { rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
      const { data, error } = await rpcClient.rpc("cupido_request_creator_withdrawal", {
        _amount: value,
        _country_code: country,
        _method: method,
        _account_details: target,
      });
      if (error) throw error;
      if (!data) throw new Error("No se recibió la confirmación del retiro.");
      return { value, destination: target };
    },
    onSuccess: ({ value, destination: savedDestination }) => {
      if (viewerId) void savePayoutAccount(viewerId, country, method, savedDestination);
      void queryClient.invalidateQueries({ queryKey: ["cupido-creator-balance", viewerId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-creator-withdrawals", viewerId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-payout-account", viewerId] });
      toast.success(`Solicitud de US$${value.toFixed(2)} enviada desde tu Billetera Creador.`);
    },
    onError: (error) => {
      const message = readableErrorMessage(error, "No se pudo solicitar el retiro de Creador.");
      if (message.includes("INSUFFICIENT_CREATOR_BALANCE") || message.includes("No tienes saldo")) {
        void queryClient.invalidateQueries({ queryKey: ["cupido-creator-balance", viewerId] });
        toast.error("Tu saldo de Creador no alcanza para ese monto. Revisa el saldo disponible e inténtalo de nuevo.");
      }
      else if (message.includes("MINIMUM_WITHDRAWAL")) toast.error(`El retiro mínimo desde la Billetera Creador es US$${minimumWithdrawal.toFixed(2)} (${Math.round(minimumWithdrawal * COINS_PER_USD).toLocaleString("es")} monedas).`);
      else toast.error(message);
    },
  });

  const creatorUsd = balance.data ?? 0;
  // Solo centavos completos son retirables: truncar, nunca redondear arriba.
  const withdrawableUsd = Math.floor(creatorUsd * 100 + 1e-9) / 100;
  const creatorCoins = Math.max(0, Math.round(creatorUsd * COINS_PER_USD));
  const nextTier = CREATOR_TIERS_USD.find((tier) => tier > withdrawableUsd + 1e-9) ?? null;
  const tierProgress = nextTier ? Math.min(100, (withdrawableUsd / nextTier) * 100) : 100;
  const rows = history.data ?? [];
  const paidUsd = rows.filter((item) => item.status === "pagado" || item.status === "approved").reduce((sum, item) => sum + Number(item.amount ?? 0), 0);
  const pendingUsd = rows.filter((item) => !["pagado", "approved", "rejected"].includes(item.status)).reduce((sum, item) => sum + Number(item.amount ?? 0), 0);

  return (
    <section id="creador" className="mt-8 rounded-3xl border border-fuchsia-300/25 bg-[linear-gradient(160deg,rgba(217,70,239,0.14),rgba(10,8,16,0.6))] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="size-5 text-fuchsia-300" />
          <div>
            <h2 className="font-display text-xl text-white">Billetera Creador</h2>
            <p className="text-xs text-white/60">Retiros independientes por Likes Azules y regalos recibidos.</p>
          </div>
        </div>
        <Badge className="bg-fuchsia-500/20 text-fuchsia-100">Solo creadores</Badge>
      </div>

      {paidUsd > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-300/30 bg-emerald-500/10 px-4 py-3">
          <p className="text-sm text-emerald-50">Tu primer retiro de Creador fue pagado. Sigue creando para ganar más.</p>
          <span className="text-xs font-semibold text-emerald-200">US${paidUsd.toFixed(2)} cobrados</span>
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[0.95fr_1.05fr]">
        <div className="rounded-2xl border border-fuchsia-300/25 bg-black/30 p-4">
          <p className="text-xs uppercase tracking-wide text-fuchsia-200/80">Saldo disponible</p>
          <p className="mt-2 font-display text-4xl text-white">US${withdrawableUsd.toLocaleString("es", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
          <p className="mt-1 text-xs text-fuchsia-100/80">{creatorCoins.toLocaleString("es")} monedas equivalentes</p>
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-black/40 ring-1 ring-fuchsia-300/30">
            <div className="h-full rounded-full bg-[linear-gradient(90deg,#a21caf_0%,#e879f9_60%,#fdf4ff_100%)] transition-[width] duration-500" style={{ width: `${tierProgress}%` }} />
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-fuchsia-100/70">
            <span>{nextTier ? `Faltan US$${(nextTier - withdrawableUsd).toFixed(2)} para US$${nextTier.toFixed(2)}` : "Nivel máximo desbloqueado"}</span>
            <span>{Math.round(tierProgress)}%</span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-black/25 p-2">
              <p className="text-[10px] uppercase tracking-wide text-fuchsia-200/70">Disponible</p>
              <p className="text-sm font-bold text-white">US${withdrawableUsd.toFixed(2)}</p>
            </div>
            <div className="rounded-xl bg-black/25 p-2">
              <p className="text-[10px] uppercase tracking-wide text-fuchsia-200/70">Pendiente</p>
              <p className="text-sm font-bold text-white">US${pendingUsd.toFixed(2)}</p>
            </div>
            <div className="rounded-xl bg-black/25 p-2">
              <p className="text-[10px] uppercase tracking-wide text-fuchsia-200/70">Pagado</p>
              <p className="text-sm font-bold text-white">US${paidUsd.toFixed(2)}</p>
            </div>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-white/50">Cada Like Azul acredita 20 monedas equivalentes y cada regalo recibido suma su valor en efectivo. No se mezcla con la billetera de Juegos & Encuestas.</p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Monto (USD)</Label>
              <Input type="number" min={minimumWithdrawal} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>País</Label>
              <Select value={country} onValueChange={(value) => { setCountry(value); setMethod(withdrawalMethods(value)[0] ?? "PayPal"); setDestination(""); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-72">
                  {COUNTRIES.map(([code, name]) => (
                    <SelectItem key={code} value={code}>{countryFlag(code)} {name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Método</Label>
              <Select value={method} onValueChange={(value) => { setMethod(value); setDestination(""); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {withdrawalMethods(country).map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>
                {destinationKind === "email" ? "Correo de PayPal / Payoneer"
                  : destinationKind === "email-or-phone" ? "Correo o teléfono de Zelle"
                    : destinationKind === "crypto" ? "ID de Binance o wallet USDT"
                      : `Destino de ${method}`}
              </Label>
              <Input value={destination} onChange={(event) => setDestination(event.target.value)} placeholder="Correo PayPal / Payoneer de retiro" autoCapitalize="none" maxLength={200} />
            </div>
          </div>
          <Button className="mt-4 w-full" disabled={withdraw.isPending || !viewerId} onClick={() => withdraw.mutate()}>
            {withdraw.isPending ? <Loader2 className="animate-spin" /> : <Wallet />} Solicitar retiro de Creador
          </Button>
          <p className="mt-2 text-[11px] text-white/50">Mínimo US${minimumWithdrawal.toFixed(2)} ({Math.round(minimumWithdrawal * COINS_PER_USD).toLocaleString("es")} monedas). La revisión del retiro es la misma que la del Admin Supremo.</p>
          <p className="mt-2 text-[10px] leading-relaxed text-white/45">$3.00 = 37,500 · $5.00 = 62,500 · $10.00 = 125,000 · $25.00 = 312,500 · $50.00 = 625,000 · $100.00 = 1,250,000 monedas</p>

          <div className="mt-4">
            <p className="mb-2 text-xs font-semibold text-white/80">Historial de Creador</p>
            {history.isLoading && <p className="text-sm text-muted-foreground">Cargando…</p>}
            {!history.isLoading && !rows.length && <p className="text-sm text-muted-foreground">Aún no tienes retiros de Creador.</p>}
            <div className="space-y-2">
              {rows.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/20 px-3 py-2">
                  <div>
                    <p className="text-sm text-white">US${Number(item.amount).toFixed(2)}</p>
                    <p className="text-xs text-muted-foreground">{item.method} · {countryName(item.country_code)}</p>
                  </div>
                  <Badge variant={item.status === "pagado" || item.status === "approved" ? "default" : item.status === "rejected" ? "destructive" : "secondary"}>
                    {item.status === "pagado" || item.status === "approved" ? "Pagado" : item.status === "rejected" ? "Rechazado" : "Pendiente"}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
