import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { SafeViewBoundary } from "@/components/cupido/safe-view-boundary";
import { BRAND, SLOGAN } from "@/lib/cupido";

const GamesPage = lazy(async () => {
  const mod = await import("./juegos");
  const Comp = (mod.Route as any)?.options?.component || (mod as any).default;
  return { default: Comp };
});

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: `${BRAND} - ${SLOGAN}` },
      { name: "description", content: `${SLOGAN}. Juega, gana monedas, mira videos y retira en ${BRAND}.` },
    ],
  }),
  component: HomeGames,
});

function HomeGames() {
  return (
    <SafeViewBoundary label="los juegos">
      <Suspense fallback={<div className="grid h-[100dvh] place-items-center bg-black text-sm text-white/70">Cargando juegos…</div>}>
        <GamesPage />
      </Suspense>
    </SafeViewBoundary>
  );
}
