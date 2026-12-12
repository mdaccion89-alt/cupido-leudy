import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Sparkles, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";

const TUTORIAL_DONE_KEY = "cupido_onboarding_hand_done_v1";

export function OnboardingHandGuide() {
  const { session } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [step, setStep] = useState<number>(0);
  const [dismissed, setDismissed] = useState<boolean>(true);

  useEffect(() => {
    if (!session?.user?.id) return;
    try {
      const done = localStorage.getItem(TUTORIAL_DONE_KEY) === "1";
      const bonusDone = localStorage.getItem(`cupido_welcome_bonus_${session.user.id}`) === "1";
      if (!done && !bonusDone) {
        setDismissed(false);
        setStep(location.pathname === "/tienda" ? 2 : 1);
      }
    } catch {}
  }, [session?.user?.id]);

  useEffect(() => {
    if (dismissed || !session?.user?.id) return;
    if (location.pathname === "/tienda" && step === 1) setStep(2);
    const timer = setInterval(() => {
      try {
        const bonusDone = localStorage.getItem(`cupido_welcome_bonus_${session.user.id}`) === "1";
        if (bonusDone && step === 2) setStep(3);
      } catch {}
    }, 1500);
    return () => clearInterval(timer);
  }, [location.pathname, step, dismissed, session?.user?.id]);

  const finishTutorial = (goGames = false) => {
    try { localStorage.setItem(TUTORIAL_DONE_KEY, "1"); } catch {}
    setDismissed(true);
    if (goGames && location.pathname !== "/juegos") void navigate({ to: "/juegos" });
  };

  if (dismissed || !session?.user?.id) return null;

  const steps: Record<number, { title: string; desc: string; cta: string; action: () => void; pos: string }> = {
    1: {
      title: "Paso 1 de 4 - Tu regalo de bienvenida",
      desc: "Toca aqui para ir a tu Billetera y activar tus US$0.04 (500 monedas) retirables al instante.",
      cta: "Ir a mi Billetera",
      action: () => { setStep(2); void navigate({ to: "/tienda" }); },
      pos: "bottom-24 left-1/2 -translate-x-1/2",
    },
    2: {
      title: "Paso 2 de 4 - Activa tu Bono + Insignia Azul",
      desc: "Toca Verificarme, tomate una selfie en vivo de 10 segundos y recibe US$0.04 al instante.",
      cta: "Ya me verifique, seguir",
      action: () => setStep(3),
      pos: "top-24 left-1/2 -translate-x-1/2",
    },
    3: {
      title: "Paso 3 de 4 - Retira tu prueba en PayPal",
      desc: "Toca el cuadro de US$0.01 con logo de PayPal, pon tu correo y cobra tu primer pago real.",
      cta: "Ir al muro de Juegos",
      action: () => { setStep(4); void navigate({ to: "/juegos" }); },
      pos: "bottom-24 left-1/2 -translate-x-1/2",
    },
    4: {
      title: "Paso 4 de 4 - Listo para ganar mas",
      desc: "Gira la ruleta, lanza el dado o completa ofertas para desbloquear retiros de hasta US$100.",
      cta: "Empezar a jugar",
      action: () => finishTutorial(true),
      pos: "bottom-24 left-1/2 -translate-x-1/2",
    },
  };

  const current = steps[step] ?? steps[1];

  return (
    <div className={`fixed ${current.pos} z-50 w-[92vw] max-w-sm rounded-2xl border-2 border-[#FFD700] bg-zinc-950/95 p-3.5 text-white shadow-[0_12px_40px_rgba(0,0,0,0.85)] backdrop-blur-md`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-block animate-bounce text-2xl" aria-hidden="true">{"\uD83D\uDC46"}</span>
          <div>
            <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-[#FFD700]">
              <Sparkles className="size-3.5" /> {current.title}
            </p>
            <p className="mt-1 text-xs leading-snug text-white/95">{current.desc}</p>
          </div>
        </div>
        <button type="button" aria-label="Cerrar guia" onClick={() => finishTutorial(false)} className="rounded-full p-1 text-white/60 hover:bg-white/10 hover:text-white">
          <X className="size-4" />
        </button>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <button type="button" onClick={() => finishTutorial(false)} className="text-[11px] text-white/55 underline hover:text-white">
          Omitir guia
        </button>
        <button type="button" onClick={current.action} className="rounded-xl bg-gradient-to-r from-pink-500 to-amber-400 px-3.5 py-1.5 text-xs font-bold text-black shadow-md active:scale-95">
          {current.cta}
        </button>
      </div>
    </div>
  );
}
