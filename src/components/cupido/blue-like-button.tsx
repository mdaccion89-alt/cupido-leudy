import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Heart, Loader2, Play, ShoppingBag, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { AdRewardDialog } from "@/components/cupido/ad-reward-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAccount } from "@/lib/account";
import { BLUE_LIKE_COST, BLUE_LIKE_RECIPIENT_REWARD } from "@/lib/credits";
import { AD_REWARD } from "@/lib/rewards";

type BlueLikeButtonProps = {
  targetId: string;
  postId?: string | null;
  label?: string;
  className?: string;
  onSent?: () => void;
  compact?: boolean;
};

function blueLikeErrorMessage(error: unknown): string {
  const message = error instanceof Error
    ? error.message
    : error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : "";
  if (message.includes("INSUFFICIENT_COINS")) return "No tienes monedas suficientes para enviar un Like Azul.";
  if (message.includes("NOT_AUTHENTICATED")) return "Inicia sesión para enviar un Like Azul.";
  if (message.includes("INVALID_TARGET")) return "No puedes enviarte un Like Azul a ti mismo.";
  if (message.includes("PROFILE_NOT_FOUND") || message.includes("POST_NOT_FOUND")) return "La publicación o el perfil ya no está disponible.";
  return message || "No se pudo enviar el Like Azul. Inténtalo de nuevo.";
}

