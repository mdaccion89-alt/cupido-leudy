// Credit costs, packages and plans. Prices are charged in USD through PayPal.
export const CREDIT_COSTS = { song: 1, cover: 2, video: 5 } as const;
export type CreationKind = keyof typeof CREDIT_COSTS;

/** Free accounts are topped up to this many credits every 24 hours. */
export const DAILY_FREE_CREDITS = 5;
/** Files made on the free plan are deleted after this many days. */
export const FREE_FILE_RETENTION_DAYS = 7;

export const CREDIT_PACKAGES = [
  { id: "pack-5000", credits: 5000, price: "17.99", originalPrice: "19.99", discountLabel: "10%", promoLabel: "OFERTA ÚNICA", label: "Cupido" },
  { id: "pack-12000", credits: 12000, price: "31.99", originalPrice: "39.99", discountLabel: "20%", label: "Popular", featured: true },
  { id: "pack-30000", credits: 30000, price: "62.99", originalPrice: "89.99", discountLabel: "30%", label: "Corazón" },
  { id: "pack-80000", credits: 80000, price: "129.99", originalPrice: "199.99", discountLabel: "35%", label: "Admin Supremo" },
  { id: "gran-liga-100", credits: 1_000_000, price: "60.00", originalPrice: "100.00", discountLabel: "40%", label: "Diamante Gran Liga", featured: true },
  { id: "blue-5", credits: 500, price: "0.99", promoLabel: "LIKES AZULES", label: "5 Likes Azules 💙" },
  { id: "blue-15", credits: 1500, price: "2.49", promoLabel: "MÁS POPULAR", label: "15 Likes Azules 💙", featured: true },
  { id: "blue-50", credits: 5000, price: "6.99", discountLabel: "AHORRA", promoLabel: "+20% EXTRA", label: "50 Likes Azules 💙" },
] as const;
export type CreditPackage = (typeof CREDIT_PACKAGES)[number];
export const GRAN_LIGA_PACKAGE_ID = "gran-liga-100";

/** A Blue Like (Super Like) costs 100 coins and pays the recipient 20 coins. */
export const BLUE_LIKE_COST = 100;
export const BLUE_LIKE_RECIPIENT_REWARD = 20;

/** One-time welcome withdrawal: 500 coins ~= US$0.04, once per verified user. */
export const WELCOME_WITHDRAWAL_COINS = 500;
export const WELCOME_WITHDRAWAL_USD = 0.04;
/** Minimum coin balance required for normal withdrawals after the welcome gift. */
export const WITHDRAWAL_MIN_COINS = 12_500;
export const GRAN_LIGA_WITHDRAWAL_MIN_COINS = 62_500;

export type PlanId = "free" | "pro" | "premium";
export const PLANS = [
  { id: "pro", name: "PRO", price: "9.99", days: 30, bonusCredits: 5000 },
  { id: "premium", name: "Premium", price: "19.99", days: 30, bonusCredits: 12000 },
] as const;
export type Plan = (typeof PLANS)[number];

export function findPackage(id: unknown): CreditPackage | undefined {
  return CREDIT_PACKAGES.find((p) => p.id === id);
}
export function findPlan(id: unknown): Plan | undefined {
  return PLANS.find((p) => p.id === id);
}

export type Product = { kind: "credits"; id: string; price: string; credits: number; label: string } | { kind: "plan"; id: string; price: string; plan: Plan; label: string };
export function findProduct(id: unknown): Product | undefined {
  const pack = findPackage(id);
  if (pack) return { kind: "credits", id: pack.id, price: pack.price, credits: pack.credits, label: `${pack.credits.toLocaleString("es")} monedas brillantes` };
  const plan = findPlan(id);
  if (plan) return { kind: "plan", id: plan.id, price: plan.price, plan, label: `Plan ${plan.name} (${plan.days} días)` };
  return undefined;
}

export function isPaidPlan(plan: string | null | undefined): boolean {
  return plan === "pro" || plan === "premium";
}

/** WAV, clean (no watermark) video and the user Pro studio mode are paid-plan perks. */
export function canUsePaidPerks(plan: string | null | undefined, isAdmin: boolean): boolean {
  return isAdmin || isPaidPlan(plan);
}

/** Blue verification is granted only by admin approval; popularity and Premium do not verify an account. */
export const VERIFIED_FOLLOWERS = 1000;
export function isVerifiedCreator(_followers: number, _isPremium: boolean): boolean {
  return false;
}

export const ADMIN_EMAILS = ["leudyfeliz81@gmail.com", "goldcash979@gmail.com"] as const;
export const ADMIN_EMAIL = ADMIN_EMAILS[0];

export function isAdminEmail(email?: string | null): boolean {
  const value = email?.trim().toLowerCase();
  return Boolean(value) && (ADMIN_EMAILS as readonly string[]).includes(value!);
}

/** Turns database credit errors into Spanish messages. */
export function creditErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : typeof err === "object" && err && "message" in err ? String((err as { message: unknown }).message) : String(err);
  if (msg.includes("INSUFFICIENT_CREDITS")) return "No tienes créditos suficientes. Compra más en la tienda.";
  if (msg.includes("NOT_AUTHENTICATED")) return "Inicia sesión para continuar.";
  return "No se pudieron descontar los créditos.";
}
