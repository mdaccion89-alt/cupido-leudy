import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/historia")({
  validateSearch: (search: { story?: string }) => ({ story: typeof search.story === "string" ? search.story : undefined }),
  beforeLoad: () => {
    throw redirect({ to: "/perfil", search: {} });
  },
  component: () => null,
});