export function BlueLikeButton({ targetId, postId, label = "Like azul", className, onSent, compact = false }: BlueLikeButtonProps) {
  const account = useAccount();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [sending, setSending] = useState(false);
  const [insufficientOpen, setInsufficientOpen] = useState(false);
  const [adOpen, setAdOpen] = useState(false);
  const [sentLocally, setSentLocally] = useState(false);

  const existing = useQuery({
    queryKey: ["cupido-blue-like-sent", account.userId, postId ?? targetId],
    enabled: Boolean(account.userId),
    staleTime: 60_000,
    queryFn: async () => {
      const db = supabase as unknown as { from: (table: string) => any };
      let query = db.from("cupido_blue_likes").select("id").eq("actor_id", account.userId);
      query = postId ? query.eq("post_id", postId) : query.is("post_id", null).eq("target_id", targetId);
      const { data, error } = await query.limit(1);
      if (error) return false;
      return Array.isArray(data) && data.length > 0;
    },
  });
  const alreadySent = sentLocally || existing.data === true;

  const refreshWallet = () => {
    if (!account.userId) return;
    void queryClient.invalidateQueries({ queryKey: ["account", account.userId] });
    void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", account.userId] });
  };

  const send = async () => {
    if (String(targetId).startsWith("demo-user-")) { toast.success("Blue Like enviado (demo) 💙"); setSentLocally(true); return; }
    if (!account.userId) {
      toast.error("Inicia sesión para enviar un Like Azul.");
      return;
    }
    if (targetId === account.userId) {
      toast.error("No puedes enviarte un Like Azul a ti mismo.");
      return;
    }
    setSending(true);
    try {
      const { error } = await supabase.rpc("cupido_send_blue_like", {
        _target: targetId,
        _post: postId ?? null,
      });
      if (error) throw error;
      toast.success(`Like Azul enviado 💙 La otra persona ganó +${BLUE_LIKE_RECIPIENT_REWARD} monedas.`);
      setSentLocally(true);
      onSent?.();
      refreshWallet();
      void account.refresh();
      void queryClient.invalidateQueries({ queryKey: ["cupido-blue-like-sent"] });
    } catch (error) {
      const message = blueLikeErrorMessage(error);
      if (message.includes("monedas suficientes")) {
        setInsufficientOpen(true);
      } else {
        toast.error(message);
      }
    } finally {
      setSending(false);
    }
  };

  const handleClick = () => {
    if (alreadySent) return;
    if (!account.isSupremeAdmin && Number.isFinite(account.balance) && account.balance < BLUE_LIKE_COST) {
      setInsufficientOpen(true);
      return;
    }
    void send();
  };

  return (
    <>
      {alreadySent ? (
        compact ? (
          <div
            aria-label="Like Azul enviado"
            title="Like Azul enviado"
            className="flex flex-col items-center gap-1 text-sky-200/70"
          >
            <span className="flex size-12 items-center justify-center rounded-full border border-sky-300/40 bg-sky-500/25 text-white">
              <Heart className="size-6 fill-sky-200 text-sky-50" />
            </span>
            <span className="text-[11px] font-bold text-sky-100">Enviado</span>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled
            className={`gap-1 border-sky-300/30 bg-sky-500/10 text-sky-100/80 ${className ?? ""}`}
            aria-label="Like Azul ya enviado"
          >
            💙 Like Azul enviado
          </Button>
        )
      ) : compact ? (
        <button
          type="button"
          aria-label={`${label}: ${BLUE_LIKE_COST} monedas`}
          title={`${label} · ${BLUE_LIKE_COST} monedas`}
          onClick={handleClick}
          disabled={sending || account.loading}
          className="flex flex-col items-center gap-1 text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.8)] transition active:scale-90 disabled:opacity-60"
        >
          <span className="flex size-12 items-center justify-center rounded-full border border-sky-300/50 bg-gradient-to-br from-sky-500/80 to-blue-700/80 text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] backdrop-blur">
            {sending ? <Loader2 className="size-6 animate-spin" /> : <Heart className="size-6 fill-sky-200 text-sky-50" />}
          </span>
          <span className="text-[11px] font-bold tabular-nums text-sky-100">{BLUE_LIKE_COST}</span>
        </button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleClick}
          disabled={sending || account.loading}
          className={`gap-1 border-sky-300/40 bg-sky-500/10 text-sky-100 hover:bg-sky-500/20 hover:text-white ${className ?? ""}`}
          aria-label={`${label} (${BLUE_LIKE_COST} monedas)`}
        >
          {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Heart className="size-3.5 fill-sky-400 text-sky-300" />}
          💙 {label} · {BLUE_LIKE_COST}
        </Button>
      )}

      <Dialog open={insufficientOpen} onOpenChange={setInsufficientOpen}>
        <DialogContent className="max-w-sm overflow-hidden border-sky-300/30 bg-gradient-to-b from-[#0d2036] via-[#0a1728] to-[#0a0f1c] p-0 text-white">
          <div className="relative overflow-hidden px-5 pb-4 pt-6 text-center">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(circle_at_top,rgba(56,189,248,0.45),transparent_70%)]" />
            <div className="relative mx-auto grid size-16 place-items-center rounded-full border border-sky-200/40 bg-gradient-to-br from-sky-400 to-blue-700 shadow-[0_0_32px_rgba(56,189,248,0.65)]">
              <Heart className="size-8 fill-white text-white" />
            </div>
            <DialogHeader className="relative mt-3 items-center text-center">
              <DialogTitle className="font-display text-xl">¡Te faltan monedas!</DialogTitle>
              <DialogDescription className="text-center text-sky-100/80">
                El Like Azul cuesta <strong className="text-white">{BLUE_LIKE_COST} monedas</strong>. Recarga o consigue monedas gratis y vuelve a intentarlo.
              </DialogDescription>
            </DialogHeader>
            <div className="relative mt-3 flex items-center justify-center gap-2 rounded-2xl border border-sky-300/20 bg-black/30 px-3 py-2 text-xs text-sky-100">
              <Sparkles className="size-4 text-amber-300" /> Quien lo recibe gana +{BLUE_LIKE_RECIPIENT_REWARD} monedas
            </div>
          </div>
          <div className="grid gap-2 px-4 pb-5">
            <Button type="button" className="h-11 gap-2 bg-gradient-to-r from-sky-400 to-blue-600 font-bold text-white shadow-lg" onClick={() => { setInsufficientOpen(false); void navigate({ to: "/tienda" }); }}>
              <ShoppingBag className="size-4" /> Comprar monedas / Ofertas
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11 gap-2 border-amber-300/40 bg-amber-300/10 text-amber-100"
              onClick={() => {
                setInsufficientOpen(false);
                setAdOpen(true);
              }}
            >
              <Play className="size-4" /> Ver anuncio y ganar +{AD_REWARD}
            </Button>
          </div>
          <p className="pb-4 text-center text-[11px] text-white/50">También hay paquetes de Likes Azules con descuento.</p>
        </DialogContent>
      </Dialog>

      <AdRewardDialog
        open={adOpen}
        onOpenChange={(next) => {
          setAdOpen(next);
          if (!next) {
            refreshWallet();
            void account.refresh();
          }
        }}
      />
    </>
  );
}
