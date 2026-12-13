import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { findPackage, GRAN_LIGA_PACKAGE_ID } from "./credits";
import type { SupabaseClient } from "@supabase/supabase-js";

async function getPaypalAdminClient(): Promise<SupabaseClient<Database>> {
  const { getPaypalServiceClient } = await import("./paypal-admin.server");
  return getPaypalServiceClient();
}

type PaypalConfig = {
  apiBase: string;
  clientId: string;
  secret: string;
  email: string;
  businessName: string;
  paypalMeLink: string;
  mode: "sandbox" | "live";
};

let cachedToken: { key: string; value: string; expiresAt: number } | undefined;

type PaypalErrorDetail = {
  name?: string;
  message?: string;
  debug_id?: string;
  details?: Array<{ issue?: string; description?: string }>;
};

function logPaypalError(path: string, status: number, body: string) {
  let parsed: PaypalErrorDetail = {};
  try {
    parsed = JSON.parse(body) as PaypalErrorDetail;
  } catch {
    parsed.message = body.slice(0, 300);
  }
  console.error("[PayPal] API request failed", {
    path,
    status,
    name: parsed.name,
    message: parsed.message,
    debugId: parsed.debug_id,
    details: parsed.details?.map((detail) => ({ issue: detail.issue, description: detail.description })),
  });
  const issue = parsed.details?.map((detail) => detail.issue).filter(Boolean).join(",");
  const reason = parsed.details?.map((detail) => detail.description).filter(Boolean).join("; ") || parsed.message;
  const safeReason = reason?.replace(/[\r\n\t]+/g, " ").slice(0, 240);
  const debugId = parsed.debug_id?.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  throw new Error(`PAYPAL_${status}${issue ? `:${issue}` : ""}${safeReason ? `:${safeReason}` : ""}${debugId ? `:DEBUG_ID=${debugId}` : ""}`);
}

