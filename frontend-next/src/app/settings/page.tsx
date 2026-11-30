"use client";

export const dynamic = 'force-dynamic';

import { useState, useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  getTenantConfigAdmin,
  updateTenantConfigAdmin,
  uploadTenantLogo,
  uploadTenantSignature,
  deleteTenantLogo,
  deleteTenantSignature,
  getStoredSession,
  type TenantConfigResponse,
} from "@/lib/auth-api";
import Image from "next/image";
import { GenericEmailBlockedModal } from "@/components/generic-email-blocked-modal";
import { LoadingModal } from "@/components/loading-modal";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useTenantRegional } from "@/shared/regional/tenant-regional-provider";

const TIME_ZONE_FALLBACK_OPTIONS = [
  "Africa/Cairo",
  "Africa/Johannesburg",
  "America/Argentina/Buenos_Aires",
  "America/Bogota",
  "America/Caracas",
  "America/Chicago",
  "America/Costa_Rica",
  "America/Guatemala",
  "America/Lima",
  "America/Los_Angeles",
  "America/Mexico_City",
  "America/New_York",
  "America/Panama",
  "America/Santiago",
  "America/Sao_Paulo",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Europe/London",
  "Europe/Madrid",
  "Pacific/Auckland",
  "UTC",
] as const;

const TIME_ZONE_SPANISH_LABELS: Readonly<Record<string, string>> = {
  "America/Costa_Rica": "Costa Rica — America/Costa_Rica",
  "America/Lima": "Perú, Lima — America/Lima",
  "America/Argentina/Buenos_Aires": "Argentina, Buenos Aires — America/Argentina/Buenos_Aires",
};
const QUOTATION_DISCLAIMER_MAX_LENGTH = 2000;

