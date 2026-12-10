import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { SafeViewBoundary } from "@/components/cupido/safe-view-boundary";
import { BRAND, SLOGAN } from "@/lib/cupido";

const TikTokFeed = lazy(async () => {
  const module = await import("@/components/cupido/tiktok-feed");
  return { default: module.TikTokFeed };
});

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: `${BRAND} — ${SLOGAN}` },
      {
        name: "description",
        content: `${SLOGAN}. Mira videos, da Me gusta y envía Likes Azules en ${BRAND}.`,
      },
      { property: "og:title", content: `${BRAND} — ${SLOGAN}` },
      {
        property: "og:description",
        content: `${SLOGAN}. Feed de videos,chat y verificación azul en una sola app.`,
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HomeFeed,
});

function HomeFeed() {
  return (
    <SafeViewBoundary label="los videos">
      <Suspense fallback={<div className="grid h-[100dvh] place-items-center bg-black text-sm text-white/70">Cargando videos…</div>}>
        <TikTokFeed />
      </Suspense>
    </SafeViewBoundary>
  );
}
