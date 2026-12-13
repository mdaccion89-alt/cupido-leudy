import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type PayoutAccount = {
  country_code: string;
  method: string;
  account_details: string;
};

export function usePayoutAccount(userId: string | null) {
  return useQuery({
    queryKey: ["cupido-payout-account", userId],
    enabled: Boolean(userId),
    staleTime: 30_000,
    queryFn: async (): Promise<PayoutAccount | null> => {
      if (!userId) return null;
      const { data, error } = await supabase
        .from("cupido_payout_accounts")
        .select("country_code,method,account_details")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) {
        console.warn("[payout] no se pudo leer la cuenta de pago", error);
        return null;
      }
      return (data as PayoutAccount | null) ?? null;
    },
  });
}

export async function savePayoutAccount(
  userId: string,
  countryCode: string,
  method: string,
  accountDetails: string,
) {
  const details = accountDetails.trim();
  if (!userId || !details) return;
  const { error } = await supabase.from("cupido_payout_accounts").upsert(
    {
      user_id: userId,
      country_code: countryCode,
      method,
      account_details: details,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) console.warn("[payout] no se pudo guardar la cuenta de pago", error);
}

export function parseBankDestination(details: string) {
  const lines = details.split("\n").map((line) => line.trim());
  const pick = (prefix: string) => {
    const line = lines.find((item) => item.toLowerCase().startsWith(prefix.toLowerCase()));
    if (!line) return "";
    const colon = line.indexOf(":");
    return colon >= 0 ? line.slice(colon + 1).trim() : "";
  };
  return {
    bankName: pick("Banco:"),
    accountNumber: pick("Número de cuenta:") || pick("Numero de cuenta:"),
    holder: pick("Titular:"),
  };
}
