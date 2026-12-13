import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, Loader2, Save, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import {
  buildInvitationLink,
  buildInvitationMessage,
  readReferralSettings,
  type ReferralSettings,
} from "@/lib/referral";

const db = supabase;

function sectionsObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function isValidHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim());
}

export function ReferralAdminCard() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ReferralSettings>(() => readReferralSettings(null));
  const [copied, setCopied] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ["site-settings", "referral-admin"],
    retry: false,
    queryFn: async () => {
      const { data, error } = await db
        .from("site_settings")
        .select("custom_sections")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return readReferralSettings(data?.custom_sections);
    },
  });

  useEffect(() => {
    if (settingsQuery.data) setForm(settingsQuery.data);
  }, [settingsQuery.data]);

  const save = useMutation({
    mutationFn: async (value: ReferralSettings) => {
      const inviteUrl = value.inviteUrl.trim();
      const downloadUrl = value.downloadUrl.trim();
      if (!isValidHttpUrl(inviteUrl))
        throw new Error("El enlace de la app debe empezar por http:// o https://.");
      if (!isValidHttpUrl(downloadUrl))
        throw new Error("El enlace de descarga debe empezar por http:// o https://.");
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
            referral: {
              inviteUrl,
              downloadUrl,
              message: value.message.trim(),
            },
          },
        })
        .eq("id", 1);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Enlaces de referidos guardados.");
      void queryClient.invalidateQueries({ queryKey: ["site-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["site-settings", "referral-admin"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "No se pudieron guardar los enlaces."),
  });

  const previewLink = buildInvitationLink(form.inviteUrl, "ABC123");
  const previewMessage = buildInvitationMessage(form.message, "ABC123", previewLink);

  const copyPreview = async () => {
    try {
      await navigator.clipboard.writeText(previewLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      toast.success("Enlace de ejemplo copiado.");
    } catch {
      toast.error("No se pudo copiar. Selecciona y copia manualmente.");
    }
  };

  return (
    <section className="panel grain space-y-5 p-6">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-pink-500/25 to-rose-500/20 text-pink-100">
          <Link2 className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="font-semibold">Enlace de la app para referidos</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Coloca el enlace que los usuarios compartirán para invitar. Al compartirlo se añade
            automáticamente el código de quien invita como{" "}
            <span className="font-mono">?ref=CODIGO</span>, para que los nuevos usuarios descarguen
            la app y queden vinculados a su invitación.
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="referral-invite-url">
          Enlace de la app para invitar (página de descarga)
        </Label>
        <Input
          id="referral-invite-url"
          value={form.inviteUrl}
          onChange={(event) =>
            setForm((current) => ({ ...current, inviteUrl: event.target.value }))
          }
          placeholder="https://tudominio.com/descargar"
          inputMode="url"
        />
        <p className="text-xs text-white/50">
          Si quieres que el código vaya en otra posición, usa el marcador {"{code}"} en el enlace.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="referral-download-url">Enlace de descarga del APK / tienda</Label>
        <Input
          id="referral-download-url"
          value={form.downloadUrl}
          onChange={(event) =>
            setForm((current) => ({ ...current, downloadUrl: event.target.value }))
          }
          placeholder="https://…/app-debug.apk"
          inputMode="url"
        />
        <p className="flex items-center gap-1.5 text-xs text-white/50">
          <Smartphone className="size-3.5" /> Es el archivo que se descarga al abrir la página de
          invitación.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="referral-message">Mensaje de invitación</Label>
        <Textarea
          id="referral-message"
          value={form.message}
          onChange={(event) => setForm((current) => ({ ...current, message: event.target.value }))}
          rows={3}
          placeholder="¡Únete a Cupido Leudy y gana 50 monedas al registrarte! Usa mi código {codigo}: {enlace}"
        />
        <p className="text-xs text-white/50">
          Usa {"{codigo}"} para el código del usuario y {"{enlace}"} para el enlace completo.
        </p>
      </div>

      <div className="rounded-xl border border-white/10 bg-black/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] uppercase tracking-[0.16em] text-white/50">
            Vista previa (código ABC123)
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void copyPreview()}
            className="gap-2"
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copied ? "Copiado" : "Copiar enlace"}
          </Button>
        </div>
        <p className="mt-2 break-all font-mono text-xs text-emerald-200/90">{previewLink}</p>
        <p className="mt-2 text-xs leading-relaxed text-white/70">{previewMessage}</p>
      </div>

      <div className="flex justify-end">
        <Button onClick={() => save.mutate(form)} disabled={save.isPending}>
          {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} Guardar enlaces
        </Button>
      </div>

      {settingsQuery.isError && (
        <p role="alert" className="text-sm text-rose-200">
          No se pudieron cargar los enlaces guardados. Vuelve a intentarlo.
        </p>
      )}
    </section>
  );
}
