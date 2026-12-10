import { useEffect } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clapperboard, Gift, MessageCircle, UserRound } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";

function matchesVideos(path: string) {
  return path === "/" || path.startsWith("/videos") || path.startsWith("/directo");
}

function matchesMessages(path: string) {
  return path.startsWith("/chat") || path.startsWith("/llamadas");
}

function matchesOffers(path: string) {
  return path.startsWith("/tienda") || path.startsWith("/ofertas") || path.startsWith("/retiro");
}

function matchesProfile(path: string) {
  return path.startsWith("/perfil") || path.startsWith("/ajustes") || path.startsWith("/admin");
}

const NAV_ITEMS = [
  { to: "/videos", label: "Videos", icon: Clapperboard, isActive: matchesVideos },
  { to: "/chat", label: "Chat", icon: MessageCircle, isActive: matchesMessages },
  { to: "/tienda", label: "Ofertas", icon: Gift, isActive: matchesOffers },
  { to: "/perfil", label: "Perfil", icon: UserRound, isActive: matchesProfile },
] as const;

export function BottomNav() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { session } = useAuth();
  const viewerId = session?.user.id ?? null;
  const queryClient = useQueryClient();
  const unread = useQuery({
    queryKey: ["cupido-unread-messages", viewerId],
    enabled: Boolean(viewerId),
    queryFn: async () => {
      const { data, error } = await (supabase as unknown as { rpc: (name: string) => Promise<{ data: number | null; error: { message: string } | null }> })
        .rpc("cupido_unread_message_count");
      if (error) throw error;
      return data ?? 0;
    },
  });

  useEffect(() => {
    if (!viewerId) return;
    const channel = supabase.channel((`cupido-unread-badge-${viewerId}`) + "-" + crypto.randomUUID())
      .on("postgres_changes", { event: "*", schema: "public", table: "cupido_messages" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["cupido-unread-messages", viewerId] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [queryClient, viewerId]);

  return (
    <nav
      aria-label="Navegación principal"
      translate="no"
      className="fixed inset-x-0 bottom-0 z-50 select-none border-t border-white/10 bg-[#0a080b]/92 pb-[env(safe-area-inset-bottom)] shadow-[0_-16px_40px_rgba(0,0,0,0.45)] backdrop-blur-2xl md:hidden"
    >
      <div className="mx-auto grid h-16 max-w-xl grid-cols-4 items-center px-2">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.isActive(pathname);
          return (
            <NavigationItem
              key={item.to}
              to={item.to}
              label={item.label}
              active={active}
              Icon={Icon}
              unread={item.label === "Chat" ? unread.data ?? 0 : 0}
            />
          );
        })}
      </div>
    </nav>
  );
}

function NavigationItem({
  to,
  label,
  active,
  Icon,
  unread = 0,
}: {
  to: string;
  label: string;
  active: boolean;
  Icon: typeof Clapperboard;
  unread?: number;
}) {
  return (
    <Link
      to={to}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      data-active={active}
      className={`relative flex min-h-14 select-none flex-col items-center justify-center gap-1 px-1 py-1 text-center text-[10px] font-semibold transition active:scale-95 ${active ? "text-white" : "text-slate-400 hover:text-white"}`}
    >
      {active && <span className="absolute -top-px h-0.5 w-9 rounded-full bg-gradient-to-r from-rose-500 to-amber-300" />}
      <span className="relative">
        <Icon className={`size-[22px] ${active ? "text-amber-200 drop-shadow-[0_0_10px_rgba(252,211,77,0.55)]" : ""}`} />
        {unread > 0 && <span aria-label={`${unread} mensajes sin leer`} className="absolute -right-3 -top-2 flex min-h-4 min-w-4 items-center justify-center rounded-full border border-background bg-rose-500 px-1 text-[9px] font-bold leading-none text-white">{unread}</span>}
      </span>
      {label}
    </Link>
  );
}
