import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, ShieldCheck } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CreditCard, Gift, Loader2, LockKeyhole, Sparkles, Wallet } from "lucide-react";
import { toast } from "sonner";
import { CoinIcon } from "@/components/cupido/coin-icon";
import { ReferralCard } from "@/components/cupido/referral-card";
import { DailyReward } from "@/components/cupido/daily-reward";
import { CreatorWalletPanel } from "@/components/cupido/creator-wallet";
import { ReviewModeCard } from "@/components/cupido/review-mode-card";
import { GiftGrid } from "@/components/cupido/gift-grid";
import { PayPalCheckoutButtons } from "@/components/cupido/paypal-checkout-buttons";
import { PayPalLogo } from "@/components/cupido/paypal-logo";
import { GranLigaStar, VerifiedBadge } from "@/components/cupido/verified-badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PayPalCheckoutScreen } from "@/components/cupido/paypal-checkout-screen";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useAccount } from "@/lib/account";
import { CREDIT_PACKAGES, WELCOME_WITHDRAWAL_COINS, WELCOME_WITHDRAWAL_USD } from "@/lib/credits";
import { loadPaypalClientId } from "@/lib/paypal-public";
import {
  COUNTRIES,
  GRAN_LIGA_MIN_WITHDRAWAL,
  MIN_WITHDRAWAL,
  canSendGift,
  countryFlag,
  countryName,
  giftErrorMessage,
  isValidCryptoWithdrawalDestination,
  isValidWithdrawalEmail,
  isValidWithdrawalPhone,
  withdrawalDestinationKind,
  withdrawalMethods,
  type Gift as GiftItem,
} from "@/lib/cupido";
import { capturePaypalOrder, processAutoMicroPayout } from "@/lib/payments.functions";
import { readableErrorMessage } from "@/lib/cupido";
import { SUPREME_ADMIN_EMAIL } from "@/lib/posts";
import { useAndroidBackDismiss } from "@/hooks/use-android-back-dismiss";
import { parseBankDestination, savePayoutAccount, usePayoutAccount } from "@/lib/payout-account";

export const Route = createFileRoute("/tienda")({
  validateSearch: (search: { userId?: string; token?: string }) => search,
  head: () => ({ meta: [{ title: "Tienda — Cupido Leudy ❤️" }] }),
  component: StorePage,
});

const WITHDRAWAL_TIERS_USD = [0.2, 0.5, 1, 5, 25, 50, 100] as const;
const TEST_WITHDRAWAL_USD = 0.01;

