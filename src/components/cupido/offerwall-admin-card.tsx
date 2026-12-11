import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

export const OFFERWALL_POSTBACK_URL =
  "https://leudyia.onrender.com/api/offerwall/postback?secret=CUPIDO_POSTBACK_2026&provider=cpalead&subid={subid}&transaction_id={lead_id}&payout={payout}&coins={virtual_currency}&campaign_name={campaign_name}";

export const DEFAULT_CPALEAD_OFFERWALL_URL = "https://www.fastrsrvr.com/wall/j5weW47Y";

type OfferwallSettings = { cpaleadUrl: string; cpxUrl: string };

const db = supabase as unknown as {
  from: (table: string) => any;
};

function sectionsObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function readOfferwall(sections: unknown): OfferwallSettings {
  const offerwall = sectionsObject(sections).offerwall;
  const value =
    offerwall && typeof offerwall === "object" && !Array.isArray(offerwall)
      ? (offerwall as Record<string, unknown>)
      : {};
  const cpaleadUrl =
    typeof value.cpaleadUrl === "string" && value.cpaleadUrl.trim()
      ? value.cpaleadUrl
      : DEFAULT_CPALEAD_OFFERWALL_URL;
  return {
    cpaleadUrl,
    cpxUrl: typeof value.cpxUrl === "string" ? value.cpxUrl : "",
  };
}

export function OfferwallAdminCard() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<OfferwallSettings>({ cpaleadUrl: DEFAULT_CPALEAD_OFFERWALL_URL, cpxUrl: "" });
  const [copied, setCopied] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ["site-settings"],
    retry: false,
    queryFn: async () => {
      const { data, error } = await db
        .from("site_settings")
        .select("custom_sections")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return readOfferwall(data?.custom_sections);
    },
  });

  useEffect(() => {
    if (settingsQuery.data) setForm(settingsQuery.data);
  }, [settingsQuery.data]);

  const save = useMutation({
    mutationFn: async (value: OfferwallSettings) => {
      const { data, error: readError } = await db
        .from("site_settings")
        .select("custom_sections")
        .eq("id", 1)
        .maybeSingle();
      if (readError) throw readError;
      const sections = sectionsObject(data?.custom_sections);
      const { error } = await db
        .from("site_settings")
        .update({
          custom_sections: {
            ...sections,
            offerwall: {
              cpaleadUrl: value.cpaleadUrl.trim(),
              cpxUrl: value.cpxUrl.trim(),
            },
          },
        })
        .eq("id", 1);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("URLs del Offerwall guardadas.");
      void queryClient.invalidateQueries({ queryKey: ["site-settings"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "No se pudo guardar el Offerwall."),
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(OFFERWALL_POSTBACK_URL);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      toast.success("URL de Postback copiada.");
    } catch {
      toast.error("No se pudo copiar. Selecciona y copia manualmente.");
    }
  };

  return (
    <div className="space-y-6">
      <section className="panel grain space-y-5 p-6">
        <div>
          <h2 className="font-semibold">Muro de ofertas (Offerwall)</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Pega aquí tus enlaces de CPALead y CPX Research. Aparecerán en{" "}
            <span className="text-white">Juegos → Tareas y Encuestas que Pagan</span> y abrirán el
            muro con el ID del usuario activo inyectado.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="offerwall-cpalead">URL de CPALead</Label>
          <Input
            id="offerwall-cpalead"
            value={form.cpaleadUrl}
            onChange={(event) =>
              setForm((current) => ({ ...current, cpaleadUrl: event.target.value }))
            }
            placeholder={DEFAULT_CPALEAD_OFFERWALL_URL}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="offerwall-cpx">URL de CPX Research</Label>
          <Input
            id="offerwall-cpx"
            value={form.cpxUrl}
            onChange={(event) =>
              setForm((current) => ({ ...current, cpxUrl: event.target.value }))
            }
            placeholder="https://… (usa {subid} donde debe ir el ID del usuario)"
          />
        </div>
        <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white/60">
          Si tu enlace no contiene <span className="font-mono text-white">{"{subid}"}</span>, se
          añadirá automáticamente <span className="font-mono">subid=&lt;id&gt;</span> al abrirlo.
        </p>
        <div className="flex justify-end">
          <Button onClick={() => save.mutate(form)} disabled={save.isPending}>
            {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} Guardar Offerwall
          </Button>
        </div>
        {settingsQuery.isError && (
          <p role="alert" className="text-sm text-rose-200">
            No se pudieron cargar las URLs guardadas. Vuelve a intentarlo.
          </p>
        )}
      </section>

      <section className="panel grain space-y-3 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">URL de Postback</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Cópiala y pégala en el panel de tu red (CPALead / CPX) como URL de postback.
            </p>
          </div>
          <Button variant="outline" onClick={copy} className="gap-2">
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copied ? "Copiada" : "Copiar URL"}
          </Button>
        </div>
        <code className="block break-all rounded-xl border border-white/10 bg-black/30 px-3 py-3 text-xs text-emerald-200/90">
          {OFFERWALL_POSTBACK_URL}
        </code>
        <p className="text-xs text-white/60">
          Reemplaza los marcadores <span className="font-mono">{"{subid}"}</span>,{" "}
          <span className="font-mono">{"{lead_id}"}</span>,{" "}
          <span className="font-mono">{"{payout}"}</span>,{" "}
          <span className="font-mono">{"{virtual_currency}"}</span> y{" "}
          <span className="font-mono">{"{campaign_name}"}</span> por los macros que exija tu red.
        </p>
        <p className="text-xs text-white/50">
          Cada conversión acreditada aparece en el historial del usuario dentro de Juegos.
        </p>
      </section>
    </div>
  );
}