function isSupportedTimeZone(value: string): boolean {
  const timeZone = value.trim();
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

function getTimeZoneOptions(): string[] {
  try {
    const supported = Intl.supportedValuesOf?.("timeZone");
    if (supported?.length) {
      return [...new Set([...TIME_ZONE_FALLBACK_OPTIONS, ...supported])].sort();
    }
  } catch {
    // The input remains editable when a browser does not expose this optional API.
  }
  return [...TIME_ZONE_FALLBACK_OPTIONS];
}

function timeZoneLabel(timeZone: string): string {
  return TIME_ZONE_SPANISH_LABELS[timeZone] ?? timeZone;
}

function searchText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function TenantTimeZoneField({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const timeZoneOptions = useMemo(() => getTimeZoneOptions(), []);
  const [timeZoneSearch, setTimeZoneSearch] = useState("");
  const currentTimeZone = value.trim();
  const valueIsValid = isSupportedTimeZone(currentTimeZone);
  const options = useMemo(
    () =>
      valueIsValid && currentTimeZone && !timeZoneOptions.includes(currentTimeZone)
        ? [currentTimeZone, ...timeZoneOptions]
        : timeZoneOptions,
    [currentTimeZone, timeZoneOptions, valueIsValid],
  );
  const matchingOptions = useMemo(() => {
    const query = searchText(timeZoneSearch.trim());
    if (!query) return options;
    return options.filter((timeZone) =>
      searchText(`${timeZoneLabel(timeZone)} ${timeZone}`).includes(query),
    );
  }, [options, timeZoneSearch]);

  return (
    <div className="max-w-xl">
      <label htmlFor="tenant-time-zone" className="block text-sm font-medium text-gray-700 mb-2">
        Zona horaria (IANA)
      </label>
      <Input
        id="tenant-time-zone"
        type="text"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        placeholder="America/Costa_Rica"
        autoComplete="off"
        aria-describedby="tenant-time-zone-help tenant-time-zone-status"
        aria-invalid={!valueIsValid}
      />
      <p id="tenant-time-zone-help" className="mt-2 text-xs text-gray-500">
        Controla cómo se muestran las horas y las reglas de días calendario del tenant. Puede escribir un identificador IANA directamente.
      </p>
      <div className="mt-3 grid gap-2">
        <label htmlFor="tenant-time-zone-search" className="text-sm font-medium text-gray-700">
          Buscar por país, ciudad o identificador IANA
        </label>
        <Input
          id="tenant-time-zone-search"
          type="search"
          value={timeZoneSearch}
          disabled={disabled}
          onChange={(event) => setTimeZoneSearch(event.target.value)}
          placeholder="Perú, Lima o America/Lima"
        />
        <Select
          aria-label="Resultados de zonas horarias"
          value=""
          disabled={disabled}
          onChange={(event) => {
            if (!event.target.value) return;
            onChange(event.target.value);
            setTimeZoneSearch("");
          }}
        >
          <option value="">Seleccione una zona horaria…</option>
          {matchingOptions.map((timeZone) => (
            <option key={timeZone} value={timeZone}>{timeZoneLabel(timeZone)}</option>
          ))}
        </Select>
        {matchingOptions.length === 0 && (
          <p className="text-xs text-amber-700">No se encontraron zonas horarias con esa búsqueda.</p>
        )}
      </div>
      {currentTimeZone && valueIsValid && (
        <p className="mt-2 text-xs text-gray-600">Seleccionada: {timeZoneLabel(currentTimeZone)}</p>
      )}
      {!valueIsValid && (
        <p id="tenant-time-zone-status" className="mt-2 text-sm text-amber-800" role="alert">
          La zona horaria guardada no es válida en este navegador. Corríjala explícitamente antes de cambiarla; no se seleccionará ni guardará un reemplazo automático.
        </p>
      )}
    </div>
  );
}

/**
 * 🏢 Configuración del Tenant
 * 
 * Permite a los ADMIN configurar:
 * - Logo de la empresa
 * - Firma del representante legal
 * - Colores de marca (primario y secundario)
 * - Datos legales del representante
 */
export default function SettingsPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingSignature, setUploadingSignature] = useState(false);
  const [config, setConfig] = useState<TenantConfigResponse | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  
  // Estado del modal de email genérico bloqueado
  const [showGenericEmailModal, setShowGenericEmailModal] = useState(false);
  const [blockedEmailDomain, setBlockedEmailDomain] = useState("");

  // Estados del modal de loading/success/error
  const [showLoadingModal, setShowLoadingModal] = useState(false);
  const [loadingModalState, setLoadingModalState] = useState<"loading" | "success" | "error">("loading");
  const [loadingModalMessage, setLoadingModalMessage] = useState("");

  // Refs para inputs de archivos
  const logoInputRef = useRef<HTMLInputElement>(null);
  const signatureInputRef = useRef<HTMLInputElement>(null);

  // Form state
  const [primaryColor, setPrimaryColor] = useState("#8B5CF6"); // Morado por defecto
  const [secondaryColor, setSecondaryColor] = useState("#10B981"); // Verde por defecto
  const [fromEmail, setFromEmail] = useState("");
  const [replyToEmail, setReplyToEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactWhatsApp, setContactWhatsApp] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [businessAddress, setBusinessAddress] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [legalName, setLegalName] = useState("");
  const [legalId, setLegalId] = useState("");
  const [representativeName, setRepresentativeName] = useState("");
  const [representativeId, setRepresentativeId] = useState("");
  const [representativeTitle, setRepresentativeTitle] = useState("");
  const [representativeMaritalStatus, setRepresentativeMaritalStatus] = useState("");
  const [representativeAddress, setRepresentativeAddress] = useState("");
  const [representativePowers, setRepresentativePowers] = useState("");
  const [quotationDisclaimer, setQuotationDisclaimer] = useState("");
  const [savedQuotationDisclaimer, setSavedQuotationDisclaimer] = useState("");
  const [accountingCurrencyCode, setAccountingCurrencyCode] = useState("");
  const [timeZone, setTimeZone] = useState("");
  const [savedTimeZone, setSavedTimeZone] = useState("");
  const { refreshRegionalConfiguration } = useTenantRegional();

  useEffect(() => {
    // Verificar autenticación y rol ADMIN
    const session = getStoredSession();
    if (!session || session.user.role !== "ADMIN") {
      router.push("/");
      return;
    }

    loadConfig();
  }, [router]);

  const loadConfig = async () => {
    try {
      setLoading(true);
      const data = await getTenantConfigAdmin();
      setConfig(data);

      // Cargar valores en el formulario
      setPrimaryColor(data.primaryColor || "#8B5CF6");
      setSecondaryColor(data.secondaryColor || "#10B981");
      setFromEmail(data.fromEmail || "");
      setReplyToEmail(data.replyToEmail || "");
      setContactPhone(data.contactPhone || "");
      setContactWhatsApp(data.contactWhatsApp || "");
      setContactEmail(data.contactEmail || "");
      setBusinessAddress(data.businessAddress || "");
      setWebsiteUrl(data.websiteUrl || "");
      setLegalName(data.legalName || "");
      setLegalId(data.legalId || "");
      setRepresentativeName(data.representativeName || "");
      setRepresentativeId(data.representativeId || "");
      setRepresentativeTitle(data.representativeTitle || "");
      setRepresentativeMaritalStatus(data.representativeMaritalStatus || "");
      setRepresentativeAddress(data.representativeAddress || "");
      setRepresentativePowers(data.representativePowers || "");
      setQuotationDisclaimer(data.quotationDisclaimer || "");
      setSavedQuotationDisclaimer(data.quotationDisclaimer || "");
      setAccountingCurrencyCode(data.accountingCurrencyCode || "");
      setTimeZone(data.timeZone || "");
      setSavedTimeZone(data.timeZone || "");
    } catch (err) {
      console.error("Error al cargar configuración:", err);
      setError(err instanceof Error ? err.message : "Error al cargar configuración");
    } finally {
      setLoading(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validaciones
    const validTypes = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
    if (!validTypes.includes(file.type)) {
      setError("Solo se aceptan imágenes JPEG, PNG o WebP");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError("El archivo es demasiado grande. Máximo 5 MB");
      return;
    }

    try {
      setUploadingLogo(true);
      setError("");
      setSuccess("");

      // Mostrar modal de loading
      setLoadingModalMessage("Subiendo logo...");
      setLoadingModalState("loading");
      setShowLoadingModal(true);

      const result = await uploadTenantLogo(file);
      
      // Mostrar success
      setLoadingModalMessage("Logo subido exitosamente");
      setLoadingModalState("success");
      setSuccess(`Logo subido exitosamente`);

      // Recargar configuración
      await loadConfig();
    } catch (err) {
      console.error("Error al subir logo:", err);
      const errorMsg = err instanceof Error ? err.message : "Error al subir logo";
      setError(errorMsg);
      
      // Mostrar error en modal
      setLoadingModalMessage(errorMsg);
      setLoadingModalState("error");
    } finally {
      setUploadingLogo(false);
      if (logoInputRef.current) {
        logoInputRef.current.value = "";
      }
    }
  };

  const handleSignatureUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validaciones
    const validTypes = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
    if (!validTypes.includes(file.type)) {
      setError("Solo se aceptan imágenes JPEG, PNG o WebP");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError("El archivo es demasiado grande. Máximo 5 MB");
      return;
    }

    try {
      setUploadingSignature(true);
      setError("");
      setSuccess("");

      // Mostrar modal de loading
      setLoadingModalMessage("Subiendo firma...");
      setLoadingModalState("loading");
      setShowLoadingModal(true);

      const result = await uploadTenantSignature(file);
      
      // Mostrar success
      setLoadingModalMessage("Firma subida exitosamente");
      setLoadingModalState("success");
      setSuccess(`Firma subida exitosamente`);

      // Recargar configuración
      await loadConfig();
    } catch (err) {
      console.error("Error al subir firma:", err);
      const errorMsg = err instanceof Error ? err.message : "Error al subir firma";
      setError(errorMsg);
      
      // Mostrar error en modal
      setLoadingModalMessage(errorMsg);
      setLoadingModalState("error");
    } finally {
      setUploadingSignature(false);
      if (signatureInputRef.current) {
        signatureInputRef.current.value = "";
      }
    }
  };

  const handleLogoDelete = async () => {
    if (!confirm("¿Estás seguro de eliminar el logo actual?")) {
      return;
    }

    try {
      setUploadingLogo(true);
      setError("");
      setSuccess("");

      // Mostrar modal de loading
      setLoadingModalMessage("Eliminando logo...");
      setLoadingModalState("loading");
      setShowLoadingModal(true);

      await deleteTenantLogo();
      
      // Mostrar success
      setLoadingModalMessage("Logo eliminado exitosamente");
      setLoadingModalState("success");
      setSuccess("Logo eliminado exitosamente");

      // Recargar configuración
      await loadConfig();
    } catch (err) {
      console.error("Error al eliminar logo:", err);
      const errorMsg = err instanceof Error ? err.message : "Error al eliminar logo";
      setError(errorMsg);
      
      // Mostrar error en modal
      setLoadingModalMessage(errorMsg);
      setLoadingModalState("error");
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSignatureDelete = async () => {
    if (!confirm("¿Estás seguro de eliminar la firma actual?")) {
      return;
    }

    try {
      setUploadingSignature(true);
      setError("");
      setSuccess("");

      // Mostrar modal de loading
      setLoadingModalMessage("Eliminando firma...");
      setLoadingModalState("loading");
      setShowLoadingModal(true);

      await deleteTenantSignature();
      
      // Mostrar success
      setLoadingModalMessage("Firma eliminada exitosamente");
      setLoadingModalState("success");
      setSuccess("Firma eliminada exitosamente");

      // Recargar configuración
      await loadConfig();
    } catch (err) {
      console.error("Error al eliminar firma:", err);
      const errorMsg = err instanceof Error ? err.message : "Error al eliminar firma";
      setError(errorMsg);
      
      // Mostrar error en modal
      setLoadingModalMessage(errorMsg);
      setLoadingModalState("error");
    } finally {
      setUploadingSignature(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    try {
      setError("");
      setSuccess("");

      const normalizedAccountingCurrencyCode = accountingCurrencyCode.trim().toUpperCase();
      if (normalizedAccountingCurrencyCode && !/^[A-Z]{3}$/.test(normalizedAccountingCurrencyCode)) {
        setError("La moneda contable debe tener exactamente 3 letras mayúsculas.");
        return;
      }

      const normalizedTimeZone = timeZone.trim();
      const timeZoneChanged = normalizedTimeZone !== savedTimeZone.trim();
      const quotationDisclaimerChanged = quotationDisclaimer !== savedQuotationDisclaimer;
      if (timeZoneChanged && !isSupportedTimeZone(normalizedTimeZone)) {
        setError("Seleccione una zona horaria IANA válida antes de guardar.");
        return;
      }

      setSaving(true);

      // Normalizar websiteUrl: agregar https:// si no tiene protocolo
      let normalizedWebsiteUrl = websiteUrl.trim();
      if (normalizedWebsiteUrl && !normalizedWebsiteUrl.match(/^https?:\/\//i)) {
        normalizedWebsiteUrl = `https://${normalizedWebsiteUrl}`;
      }

      // Detectar si se están cambiando los emails
      const emailsChanging =
        (fromEmail.trim() !== (config?.fromEmail || "")) ||
        (replyToEmail.trim() !== (config?.replyToEmail || ""));

      const updatedConfig = await updateTenantConfigAdmin({
        accountingCurrencyCode: normalizedAccountingCurrencyCode || null,
        ...(timeZoneChanged ? { timeZone: normalizedTimeZone } : {}),
        primaryColor,
        secondaryColor,
        fromEmail: fromEmail.trim() || undefined,
        replyToEmail: replyToEmail.trim() || undefined,
        contactPhone: contactPhone.trim() || undefined,
        contactWhatsApp: contactWhatsApp.trim() || undefined,
        contactEmail: contactEmail.trim() || undefined,
        businessAddress: businessAddress.trim() || undefined,
        websiteUrl: normalizedWebsiteUrl || undefined,
        legalName,
        legalId,
        representativeName,
        representativeId,
        representativeTitle,
        representativeMaritalStatus,
        representativeAddress,
        representativePowers,
        ...(quotationDisclaimerChanged ? { quotationDisclaimer } : {}),
      });

      if (timeZoneChanged) {
        setTimeZone(normalizedTimeZone);
        setSavedTimeZone(normalizedTimeZone);
        setConfig((current) => current ? { ...current, timeZone: normalizedTimeZone } : current);
      }

      if (quotationDisclaimerChanged) {
        const resolvedQuotationDisclaimer = updatedConfig.quotationDisclaimer;
        if (typeof resolvedQuotationDisclaimer === "string") {
          setQuotationDisclaimer(resolvedQuotationDisclaimer);
          setSavedQuotationDisclaimer(resolvedQuotationDisclaimer);
          setConfig((current) => current
            ? { ...current, quotationDisclaimer: resolvedQuotationDisclaimer, emailVerified: updatedConfig.emailVerified }
            : current);
        } else {
          await loadConfig();
        }
      } else {
        // Preserve the existing refresh for all other settings saves.
        await loadConfig();
      }

      let refreshError = "";
      if (timeZoneChanged) {
        try {
          await refreshRegionalConfiguration();
        } catch {
          refreshError = "La configuración se guardó, pero no se pudo actualizar la zona horaria activa. Intente recargar la configuración regional.";
        }
      }

      // Mensaje específico si se cambiaron emails
      if (emailsChanging && config?.emailVerified) {
        setSuccess(
          "⚠️ Configuración guardada. Los emails modificados requieren nueva verificación del super admin."
        );
      } else {
        setSuccess("✅ Configuración guardada exitosamente");
      }
      if (refreshError) setError(refreshError);
    } catch (err) {
      console.error("Error al guardar configuración:", err);
      
      // Verificar si es un error de email genérico bloqueado
      if (err && typeof err === 'object' && 'code' in err && err.code === 'GENERIC_EMAIL_BLOCKED') {
        const errorData = err as { domain?: string; message?: string };
        setBlockedEmailDomain(errorData.domain || 'genérico');
        setShowGenericEmailModal(true);
        return;
      }
      
      // Extraer mensaje de error
      let errorMessage = "Error al guardar configuración";
      if (err instanceof Error) {
        errorMessage = err.message;
      } else if (err && typeof err === 'object' && 'message' in err) {
        errorMessage = String(err.message);
      }
      
      setError(errorMessage);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <main className="app-shell">
        <div className="text-center">
          <div className="inline-block animate-spin rounded-full h-12 w-12 border-b-2 border-purple-600"></div>
          <p className="mt-4 text-gray-600">Cargando configuración...</p>
        </div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <button
            onClick={() => router.push("/admin/dashboard")}
            className="text-purple-600 hover:text-purple-800 mb-4 flex items-center gap-2"
          >
            ← Volver al Dashboard
          </button>
          <h1 className="text-3xl font-bold text-gray-900">⚙️ Configuración de {config?.name}</h1>
          <p className="text-gray-600 mt-2">Personaliza el logo, firma, colores y datos legales de tu empresa</p>
        </div>

        {/* Mensajes */}
        {error && (
          <div className="mb-6 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">
            {error}
          </div>
        )}
        {success && (
          <div className="mb-6 bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded">
            {success}
          </div>
        )}

        {/* Assets Section */}
        <div className="bg-white rounded-lg shadow-md p-6 mb-6">
          <h2 className="text-xl font-bold text-gray-900 mb-4">🖼️ Assets de Marca</h2>
          
          <div className="grid md:grid-cols-2 gap-6">
            {/* Logo */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Logo de la Empresa
              </label>
              <div className="border-2 border-dashed border-gray-300 rounded-lg p-4 text-center">
                {config?.logoUrl ? (
                  <div>
                    <div className="mb-4">
                      <Image
                        src={`${config.logoUrl}?t=${Date.now()}`}
                        alt="Logo"
                        width={200}
                        height={100}
                        className="mx-auto object-contain"
                        unoptimized
                      />
                    </div>
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={handleLogoDelete}
                        disabled={uploadingLogo}
                        className="px-4 py-2 border border-red-300 text-sm font-medium rounded-md text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        🗑️ Eliminar Logo
                      </button>
                    </div>
                    <p className="text-xs text-gray-500 mt-2">
                      Para cambiar el logo, primero elimínalo y luego sube uno nuevo.
                    </p>
                  </div>
                ) : (
                  <div>
                    <div className="mb-4 text-gray-400">
                      <svg className="mx-auto h-12 w-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                      <p className="mt-2">Sin logo</p>
                    </div>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleLogoUpload}
                      className="hidden"
                      id="logo-upload"
                    />
                    <div className="flex justify-center">
                      <label
                        htmlFor="logo-upload"
                        className={`cursor-pointer inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white ${
                          uploadingLogo
                            ? "bg-gray-400"
                            : "bg-purple-600 hover:bg-purple-700"
                        }`}
                      >
                        {uploadingLogo ? "Subiendo..." : "Subir Logo"}
                      </label>
                    </div>
                    <p className="text-xs text-gray-500 mt-2">JPEG, PNG o WebP. Máximo 5 MB</p>
                  </div>
                )}
              </div>
            </div>

            {/* Firma */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Firma del Representante Legal
              </label>
              <div className="border-2 border-dashed border-gray-300 rounded-lg p-4 text-center">
                {config?.signatureUrl ? (
                  <div>
                    <div className="mb-4">
                      <Image
                        src={`${config.signatureUrl}?t=${Date.now()}`}
                        alt="Firma"
                        width={200}
                        height={100}
                        className="mx-auto object-contain"
                        unoptimized
                      />
                    </div>
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={handleSignatureDelete}
                        disabled={uploadingSignature}
                        className="px-4 py-2 border border-red-300 text-sm font-medium rounded-md text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        🗑️ Eliminar Firma
                      </button>
                    </div>
                    <p className="text-xs text-gray-500 mt-2">
                      Para cambiar la firma, primero elimínala y luego sube una nueva.
                    </p>
                  </div>
                ) : (
                  <div>
                    <div className="mb-4 text-gray-400">
                      <svg className="mx-auto h-12 w-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                      </svg>
                      <p className="mt-2">Sin firma</p>
                    </div>
                    <input
                      ref={signatureInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleSignatureUpload}
                      className="hidden"
                      id="signature-upload"
                    />
                    <div className="flex justify-center">
                      <label
                        htmlFor="signature-upload"
                        className={`cursor-pointer inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white ${
                          uploadingSignature
                            ? "bg-gray-400"
                            : "bg-purple-600 hover:bg-purple-700"
                        }`}
                      >
                        {uploadingSignature ? "Subiendo..." : "Subir Firma"}
                      </label>
                    </div>
                    <p className="text-xs text-gray-500 mt-2">JPEG, PNG o WebP. Máximo 5 MB</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Formulario de Configuración */}
        <form onSubmit={handleSaveConfig} className="bg-white rounded-lg shadow-md p-6">
          <section className="mb-8 rounded-lg border border-gray-200 p-4">
            <h2 className="text-xl font-bold text-gray-900 mb-2">Configuración regional</h2>
            <TenantTimeZoneField
              value={timeZone}
              disabled={saving}
              onChange={setTimeZone}
            />
          </section>
          <section className="mb-8 rounded-lg border border-gray-200 p-4">
            <h2 className="text-xl font-bold text-gray-900 mb-2">Configuración financiera</h2>
            <div className="max-w-sm">
              <label htmlFor="accounting-currency-code" className="block text-sm font-medium text-gray-700 mb-2">
                Moneda contable / de reportes
              </label>
              <input
                id="accounting-currency-code"
                type="text"
                value={accountingCurrencyCode}
                onChange={(event) => setAccountingCurrencyCode(event.target.value.toUpperCase())}
                className="w-full px-3 py-2 border border-gray-300 rounded-md uppercase"
                placeholder="CRC"
                maxLength={3}
                pattern="[A-Z]{3}"
                aria-describedby="accounting-currency-help"
              />
              <p id="accounting-currency-help" className="mt-2 text-xs text-gray-500">Moneda utilizada para consolidar reportes financieros y contables. Es independiente de la moneda predeterminada para documentos nuevos.</p>
              {!accountingCurrencyCode.trim() ? <p className="mt-1 text-xs text-amber-700">Sin configurar. Algunos reportes contables pueden no tener una moneda de consolidación definida.</p> : null}
            </div>
          </section>
          <h2 className="text-xl font-bold text-gray-900 mb-4">🎨 Colores de Marca</h2>
          
          <div className="grid md:grid-cols-2 gap-6 mb-8">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Color Primario
              </label>
              <div className="flex items-center gap-4">
                <input
                  type="color"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  className="h-12 w-24 rounded cursor-pointer"
                />
                <input
                  type="text"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="#8B5CF6"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Color Secundario
              </label>
              <div className="flex items-center gap-4">
                <input
                  type="color"
                  value={secondaryColor}
                  onChange={(e) => setSecondaryColor(e.target.value)}
                  className="h-12 w-24 rounded cursor-pointer"
                />
                <input
                  type="text"
                  value={secondaryColor}
                  onChange={(e) => setSecondaryColor(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="#10B981"
                />
              </div>
            </div>
          </div>

          <h2 className="text-xl font-bold text-gray-900 mb-4 mt-8">📧 Configuración de Emails</h2>
          <p className="text-sm text-gray-600 mb-4">
            Configure los emails desde donde se enviarán las notificaciones del sistema.
            <strong className="text-amber-600"> Importante:</strong> Los dominios deben estar verificados en Resend.
          </p>
          
          {/* Banner de estado de verificación */}
          {(config?.fromEmail || config?.replyToEmail) && (
            <div className={`mb-6 p-4 rounded-lg border-2 ${
              config.emailVerified 
                ? 'bg-green-50 border-green-300' 
                : 'bg-yellow-50 border-yellow-300'
            }`}>
              <div className="flex items-start gap-3">
                <span className="text-2xl">{config.emailVerified ? '✅' : '⚠️'}</span>
                <div className="flex-1">
                  {config.emailVerified ? (
                    <>
                      <p className="text-sm font-semibold text-green-900 mb-1">
                        Email Verificado
                      </p>
                      <p className="text-xs text-green-800">
                        Los emails configurados han sido verificados por el administrador del sistema. 
                        Ya puedes enviar correos desde tu dominio personalizado.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold text-yellow-900 mb-1">
                        Verificación Pendiente
                      </p>
                      <p className="text-xs text-yellow-800">
                        Los emails configurados están pendientes de verificación por el administrador del sistema.
                        Mientras tanto, los emails se enviarán desde el dominio por defecto del sistema.
                      </p>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
          
          <div className="grid md:grid-cols-2 gap-6 mb-8">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Email de Envío (From)
              </label>
              <div className="flex gap-2">
                <input
                  type="email"
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="noreply@tudominio.com"
                />
                {fromEmail && (
                  <button
                    type="button"
                    onClick={() => setFromEmail("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar email"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Desde dónde se envían los emails de bienvenida, contratos, etc.
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Email de Respuesta (Reply-To)
              </label>
              <div className="flex gap-2">
                <input
                  type="email"
                  value={replyToEmail}
                  onChange={(e) => setReplyToEmail(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="info@tudominio.com"
                />
                {replyToEmail && (
                  <button
                    type="button"
                    onClick={() => setReplyToEmail("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar email"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                A dónde llegan las respuestas de los usuarios (opcional).
              </p>
            </div>
          </div>

          <h2 className="text-xl font-bold text-gray-900 mb-4 mt-8">� Información de Contacto</h2>
          <p className="text-sm text-gray-600 mb-4">
            Datos de contacto que aparecerán en los contratos y documentos de la empresa.
          </p>
          
          <div className="grid md:grid-cols-2 gap-6 mb-8">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Teléfono de Contacto
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: 6015-9906"
                />
                {contactPhone && (
                  <button
                    type="button"
                    onClick={() => setContactPhone("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar teléfono"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Se mostrará en contratos y comunicaciones oficiales.
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                WhatsApp de Contacto
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={contactWhatsApp}
                  onChange={(e) => setContactWhatsApp(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: 6015-9906"
                />
                {contactWhatsApp && (
                  <button
                    type="button"
                    onClick={() => setContactWhatsApp("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar WhatsApp"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Número de WhatsApp para soporte y comunicación con clientes.
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Email de Contacto (Contratos)
              </label>
              <div className="flex gap-2">
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: contratos@tuempresa.com"
                />
                {contactEmail && (
                  <button
                    type="button"
                    onClick={() => setContactEmail("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar email"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Email de contacto que aparecerá en los contratos.
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Dirección Física
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={businessAddress}
                  onChange={(e) => setBusinessAddress(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: San José, Costa Rica"
                />
                {businessAddress && (
                  <button
                    type="button"
                    onClick={() => setBusinessAddress("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar dirección"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Dirección de las oficinas de la empresa (opcional).
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Página Web
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: www.tuempresa.com o https://tuempresa.com"
                />
                {websiteUrl && (
                  <button
                    type="button"
                    onClick={() => setWebsiteUrl("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar página web"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Dirección de tu sitio web. Se agregará https:// automáticamente si no lo incluyes.
              </p>
            </div>          </div>

          <h2 className="text-xl font-bold text-gray-900 mb-4 mt-8">�📋 Datos Legales</h2>
          
          <div className="grid md:grid-cols-2 gap-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Razón Social
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: RAZON SOCIAL DE TU EMPRESA S.A."
                />
                {legalName && (
                  <button
                    type="button"
                    onClick={() => setLegalName("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar razón social"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                RFC / ID Legal
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={legalId}
                  onChange={(e) => setLegalId(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: VAN123456ABC"
                />
                {legalId && (
                  <button
                    type="button"
                    onClick={() => setLegalId("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar ID legal"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Nombre del Representante Legal
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={representativeName}
                  onChange={(e) => setRepresentativeName(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: Juan Pérez García"
                />
                {representativeName && (
                  <button
                    type="button"
                    onClick={() => setRepresentativeName("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar nombre"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                ID del Representante
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={representativeId}
                  onChange={(e) => setRepresentativeId(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: CURP o INE"
                />
                {representativeId && (
                  <button
                    type="button"
                    onClick={() => setRepresentativeId("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar ID"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Cargo del Representante
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={representativeTitle}
                  onChange={(e) => setRepresentativeTitle(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: Director General"
                />
                {representativeTitle && (
                  <button
                    type="button"
                    onClick={() => setRepresentativeTitle("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar cargo"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Estado Civil
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={representativeMaritalStatus}
                  onChange={(e) => setRepresentativeMaritalStatus(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  placeholder="Ej: Soltero(a) / Casado(a)"
                />
                {representativeMaritalStatus && (
                  <button
                    type="button"
                    onClick={() => setRepresentativeMaritalStatus("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar estado civil"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Dirección del Representante
              </label>
              <div className="flex gap-2">
                <textarea
                  value={representativeAddress}
                  onChange={(e) => setRepresentativeAddress(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  rows={2}
                  placeholder="Calle, número, colonia, ciudad, estado, CP"
                />
                {representativeAddress && (
                  <button
                    type="button"
                    onClick={() => setRepresentativeAddress("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar dirección"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Poderes del Representante
              </label>
              <div className="flex gap-2">
                <textarea
                  value={representativePowers}
                  onChange={(e) => setRepresentativePowers(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md"
                  rows={3}
                  placeholder="Descripción de las facultades legales del representante..."
                />
                {representativePowers && (
                  <button
                    type="button"
                    onClick={() => setRepresentativePowers("")}
                    className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Eliminar poderes"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          </div>

          <section className="mt-8">
            <h2 className="text-xl font-bold text-gray-900 mb-4">Propuestas comerciales</h2>
            <label htmlFor="quotation-disclaimer" className="block text-sm font-medium text-gray-700 mb-2">
              Leyenda de cotización
            </label>
            <textarea
              id="quotation-disclaimer"
              value={quotationDisclaimer}
              onChange={(event) => setQuotationDisclaimer(event.target.value)}
              className="w-full max-w-2xl px-3 py-2 border border-gray-300 rounded-md"
              rows={3}
              maxLength={QUOTATION_DISCLAIMER_MAX_LENGTH}
              disabled={saving}
              aria-describedby="quotation-disclaimer-help"
            />
            <p id="quotation-disclaimer-help" className="text-xs text-gray-500 mt-1">
              Se incluirá en las nuevas propuestas. Si lo dejás vacío, se usará «Todo sujeto a disponibilidad.».
            </p>
          </section>

          <div className="mt-8 flex justify-end gap-4">
            <button
              type="button"
              onClick={() => router.push("/admin/dashboard")}
              className="px-6 py-2 border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`px-6 py-2 text-white rounded-md ${
                saving
                  ? "bg-gray-400"
                  : "bg-purple-600 hover:bg-purple-700"
              }`}
            >
              {saving ? "Guardando..." : "Guardar Configuración"}
            </button>
          </div>
        </form>
      </div>
      
      {/* Modal de Email Genérico Bloqueado */}
      <GenericEmailBlockedModal
        isOpen={showGenericEmailModal}
        onClose={() => {
          setShowGenericEmailModal(false);
          setBlockedEmailDomain("");
        }}
        domain={blockedEmailDomain}
        tenantName={config?.name}
      />

      {/* Modal de Loading/Success/Error */}
      <LoadingModal
        isOpen={showLoadingModal}
        state={loadingModalState}
        loadingMessage={loadingModalMessage}
        successMessage={loadingModalMessage}
        errorMessage={loadingModalMessage}
        onClose={() => setShowLoadingModal(false)}
        autoCloseDelay={1500}
      />
    </main>
  );
}