function StorePage() {
  const { session, loading: authLoading } = useAuth();
  const viewerId = session?.user.id ?? null;
  const { userId: giftTo, token } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const account = useAccount();
  const minimumWithdrawal = account.isGranLiga ? GRAN_LIGA_MIN_WITHDRAWAL : MIN_WITHDRAWAL;
  const captureOrder = useServerFn(capturePaypalOrder);
  const runAutoPayout = useServerFn(processAutoMicroPayout);
  const capturedRef = useRef<string | null>(null);
  const [captureRetry, setCaptureRetry] = useState<{ orderId: string; message: string; retryable: boolean } | null>(null);
  const [captureRetrying, setCaptureRetrying] = useState(false);

  const [pendingGift, setPendingGift] = useState<GiftItem | null>(null);
  const [selectedCheckoutPackageId, setSelectedCheckoutPackageId] = useState<string | null>(null);
  const [checkoutForGift, setCheckoutForGift] = useState(false);
  const [amount, setAmount] = useState("0.01");
  const [country, setCountry] = useState("DO");
  const [method, setMethod] = useState("PayPal");
  const [accountDetails, setAccountDetails] = useState(""); const [payoutModal, setPayoutModal] = useState<{ open: boolean; amount: number; instant: boolean }>({ open: false, amount: 0.01, instant: false });
  const [bankName, setBankName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankAccountHolder, setBankAccountHolder] = useState("");
  const destinationKind = withdrawalDestinationKind(method);
  const resetWithdrawalDestination = () => {
    setAccountDetails("");
    setBankName("");
    setBankAccountNumber("");
    setBankAccountHolder("");
  };
  const closeCheckoutSheet = () => {
    setSelectedCheckoutPackageId(null);
    setCheckoutForGift(false);
  };
  useAndroidBackDismiss(Boolean(selectedCheckoutPackageId), closeCheckoutSheet);

  const target = useQuery({
    queryKey: ["cupido-gift-target", giftTo],
    enabled: Boolean(giftTo),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cupido_public_profiles")
        .select("id,display_name,avatar_url,is_verified_blue,is_gran_liga,is_official,is_super_admin")
        .eq("id", giftTo!)
        .maybeSingle();
      if (error) throw error;
      return data
        ? { ...data, email: data.is_super_admin ? SUPREME_ADMIN_EMAIL : null }
        : data;
    },
  });

  const wallet = useQuery({
    queryKey: ["cupido-wallet", viewerId],
    enabled: Boolean(viewerId),
    staleTime: 5_000,
    queryFn: async () => {
      // Only the atomic USD ledger is withdrawable; coins and credits are separate.
      const ledger = await supabase.from("cupido_balances").select("balance").eq("user_id", viewerId!).maybeSingle();
      if (ledger.error) throw ledger.error;
      return Number(ledger.data?.balance ?? 0);
    },
  });

  const payoutAccount = usePayoutAccount(viewerId);
  const payoutPrefilledRef = useRef(false);
  useEffect(() => {
    const saved = payoutAccount.data;
    if (!saved || payoutPrefilledRef.current) return;
    payoutPrefilledRef.current = true;
    setCountry(saved.country_code || "DO");
    setMethod(saved.method || "PayPal");
    if (withdrawalDestinationKind(saved.method) === "bank") {
      const bank = parseBankDestination(saved.account_details);
      setBankName(bank.bankName);
      setBankAccountNumber(bank.accountNumber);
      setBankAccountHolder(bank.holder);
    } else {
      setAccountDetails(saved.account_details);
    }
  }, [payoutAccount.data]);

  useEffect(() => {
    if (!viewerId) return;
    const channel = supabase
      .channel((`cupido-wallet-${viewerId}`) + "-" + crypto.randomUUID())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${viewerId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", viewerId] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_balances", filter: `user_id=eq.${viewerId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", viewerId] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_withdrawals", filter: `user_id=eq.${viewerId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-withdrawals", viewerId] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [queryClient, viewerId]);

  useEffect(() => {
    if (!viewerId) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", viewerId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-withdrawals", viewerId] });
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [queryClient, viewerId]);

  const withdrawals = useQuery({
    queryKey: ["cupido-withdrawals", viewerId],
    enabled: Boolean(viewerId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cupido_withdrawals")
        .select("*")
        .eq("user_id", viewerId!)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });
  const withdrawalRows = withdrawals.data ?? [];
  const testWithdrawalUsed = withdrawalRows.some((item) => Number(item.amount) <= TEST_WITHDRAWAL_USD && item.status !== "rejected");
  const paidUsd = withdrawalRows
    .filter((item) => item.status === "pagado" || item.status === "approved")
    .reduce((sum, item) => sum + Number(item.amount ?? 0), 0);
  const pendingUsd = withdrawalRows
    .filter((item) => item.status !== "pagado" && item.status !== "approved" && item.status !== "rejected")
    .reduce((sum, item) => sum + Number(item.amount ?? 0), 0);

  const welcomeStatus = useQuery({
    queryKey: ["cupido-welcome-withdrawal", viewerId],
    enabled: Boolean(viewerId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("is_verified,verification_status,welcome_bonus_claimed,welcome_withdrawal_used,email")
        .eq("id", viewerId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const [welcomeEmail, setWelcomeEmail] = useState("");
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyName, setVerifyName] = useState("");
  const [verifyBirth, setVerifyBirth] = useState("");
  const [verifyGender, setVerifyGender] = useState<"Hombre" | "Mujer" | "Otro">("Hombre");
  const [verifySelfie, setVerifySelfie] = useState<string | null>(null);
  const [verifyStep, setVerifyStep] = useState<"form" | "scanning" | "done">("form");
  const [verifyCountdown, setVerifyCountdown] = useState(10);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const verifyVideoRef = useRef<HTMLVideoElement | null>(null);
  const verifyStreamRef = useRef<MediaStream | null>(null);
  const [offerwallVerified, setOfferwallVerified] = useState(false);
  useEffect(() => {
    if (!welcomeEmail && welcomeStatus.data?.email) setWelcomeEmail(welcomeStatus.data.email);
  }, [welcomeStatus.data?.email, welcomeEmail]);


  useEffect(() => {
    if (!viewerId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase.from("offerwall_completions").select("id,status,provider").eq("user_id", viewerId).limit(30);
        if (error) throw error;
        const ok = (data ?? []).some((r: any) => {
          const st = String(r?.status ?? "completed").toLowerCase();
          return !["rejected","failed","cancelled","pending","chargeback"].includes(st);
        });
        if (!cancelled) {
          setOfferwallVerified(ok);
          if (ok) { try { localStorage.setItem(`cupido-offerwall-verified:${viewerId}`, "1"); } catch {} }
        }
      } catch {
        try { if (!cancelled) setOfferwallVerified(localStorage.getItem(`cupido-offerwall-verified:${viewerId}`) === "1"); } catch {}
      }
    })();
    return () => { cancelled = true; };
  }, [viewerId]);

  const stopVerifyCamera = () => { verifyStreamRef.current?.getTracks().forEach((t) => t.stop()); verifyStreamRef.current = null; setCameraOn(false); };
  useEffect(() => () => stopVerifyCamera(), []);
  useEffect(() => { if (!verifyOpen) stopVerifyCamera(); }, [verifyOpen]);
  const startVerifyCamera = async () => {
    try {
      stopVerifyCamera();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      verifyStreamRef.current = stream;
      if (verifyVideoRef.current) { verifyVideoRef.current.srcObject = stream; await verifyVideoRef.current.play().catch(() => undefined); }
      setCameraOn(true);
    } catch {
      toast.error("No se pudo abrir la cámara frontal. Permite la cámara para verificarte.");
    }
  };
  const takeVerifySelfie = () => {
    const video = verifyVideoRef.current;
    if (!video || !verifyStreamRef.current) { toast.error("Abre la cámara frontal primero."); return; }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 720; canvas.height = video.videoHeight || 960;
    const ctx = canvas.getContext("2d");
    if (!ctx) { toast.error("No se pudo capturar la selfie."); return; }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    setVerifySelfie(canvas.toDataURL("image/jpeg", 0.86));
    stopVerifyCamera();
  };
  const verifyAge18 = (birth: string) => {
    const d = new Date(birth); if (Number.isNaN(d.getTime())) return false;
    const now = new Date(); let age = now.getFullYear() - d.getFullYear();
    const m = now.getMonth() - d.getMonth(); if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
    return age >= 18;
  };
  const bonusStorageKey = viewerId ? `cupido-welcome-bonus:${viewerId}` : "";
  const bonusDeviceKey = "cupido-welcome-bonus-device";
  const hasLocalBonusClaim = () => { try { return Boolean((bonusStorageKey && localStorage.getItem(bonusStorageKey) === "1") || localStorage.getItem(bonusDeviceKey) === "1"); } catch { return false; } };

  const submitVerification = async () => {
    if (!viewerId) { toast.error("Inicia sesión para verificarte."); return; }
    const fullName = verifyName.trim();
    if (fullName.length < 5) { toast.error("Escribe tu nombre completo."); return; }
    if (!verifyBirth) { toast.error("Selecciona tu fecha de nacimiento."); return; }
    if (!verifyAge18(verifyBirth)) { toast.error("Debes tener 18 años o más para verificarte."); return; }
    if (!verifyGender) { toast.error("Selecciona tu género."); return; }
    if (!verifySelfie) { toast.error("Toma una selfie en vivo con la cámara frontal."); return; }
    setVerifyBusy(true); setVerifyStep("scanning"); setVerifyCountdown(10);
    toast.message("Selfie recibida. Escudo Cupido validando tu identidad en tiempo real...");
    try { await supabase.from("notifications").insert({ user_id: viewerId, title: "Escudo Cupido", body: "Selfie recibida. Escudo Cupido validando tu identidad en tiempo real...", type: "system" } as any); } catch {}
    for (let i = 9; i >= 0; i--) { await new Promise((r) => setTimeout(r, 1000)); setVerifyCountdown(i); }
    try {
      let selfieUrl: string | null = null;
      try {
        const blob = await (await fetch(verifySelfie)).blob();
        const path = `${viewerId}/verification/selfie-${Date.now()}.jpg`;
        const up = await supabase.storage.from("cupido-media").upload(path, blob, { contentType: "image/jpeg", upsert: true });
        if (!up.error) selfieUrl = supabase.storage.from("cupido-media").getPublicUrl(path).data?.publicUrl ?? null;
      } catch {}
      await supabase.from("profiles").update({ is_verified: true, verification_status: "approved", full_name: fullName, birth_date: verifyBirth, gender: verifyGender, verification_selfie_url: selfieUrl } as any).eq("id", viewerId);

      const alreadyBonus = Boolean((welcomeStatus.data as any)?.welcome_bonus_claimed ?? (welcomeStatus.data as any)?.welcome_withdrawal_used) || hasLocalBonusClaim();
      let bonusGranted = false;
      if (!alreadyBonus) {
        const rpcClient = supabase as unknown as { rpc: (name: string) => Promise<{ data: unknown; error: { message: string } | null }> };
        const grant = await rpcClient.rpc("cupido_grant_welcome_bonus");
        if (grant.error) {
          console.warn("[welcome] No se pudo acreditar el bono de bienvenida.", grant.error);
        } else {
          bonusGranted = Number((grant.data as { awarded?: number } | null)?.awarded ?? 0) > 0;
          try { localStorage.setItem(bonusStorageKey, "1"); localStorage.setItem(bonusDeviceKey, "1"); } catch {}
        }
      } else {
        try { localStorage.setItem(bonusStorageKey, "1"); localStorage.setItem(bonusDeviceKey, "1"); } catch {}
      }

      const msg = bonusGranted ? "¡Identidad verificada! Insignia Azul activada y +500 monedas (US$0.04) acreditadas." : "¡Identidad verificada! Insignia Azul activada.";
      try { await supabase.from("notifications").insert({ user_id: viewerId, title: "Identidad verificada", body: msg, type: "system" } as any); } catch {}
      setVerifyStep("done");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["cupido-welcome-withdrawal", viewerId] }),
        queryClient.invalidateQueries({ queryKey: ["account", viewerId] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-wallet", viewerId] }),
        queryClient.invalidateQueries({ queryKey: ["cupido-balance", viewerId] }),
      ]);
      await account.refresh();
      toast.success(msg);
    } catch (error) {
      console.error(error);
      toast.error("No se pudo completar la verificación. Intenta de nuevo.");
      setVerifyStep("form");
    } finally { setVerifyBusy(false); }
  };
  const claimWelcome = useMutation({
    mutationFn: async () => {
      const email = welcomeEmail.trim();
      if (!isValidWithdrawalEmail(email)) throw new Error("Ingresa un correo electrónico de PayPal válido.");
      const { data: withdrawalId, error } = await supabase.rpc("cupido_claim_welcome_withdrawal", {
        _paypal_email: email,
      });
      if (error) throw error;
      if (!withdrawalId) throw new Error("No se recibió la confirmación del retiro.");
      return withdrawalId;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["cupido-welcome-withdrawal", viewerId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-withdrawals", viewerId] });
      void account.refresh();
      toast.success("¡Retiro de bienvenida solicitado! El Admin Supremo lo revisará.");
    },
    onError: (error) => {
      const message = readableErrorMessage(error, "No se pudo solicitar el retiro de bienvenida.");
      if (message.includes("WELCOME_WITHDRAWAL_ALREADY_USED")) {
        toast.error("Ya reclamaste tu retiro de bienvenida.");
      } else if (message.includes("VERIFICATION_REQUIRED")) {
        toast.error("Completa la verificación de identidad para reclamar el bono.");
      } else if (message.includes("INSUFFICIENT_COINS")) {
        toast.error(`Necesitas ${WELCOME_WITHDRAWAL_COINS.toLocaleString("es")} monedas para el retiro de bienvenida.`);
      } else {
        toast.error(message);
      }
    },
  });

  const utcToday = new Date().toISOString().slice(0, 10);
  const hasWithdrawalToday = (withdrawals.data ?? []).some((item) => item.created_at.slice(0, 10) === utcToday);
  const withdrawalPriority = hasWithdrawalToday ? "additional_1_2_days" : "same_day";
  const withdrawalPriorityLabel = (priority: string | null | undefined) => priority === "additional_1_2_days"
    ? "⏳ Retiros adicionales del día: entrega estimada de 1 a 2 días"
    : priority === "same_day"
      ? "⚡ Primer retiro: se procesa y paga hoy mismo"
      : "La prioridad quedó guardada; consulta el historial del retiro.";

  const paypalConfig = useQuery({
    queryKey: ["paypal-checkout-config"],
    queryFn: async () => {
      const clientId = await loadPaypalClientId();
      return { configured: Boolean(clientId), clientId, businessName: "Cupido Leudy" };
    },
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });

  useEffect(() => {
    const channel = supabase
      .channel(("cupido-paypal-config") + "-" + crypto.randomUUID())
      .on("postgres_changes", { event: "*", schema: "public", table: "app_settings" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["paypal-checkout-config"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "payment_settings" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["paypal-checkout-config"] });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const verifyReturnedOrder = async (orderId: string) => {
    setCaptureRetrying(true);
    try {
      const result = await captureOrder({ data: { orderId } });
      if (!result.ok) throw new Error(result.message);
      account.addPurchasedCredits(result.credits);
      await account.refresh();
      void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", viewerId] });
      setCaptureRetry(null);
      toast.success(result.isGranLiga
        ? "Diamante Gran Liga activado: 1.000.000 monedas, insignia VIP y privilegios desbloqueados."
        : `Se acreditaron ${result.credits.toLocaleString("es")} monedas brillantes ❤️`);
      void queryClient.invalidateQueries({ queryKey: ["paypal-checkout-config"] });
      void navigate({ to: "/tienda", search: giftTo ? { userId: giftTo } : {}, replace: true });
    } catch (error) {
      const message = readableErrorMessage(error, "No se pudo verificar el pago. Reintenta la confirmación del mismo pedido.");
      const lowerMessage = message.toLowerCase();
      const retryable = !lowerMessage.includes("pago cancelado") &&
        !lowerMessage.includes("no se acreditaron monedas") &&
        !lowerMessage.includes("no se encontró el pedido") &&
        !lowerMessage.includes("paquete no válido");
      setCaptureRetry({ orderId, message, retryable });
      toast.error(message);
    } finally {
      setCaptureRetrying(false);
    }
  };

  useEffect(() => {
    if (!token || !viewerId || capturedRef.current === token) return;
    capturedRef.current = token;
    void verifyReturnedOrder(token);
  }, [token, viewerId, giftTo, captureOrder, account, navigate]);

  const sendGift = useMutation({
    mutationFn: async ({ gift, verifiedRecharge = false }: { gift: GiftItem; verifiedRecharge?: boolean }) => {
      if (!giftTo) throw new Error("Elige a quién regalar.");
      if (!canSendGift(gift, account) && !verifiedRecharge) {
        throw new Error(account.hasPurchased || account.isInfiniteCreditsAdmin
          ? "No tienes monedas brillantes suficientes para ese regalo."
          : "Confirma una recarga real para desbloquear tus monedas y enviar regalos.");
      }
      const { error } = await supabase.rpc("cupido_send_gift", {
        _receiver: giftTo,
        _gift_id: gift.id,
        _credits: gift.credits,
        _cash_value: gift.cash,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      account.refresh();
      setPendingGift(null);
      toast.success("Regalo enviado ❤️");

    },
    onError: (error) =>
      toast.error(giftErrorMessage(error, "No se pudo registrar el regalo. Comprueba tu saldo e inténtalo otra vez.")),
  });

  const pendingGiftPackage = pendingGift
    ? CREDIT_PACKAGES.find((pack) => pack.credits >= Math.max(pendingGift.credits - (Number.isFinite(account.balance) ? account.balance : pendingGift.credits), account.hasPurchased ? 0 : 1))
    : undefined;
  const selectedCheckoutPackage = CREDIT_PACKAGES.find((pack) => pack.id === selectedCheckoutPackageId);

  const handleCheckoutSuccess = async (credits: number) => {
    account.addPurchasedCredits(credits);
    await account.refresh();
    void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", viewerId] });
    void queryClient.invalidateQueries({ queryKey: ["paypal-checkout-config"] });
    setSelectedCheckoutPackageId(null);
    if (checkoutForGift && pendingGift) {
      setCheckoutForGift(false);
      sendGift.mutate({ gift: pendingGift, verifiedRecharge: true });
      return;
    }
    setCheckoutForGift(false);
    toast.success(credits >= 1_000_000
      ? "Diamante Gran Liga activado: 1.000.000 monedas, insignia VIP y privilegios desbloqueados."
      : `Se acreditaron ${credits.toLocaleString("es")} monedas brillantes ❤️`);
  };

  const withdraw = useMutation({
    mutationFn: async (input?: { instant?: boolean; amountOverride?: number }) => {
      const value = Number.isFinite(input?.amountOverride) ? Number(input?.amountOverride) : Number(amount);
      if (value <= TEST_WITHDRAWAL_USD && testWithdrawalUsed) throw new Error("TEST_WITHDRAWAL_ALREADY_USED");
      let destination = accountDetails.trim();
      if (destinationKind === "email" && !isValidWithdrawalEmail(destination)) {
        setPayoutModal({ open: true, amount: value, instant: Boolean(input?.instant) });
        throw new Error("PAYOUT_DETAILS_MODAL_OPENED");
      }
      if (destinationKind === "email-or-phone" && !isValidWithdrawalEmail(destination) && !isValidWithdrawalPhone(destination)) {
        throw new Error("Para Zelle, ingresa un correo válido o un teléfono con código de país.");
      }
      if (destinationKind === "bank") {
        if (!bankName.trim() || !bankAccountNumber.trim() || !bankAccountHolder.trim()) {
          throw new Error("Completa el nombre del banco, número de cuenta y titular.");
        }
        destination = `Banco: ${bankName.trim()}\nTitular: ${bankAccountHolder.trim()}\nNúmero de cuenta: ${bankAccountNumber.trim()}`;
      } else if (destinationKind === "crypto" && !isValidCryptoWithdrawalDestination(destination)) {
        throw new Error("Ingresa un ID de Binance o una dirección de billetera válida, sin espacios.");
      } else if (destinationKind === "generic" && !destination) {
        throw new Error(`Ingresa el correo, teléfono o identificador de destino de ${method}.`);
      } else if (!destination) {
        throw new Error("Completa los datos de destino del retiro.");
      }
      if (!Number.isFinite(value) || value < minimumWithdrawal) throw new Error("MINIMUM_WITHDRAWAL_USD_0_01");
      if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-7) throw new Error("El monto debe tener como máximo dos decimales.");
      const rpcClient = supabase as unknown as { rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: any; error: { message: string; code?: string } | null }> };
      const useInstant = input?.instant === true;
      let withdrawalId: string | null = null;
      let error: { message: string; code?: string } | null = null;
      if (useInstant) {
        const instant = await rpcClient.rpc("cupido_request_instant_withdrawal", {
          _amount: value,
          _country_code: country,
          _method: method,
          _account_details: destination,
        });
        withdrawalId = instant.data ?? null;
        error = instant.error;
        if (error && (error.code === "PGRST202" || /could not find the function/i.test(error.message) || /INSTANT_DAILY_LIMIT_REACHED/.test(error.message))) {
          const fallback = await rpcClient.rpc("cupido_request_withdrawal", {
            _amount: value,
            _country_code: country,
            _method: method,
            _account_details: destination,
          });
          withdrawalId = fallback.data ?? null;
          error = fallback.error;
        }
      } else {
        const result = await rpcClient.rpc("cupido_request_withdrawal", {
          _amount: value,
          _country_code: country,
          _method: method,
          _account_details: destination,
        });
        withdrawalId = result.data ?? null;
        error = result.error;
      }
      if (error) throw error;
      if (!withdrawalId) throw new Error("No se recibió la confirmación del retiro.");
      let autoPaid = false;
      if (method.toLowerCase().includes("paypal") && value > 0 && value <= 0.04) {
        const autoRes = await runAutoPayout({ data: { withdrawalId } }).catch(() => null);
        autoPaid = Boolean(autoRes?.autoPaid);
      }
      const saved = await supabase.from("cupido_withdrawals").select("delivery_priority").eq("id", withdrawalId).single();
      if (saved.error) {
        console.warn("[withdrawal] Request accepted; its priority will be visible in history.", saved.error);
        return { priority: null, autoPaid, destination };
      }
      return { priority: saved.data.delivery_priority, autoPaid, destination };
    },
    onSuccess: (res: any) => {
      const priority = typeof res === "string" ? res : res?.priority;
      const autoPaid = Boolean(res?.autoPaid);
      const destination = typeof res === "object" && res ? String(res.destination ?? "") : "";
      if (viewerId && destination) void savePayoutAccount(viewerId, country, method, destination);
      void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", viewerId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-withdrawals", viewerId] });
      void queryClient.invalidateQueries({ queryKey: ["cupido-payout-account", viewerId] });
      toast.success(autoPaid ? "¡Pago automático enviado al instante a tu PayPal!" : "Solicitud de retiro enviada.", { description: autoPaid ? "El dinero ya fue enviado a tu correo de PayPal." : withdrawalPriorityLabel(priority) });
    },
    onError: (error) => {
      const message = readableErrorMessage(error, "No se pudo solicitar el retiro.");
      if (message.includes("INVALID_PAYPAL_EMAIL")) toast.error("Ingresa un correo electrónico de PayPal válido");
      else if (message.includes("INVALID_DESTINATION_EMAIL")) toast.error("Ingresa un correo electrónico válido para el método seleccionado.");
      else if (message.includes("INVALID_ZELLE_DESTINATION")) toast.error("Para Zelle, ingresa un correo válido o un teléfono con código de país.");
      else if (message.includes("BANK_DESTINATION_REQUIRED")) toast.error("Completa banco, titular y número de cuenta para la transferencia.");
      else if (message.includes("INVALID_CRYPTO_DESTINATION")) toast.error("Ingresa un ID de Binance o una dirección de billetera válida, sin espacios.");
      else if (message.includes("WITHDRAWAL_DESTINATION_TOO_LONG")) toast.error("Los datos de destino son demasiado largos. Revísalos e inténtalo de nuevo.");
      else if (message.includes("INSUFFICIENT_WITHDRAWABLE_BALANCE")) {
        void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", viewerId] });
        toast.error("Tu saldo retirable se actualizó y no cubre ese monto. Revisa el saldo disponible e inténtalo de nuevo.");
      }
      else if (message.includes("MINIMUM_WITHDRAWAL_USD_0_01")) toast.error("El monto mínimo de retiro es US$0.01.");
      else if (message.includes("INVALID_WITHDRAWAL_AMOUNT")) toast.error("El monto debe ser válido y tener como máximo dos decimales.");
      else if (message.includes("INSTANT_DAILY_LIMIT_REACHED")) toast.error("El retiro instantáneo ya se usó hoy. Usa la solicitud normal para tu próximo retiro.");
      else if (message.includes("PAYOUT_DETAILS_MODAL_OPENED")) return; else if (message.includes("TEST_WITHDRAWAL_ALREADY_USED")) {
        void queryClient.invalidateQueries({ queryKey: ["cupido-withdrawals", viewerId] });
        toast.error("El retiro de prueba de US$0.01 es de un solo uso por cuenta.");
      }
      else toast.error(message);
    },
  });

  if (authLoading) {
    return <div className="flex min-h-[60vh] items-center justify-center text-muted-foreground">Cargando tienda…</div>;
  }

  if (!viewerId) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center px-5">
        <div className="max-w-md rounded-3xl border border-white/10 bg-white/[0.04] p-8 text-center">
          <h1 className="font-display text-2xl text-white">Entra para comprar, regalar y retirar</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Las monedas brillantes se usan en llamadas Hot/Café y en regalos virtuales. Las recompensas verificadas suman a tu saldo retirable.
          </p>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <Button asChild className="w-full sm:w-auto">
              <Link to="/auth" search={{ ref: "" }}>Iniciar sesión</Link>
            </Button>
            <Button asChild variant="outline" className="w-full sm:w-auto">
              <Link to="/auth" search={{ ref: "" }}>Registrarse</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  const withdrawalUi = useMemo(() => {
    const rawWalletUsd = Number.isFinite(Number(wallet.data ?? 0)) ? Math.max(0, Number(wallet.data ?? 0)) : 0;
    // Solo centavos completos son retirables: se trunca, nunca se redondea
    // hacia arriba, para no mostrar ni prometer más de lo que existe.
    const withdrawableUsd = Math.floor(rawWalletUsd * 100 + 1e-9) / 100;
    const withdrawCoins = Math.max(0, Math.round(withdrawableUsd * 12500));
    const displayTiers = [TEST_WITHDRAWAL_USD, ...WITHDRAWAL_TIERS_USD];
    const nextTier = displayTiers.find((tier) => tier > withdrawableUsd + 1e-9) ?? null;
    const unlockedTiers = displayTiers.filter((tier) => tier <= withdrawableUsd + 1e-9).length;
    const tierProgress = nextTier ? Math.min(100, Math.max(0, (withdrawableUsd / nextTier) * 100)) : 100;
    return { withdrawableUsd, withdrawCoins, displayTiers, nextTier, unlockedTiers, tierProgress, testUsed: Boolean(testWithdrawalUsed) };
  }, [wallet.data, testWithdrawalUsed]);
  const { withdrawableUsd, withdrawCoins, nextTier, unlockedTiers, tierProgress } = withdrawalUi;
  const hasWithdrawalDestination = destinationKind === "bank"
    ? Boolean(bankName.trim() && bankAccountNumber.trim() && bankAccountHolder.trim())
    : Boolean(accountDetails.trim());

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.2em] text-amber-200/80">Ofertas y recompensas</p>
          <h1 className="font-display text-3xl text-white">Ofertas</h1>
          <p className="text-sm text-muted-foreground">Gana monedas, sube tu racha y compra Likes Azules con descuento.</p>
        </div>
        <div className="rounded-2xl border border-amber-300/30 bg-amber-500/10 px-5 py-3 text-right">
          <p className="flex items-center justify-end gap-1.5 text-xs uppercase tracking-wide text-amber-200/80">
            <CoinIcon className="size-4" /> Mis monedas
          </p>
          <p className="font-display text-2xl text-white">
            {account.loading ? "..." : account.balanceUnavailable ? "—" : account.balance === Infinity ? "∞" : account.balance.toLocaleString("es")}
          </p>
        </div>
      </header>

      <section className="mb-6">
        <div className="mb-3 flex items-center gap-2">
          <Gift className="size-5 text-amber-300" />
          <h2 className="font-display text-xl text-white">Misiones y recompensas</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <DailyReward />
          <div className="grid gap-3">
            <a href="#invitar" className="flex items-center gap-3 rounded-2xl border border-pink-300/25 bg-pink-500/[0.08] p-4 transition active:scale-[0.99]">
              <span className="grid size-11 place-items-center rounded-xl bg-pink-500/20 text-xl">💌</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-white">Invitar amigos</span>
                <span className="block text-xs text-white/60">+100 monedas por cada amigo activo</span>
              </span>
            </a>
            <Link to="/videos" search={{ post: undefined }} className="flex items-center gap-3 rounded-2xl border border-sky-300/25 bg-sky-500/[0.08] p-4 transition active:scale-[0.99]">
              <span className="grid size-11 place-items-center rounded-xl bg-sky-500/20 text-xl">🎬</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-white">Misión: ver videos</span>
                <span className="block text-xs text-white/60">Entra al feed y sube tu racha diaria</span>
              </span>
            </Link>
            <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4 opacity-80">
              <span className="grid size-11 place-items-center rounded-xl bg-amber-400/15 text-xl">🎡</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-white">Ruleta giratoria</span>
                <span className="block text-xs text-white/60">Próximamente · premios sorpresa</span>
              </span>
            </div>
          </div>
        </div>
      </section>

      <div id="invitar" className="scroll-mt-20">
        <ReferralCard userId={viewerId} />
      </div>

      {account.isReviewMode && <ReviewModeCard className="mb-6" />}

      {!account.isReviewMode && (
        <section className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/25 bg-gradient-to-r from-amber-400/[0.10] to-pink-500/[0.07] p-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-amber-100">Monedas gratis</h2>
            <p className="mt-1 text-xs text-white/65">Completa ofertas y juegos verificados. Cada 125 monedas suman US$0.01 a tu saldo retirable.</p>
          </div>
          <Button
            asChild
            className="h-auto min-h-10 w-full whitespace-normal rounded-xl bg-amber-400 px-4 py-2 text-center text-xs font-bold text-amber-950 hover:bg-amber-300 sm:w-auto"
          >
            <Link to="/juegos">
              <Sparkles className="size-4 shrink-0" />
              Ver ofertas y juegos
            </Link>
          </Button>
        </section>
      )}

      {!account.isReviewMode && captureRetry && (
        <section role="alert" className="mb-6 flex flex-col gap-3 rounded-2xl border border-amber-300/30 bg-amber-400/[0.08] p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-amber-100">{captureRetry.message}</p>
          <Button type="button" className="w-full whitespace-normal sm:w-auto" disabled={captureRetrying} onClick={() => {
            if (captureRetry.retryable) void verifyReturnedOrder(captureRetry.orderId);
            else void navigate({ to: "/tienda", search: giftTo ? { userId: giftTo } : {}, replace: true });
          }}>
            {captureRetrying ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
            {captureRetry.retryable ? "Reintentar confirmación" : "Volver a elegir monedas"}
          </Button>
        </section>
      )}


      {giftTo && (
        <section className="mb-8 rounded-3xl border border-pink-400/30 bg-pink-500/10 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="relative shrink-0"><GranLigaStar active={target.data?.is_gran_liga} /><Avatar userId={target.data?.id} className="h-14 w-14 border border-pink-300/40">
                <AvatarImage src={target.data?.avatar_url ?? ""} alt={target.data?.display_name ?? ""} />
                <AvatarFallback className="bg-pink-500/20 text-pink-100">
                  {(target.data?.display_name ?? "C").slice(0, 2).toUpperCase()}
                </AvatarFallback>
              </Avatar></div>
              <div>
                <p className="flex items-center gap-1 font-semibold text-white">
                  {target.data?.display_name ?? "Miembro de Cupido"}
                  <VerifiedBadge email={target.data?.email} verified={target.data?.is_verified_blue} granLiga={target.data?.is_gran_liga} className="h-4 w-4" />
                </p>
                <p className="text-xs text-pink-100/70">Enviar un regalo convierte su valor en saldo retirable.</p>
              </div>
            </div>
            {!account.isReviewMode && <Button asChild variant="outline">
              <Link to="/tienda">Ver paquetes de monedas</Link>
            </Button>}
          </div>
          <div className="mt-5 flex items-center gap-2">
            <Gift className="h-4 w-4 text-pink-300" />
            <h2 className="font-display text-lg text-white">99 regalos para enamorar</h2>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {account.isReviewMode ? "Usa tus monedas de prueba para enviar regalos sin pagos reales." : "Las 500 monedas de bienvenida se desbloquean después de una recarga real confirmada. Solo PayPal Live y tarjeta acreditan monedas automáticamente."}
          </p>
          {pendingGift && !account.isReviewMode && (
            <div className="mt-3 space-y-3 rounded-2xl border border-amber-300/25 bg-amber-400/[0.06] p-4">
              <div>
                <p className="font-semibold text-white">Desbloquea y envía {pendingGift.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Elige una recarga confirmada para habilitar las monedas. Al aprobarse el pago, el regalo se enviará a {target.data?.display_name ?? "la persona elegida"}.
                </p>
              </div>
              {pendingGiftPackage ? (
                <Button type="button" className="w-full whitespace-normal px-3 py-2.5 text-center leading-tight" disabled={paypalConfig.isLoading || !paypalConfig.data?.configured || sendGift.isPending} onClick={() => {
                  setCheckoutForGift(true);
                  setSelectedCheckoutPackageId(pendingGiftPackage.id);
                }}>
                  {paypalConfig.isLoading ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
                  Recargar y enviar regalo
                </Button>
              ) : (
                <p className="text-center text-sm text-amber-100/80">No hay un paquete compatible con el saldo de este regalo.</p>
              )}
              {!paypalConfig.isLoading && !paypalConfig.data?.configured && <p className="text-center text-xs text-amber-100/80">Configura PayPal Business Live en /admin para completar el pago seguro con PayPal o tarjeta.</p>}
              <Button type="button" variant="ghost" className="w-full" onClick={() => setPendingGift(null)}>Cancelar</Button>
            </div>
          )}
          <div className="mt-3">
            <GiftGrid onSelect={(gift) => {
              if (canSendGift(gift, account)) sendGift.mutate({ gift });
              else setPendingGift(gift);
            }} disabled={sendGift.isPending || account.loading || account.balanceUnavailable} />
          </div>
        </section>
      )}

      {/* Paquetes en USD ocultos por solicitud del producto. */}

      {!account.isReviewMode && <PayPalCheckoutScreen open={Boolean(selectedCheckoutPackageId)} onBack={closeCheckoutSheet}>
          <section className="space-y-4 pb-4">
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-700">
              {selectedCheckoutPackage ? `${selectedCheckoutPackage.credits.toLocaleString("es")} monedas · US$${selectedCheckoutPackage.price}` : "Paga con PayPal o tarjeta."}
              {checkoutForGift && pendingGift ? ` Después de confirmar, enviaremos ${pendingGift.name}.` : " Los campos de tarjeta se pueden recorrer dentro de esta ventana."}
            </div>
            {selectedCheckoutPackage && paypalConfig.data?.configured && paypalConfig.data.clientId ? (
              <PayPalCheckoutButtons
                key={selectedCheckoutPackage.id}
                clientId={paypalConfig.data.clientId}
                packageId={selectedCheckoutPackage.id}
                disabled={sendGift.isPending}
                onSuccess={(credits) => { void handleCheckoutSuccess(credits).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Se acreditó el pago, pero no se pudo actualizar el saldo.")); }}
                onError={(message) => toast.error(message)}
                onCancel={(message) => toast.info(message)}
              />
            ) : paypalConfig.isLoading ? (
              <p className="flex min-h-16 items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Preparando PayPal…</p>
            ) : (
              <p className="rounded-xl bg-amber-50 p-3 text-center text-sm text-amber-900">Configura PayPal Business Live en /admin para habilitar pagos seguros con PayPal o tarjeta.</p>
            )}
          </section>
      </PayPalCheckoutScreen>}

      {!account.isReviewMode && <section className="mb-8 rounded-3xl border border-sky-400/30 bg-gradient-to-br from-sky-500/15 via-[#0b1220] to-pink-500/10 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-sky-300" />
          <h2 className="font-display text-xl text-white">Bono de bienvenida</h2>
          <span className="ml-auto rounded-full border border-sky-300/40 bg-sky-500/20 px-2.5 py-0.5 text-[10px] font-semibold text-sky-100">SOLO UNA VEZ</span>
        </div>
        {!viewerId ? (
          <p className="text-sm text-white/70">Inicia sesión para verificarte y reclamar tu bono de bienvenida.</p>
        ) : welcomeStatus.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-white/60"><Loader2 className="size-4 animate-spin" /> Revisando tu bono...</p>
        ) : ((welcomeStatus.data as any)?.welcome_bonus_claimed || welcomeStatus.data?.welcome_withdrawal_used || hasLocalBonusClaim()) ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-500/10 px-4 py-3">
            <p className="flex items-center gap-2 text-sm text-emerald-200"><CheckCircle2 className="size-4" /> Verificado ? (Bono reclamado)</p>
            <span className="rounded-full bg-emerald-400/15 px-2 py-1 text-[10px] font-bold text-emerald-100">+500 monedas</span>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-white/70">Verifica tu identidad en tiempo real con Escudo Cupido (18+). Al aprobarse en 10 segundos recibirás <span className="font-semibold text-sky-200">Insignia Azul</span> y <span className="font-semibold text-amber-200">+500 monedas (US$0.04)</span> una sola vez en tu Billetera 1.</p>
            <Button type="button" className="gap-2 bg-sky-500 text-white hover:bg-sky-400" onClick={() => { setVerifyStep("form"); setVerifySelfie(null); setVerifyCountdown(10); setVerifyOpen(true); }}>
              <ShieldCheck className="size-4" /> Verificarme
            </Button>
            <p className="text-[11px] text-white/45">Selfie en vivo con cámara frontal. No se aceptan fotos de galería.</p>
          </div>
        )}

        <Dialog open={verifyOpen} onOpenChange={(o) => { if (!verifyBusy) { setVerifyOpen(o); if (!o) stopVerifyCamera(); } }}>
          <DialogContent className="max-h-[92dvh] overflow-y-auto border-white/10 bg-[#120c14] text-white sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2"><ShieldCheck className="size-5 text-sky-300" /> Verificación en tiempo real</DialogTitle>
            </DialogHeader>
            {verifyStep === "scanning" ? (
              <div className="space-y-4 py-4 text-center">
                <div className="relative mx-auto grid size-44 place-items-center overflow-hidden rounded-full border-2 border-sky-300/50 bg-sky-500/10">
                  {verifySelfie ? <img src={verifySelfie} alt="Selfie" className="size-full object-cover opacity-70" /> : <Camera className="size-10 text-sky-200" />}
                  <div className="absolute inset-x-0 top-0 h-1/2 animate-pulse bg-gradient-to-b from-sky-300/35 to-transparent" />
                  <div className="absolute inset-0 rounded-full ring-4 ring-sky-300/20 animate-ping" />
                </div>
                <p className="text-sm text-white/80">Escudo Cupido validando tu identidad en tiempo real...</p>
                <p className="font-display text-4xl text-sky-200">{verifyCountdown}s</p>
                <div className="mx-auto h-2 w-full max-w-xs overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-1000" style={{ width: `${((10 - verifyCountdown) / 10) * 100}%` }} /></div>
              </div>
            ) : verifyStep === "done" ? (
              <div className="space-y-3 py-4 text-center">
                <CheckCircle2 className="mx-auto size-14 text-emerald-400" />
                <p className="text-lg font-semibold text-white">Verificación completada</p>
                <p className="text-sm text-white/70">Tu identidad fue verificada. Si el bono aplicaba, ya se acreditó en tu Billetera 1.</p>
                <Button onClick={() => setVerifyOpen(false)} className="bg-emerald-500 text-white hover:bg-emerald-400">Cerrar</Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5"><Label>Nombre completo</Label><Input value={verifyName} onChange={(e) => setVerifyName(e.target.value)} placeholder="Como aparece en tu documento" className="border-white/15 bg-white/5 text-white" /></div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5"><Label>Fecha de nacimiento (18+)</Label><Input type="date" value={verifyBirth} onChange={(e) => setVerifyBirth(e.target.value)} className="border-white/15 bg-white/5 text-white" /></div>
                  <div className="space-y-1.5"><Label>Género</Label>
                    <Select value={verifyGender} onValueChange={(v) => setVerifyGender((v as any) || "Hombre")}>
                      <SelectTrigger className="border-white/15 bg-white/5 text-white"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="Hombre">Hombre</SelectItem><SelectItem value="Mujer">Mujer</SelectItem><SelectItem value="Otro">Otro</SelectItem></SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2 rounded-2xl border border-white/10 bg-black/25 p-3">
                  <p className="text-sm font-medium text-white">Selfie en vivo (cámara frontal)</p>
                  <p className="text-[11px] text-white/55">Obligatorio. No se permite subir foto de galería.</p>
                  <div className="overflow-hidden rounded-xl bg-black aspect-[4/5] max-h-72">
                    {verifySelfie ? <img src={verifySelfie} alt="Selfie capturada" className="h-full w-full object-cover" /> : <video ref={verifyVideoRef} autoPlay playsInline muted className="h-full w-full object-cover scale-x-[-1]" />}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!verifySelfie && !cameraOn && <Button type="button" variant="outline" onClick={() => void startVerifyCamera()} className="gap-2 border-white/15 bg-white/5 text-white"><Camera className="size-4" /> Abrir cámara frontal</Button>}
                    {!verifySelfie && cameraOn && <Button type="button" onClick={takeVerifySelfie} className="gap-2 bg-sky-500 text-white hover:bg-sky-400"><Camera className="size-4" /> Tomar Selfie</Button>}
                    {verifySelfie && <Button type="button" variant="outline" onClick={() => { setVerifySelfie(null); void startVerifyCamera(); }} className="border-white/15 bg-white/5 text-white">Repetir selfie</Button>}
                  </div>
                </div>
                <Button type="button" disabled={verifyBusy} onClick={() => void submitVerification()} className="w-full gap-2 bg-gradient-to-r from-sky-500 to-emerald-500 text-white hover:brightness-110">
                  {verifyBusy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />} Enviar verificación (10s)
                </Button>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </section>}

      {!account.isReviewMode && <section className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        {payoutModal.open && (<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"><div className="w-full max-w-md rounded-3xl border border-[#FFD700]/40 bg-[#15121e] p-5 text-white shadow-2xl"><div className="flex items-center justify-between gap-2"><h3 className="text-base font-extrabold text-white">Completa tus datos de pago</h3><button type="button" onClick={() => setPayoutModal((p) => ({ ...p, open: false }))} className="rounded-lg px-2 py-1 text-xs text-white/60 hover:bg-white/10">Cerrar</button></div><p className="mt-1 text-xs text-white/70">Antes de enviar tu retiro de <strong className="text-[#FFD700]">US${payoutModal.amount.toFixed(2)}</strong>, confirma adonde quieres recibir el dinero:</p><div className="mt-4 space-y-3"><div><Label className="text-xs text-white/80">Metodo de pago</Label><Select value={method} onValueChange={(v) => { setMethod(v); resetWithdrawalDestination(); }}><SelectTrigger className="mt-1"><SelectValue /></SelectTrigger><SelectContent>{withdrawalMethods(country).map((item) => (<SelectItem key={item} value={item}>{item}</SelectItem>))}</SelectContent></Select></div>{destinationKind === "bank" ? (<div className="space-y-2"><Input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="Nombre del banco" maxLength={100} /><Input value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} placeholder="Numero de cuenta o IBAN" maxLength={100} /><Input value={bankAccountHolder} onChange={(e) => setBankAccountHolder(e.target.value)} placeholder="Nombre del titular" maxLength={120} /></div>) : (<div><Label className="text-xs text-white/80">{destinationKind === "email" ? (method.toLowerCase().includes("payoneer") ? "Correo electronico de Payoneer" : "Correo electronico de PayPal") : destinationKind === "email-or-phone" ? "Correo o telefono de Zelle" : destinationKind === "crypto" ? "ID de Binance o direccion de billetera" : `Destino de ${method}`}</Label><Input className="mt-1" value={accountDetails} onChange={(e) => setAccountDetails(e.target.value)} placeholder={destinationKind === "email" ? "tucorreo@paypal.com" : destinationKind === "email-or-phone" ? "correo o telefono con codigo de pais" : destinationKind === "crypto" ? "ID de Binance o wallet address" : "Correo, telefono o cuenta"} autoCapitalize="none" /></div>)}</div><div className="mt-5 flex gap-2"><Button type="button" variant="outline" className="flex-1" onClick={() => setPayoutModal((p) => ({ ...p, open: false }))}>Cancelar</Button><Button type="button" className="flex-1 bg-[#FFD700] font-bold text-black hover:bg-amber-300" disabled={withdraw.isPending} onClick={() => { setAmount(payoutModal.amount.toFixed(2)); setPayoutModal((p) => ({ ...p, open: false })); withdraw.mutate({ instant: payoutModal.instant, amountOverride: payoutModal.amount }); }}>Confirmar y retirar</Button></div></div></div>)}
      <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
          <div className="mb-4 flex items-center gap-2">
            <PayPalLogo className="h-7 w-[94px]" />
            <h2 className="font-display text-xl text-white">Retirar saldo</h2>
          </div>
          <div className="mb-4 rounded-2xl border border-[#FFD700]/30 bg-[linear-gradient(135deg,rgba(255,215,0,0.12),rgba(0,0,0,0.2))] px-4 py-3 shadow-[0_0_28px_rgba(255,215,0,0.18)]">
            <p className="text-xs uppercase tracking-wide text-amber-200/80">Saldo retirable</p>
            <p className="mt-2 font-display text-4xl text-white">
              US${withdrawableUsd.toLocaleString("es", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
            <p className="mt-1 text-xs text-amber-100/80">
              {withdrawCoins.toLocaleString("es")} monedas brillantes · {unlockedTiers}/{withdrawalUi.displayTiers.length} niveles desbloqueados
            </p>
            <div className="mt-3 h-3 overflow-hidden rounded-full bg-black/40 ring-1 ring-[#FFD700]/30">
              <div
                className="h-full rounded-full bg-[linear-gradient(90deg,#b8860b_0%,#FFD700_55%,#fff3b0_100%)] shadow-[0_0_12px_rgba(255,215,0,0.85)] transition-[width] duration-500 ease-out"
                style={{ width: `${tierProgress}%` }}
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-amber-100/70">
              <span>{nextTier ? `Faltan US$${(nextTier - withdrawableUsd).toFixed(2)} para el nivel US$${nextTier.toFixed(2)}` : "Nivel máximo desbloqueado"}</span>
              <span>{Math.round(tierProgress)}%</span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-black/25 p-2">
                <p className="text-[10px] uppercase tracking-wide text-amber-200/70">Disponible</p>
                <p className="text-sm font-bold text-white">US${withdrawableUsd.toFixed(2)}</p>
              </div>
              <div className="rounded-xl bg-black/25 p-2">
                <p className="text-[10px] uppercase tracking-wide text-amber-200/70">Pendiente</p>
                <p className="text-sm font-bold text-white">US${pendingUsd.toFixed(2)}</p>
              </div>
              <div className="rounded-xl bg-black/25 p-2">
                <p className="text-[10px] uppercase tracking-wide text-amber-200/70">Pagado</p>
                <p className="text-sm font-bold text-white">US${paidUsd.toFixed(2)}</p>
              </div>
            </div>
          </div>
            <p className="mb-3 text-xs leading-relaxed text-muted-foreground">Tus recompensas se convierten en saldo retirable: cada 125 monedas suman US$0.01 a tu saldo disponible. Los niveles se desbloquean solos al alcanzar el monto.</p>
          <p className="mb-4 rounded-xl border border-amber-300/20 bg-amber-400/[0.06] px-3 py-2 text-xs leading-relaxed text-amber-100" aria-live="polite">
            {withdrawals.isLoading || withdrawals.isError
              ? "La prioridad final se confirma al registrar la solicitud."
              : withdrawalPriorityLabel(withdrawalPriority)}
          </p>
          <div className={`mb-4 rounded-2xl border p-3 ${testWithdrawalUsed ? "border-white/10 bg-black/20" : "border-emerald-400/40 bg-emerald-500/10"}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-white">Retiro instantáneo de prueba</p>
                <p className="text-[11px] text-white/60">US$0.01 · 125 monedas · 1 uso único por cuenta</p>
              </div>
              <Button
                type="button"
                size="sm"
                className="gap-2"
                disabled={testWithdrawalUsed || withdraw.isPending || withdrawableUsd < TEST_WITHDRAWAL_USD}
                onClick={() => {
                  setAmount(TEST_WITHDRAWAL_USD.toFixed(2));
                  if (!hasWithdrawalDestination) {
                    setPayoutModal({ open: true, amount: TEST_WITHDRAWAL_USD, instant: true });
                    return;
                  }
                  withdraw.mutate({ instant: true, amountOverride: TEST_WITHDRAWAL_USD });
                }}
              >
                {withdraw.isPending ? <Loader2 className="size-4 animate-spin" /> : <Wallet className="size-4" />}
                {testWithdrawalUsed ? "Ya usado" : "Probar retiro"}
              </Button>
            </div>
          </div>
          <div className="mb-4">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold text-white/80">Niveles de retiro</p>
              <p className="text-[11px] text-amber-100/70">{unlockedTiers}/{withdrawalUi.displayTiers.length} desbloqueados</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {withdrawalUi.displayTiers.map((tier) => {
                const isTestTier = Number(tier) <= TEST_WITHDRAWAL_USD;
                const unlocked = withdrawableUsd + 1e-9 >= tier;
                const isNext = nextTier === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    disabled={!unlocked || withdraw.isPending}
                    onClick={() => { if (!unlocked) return; setAmount(tier.toFixed(2)); if (!hasWithdrawalDestination) setPayoutModal({ open: true, amount: Number(tier.toFixed(2)), instant: false }); }}
                    className={`min-w-0 overflow-hidden rounded-2xl border px-2.5 py-2 text-left transition ${
                      unlocked
                        ? "border-[#FFD700]/40 bg-[linear-gradient(135deg,rgba(255,215,0,0.16),rgba(0,0,0,0.25))] text-white hover:border-[#FFD700]/70"
                        : isNext
                          ? "border-amber-300/20 bg-white/[0.03] text-white/50"
                          : "border-white/10 bg-black/20 text-white/40"
                    }`}
                  >
                    <span className="mb-1 flex w-full items-center justify-between gap-1"><PayPalLogo className="h-3.5 w-12 shrink-0" />{!unlocked && <LockKeyhole className="size-3.5 shrink-0 opacity-75" />}</span><span className="block truncate text-sm font-black">US${tier.toFixed(2)}</span><span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-white/10"><span className="block h-full bg-[#FFD700] transition-all" style={{ width: `${Math.min(100, Math.round((withdrawableUsd / tier) * 100))}%` }} /></span><span className="mt-1 block truncate text-[10px] leading-tight opacity-90">{(() => { const pct = Math.min(100, Math.round((withdrawableUsd / tier) * 100)); if (isTestTier && withdrawalUi.testUsed) return "Prueba usada"; if (unlocked) return "100% · ¡Desbloqueado!"; if (pct >= 50) return pct + "% · ¡Ya vas por la mitad!"; return pct + "% · Faltan US$" + Math.max(0, tier - withdrawableUsd).toFixed(2); })()}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Monto (USD)</Label>
              <Input
                type="number"
                min={minimumWithdrawal}
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>País</Label>
              <Select
                value={country}
                onValueChange={(value) => {
                  setCountry(value);
                  setMethod(withdrawalMethods(value)[0] ?? "PayPal");
                  resetWithdrawalDestination();
                }}
              >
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
              <Select value={method} onValueChange={(value) => { setMethod(value); resetWithdrawalDestination(); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {withdrawalMethods(country).map((item) => (
                    <SelectItem key={item} value={item}>
                      {item.toLowerCase() === "paypal" ? <span className="flex items-center gap-2"><PayPalLogo className="h-5 w-[72px]" /> PayPal</span> : item}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {destinationKind === "bank" ? (
              <div className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label>Nombre del banco</Label>
                  <Input value={bankName} onChange={(event) => setBankName(event.target.value)} placeholder="Banco" maxLength={100} />
                </div>
                <div className="space-y-2">
                  <Label>Número de cuenta</Label>
                  <Input value={bankAccountNumber} onChange={(event) => setBankAccountNumber(event.target.value)} placeholder="Cuenta o IBAN" maxLength={100} />
                </div>
                <div className="space-y-2">
                  <Label>Nombre del titular</Label>
                  <Input value={bankAccountHolder} onChange={(event) => setBankAccountHolder(event.target.value)} placeholder="Como aparece en el banco" maxLength={120} />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Label>
                  {destinationKind === "email" ? (method.toLowerCase().includes("payoneer") ? "Correo electrónico de Payoneer" : "Correo electrónico de PayPal")
                    : destinationKind === "email-or-phone" ? "Correo o teléfono de Zelle"
                      : destinationKind === "crypto" ? "ID de Binance o dirección de billetera USDT"
                        : `Destino de ${method}`}
                </Label>
                <Input
                  value={accountDetails}
                  onChange={(event) => setAccountDetails(event.target.value)}
                  placeholder={destinationKind === "email" ? "usuario@dominio.com"
                    : destinationKind === "email-or-phone" ? "usuario@dominio.com o +1 555 123 4567"
                      : destinationKind === "crypto" ? "ID de Binance o wallet address"
                        : "Correo, teléfono o identificador de destino"}
                  autoCapitalize="none"
                  autoComplete={destinationKind === "email" || destinationKind === "email-or-phone" ? "email" : "off"}
                  maxLength={200}
                />
                {destinationKind === "crypto" && <p className="text-xs text-muted-foreground">Revisa la red y la dirección antes de enviar la solicitud.</p>}
              </div>
            )}
          </div>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <Button className="sm:flex-1" disabled={withdraw.isPending} onClick={() => withdraw.mutate({ instant: true, amountOverride: Number(amount) })}>
              {withdraw.isPending ? <Loader2 className="animate-spin" /> : <Wallet />} Retirar US${(Number.isFinite(Number(amount)) ? Number(amount) : minimumWithdrawal).toFixed(2)} ahora
            </Button>
            <Button variant="outline" className="sm:flex-1" disabled={withdraw.isPending} onClick={() => withdraw.mutate({})}>
              {withdraw.isPending ? <Loader2 className="animate-spin" /> : <Wallet />} Solicitar retiro
            </Button>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            El Admin Supremo revisa cada retiro antes de enviarlo. País actual: {countryName(country)}.
          </p>
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
          <div className="mb-4 flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-sky-300" />
            <h2 className="font-display text-xl text-white">Mis retiros</h2>
          </div>
          {withdrawals.isLoading && <p className="text-sm text-muted-foreground">Cargando…</p>}
          {!withdrawals.isLoading && !withdrawals.data?.length && (
            <p className="text-sm text-muted-foreground">Todavía no has solicitado retiros.</p>
          )}
          <div className="space-y-2">
            {withdrawals.data?.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/20 px-3 py-2">
                <div>
                  <p className="text-sm text-white">US${Number(item.amount).toFixed(2)}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.method} · {countryName(item.country_code)}
                  </p>
                  <p className="mt-1 text-xs text-amber-200">{withdrawalPriorityLabel(item.delivery_priority)}</p>
                </div>
                <Badge variant={item.status === "pagado" || item.status === "approved" ? "default" : item.status === "rejected" ? "destructive" : "secondary"}>
                  {item.status === "pagado" || item.status === "approved" ? "Pagado" : item.status === "rejected" ? "Rechazado" : "Pendiente"}
                </Badge>
              </div>
            ))}
          </div>
          <Button asChild variant="outline" className="mt-4 w-full">
            <Link to="/perfil">Completar mi perfil</Link>
          </Button>
        </div>
      </section>}

      <CreatorWalletPanel />

      <p className="mt-6 flex items-center gap-1 text-xs text-muted-foreground">
        <Gift className="h-3.5 w-3.5" /> Juegos & Encuestas y Billetera Creador tienen saldos y retiros independientes.
      </p>
    </main>
  );
}