function usdCents(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

async function getPaypalConfig(): Promise<PaypalConfig> {
  const admin = await getPaypalAdminClient();
  const db = admin as unknown as { from: (table: string) => any };
  let payment = await db
    .from("payment_settings")
    .select(
      "id,business_name,paypal_business_name,paypal_email,admin_paypal_email,paypal_client_id,paypal_secret,paypal_mode",
    )
    .eq("id", 1)
    .maybeSingle();
  if (payment.error) {
    payment = await db
      .from("payment_settings")
      .select("id,paypal_business_name,paypal_email,paypal_client_id,paypal_secret,paypal_mode")
      .eq("id", 1)
      .maybeSingle();
  }
  const data = payment.data;
  let appQuery = await db
    .from("app_settings")
    .select(
      "id,business_name,paypal_email,admin_paypal_email,paypal_client_id,paypal_mode,paypal_me_link,config",
    )
    .eq("id", 1)
    .maybeSingle();
  if (appQuery.error) {
    appQuery = await db.from("app_settings").select("id,paypal_email,paypal_me_link,config").eq("id", 1).maybeSingle();
  }
  const appData = appQuery.data;
  const app = appData as
    | {
        business_name?: string | null;
        paypal_email?: string | null;
        admin_paypal_email?: string | null;
        paypal_client_id?: string | null;
        paypal_mode?: string | null;
        paypal_me_link?: string | null;
        config?: Record<string, unknown> | null;
      }
    | null;
  const config = app?.config ?? {};
  const fromConfig = (...keys: string[]) => {
    for (const key of keys) {
      const value = config[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
  };
  const mode: "sandbox" | "live" =
    data?.paypal_mode === "sandbox" ||
    app?.paypal_mode === "sandbox" ||
    fromConfig("paypal_mode", "mode") === "sandbox"
      ? "sandbox"
      : "live";
  const defaultApiBase = mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
  const configuredApiBase = process.env["PAYPAL_API_BASE"]?.trim().replace(/\/+$/, "");
  let apiBase = defaultApiBase;
  if (configuredApiBase) {
    try {
      const configuredHost = new URL(configuredApiBase).hostname.toLowerCase();
      const modeMatchesHost = mode === "live"
        ? configuredHost === "api-m.paypal.com"
        : configuredHost === "api-m.sandbox.paypal.com";
      if (modeMatchesHost) apiBase = configuredApiBase;
      else console.warn("[PayPal] Ignoring PAYPAL_API_BASE because its host conflicts with the selected mode", { mode, configuredHost });
    } catch {
      console.warn("[PayPal] Ignoring an invalid PAYPAL_API_BASE; using the selected PayPal mode", { mode });
    }
  }
  return {
    apiBase,
    clientId:
      data?.paypal_client_id?.trim() ||
      app?.paypal_client_id?.trim() ||
      fromConfig("paypal_client_id", "paypalClientId", "clientId") ||
      process.env["PAYPAL_CLIENT_ID"] ||
      import.meta.env["VITE_PAYPAL_CLIENT_ID"] ||
      "",
    secret:
      data?.paypal_secret?.trim() ||
      process.env["PAYPAL_SECRET"] ||
      "",
    email:
      data?.paypal_email?.trim() ||
      data?.admin_paypal_email?.trim() ||
      app?.paypal_email?.trim() ||
      app?.admin_paypal_email?.trim() ||
      fromConfig("paypal_email", "admin_paypal_email") ||
      "",
    businessName:
      data?.business_name?.trim() ||
      data?.paypal_business_name?.trim() ||
      app?.business_name?.trim() ||
      fromConfig("business_name", "paypal_business_name", "businessName") ||
      "Cupido Leudy ❤️",
    paypalMeLink: app?.paypal_me_link?.trim() || fromConfig("paypal_me_link", "paypalMeLink") || "",
    mode,
  };
}

export type PublicPaypalConfig = {
  configured: boolean;
  clientId: string;
  mode: "sandbox" | "live";
  businessName: string;
  email: string;
  paypalMeLink: string;
};

export const getPaypalCheckoutConfig = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicPaypalConfig> => {
    try {
      const config = await getPaypalConfig();
      return {
        configured: Boolean(config.clientId && config.secret),
        clientId: config.clientId,
        mode: config.mode,
        businessName: config.businessName,
        email: config.email,
        paypalMeLink: config.paypalMeLink,
      };
    } catch (error) {
      console.error("[PayPal] Checkout configuration is unavailable", error);
      return {
        configured: false,
        clientId: "",
        mode: "live",
        businessName: "Cupido Leudy",
        email: "",
        paypalMeLink: "",
      };
    }
  },
);

async function paypalToken(config: PaypalConfig) {
  const key = `${config.mode}:${config.clientId}`;
  if (cachedToken && cachedToken.key === key && cachedToken.expiresAt > Date.now() + 30_000)
    return cachedToken.value;
  if (!config.clientId || !config.secret) throw new Error("PAYPAL_NOT_CONFIGURED");
  const basic = Buffer.from(`${config.clientId}:${config.secret}`).toString("base64");
  let res: Response;
  try {
    res = await fetch(`${config.apiBase}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
  } catch (error) {
    console.error("[PayPal] OAuth request failed before an HTTP response", {
      message: error instanceof Error ? error.message : String(error),
      mode: config.mode,
    });
    throw new Error("PAYPAL_NETWORK_ERROR");
  }
  if (!res.ok) {
    logPaypalError("/v1/oauth2/token", res.status, await res.text());
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error("PAYPAL_NO_TOKEN");
  cachedToken = {
    key,
    value: json.access_token,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
  return json.access_token;
}

export async function paypal(path: string, init: RequestInit = {}, config?: PaypalConfig) {
  const activeConfig = config ?? (await getPaypalConfig());
  const token = await paypalToken(activeConfig);
  let res: Response;
  try {
    res = await fetch(`${activeConfig.apiBase}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    console.error("[PayPal] API request failed before an HTTP response", {
      path,
      message: error instanceof Error ? error.message : String(error),
      mode: activeConfig.mode,
    });
    throw new Error("PAYPAL_NETWORK_ERROR");
  }
  const text = await res.text();
  if (!res.ok) {
    logPaypalError(path, res.status, text);
  }
  return JSON.parse(text) as Record<string, unknown>;
}

export function paypalMessage(err: unknown) {
  const code = typeof err === "string"
    ? err
    : err && typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string"
      ? (err as { message: string }).message
      : "";
  if (code === "PAYPAL_NOT_CONFIGURED")
    return "El Admin Supremo debe configurar PayPal Business en el panel Admin antes de comprar.";
  if (code === "SUPABASE_SERVICE_ROLE_KEY_MISSING")
    return "El servidor de pagos no tiene configurada la clave segura de Supabase. Contacta a soporte.";
  if (/PAYPAL_NETWORK_ERROR|network|failed to fetch|timeout|connection/i.test(code))
    return "No se pudo conectar con PayPal. Comprueba tu conexión e inténtalo de nuevo.";
  if (code.includes("PAYPAL_FINALIZE_FAILED"))
    return "PayPal confirmó el pago, pero falta terminar la acreditación. No vuelvas a pagar; reintenta la confirmación.";
  if (code.includes("PAYPAL_ORDER_SAVE_FAILED") || code.includes("PAYPAL_NO_ID"))
    return "No se pudo preparar la compra segura. No se realizó ningún cargo; inténtalo de nuevo.";
  if (code && code.length <= 360 && code !== "[object Object]" && !/secret|authorization|bearer|token|^PAYPAL_/i.test(code)) return code;
  return "No se pudo completar el pago con PayPal. Inténtalo de nuevo.";
}

export const createPaypalOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { packageId: string; returnUrl?: string }) => {
    const pack = findPackage(input?.packageId);
    if (!pack) throw new Error("Paquete no válido.");
    let returnUrl: string | null = null;
    if (input.returnUrl) {
      try {
        const url = new URL(input.returnUrl);
        if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("bad");
        returnUrl = url.toString();
      } catch {
        throw new Error("URL de retorno no válida.");
      }
    }
    return { packageId: pack.id, returnUrl };
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: true; orderId: string; approveUrl: string } | { ok: false; message: string }> => {
      const pack = findPackage(data.packageId)!;
      let admin: SupabaseClient<Database>;
      try {
        admin = await getPaypalAdminClient();
      } catch (error) {
        console.error("[PayPal] Service role client unavailable", error);
        return { ok: false, message: paypalMessage(error) };
      }
      const { data: settings } = await admin
        .from("site_settings")
        .select("purchases_enabled")
        .eq("id", 1)
        .maybeSingle();
      if (settings && !settings.purchases_enabled)
        return { ok: false, message: "Las compras están desactivadas por ahora." };
      try {
        const config = await getPaypalConfig();
        const order = await paypal("/v2/checkout/orders", {
          method: "POST",
          headers: { "PayPal-Request-Id": crypto.randomUUID() },
          body: JSON.stringify({
            intent: "CAPTURE",
            purchase_units: [
              {
                reference_id: pack.id,
                description: `${pack.credits.toLocaleString("es")} monedas brillantes · Cupido Leudy`,
                amount: { currency_code: "USD", value: pack.price },
                ...(config.email ? { payee: { email_address: config.email } } : {}),
              },
            ],
            application_context: {
              ...(data.returnUrl ? { return_url: data.returnUrl, cancel_url: data.returnUrl } : {}),
              user_action: "PAY_NOW",
            },
          }),
        }, config);
        const orderId = String(order["id"] ?? "");
        if (!orderId) throw new Error("PAYPAL_NO_ID");
        const links = (order["links"] as { href?: string; rel?: string }[] | undefined) ?? [];
        const approveUrl =
          links.find((link) => link.rel === "approve")?.href ??
          `https://www.paypal.com/checkoutnow?token=${orderId}`;
        const { error: orderSaveError } = await admin.from("paypal_orders").insert({
          user_id: context.userId,
          package_id: pack.id,
          credits: pack.credits,
          amount: pack.price,
          amount_usd: Number(pack.price),
          currency: "USD",
          paypal_order_id: orderId,
          status: "created",
        }).select("id, paypal_order_id").single();
        if (orderSaveError) {
          console.error("[PayPal] Provider created the order but database persistence failed", {
            paypalOrderId: orderId,
            databaseCode: orderSaveError.code,
            databaseMessage: orderSaveError.message,
          });
          throw new Error(`PAYPAL_ORDER_SAVE_FAILED:${orderSaveError.code || "UNKNOWN"}`);
        }
        return { ok: true, orderId, approveUrl };
      } catch (err) {
        return { ok: false, message: paypalMessage(err) };
      }
    },
  );

type CaptureResult = { ok: true; credits: number; hasPurchased: boolean; isGranLiga: boolean } | { ok: false; message: string };

export const capturePaypalOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { orderId: string }) => {
    if (typeof input?.orderId !== "string" || !/^[A-Z0-9-]{5,40}$/i.test(input.orderId))
      throw new Error("Pedido no válido.");
    return input;
  })
  .handler(async ({ data, context }): Promise<CaptureResult> => {
    let admin: SupabaseClient<Database>;
    try {
      admin = await getPaypalAdminClient();
    } catch (error) {
      console.error("[PayPal] Service role client unavailable during capture", error);
      return { ok: false, message: paypalMessage(error) };
    }
    const { data: order, error: orderLookupError } = await admin
      .from("paypal_orders")
      .select("*")
      .eq("paypal_order_id", data.orderId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (orderLookupError) {
      console.error("[PayPal] Could not load the pending order", {
        paypalOrderId: data.orderId,
        databaseCode: orderLookupError.code,
        databaseMessage: orderLookupError.message,
      });
      return { ok: false, message: "No se pudo verificar el pedido. Inténtalo de nuevo." };
    }
    if (!order) return { ok: false, message: "No se encontró el pedido." };
    if (order.status === "captured") return { ok: true, credits: order.credits, hasPurchased: true, isGranLiga: order.package_id === GRAN_LIGA_PACKAGE_ID };
    const pack = findPackage(order.package_id);
    if (!pack) return { ok: false, message: "Paquete no válido." };
    const allowedCatalogAmounts = [
      pack.price,
      ...(typeof pack === "object" && "originalPrice" in pack && pack.originalPrice ? [pack.originalPrice] : []),
    ];
    if (order.credits !== pack.credits || !allowedCatalogAmounts.some((amount) => usdCents(order.amount) === usdCents(amount))) {
      console.error("[PayPal] Stored package amount or credits do not match the catalog", {
        orderId: order.id,
        packageId: order.package_id,
        storedAmount: order.amount,
        acceptedCatalogAmounts: allowedCatalogAmounts,
        storedCredits: order.credits,
        catalogCredits: pack.credits,
      });
      return { ok: false, message: "El pedido no coincide con el paquete elegido. Contacta a soporte antes de volver a pagar." };
    }

    try {
      const config = await getPaypalConfig();
      let captured: Record<string, unknown>;
      try {
        captured = await paypal(
          `/v2/checkout/orders/${encodeURIComponent(data.orderId)}/capture`,
          { method: "POST", headers: { "PayPal-Request-Id": `capture-${order.id}` } },
          config,
        );
      } catch (captureError) {
        // The provider can have captured the payment even if the browser or server
        // lost the first response. A verified order read lets the idempotent SQL
        // finalizer finish the original credit grant on retry.
        try {
          captured = await paypal(`/v2/checkout/orders/${encodeURIComponent(data.orderId)}`, { method: "GET" }, config);
        } catch {
          throw captureError;
        }
      }
      type Capture = { status?: string; amount?: { currency_code?: string; value?: string } };
      const units =
        (captured["purchase_units"] as { payments?: { captures?: Capture[] } }[] | undefined) ?? [];
      const capture = units[0]?.payments?.captures?.[0];
      const paid =
        captured["status"] === "COMPLETED" &&
        capture?.status === "COMPLETED" &&
        capture.amount?.currency_code?.toUpperCase() === "USD" &&
        usdCents(capture.amount.value) === usdCents(order.amount);
      if (!paid) {
        console.error("[PayPal] Capture is incomplete or does not match its order", {
          orderId: data.orderId,
          packageId: pack.id,
          expectedAmount: order.amount,
          orderStatus: captured["status"],
          captureStatus: capture?.status,
          capturedAmount: capture?.amount?.value,
          currency: capture?.amount?.currency_code,
        });
        if (capture?.status === "COMPLETED" || captured["status"] === "COMPLETED") {
          await admin.from("paypal_orders").update({ status: "failed" }).eq("id", order.id).eq("status", "created");
        }
        if (captured["status"] === "VOIDED") {
          await admin.from("paypal_orders").update({ status: "failed" }).eq("id", order.id).eq("status", "created");
          return { ok: false, message: "Pago cancelado. No se acreditaron monedas; puedes volver a intentarlo cuando quieras." };
        }
        if (captured["status"] === "CREATED" || captured["status"] === "APPROVED" || captured["status"] === "PAYER_ACTION_REQUIRED") {
          return { ok: false, message: "PayPal aún no confirmó el pago. No se acreditaron monedas; puedes reintentar la compra." };
        }
        return {
          ok: false,
          message: `PayPal no confirmó la captura (orden: ${String(captured["status"] ?? "sin estado")}; captura: ${String(capture?.status ?? "sin captura")}; monto: ${String(capture?.amount?.value ?? "sin monto")} ${String(capture?.amount?.currency_code ?? "")}).`,
        };
      }
      const { data: finalized, error: finalizeError } = await admin.rpc("cupido_finalize_paypal_package", {
        _order_id: order.id,
        _user_id: context.userId,
        _credits: pack.credits,
        _gran_liga: pack.id === GRAN_LIGA_PACKAGE_ID,
      });
      if (finalizeError || finalized !== true) {
        console.error("[PayPal] Capture succeeded but credit finalization failed", {
          paypalOrderId: data.orderId,
          databaseCode: finalizeError?.code,
          databaseMessage: finalizeError?.message,
          details: finalizeError?.details,
          hint: finalizeError?.hint,
          finalized,
        });
        throw new Error("PAYPAL_FINALIZE_FAILED");
      }
      return { ok: true, credits: pack.credits, hasPurchased: true, isGranLiga: pack.id === GRAN_LIGA_PACKAGE_ID };
    } catch (err) {
      return { ok: false, message: paypalMessage(err) };
    }
  });


export const processAutoMicroPayout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { withdrawalId: string }) => {
    if (!data?.withdrawalId || typeof data.withdrawalId !== "string") throw new Error("WITHDRAWAL_ID_REQUIRED");
    return { withdrawalId: data.withdrawalId.trim() };
  })
  .handler(async ({ data, context }) => {
    try {
      const admin = await getPaypalAdminClient();
      const { data: row, error } = await admin
        .from("cupido_withdrawals")
        .select("id,user_id,amount,method,account_details,status")
        .eq("id", data.withdrawalId)
        .eq("user_id", context.userId)
        .maybeSingle();
      if (error || !row) return { ok: false, autoPaid: false, reason: "NOT_FOUND" };
      const amt = Number(row.amount ?? 0);
      const isPaypal = String(row.method ?? "").toLowerCase().includes("paypal");
      if (!isPaypal || amt <= 0 || amt > 0.04) return { ok: true, autoPaid: false, reason: "MANUAL_REVIEW_REQUIRED" };
      if (row.status === "pagado" || row.status === "approved") return { ok: true, autoPaid: true };
      const { data: priorPaid } = await admin
        .from("cupido_withdrawals")
        .select("id")
        .eq("user_id", context.userId)
        .in("status", ["pagado", "approved"])
        .lte("amount", 0.04)
        .neq("id", row.id)
        .limit(1);
      if (priorPaid && priorPaid.length > 0) return { ok: true, autoPaid: false, reason: "AUTO_PAYOUT_LIMIT_REACHED" };
      const receiver = String(row.account_details ?? "").trim();
      const batchId = "cupido_auto_" + row.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24) + "_" + Date.now();
      const payoutRes = await paypal("/v1/payments/payouts", {
        method: "POST",
        body: JSON.stringify({
          sender_batch_header: {
            sender_batch_id: batchId,
            email_subject: "Pago automatico recibido de Cupido Leudy",
            email_message: "Gracias por participar en Cupido Leudy. Tu pago automatico ha sido enviado.",
          },
          items: [{
            recipient_type: "EMAIL",
            amount: { value: amt.toFixed(2), currency: "USD" },
            note: "Retiro automatico Cupido Leudy",
            sender_item_id: row.id,
            receiver,
          }],
        }),
      });
      const payoutHeader = (payoutRes as { batch_header?: { payout_batch_id?: string } } | null)?.batch_header;
      const payoutBatchId = payoutHeader?.payout_batch_id ?? batchId;
      await admin
        .from("cupido_withdrawals")
        .update({ status: "pagado", admin_note: "Pago automatico PayPal (" + payoutBatchId + ")" } as any)
        .eq("id", row.id);
      try {
        await admin.from("notifications").insert({
          user_id: context.userId,
          title: "Pago automatico enviado",
          body: "Tu retiro de US$" + amt.toFixed(2) + " fue enviado automaticamente a tu PayPal (" + receiver + ").",
          type: "system",
        } as any);
      } catch {}
      return { ok: true, autoPaid: true, payoutBatchId };
    } catch (err) {
      console.warn("[PayPal AutoPayout] Fallback a revision manual:", err);
      return { ok: false, autoPaid: false, reason: paypalMessage(err) };
    }
  });
