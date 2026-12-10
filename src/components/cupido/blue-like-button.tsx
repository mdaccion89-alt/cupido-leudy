import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Heart, Loader2, Play, Sparkles } from "lucide-react";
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

type BlueLikeButtonProps = {
  targetId: string;
  postId?: string | null;
  label?: string;
  className?: string;
  onSent?: () => void;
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

export function BlueLikeButton({ targetId, postId, label = "Like azul", className, onSent }: BlueLikeButtonProps) {
  const account = useAccount();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [sending, setSending] = useState(false);
  const [insufficientOpen, setInsufficientOpen] = useState(false);
  const [adOpen, setAdOpen] = useState(false);

  const refreshWallet = () => {
    if (!account.userId) return;
    void queryClient.invalidateQueries({ queryKey: ["account", account.userId] });
    void queryClient.invalidateQueries({ queryKey: ["cupido-wallet", account.userId] });
  };

  const send = async () => {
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
      onSent?.();
      refreshWallet();
      void account.refresh();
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
    if (!account.isSupremeAdmin && Number.isFinite(account.balance) && account.balance < BLUE_LIKE_COST) {
      setInsufficientOpen(true);
      return;
    }
    void send();
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleClick}
        disabled={sending || account.loading}
        className={`gap-1 border-sky-300/40 bg-sky-500/10 text-sky-100 hover:bg-sky-500/20 hover:text-white ${className ?? ""}`}
        aria-label={label}
      >
        {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Heart className="size-3.5 fill-sky-400 text-sky-300" />}
        💙 {label}
      </Button>

      <Dialog open={insufficientOpen} onOpenChange={setInsufficientOpen}>
        <DialogContent className="max-w-sm border-sky-400/30 bg-[#0f1728] text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="size-5 text-sky-300" /> Monedas insuficientes
            </DialogTitle>
            <DialogDescription>
              El Like Azul cuesta {BLUE_LIKE_COST} monedas brillantes. Recarga con PayPal o mira un anuncio
              para ganar monedas.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Button
              type="button"
              onClick={() => {
                setInsufficientOpen(false);
                void navigate({ to: "/tienda" });
              }}
            >
              Recargar monedas en la tienda
            </Button>
            <Button
              type="button"
              variant="outline"
              className="gap-2"
              onClick={() => {
                setInsufficientOpen(false);
                setAdOpen(true);
              }}
            >
              <Play className="size-4" /> Ver anuncio recompensado
            </Button>
          </div>
          <p className="text-center text-[11px] text-white/60">
            También puedes comprar paquetes de Likes Azules en la tienda.
          </p>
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
