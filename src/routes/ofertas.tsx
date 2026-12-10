import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/ofertas")({
  beforeLoad: () => {
    throw redirect({ to: "/tienda", replace: true });
  },
});
