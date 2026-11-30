"use client";

import { ContractsForm } from "@/features/contracts-form/ContractsForm";
import AttachmentViewer from "@/components/attachment-viewer";
import { useCallback, useState, useRef, useMemo, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { contractsStepRegistry } from "@/features/contracts-form/wizard/registry";
import { 
  getFirstStep, 
  getNextStep, 
  getPreviousStep,
  canGoNext,
  canGoPrevious,
  getVisibleSteps
} from "@/features/contracts-form/wizard/navigation/navigation-helpers";
import { validateStep } from "@/features/contracts-form/wizard/validation/step-validation";
import { 
  createInitialFormState, 
  getTodayIsoLocal, 
  getDateRangeValidityMessage, 
  getItineraryValidityMessage,
  syncTourDates,
  applyMoneyDerivedValues
} from "@/features/contracts-form/utils";
import { toLocalDateIso } from "@/shared/regional";
import { resolveArchivePaymentTerms } from "@/features/contracts-form/commercial-terms";
import { resolveArchiveInitialPayment } from "@/features/contracts-form/initial-contract-payment";
import { getMinorDateOfBirthValidationError } from "@/features/contracts-form/minor-date-of-birth";
import type { ContractFormState, IdType } from "@/features/contracts-form/types";
import type { TravelPackage } from "@/lib/travel-packages-api";
import { getContractDraft, reserveNextContractNumber, saveContractDraft, archiveContract } from "@/lib/contracts-api";
import { getTravelPackageById } from "@/lib/travel-packages-api";
import { isClientIdentificationType } from '@/features/customers/client-identification';
import { getInternalTripById } from "@/lib/internal-trips-api";
import {
  validateCustomerIdentity,
  getCustomerProfile,
  getCustomerDocumentDownloadUrl,
  resolveMinorCustomer,
} from "@/lib/customers-api";
import { getTenantLegalConfig, getTenantConfig, type TenantLegalConfig } from "@/lib/auth-api";
import { getAllBankAccounts } from "@/lib/bank-accounts-api";
import { type TenantLegalInfo, type BankAccountForContract } from "@/features/contracts-form/pdf-template";
import { buildDocumentPackage } from "@/features/documents/builder/document-builder";
import { calculateParticipants } from "@/features/contracts-form/capacity-validation";
import {
  archivePayloadForCommercialAuthority,
  calculateContractDisplayPassengerQuantity,
  calculatePublishedPricingDisplayTotal,
  isPricingPublished,
} from "@/features/contracts-form/published-pricing-display";
import { ConfirmModal } from "@/components/confirm-modal";
import { useTenantRegional } from "@/shared/regional/tenant-regional-provider";
import { ContractAirfareFreshnessGate, type ContractAirfareRecoveryRef } from "@/features/contracts-form/contract-airfare-freshness-gate";
import { isContractAirfareFreshnessRequired } from "@/features/contracts-form/contract-airfare-freshness";
import type { AirfareTravelSource } from "@/lib/cost-engine-api";

/**
 * Contracts Wizard Props
 * 
 * Same interface as ContractsForm to ensure backward compatibility.
 */
export type ContractsWizardProps = {
  agent?: {
    id: string;
    email: string;
    fullName: string;
    role?: string;
  } | null;
  initialDraftId?: string | null;
  initialTravelPackageId?: string | null;
  initialInternalTripId?: string | null;
  mode?: string;
};

function hasOnlyCanonicalClientIdentityTypes(state: ContractFormState): boolean {
  return (
    isClientIdentificationType(state.clientIdType) &&
    state.companions.every((companion) =>
      isClientIdentificationType(companion.idType),
    ) &&
    state.minors.every(
      (minor) =>
        isClientIdentificationType(minor.minorIdType) &&
        isClientIdentificationType(minor.tutorIdType),
    )
  );
}

/**
 * Contracts Wizard - Orchestration Layer
 * 
 * Owns all state, refs, and computed values.
 * Passes everything to ContractsForm as props.
 */
export function ContractsWizard(props: ContractsWizardProps) {
  const { timeZone, isConfigured } = useTenantRegional();

  if (!isConfigured) {
    return (
      <main className="app-shell">
        <p className="text-sm text-muted-foreground">Cargando configuración regional…</p>
      </main>
    );
  }

  return <ContractsWizardContent {...props} timeZone={timeZone} />;
}

function ContractsWizardContent({
  agent = null, 
  initialDraftId = null, 
  initialTravelPackageId = null, 
  initialInternalTripId = null, 
  mode,
  timeZone,
}: ContractsWizardProps & { timeZone: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  
  // ==================== STATE ====================
  const [state, setState] = useState(() => createInitialFormState(agent || undefined, timeZone));
  const [status, setStatus] = useState("Listo para iniciar migracion del formulario.");
  
  // ==================== NAVIGATION STATE ====================
  // Initialize from URL or fallback to first step
  const [currentStepId, setCurrentStepId] = useState(() => {
    const urlStep = searchParams.get('step');
    if (urlStep) {
      const stepExists = contractsStepRegistry.find(s => s.id === urlStep);
      if (stepExists) return urlStep;
    }
    return getFirstStep(contractsStepRegistry).id;
  });
  const [internalTripMeta, setInternalTripMeta] = useState<{ tripCode: string; name: string } | null>(null);
  const [loadedTravelPackage, setLoadedTravelPackage] = useState<TravelPackage | null>(null);
  const [busyNumber, setBusyNumber] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewHtml, setPreviewHtml] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [completion, setCompletion] = useState<{
    contractNumber: string;
    customerId: string;
  } | null>(null);
  const [copiedSignerKey, setCopiedSignerKey] = useState("");
  const [latestSigningLinks, setLatestSigningLinks] = useState<
    Array<{ signerKey: string; signerName: string; signerEmail: string | null; signingUrl: string }>
  >([]);
  const [holderDocs, setHolderDocs] = useState<{ idFront: File | null; idBack: File | null; passport: File | null }>({
    idFront: null,
    idBack: null,
    passport: null,
  });
  const [supportDocs, setSupportDocs] = useState<File[]>([]);
  const [reservationProof, setReservationProof] = useState<File | null>(null);
  const [companionDocs, setCompanionDocs] = useState<Record<string, { idFront: File | null; idBack: File | null; passport: File | null }>>({});
  const [minorDocs, setMinorDocs] = useState<
    Record<string, {
      minorPassport: File | null;
      tutorIdFront: File | null;
      tutorIdBack: File | null;
    }>
  >({});
  const [showCapacityModal, setShowCapacityModal] = useState(false);
  const [showValidationErrorModal, setShowValidationErrorModal] = useState(false);
  const [validationErrorMessage, setValidationErrorMessage] = useState("");
  const [showIdentityConflictModal, setShowIdentityConflictModal] = useState(false);
  const [identityConflictMessage, setIdentityConflictMessage] = useState("");
  const [capacityError, setCapacityError] = useState<{
    participantCount: number;
    availableSlots: number;
    packageName: string;
    occupiedSlots: number;
    capacity: number;
  } | null>(null);

  // ==================== REFS ====================
  const autoReservationStarted = useRef(false);
  const loadedDraftIdRef = useRef("");
  const loadedTravelPackageIdRef = useRef("");
  const loadedInternalTripIdRef = useRef("");
  const airfareRecoveryRef = useRef<(() => void) | null>(null) as ContractAirfareRecoveryRef;

  // ==================== URL SYNCHRONIZATION ====================
  // Sync currentStepId to URL query parameter
  useEffect(() => {
    const currentParams = new URLSearchParams(searchParams.toString());
    const urlStep = currentParams.get('step');
    
    // Only update URL if step actually changed
    if (urlStep !== currentStepId) {
      currentParams.set('step', currentStepId);
      router.replace(`?${currentParams.toString()}`, { scroll: false });
    }
  }, [currentStepId, router, searchParams]);

  // Restore step from URL on browser navigation (back/forward)
  useEffect(() => {
    const urlStep = searchParams.get('step');
    if (urlStep && urlStep !== currentStepId) {
      // Validate step exists in registry
      const stepExists = contractsStepRegistry.find(s => s.id === urlStep);
      if (stepExists) {
        setCurrentStepId(urlStep);
      } else {
        // Invalid step in URL - fallback to first visible step
        const firstStep = getFirstStep(contractsStepRegistry);
        setCurrentStepId(firstStep.id);
      }
    }
  }, [searchParams]);

  // ==================== CUSTOMER PREFILL & DOCUMENTS ====================
  // Prefill holder fields and load documents when a customer is selected in Customer Lookup
  const [existingCustomerDocuments, setExistingCustomerDocuments] = useState<{
    idFront: { id: string; fileName: string; mimeType: string } | null;
    idBack: { id: string; fileName: string; mimeType: string } | null;
    passport: { id: string; fileName: string; mimeType: string } | null;
  }>({ idFront: null, idBack: null, passport: null });
  const [companionCustomerDocuments, setCompanionCustomerDocuments] = useState<Record<string, {
    customerId: string;
    idFront: { id: string; fileName: string; mimeType: string } | null;
    idBack: { id: string; fileName: string; mimeType: string } | null;
    passport: { id: string; fileName: string; mimeType: string } | null;
  }>>({});
  const [attachmentViewerData, setAttachmentViewerData] = useState<{
    attachments: Array<{ id: string; originalFileName: string; url: string; mimeType: string }>;
    initialIndex: number;
  } | null>(null);

  useEffect(() => {
    if (!state.selectedCustomerId) {
      setExistingCustomerDocuments({ idFront: null, idBack: null, passport: null });
      return;
    }

    let isCancelled = false;

    async function prefillCustomerData() {
      try {
        const profile = await getCustomerProfile(state.selectedCustomerId!);
        const customer = profile.customer;
        const documents = profile.documents || [];

        if (isCancelled) return;

        if (!isClientIdentificationType(customer.idType)) {
          setState((prev) => ({ ...prev, selectedCustomerId: null }));
          setIdentityConflictMessage(
            'El cliente usa un tipo de identificación heredado. Edítelo y seleccione el tipo canónico antes de continuar.',
          );
          setShowIdentityConflictModal(true);
          return;
        }
        const canonicalCustomerIdType = customer.idType;

        // Replace holder fields with selected customer data
        setState((prev) => ({
          ...prev,
          clientFullName: customer.fullName,
          clientIdType: canonicalCustomerIdType,
          clientIdNumber: customer.idNumber,
          clientEmail: customer.email || '',
          clientPhone: customer.phone || '',
          clientAddress: customer.address || '',
          emergencyContactName: customer.emergencyContactName || '',
          emergencyContactPhone: customer.emergencyContactPhone || '',
          civilStatus: (customer.maritalStatus || 'Soltero') as 'Soltero' | 'Casado' | 'Divorciado' | 'Viudo',
          profession: customer.occupation || '',
          clientNationality: customer.nationality || 'Costa Rica',
        }));

        // Map customer documents to holder documents
        const idFront = documents.find(d => d.category === 'ID_FRONT');
        const idBack = documents.find(d => d.category === 'ID_BACK');
        const passport = documents.find(d => d.category === 'PASSPORT');

        setExistingCustomerDocuments({
          idFront: idFront ? { id: idFront.id, fileName: idFront.originalFileName, mimeType: idFront.mimeType } : null,
          idBack: idBack ? { id: idBack.id, fileName: idBack.originalFileName, mimeType: idBack.mimeType } : null,
          passport: passport ? { id: passport.id, fileName: passport.originalFileName, mimeType: passport.mimeType } : null,
        });
      } catch (err) {
        console.error('Error fetching customer for prefill:', err);
        // Silent fail - user can still manually enter data
      }
    }

    prefillCustomerData();

    return () => {
      isCancelled = true;
    };
  }, [state.selectedCustomerId]);

  // ==================== DOCUMENT VIEWER ====================
  const handleViewDocument = async (customerId: string, documentId: string) => {
    try {
      // Fetch all documents for this customer
      const profile = await getCustomerProfile(customerId);
      const documents = profile.documents || [];

      // Get download URLs for all documents
      const attachments = await Promise.all(
        documents.map(async (doc) => {
          const result = await getCustomerDocumentDownloadUrl(customerId, doc.id);
          return {
            id: doc.id,
            originalFileName: doc.originalFileName || 'documento.pdf',
            url: result.url,
            mimeType: doc.mimeType || 'application/pdf',
          };
        })
      );

      // Find the index of the clicked document
      const initialIndex = documents.findIndex((doc) => doc.id === documentId);

      // Set viewer data to open the viewer
      setAttachmentViewerData({
        attachments,
        initialIndex: initialIndex >= 0 ? initialIndex : 0,
      });
    } catch (error) {
      console.error('Error viewing document:', error);
      alert('Error al abrir el documento');
    }
  };

  // ==================== COMPANION CUSTOMER LOOKUP ====================
  const handleValidateCompanionIdentity = async (companionId: string, idNumber: string, fullName: string, idType: IdType) => {
    // Skip validation if either field is empty
    if (!idNumber.trim() || !fullName.trim()) {
      return;
    }

    const submittedIdNumber = idNumber.trim();

    try {
      const result = await validateCustomerIdentity({
        idNumber: submittedIdNumber,
        idType,
        fullName: fullName.trim(),
      });

      if (result.valid && result.existingCustomer) {
        // Customer exists - load their profile and documents
        const profile = await getCustomerProfile(result.existingCustomer.id);
        const customer = profile.customer;
        const documents = profile.documents || [];
        if (!isClientIdentificationType(customer.idType)) {
          setIdentityConflictMessage(
            'El cliente usa un tipo de identificación heredado. Edítelo y seleccione el tipo canónico antes de continuar.',
          );
          setShowIdentityConflictModal(true);
          return;
        }
        const canonicalCustomerIdType = customer.idType;

        // Update companion fields with customer data
        setState((prev) => ({
          ...prev,
          companions: prev.companions.map(c => 
            c.id === companionId
              ? {
                  ...c,
                  fullName: customer.fullName,
                  idType: canonicalCustomerIdType,
                  idNumber: customer.idNumber,
                  email: customer.email || '',
                  phone: customer.phone || '',
                  emergencyContactName: customer.emergencyContactName || '',
                  emergencyContactPhone: customer.emergencyContactPhone || '',
                  address: customer.address || '',
                  civilStatus: (customer.maritalStatus || 'Soltero') as 'Soltero' | 'Casado' | 'Divorciado' | 'Viudo',
                  profession: customer.occupation || '',
                  nationality: customer.nationality || 'Costa Rica',
                }
              : c
          ),
        }));

        // Map customer documents to companion documents
        const idFront = documents.find(d => d.category === 'ID_FRONT' && (d as any).isCurrent !== false);
        const idBack = documents.find(d => d.category === 'ID_BACK' && (d as any).isCurrent !== false);
        const passport = documents.find(d => d.category === 'PASSPORT' && (d as any).isCurrent !== false);

        setCompanionCustomerDocuments(prev => ({
          ...prev,
          [companionId]: {
            customerId: result.existingCustomer!.id,
            idFront: idFront ? { id: idFront.id, fileName: idFront.originalFileName, mimeType: idFront.mimeType } : null,
            idBack: idBack ? { id: idBack.id, fileName: idBack.originalFileName, mimeType: idBack.mimeType } : null,
            passport: passport ? { id: passport.id, fileName: passport.originalFileName, mimeType: passport.mimeType } : null,
          },
        }));
      }
    } catch (error) {
      setIdentityConflictMessage(
        error instanceof Error ? error.message : 'No se pudo validar la identidad del acompañante.',
      );
      setShowIdentityConflictModal(true);
    }
  };

  // ==================== COMPUTED VALUES ====================
  const todayIso = useMemo(() => getTodayIsoLocal(timeZone), [timeZone]);
  const isMigrationMode = mode === "migration" || loadedTravelPackage?.travelType === "MIGRATION";
  const hasSelectedPackage = Boolean(initialTravelPackageId);
  const isInternalTrip = Boolean(initialInternalTripId);
  const airfareSource = useMemo<AirfareTravelSource | null>(() => {
    const internalTripId = String(initialInternalTripId || "").trim();
    if (internalTripId) return { sourceTravelType: "INTERNAL_TRIP", sourceTravelId: internalTripId };
    const travelPackageId = String(initialTravelPackageId || state.travelPackageId || "").trim();
    return travelPackageId ? { sourceTravelType: "TRAVEL_PACKAGE", sourceTravelId: travelPackageId } : null;
  }, [initialInternalTripId, initialTravelPackageId, state.travelPackageId]);
  const airfareFreshnessEnabled = String(agent?.role || "").toUpperCase() === "AGENT";
  const packageFieldsLocked = hasSelectedPackage || isInternalTrip;
  const rangeMessage = useMemo(() => getDateRangeValidityMessage(state, todayIso), [state, todayIso]);
  const itineraryMessage = useMemo(() => getItineraryValidityMessage(state), [state]);
  const currentRegionalCalendarRef = useRef({ timeZone, todayIso });

  useEffect(() => {
    currentRegionalCalendarRef.current = { timeZone, todayIso };
  }, [timeZone, todayIso]);

  const responsibleAdults = useMemo(() => {
    const base = state.clientFullName.trim();
    const names = [base, ...state.companions.map((item) => item.fullName.trim())].filter(Boolean);
    return Array.from(new Set(names));
  }, [state.clientFullName, state.companions]);

  const clientSigningLinks = useMemo(
    () => latestSigningLinks.filter((item) => String(item.signerKey || "").toLowerCase() === "client"),
    [latestSigningLinks],
  );

  const companionSigningLinks = useMemo(
    () => latestSigningLinks.filter((item) => String(item.signerKey || "").toLowerCase() !== "client"),
    [latestSigningLinks],
  );

  // ==================== NAVIGATION COMPUTED VALUES ====================
  // Create step context for visibility evaluation
  const stepContext = useMemo(() => ({
    state,
    setState,
    isInternalTrip,
    // Add other props as needed for step visibility
  }), [state, isInternalTrip]);

  const navigationEnabled = useMemo(
    () => canGoNext(contractsStepRegistry, currentStepId, stepContext as any),
    [currentStepId, stepContext]
  );
  const canNavigatePrevious = useMemo(
    () => canGoPrevious(contractsStepRegistry, currentStepId, stepContext as any),
    [currentStepId, stepContext]
  );
  
  // ==================== PROGRESS COMPUTED VALUES ====================
  const visibleSteps = useMemo(
    () => getVisibleSteps(contractsStepRegistry, stepContext as any),
    [stepContext]
  );
  const currentStep = useMemo(
    () => visibleSteps.find(s => s.id === currentStepId),
    [visibleSteps, currentStepId]
  );
  
  // Calculate progress based on visible steps only
  const currentStepIndex = visibleSteps.findIndex(s => s.id === currentStepId);
  const currentStepNumber = currentStepIndex >= 0 ? currentStepIndex + 1 : 1;
  const totalSteps = visibleSteps.length;
  const completedSteps = Math.max(0, currentStepIndex);

  // ==================== NAVIGATION HANDLERS ====================
  const validateCurrentStep = (): boolean => {
    // Execute step validation through the validation engine
    const result = validateStep(currentStepId, {
      state,
      rangeMessage,
      itineraryMessage,
      isInternalTrip,
      todayIso,
    });

    if (!result.valid && result.errorMessage) {
      setStatus(result.errorMessage);
    }

    return result.valid;
  };

  const handleNext = () => {
    if (!validateCurrentStep()) {
      return;
    }
    
    const nextStep = getNextStep(contractsStepRegistry, currentStepId, stepContext as any);
    if (nextStep) {
      setCurrentStepId(nextStep.id);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handlePrevious = () => {
    const previousStep = getPreviousStep(contractsStepRegistry, currentStepId, stepContext as any);
    if (previousStep) {
      setCurrentStepId(previousStep.id);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // ==================== HANDLERS ====================
  const reserveNumber = async ({ silent = false }: { silent?: boolean } = {}) => {
    if (busyNumber) {
      console.log("⚠️ Ya se está reservando un número, saltando...");
      return;
    }

    console.log("🔵 [reserveNumber] Iniciando reserva...");
    setBusyNumber(true);
    if (!silent) {
      setStatus("Reservando numero...");
    }
    try {
      const contractNumber = await reserveNextContractNumber();
      console.log(`✅ [reserveNumber] Número reservado: ${contractNumber}`);
      setState((prev) => ({ ...prev, contractNumber }));
      if (!silent) {
        setStatus(`Numero asignado: ${contractNumber}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo reservar numero.";
      console.error("❌ [reserveNumber] Error:", message);
      setStatus(message);
    } finally {
      setBusyNumber(false);
    }
  };

  // ==================== EFFECTS ====================
  // Load draft if initialDraftId is provided
  useEffect(() => {
    const draftId = String(initialDraftId || "").trim();
    if (!draftId) {
      loadedDraftIdRef.current = "";
      return;
    }
    if (loadedDraftIdRef.current === draftId) {
      return;
    }

    loadedDraftIdRef.current = draftId;
    setStatus("Cargando borrador...");

    void getContractDraft(draftId)
      .then((draft) => {
        if (loadedDraftIdRef.current !== draftId) return;

        const payload = draft.payload;
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw new Error("El borrador no contiene informacion valida del formulario.");
        }

        const { timeZone: currentTimeZone, todayIso: currentTodayIso } = currentRegionalCalendarRef.current;
        const base = createInitialFormState(agent || undefined, currentTimeZone);
        const payloadState = payload as Partial<ContractFormState>;
        
        // Restaurar el estado del borrador
        const restoredState = {
          ...base,
          ...payloadState,
          companions: Array.isArray(payloadState.companions) ? payloadState.companions : base.companions,
          minors: Array.isArray(payloadState.minors) ? payloadState.minors : base.minors,
          itinerary: Array.isArray(payloadState.itinerary) ? payloadState.itinerary : base.itinerary,
          contractDocumentsNames: Array.isArray(payloadState.contractDocumentsNames)
            ? payloadState.contractDocumentsNames
            : base.contractDocumentsNames,
          generatedByAgentName: base.generatedByAgentName,
          generatedByAgentEmail: base.generatedByAgentEmail,
        };

        // Recalcular paymentDueDate y valores monetarios derivados para asegurar consistencia
        const withUpdatedDates = syncTourDates(restoredState, "start", restoredState.startDate, currentTodayIso);
        const withCalculations = applyMoneyDerivedValues(withUpdatedDates);
        
        setState(withCalculations);
        setActiveDraftId(draft.id);
        setPreviewHtml("");
        setLatestSigningLinks([]);
        setCopiedSignerKey("");
        setHolderDocs({ idFront: null, idBack: null, passport: null });
        setSupportDocs([]);
        setCompanionDocs({});
        setMinorDocs({});
        setStatus(
          hasOnlyCanonicalClientIdentityTypes(withCalculations)
            ? `Borrador ${draft.contractNumber} cargado. Continua completando la informacion.`
            : 'El borrador contiene tipos de identificación heredados. Seleccione tipos canónicos antes de volver a guardarlo.',
        );
      })
      .catch((error) => {
        if (loadedDraftIdRef.current !== draftId) return;
        setActiveDraftId(null);
        setStatus(error instanceof Error ? error.message : "No se pudo cargar el borrador.");
      });
  }, [agent, initialDraftId]);

  // Load travel package if initialTravelPackageId is provided
  useEffect(() => {
    const packageId = String(initialTravelPackageId || "").trim();
    if (!packageId) {
      loadedTravelPackageIdRef.current = "";
      return;
    }
    // A draft is authoritative over package defaults; invalidate any pending package load.
    if (String(initialDraftId || "").trim()) {
      loadedTravelPackageIdRef.current = "";
      return;
    }
    // No cargar si ya se cargó este paquete
    if (loadedTravelPackageIdRef.current === packageId) {
      return;
    }

    loadedTravelPackageIdRef.current = packageId;
    setStatus("Cargando información del viaje...");

    void getTravelPackageById(packageId)
      .then((travelPackage) => {
        if (loadedTravelPackageIdRef.current !== packageId) return;

        // Almacenar el paquete cargado para detectar el tipo
        setLoadedTravelPackage(travelPackage);
        if (travelPackage.commercialPriceStatus === "PENDING" || travelPackage.packagePrice === null) {
          setStatus("Este viaje aún no tiene un precio comercial publicado.");
          return;
        }
        
        // Pre-llenar el formulario con los datos del paquete
        setState((prev) => {
          const { todayIso: currentTodayIso } = currentRegionalCalendarRef.current;
          const pricingPublished = isPricingPublished(travelPackage.commercialPriceStatus);
          const sourcePrice = String(travelPackage.packagePrice || "").trim();
          const price = pricingPublished
            ? sourcePrice
            : sourcePrice
              ? Number.parseFloat(sourcePrice).toFixed(2)
              : "";
          const totalPeople = calculateContractDisplayPassengerQuantity({
            companions: prev.companions,
            minors: prev.minors,
          });
          const totalAmount = pricingPublished
            ? calculatePublishedPricingDisplayTotal(price, totalPeople) ?? ""
            : price
              ? (Number.parseFloat(price) * totalPeople).toFixed(2)
              : "";

          // Reservation is also per person, multiply by total people
          const reservationPerPerson = travelPackage.minReservation !== null && travelPackage.minReservation !== undefined
            ? (typeof travelPackage.minReservation === "string"
                  ? parseFloat(travelPackage.minReservation)
                  : travelPackage.minReservation)
            : 0;
          const reservationPrice = reservationPerPerson > 0 ? (reservationPerPerson * totalPeople).toFixed(2) : "";

          // Primero sincronizar las fechas del tour para actualizar paymentDueDate
          const withDates = syncTourDates({
            ...prev,
            travelPackageId: packageId,
            travelPackageCommercialPriceStatus: travelPackage.commercialPriceStatus,
            pricePerPerson: price,
            reservationPerPerson: reservationPerPerson > 0 ? reservationPerPerson.toFixed(2) : "", // Store base reservation per person
            destination: travelPackage.destination,
            startDate: toLocalDateIso(travelPackage.departureDate),
            endDate: toLocalDateIso(travelPackage.returnDate),
            totalAmount: totalAmount,
            reservationAmount: reservationPrice,
          }, "start", toLocalDateIso(travelPackage.departureDate), currentTodayIso);

          // Luego aplicar los cálculos monetarios derivados
          return applyMoneyDerivedValues(withDates);
        });
        setStatus(`Viaje "${travelPackage.name}" cargado. Completa la información del cliente.`);
      })
      .catch((error) => {
        if (loadedTravelPackageIdRef.current !== packageId) return;
        setStatus(error instanceof Error ? error.message : "No se pudo cargar el viaje.");
      });
  }, [initialTravelPackageId, initialDraftId]);

  useEffect(() => {
    const packageId = String(state.travelPackageId || "").trim();
    if (!packageId || loadedTravelPackage?.id === packageId) return;

    let cancelled = false;
    void getTravelPackageById(packageId)
      .then((travelPackage) => {
        if (cancelled) return;
        setLoadedTravelPackage(travelPackage);
        setState((previous) => {
          if (previous.travelPackageId !== packageId) return previous;
          if (!isPricingPublished(travelPackage.commercialPriceStatus) || travelPackage.packagePrice === null) {
            return {
              ...previous,
              travelPackageCommercialPriceStatus: travelPackage.commercialPriceStatus,
            };
          }
          const pricePerPerson = String(travelPackage.packagePrice).trim();
          const totalAmount = calculatePublishedPricingDisplayTotal(
            pricePerPerson,
            calculateContractDisplayPassengerQuantity({
              companions: previous.companions,
              minors: previous.minors,
            }),
          );
          return applyMoneyDerivedValues({
            ...previous,
            travelPackageCommercialPriceStatus: travelPackage.commercialPriceStatus,
            pricePerPerson,
            totalAmount: totalAmount ?? previous.totalAmount,
          });
        });
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [loadedTravelPackage?.id, state.travelPackageId]);

  // Load internal trip if initialInternalTripId is provided
  useEffect(() => {
    const tripId = String(initialInternalTripId || "").trim();
    if (!tripId) {
      loadedInternalTripIdRef.current = "";
      setInternalTripMeta(null);
      return;
    }
    // A draft is authoritative over trip defaults; invalidate any pending trip load.
    if (String(initialDraftId || "").trim()) {
      loadedInternalTripIdRef.current = "";
      return;
    }
    // No cargar si ya se cargó este viaje interno
    if (loadedInternalTripIdRef.current === tripId) {
      return;
    }

    loadedInternalTripIdRef.current = tripId;
    setStatus("Cargando información del viaje interno...");

    void getInternalTripById(tripId)
      .then((trip) => {
        if (loadedInternalTripIdRef.current !== tripId) return;

        setInternalTripMeta({
          tripCode: String(trip.tripCode || "").trim(),
          name: String(trip.name || "").trim(),
        });

        setState((prev) => {
          const { todayIso: currentTodayIso } = currentRegionalCalendarRef.current;
          const totalPrice = trip.price
            ? String(typeof trip.price === "string" ? Number.parseFloat(trip.price).toFixed(2) : trip.price.toFixed(2))
            : "";

          const reservationPrice = trip.minReservation !== null && trip.minReservation !== undefined
            ? String(
                typeof trip.minReservation === "string"
                  ? Number.parseFloat(trip.minReservation).toFixed(2)
                  : trip.minReservation.toFixed(2),
              )
            : "";

          const departure = toLocalDateIso(trip.departureDate || "") || prev.startDate;
          const ret = toLocalDateIso(trip.returnDate || "") || prev.endDate;

          const withDates = syncTourDates(
            {
              ...prev,
              destination: trip.destination,
              lodgingType: "N/A",
              accommodationType: "N/A",
              startDate: departure,
              endDate: ret,
              totalAmount: totalPrice,
              reservationAmount: reservationPrice,
            },
            "start",
            departure,
            currentTodayIso,
          );

          return applyMoneyDerivedValues(withDates);
        });

        setStatus(
          `Viaje interno "${trip.name}" (${trip.tripCode}) cargado. Completa la información del cliente.`,
        );
      })
      .catch((error) => {
        if (loadedInternalTripIdRef.current !== tripId) return;
        setInternalTripMeta(null);
        setStatus(error instanceof Error ? error.message : "No se pudo cargar el viaje interno.");
      });
  }, [initialInternalTripId, initialDraftId]);

  const refreshAuthoritativeTravelPrice = useCallback(async () => {
    if (airfareSource?.sourceTravelType === "TRAVEL_PACKAGE") {
      const travelPackage = await getTravelPackageById(airfareSource.sourceTravelId);
      setLoadedTravelPackage(travelPackage);
      setState((previous) => {
        if (previous.travelPackageId !== airfareSource.sourceTravelId) return previous;
        if (!isPricingPublished(travelPackage.commercialPriceStatus) || travelPackage.packagePrice === null) {
          return { ...previous, travelPackageCommercialPriceStatus: travelPackage.commercialPriceStatus };
        }
        const pricePerPerson = String(travelPackage.packagePrice).trim();
        const totalAmount = calculatePublishedPricingDisplayTotal(
          pricePerPerson,
          calculateContractDisplayPassengerQuantity({ companions: previous.companions, minors: previous.minors }),
        );
        return applyMoneyDerivedValues({
          ...previous,
          travelPackageCommercialPriceStatus: travelPackage.commercialPriceStatus,
          pricePerPerson,
          totalAmount: totalAmount ?? previous.totalAmount,
        });
      });
      return;
    }
    if (airfareSource?.sourceTravelType === "INTERNAL_TRIP") {
      const trip = await getInternalTripById(airfareSource.sourceTravelId);
      setState((previous) => applyMoneyDerivedValues({
        ...previous,
        totalAmount: trip.price
          ? String(typeof trip.price === "string" ? Number.parseFloat(trip.price).toFixed(2) : trip.price.toFixed(2))
          : previous.totalAmount,
        reservationAmount: trip.minReservation !== null && trip.minReservation !== undefined
          ? String(typeof trip.minReservation === "string" ? Number.parseFloat(trip.minReservation).toFixed(2) : trip.minReservation.toFixed(2))
          : previous.reservationAmount,
      }));
    }
  }, [airfareSource]);

  // Auto-reserve contract number on mount
  useEffect(() => {
    if (autoReservationStarted.current) {
      return;
    }
    autoReservationStarted.current = true;
    if (String(initialDraftId || "").trim()) {
      return;
    }
    console.log("🔵 Auto-reservando número de contrato...");
    void reserveNumber({ silent: false });
    // Contract number must be automatic and immutable; reserve once when form mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDraftId]);

  // ==================== HELPERS ====================
  const cloneWithPrefix = (file: File, prefix: string): File =>
    new File([file], `${prefix}__${file.name}`, {
      type: file.type,
      lastModified: file.lastModified,
    });

  const collectDocumentsForArchive = (): File[] => {
    const docs: File[] = [];

    // TODO Story 5.2: Complete document inheritance
    // Current limitation: Only newly uploaded files are included in the contract.
    // Existing customer documents that aren't replaced are NOT automatically linked to the contract.
    // To fully implement "existing + replaced + newly uploaded", the backend archiveContract API
    // needs to accept a list of existing customerDocumentIds to link (without re-uploading).
    // For now, contracts will contain only:
    // - Newly uploaded documents
    // - Replacement documents (new uploads)
    // Existing documents remain in customer profile but aren't explicitly linked to this contract.

    if (holderDocs.idFront) docs.push(cloneWithPrefix(holderDocs.idFront, "titular-cedula-frente"));
    if (holderDocs.idBack) docs.push(cloneWithPrefix(holderDocs.idBack, "titular-cedula-reverso"));
    if (holderDocs.passport) docs.push(cloneWithPrefix(holderDocs.passport, "titular-pasaporte"));

    state.companions.forEach((companion, index) => {
      const files = companionDocs[companion.id];
      if (!files) return;
      const idx = index + 1;
      if (files.idFront) docs.push(cloneWithPrefix(files.idFront, `acompanante${idx}-cedula-frente`));
      if (files.idBack) docs.push(cloneWithPrefix(files.idBack, `acompanante${idx}-cedula-reverso`));
      if (files.passport) docs.push(cloneWithPrefix(files.passport, `acompanante${idx}-pasaporte`));
    });

    state.minors.forEach((minor, index) => {
      const files = minorDocs[minor.id];
      if (!files) return;
      const idx = index + 1;
      if (files.minorPassport) docs.push(cloneWithPrefix(files.minorPassport, `menor${idx}-pasaporte`));
      if (files.tutorIdFront) docs.push(cloneWithPrefix(files.tutorIdFront, `menor${idx}-tutor-cedula-frente`));
      if (files.tutorIdBack) docs.push(cloneWithPrefix(files.tutorIdBack, `menor${idx}-tutor-cedula-reverso`));
    });

    supportDocs.forEach((file, index) => {
      docs.push(cloneWithPrefix(file, `soporte-${index + 1}`));
    });

    if (reservationProof) {
      docs.push(cloneWithPrefix(reservationProof, "comprobante-reserva-1"));
    }

    return docs;
  };

  /**
   * Helper para mostrar el modal de capacidad insuficiente.
   * Encapsula la lógica de setCapacityError, setShowCapacityModal y setStatus.
   */
  const showCapacityExceededModal = (
    participantCount: number,
    availableSlots: number,
    packageName: string,
    capacity: number,
    occupiedSlots: number
  ) => {
    setCapacityError({
      participantCount,
      availableSlots,
      packageName,
      capacity,
      occupiedSlots,
    });
    setShowCapacityModal(true);
    setStatus("⚠️ No hay capacidad suficiente. Ver modal.");
  };

  // ==================== BUSINESS HANDLERS ====================
  const saveDraftFlow = async () => {
    if (savingDraft || submitting || previewing || busyNumber) return;
    if (!state.contractNumber.trim()) {
      setStatus("No hay numero de contrato reservado para guardar el borrador.");
      return;
    }
    if (!hasOnlyCanonicalClientIdentityTypes(state)) {
      setStatus('Seleccione tipos de identificación canónicos antes de guardar el borrador.');
      return;
    }

    setSavingDraft(true);
    try {
      const saved = await saveContractDraft({
        id: activeDraftId || undefined,
        contractNumber: state.contractNumber,
        clientFullName: state.clientFullName || undefined,
        clientIdNumber: state.clientIdNumber || undefined,
        clientEmail: state.clientEmail || undefined,
        clientPhone: state.clientPhone || undefined,
        destination: state.destination || undefined,
        payloadJson: JSON.stringify(state),
      });

      setActiveDraftId(saved.id);
      const nextBaseState = createInitialFormState(agent || undefined, timeZone);
      setState(nextBaseState);
      setHolderDocs({ idFront: null, idBack: null, passport: null });
      setSupportDocs([]);
      setReservationProof(null);
      setCompanionDocs({});
      setMinorDocs({});
      setPreviewHtml("");
      setLatestSigningLinks([]);
      setCopiedSignerKey("");
      setActiveDraftId(null);

      try {
        const nextNumber = await reserveNextContractNumber();
        setState((prev) => ({ ...prev, contractNumber: nextNumber }));
        setStatus(`Borrador guardado (${saved.contractNumber}). Formulario limpio y listo para nuevo contrato (${nextNumber}).`);
      } catch {
        setStatus(`Borrador guardado (${saved.contractNumber}). Formulario limpio; usa Reintentar para reservar numero.`);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "No se pudo guardar el borrador.");
    } finally {
      setSavingDraft(false);
    }
  };

  /**
   * Save draft and remain on current step
   */
  const saveStepDraft = async () => {
    if (savingDraft || submitting || previewing || busyNumber) return;
    if (!state.contractNumber.trim()) {
      setStatus("No hay numero de contrato reservado para guardar el borrador.");
      return;
    }
    if (!hasOnlyCanonicalClientIdentityTypes(state)) {
      setStatus('Seleccione tipos de identificación canónicos antes de guardar el borrador.');
      return;
    }

    setSavingDraft(true);
    try {
      const saved = await saveContractDraft({
        id: activeDraftId || undefined,
        contractNumber: state.contractNumber,
        clientFullName: state.clientFullName || undefined,
        clientIdNumber: state.clientIdNumber || undefined,
        clientEmail: state.clientEmail || undefined,
        clientPhone: state.clientPhone || undefined,
        destination: state.destination || undefined,
        payloadJson: JSON.stringify(state),
      });

      setActiveDraftId(saved.id);
      setStatus(`Borrador guardado correctamente (${saved.contractNumber}).`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "No se pudo guardar el borrador.");
    } finally {
      setSavingDraft(false);
    }
  };

  /**
   * Validates customer identity against existing contracts.
   * 
   * **Purpose:**
   * - Prevents duplicate contracts for same customer
   * - Catches potential identity conflicts before archiving
   * - Improves UX by catching conflicts early
   * 
   * Triggered on onBlur of clientIdNumber field
   */
  const handleValidateCustomerIdentity = async () => {
    const idNumber = state.clientIdNumber.trim();
    const fullName = state.clientFullName.trim();
    const idType = state.clientIdType;

    // Skip validation if either field is empty
    if (!idNumber || !fullName) {
      return;
    }

    try {
      const result = await validateCustomerIdentity({
        idNumber,
        idType,
        fullName,
      });

      if (!result.valid) {
        // Identity conflict detected - show modal immediately
        setIdentityConflictMessage(result.message);
        setShowIdentityConflictModal(true);
      }
      // If valid, do nothing - continue normally
    } catch (error) {
      setIdentityConflictMessage(
        error instanceof Error ? error.message : 'No se pudo validar la identidad del cliente.',
      );
      setShowIdentityConflictModal(true);
    }
  };

  const copySigningUrl = async (signingUrl: string, signerKey: string) => {
    const normalized = String(signingUrl || "").trim();
    if (!normalized) {
      setStatus("No hay enlace para copiar.");
      return;
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(normalized);
      } else {
        const input = document.createElement("input");
        input.value = normalized;
        document.body.appendChild(input);
        input.select();
        document.execCommand("copy");
        input.remove();
      }

      setCopiedSignerKey(signerKey);
      setStatus("Link de firma copiado al portapapeles.");
      window.setTimeout(() => {
        setCopiedSignerKey((prev) => (prev === signerKey ? "" : prev));
      }, 1800);
    } catch {
      setStatus("No se pudo copiar automaticamente. Copialo manualmente del campo.");
    }
  };

  const runPreviewFlow = async () => {
    if (isInternalTrip) {
      setStatus("La vista previa no aplica para viajes internos.");
      return;
    }

    if (previewing || submitting) return;

    if (!state.contractNumber.trim()) {
      setStatus("No hay numero de contrato reservado todavia.");
      return;
    }
    if (!state.clientFullName.trim() || !state.clientIdNumber.trim() || !state.clientEmail.trim()) {
      setStatus("Completa los datos principales del cliente antes de generar la vista previa.");
      return;
    }
    if (rangeMessage || itineraryMessage) {
      setStatus("Corrige las validaciones de fechas/itinerario antes de generar la vista previa.");
      return;
    }

    setPreviewing(true);
    try {
      setStatus("Generando vista previa...");

      // Obtener información legal del tenant
      const tenantLegalInfo: TenantLegalInfo = await getTenantLegalConfig();

      // Obtener configuración de branding del tenant (logo y firma)
      const tenantConfig = await getTenantConfig();

      // Validar que el tenant tenga logo y firma configurados
      if (!tenantConfig.logoUrl) {
        setStatus("Error: El logo de la empresa no está configurado. Por favor, configure el logo en la página de Ajustes.");
        return;
      }
      if (!tenantConfig.signatureUrl) {
        setStatus("Error: La firma del representante no está configurada. Por favor, configure la firma en la página de Ajustes.");
        return;
      }

      // Obtener cuentas bancarias activas
      const allBankAccounts = await getAllBankAccounts({ isActive: "true" });
      const bankAccountsForContract: BankAccountForContract[] = allBankAccounts.map(acc => ({
        bankName: acc.bankName,
        accountNumber: acc.accountNumber,
        accountType: acc.accountType,
        currency: acc.currency,
        sinpeNumber: acc.sinpeNumber || null,
        accountHolderName: acc.accountHolderName,
      }));

      const logoSrc = tenantConfig.logoUrl;
      const representativeSignSrc = tenantConfig.signatureUrl;

      const documentPackage = buildDocumentPackage(state, {
        logoSrc,
        representativeSignSrc,
      }, tenantLegalInfo, bankAccountsForContract);

      setPreviewHtml(documentPackage.documents[0].html);
      setStatus("Vista previa actualizada abajo del formulario.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "No se pudo generar la vista previa del contrato.");
    } finally {
      setPreviewing(false);
    }
  };

  const runArchiveFlow = async () => {
    console.log("🔵 [runArchiveFlow] INICIO");
    if (submitting) {
      console.log("❌ Ya está submitting, retornando");
      return;
    }
    if (previewing) {
      console.log("❌ Ya está previewing, retornando");
      return;
    }
    if (!state.contractNumber.trim()) {
      console.log("❌ No hay número de contrato");
      setStatus("No hay numero de contrato reservado todavia.");
      return;
    }
    if (!state.clientFullName.trim() || !state.clientIdNumber.trim() || !state.clientEmail.trim()) {
      console.log("❌ Faltan datos principales del cliente");
      setStatus("Completa los datos principales del cliente antes de guardar.");
      return;
    }
    if (!hasOnlyCanonicalClientIdentityTypes(state)) {
      setStatus('Seleccione tipos de identificación canónicos antes de guardar el contrato.');
      return;
    }
    const minorDateOfBirthError = getMinorDateOfBirthValidationError(
      state.minors,
      todayIso,
    );
    if (minorDateOfBirthError) {
      setStatus(minorDateOfBirthError);
      return;
    }
    if (rangeMessage || itineraryMessage) {
      console.log("❌ Hay errores de validación en fechas/itinerario");
      setStatus("Corrige las validaciones de fechas/itinerario antes de guardar.");
      return;
    }
    const archivePaymentTerms = resolveArchivePaymentTerms(
      state.paymentConditionType,
      state.paymentDueDate,
    );
    if (!archivePaymentTerms.ok) {
      setStatus(archivePaymentTerms.message);
      return;
    }
    const archiveInitialPayment = resolveArchiveInitialPayment({
      paymentConditionType: archivePaymentTerms.paymentConditionType,
      paymentMethod: state.paymentMethod,
      totalAmount: state.totalAmount,
      reservationAmount: state.reservationAmount,
    });
    if (!archiveInitialPayment.ok) {
      setStatus(archiveInitialPayment.message);
      return;
    }
    console.log("====================================");
console.log("🔍 DEBUG CAPACIDAD");
console.log("activeDraftId:", activeDraftId);
console.log("initialTravelPackageId:", initialTravelPackageId);
console.log("initialInternalTripId:", initialInternalTripId);
console.log("isInternalTrip:", isInternalTrip);
console.log("participantCount:", calculateParticipants(state));
console.log("====================================");

    // ✅ VALIDACIÓN PREVENTIVA DE CAPACIDAD (Capa 1 - Frontend)
    // Valida viajes internacionales
    if (initialTravelPackageId && !isInternalTrip) {
      try {
        console.log("🔵 Validando capacidad del viaje internacional...");
        const travelPackage = await getTravelPackageById(initialTravelPackageId);
        const participantCount = calculateParticipants(state);
        const availableSlots = travelPackage.capacity - travelPackage.occupiedSlots;

        if (participantCount > availableSlots) {
          console.log(`⚠️ Capacidad insuficiente: ${participantCount} solicitados, ${availableSlots} disponibles`);
          showCapacityExceededModal(
            participantCount,
            availableSlots,
            travelPackage.name,
            travelPackage.capacity,
            travelPackage.occupiedSlots
          );
          return; // ← Detener flujo
        }
        console.log(`✅ Capacidad OK: ${participantCount} solicitados, ${availableSlots} disponibles`);
      } catch (error) {
        console.warn("[runArchiveFlow] Capacidad check falló, delegando al backend:", error);
        // Continuar: el backend lo validará en Capa 2 y 3
      }
    }

    // Valida viajes internos
    if (initialInternalTripId && isInternalTrip) {
      try {
        console.log("🔵 Validando capacidad del viaje interno...");
        const internalTrip = await getInternalTripById(initialInternalTripId);
        const participantCount = calculateParticipants(state);
        const availableSlots = internalTrip.capacity - internalTrip.occupiedSlots;

        if (participantCount > availableSlots) {
          console.log(`⚠️ Capacidad insuficiente: ${participantCount} solicitados, ${availableSlots} disponibles`);
          showCapacityExceededModal(
            participantCount,
            availableSlots,
            internalTrip.name,
            internalTrip.capacity,
            internalTrip.occupiedSlots
          );
          return; // ← Detener flujo
        }
        console.log(`✅ Capacidad OK: ${participantCount} solicitados, ${availableSlots} disponibles`);
      } catch (error) {
        console.warn("[runArchiveFlow] Capacidad check falló, delegando al backend:", error);
        // Continuar: el backend lo validará en Capa 2 y 3
      }
    }

    console.log("✅ Validaciones pasadas, iniciando submit");
    setSubmitting(true);
    setLatestSigningLinks([]);
    try {
      console.log("🔵 Paso 1: Preparando contrato...");
      setStatus("Preparando contrato...");
      
      // Variables para datos del contrato (solo internacionales)
      let contractHtml = "";
      
      // SOLO VIAJES INTERNACIONALES: Obtener configuración y generar PDF
      if (!isInternalTrip) {
        // Obtener información legal del tenant
        console.log("🔵 Obteniendo configuración legal del tenant...");
        const tenantLegalInfo: TenantLegalInfo = await getTenantLegalConfig();
        console.log("✅ Configuración legal obtenida:", tenantLegalInfo.name);
        
        // Obtener configuración de branding del tenant (logo y firma)
        const tenantConfig = await getTenantConfig();
        console.log("✅ Configuración de branding obtenida:", tenantConfig.name);
        
        // Validar que el tenant tenga logo y firma configurados
        if (!tenantConfig.logoUrl) {
          setStatus("Error: El logo de la empresa no está configurado. Por favor, configure el logo en la página de Ajustes.");
          setSubmitting(false);
          return;
        }
        if (!tenantConfig.signatureUrl) {
          setStatus("Error: La firma del representante no está configurada. Por favor, configure la firma en la página de Ajustes.");
          setSubmitting(false);
          return;
        }
        
        // Obtener cuentas bancarias activas
        console.log("🔵 Obteniendo cuentas bancarias activas...");
        const allBankAccounts = await getAllBankAccounts({ isActive: "true" });
        const bankAccountsForContract: BankAccountForContract[] = allBankAccounts.map(acc => ({
          bankName: acc.bankName,
          accountNumber: acc.accountNumber,
          accountType: acc.accountType,
          currency: acc.currency,
          sinpeNumber: acc.sinpeNumber || null,
          accountHolderName: acc.accountHolderName,
        }));
        console.log("✅ Cuentas bancarias activas:", bankAccountsForContract.length);
        
        const logoSrc = tenantConfig.logoUrl;
        const representativeSignSrc = tenantConfig.signatureUrl;
        
        console.log("✅ Assets configurados:", { logoSrc: "✓", signatureSrc: "✓" });

        console.log("🔵 Paso 2: Construyendo HTML del contrato...");
        const documentPackage = buildDocumentPackage(state, {
          logoSrc,
          representativeSignSrc,
        }, tenantLegalInfo, bankAccountsForContract);
        contractHtml = documentPackage.documents[0].html;
        console.log("✅ HTML construido, longitud:", contractHtml.length);
      } else {
        console.log("⚠️ Viaje interno: Skip generación de PDF/HTML");
      }

      console.log("🔵 Paso 3: Recolectando documentos...");
      const docs = collectDocumentsForArchive();
      console.log("✅ Documentos recolectados:", docs.length);

      console.log("🔵 Paso 4: Verificando tamaños de campos...");
      const resolvedMinors = await Promise.all(
        state.minors.map(async (minor) => {
          if (
            !minor.minorName.trim() ||
            !minor.minorId.trim() ||
            !minor.minorIdType
          ) {
            return minor;
          }

          const customer = await resolveMinorCustomer({
            fullName: minor.minorName,
            idType: minor.minorIdType,
            idNumber: minor.minorId,
            dateOfBirth: minor.dateOfBirth,
          });
          return {
            ...minor,
            selectedCustomerId: customer.id,
          };
        })
      );
      const resolvedArchiveState: ContractFormState = {
        ...state,
        minors: resolvedMinors,
      };
      setState(resolvedArchiveState);
      const archiveState: ContractFormState = {
        ...resolvedArchiveState,
        paymentMethod: archiveInitialPayment.paymentMethod,
        reservationAmount: archiveInitialPayment.reservationAmount,
        paymentDueDate: archivePaymentTerms.paymentDueDate || "",
      };
      const loadedTravelPackageStatus = loadedTravelPackage?.id === archiveState.travelPackageId
        ? loadedTravelPackage?.commercialPriceStatus
        : undefined;
      const pricingPublishedForArchive = isPricingPublished(
        loadedTravelPackageStatus ?? archiveState.travelPackageCommercialPriceStatus,
      );
      const payloadJson = JSON.stringify(
        archivePayloadForCommercialAuthority(archiveState, pricingPublishedForArchive),
      );
      console.log("====================================");
      console.log("📏 TAMAÑOS DE CAMPOS A ENVIAR:");
      console.log("====================================");
      console.log(`contractNumber: "${state.contractNumber}" (${state.contractNumber.length} chars) - límite: 120`);
      console.log(`clientFullName: "${state.clientFullName}" (${state.clientFullName.length} chars) - límite: 200`);
      console.log(`clientIdNumber: "${state.clientIdNumber}" (${state.clientIdNumber.length} chars) - límite: 80`);
      console.log(`clientEmail: "${state.clientEmail}" (${state.clientEmail.length} chars) - sin límite específico`);
      console.log(`destination: "${state.destination}" (${state.destination.length} chars) - límite: 160`);
      console.log(`issuedAt: "${state.issuedAt}" (${state.issuedAt?.length || 0} chars) - límite: 40`);
      console.log(`startDate: "${state.startDate}" (${state.startDate?.length || 0} chars) - límite: 40`);
      console.log(`endDate: "${state.endDate}" (${state.endDate?.length || 0} chars) - límite: 40`);
      console.log(`payloadJson: ${payloadJson.length} chars - sin límite en DTO`);
      console.log(`contractHtml: ${contractHtml.length} chars - sin límite en DTO`);
      console.log("====================================");

      console.log("🔵 Paso 5: Enviando al backend...");
      setStatus(isInternalTrip ? "Guardando formulario en base de datos..." : "Guardando contrato en base de datos...");
      const archived = await archiveContract({
        draftId: activeDraftId || undefined,
        contractNumber: state.contractNumber,
        clientFullName: state.clientFullName,
        clientIdNumber: state.clientIdNumber,
        clientEmail: state.clientEmail,
        destination: state.destination,
        issuedAt: state.issuedAt,
        startDate: state.startDate,
        endDate: state.endDate,
        paymentConditionType: archivePaymentTerms.paymentConditionType,
        paymentMethod: archiveInitialPayment.paymentMethod,
        payloadJson,
        contractHtml,
        documents: docs,
        source: isInternalTrip ? "INTERNAL_TRIP" : (isMigrationMode ? "MIGRATION" : "SCHEDULED_TRIP"),
        internalTripId: initialInternalTripId || undefined,
        notes: state.notes || [],
      });
      console.log("✅ Respuesta del backend recibida:", archived);

      if (archived.pdfUrl) {
        window.open(archived.pdfUrl, "_blank", "noopener,noreferrer");
      }

      setCompletion({
        contractNumber: archived.contractNumber,
        customerId: archived.customerId,
      });
    } catch (error) {
      console.error("❌ ERROR en runArchiveFlow:", error);
      
      // Business validation errors should be displayed in modal
      const errorMessage = error instanceof Error ? error.message : "No se pudo completar el guardado del contrato.";
      if (isContractAirfareFreshnessRequired(error)) {
        airfareRecoveryRef.current?.();
        setStatus("Airfare pendiente de actualización. Actualiza las tarifas aéreas de este viaje para continuar con contratos.");
        return;
      }
      
      // Check if this is a business validation error (e.g., identity mismatch)
      const isBusinessValidationError = 
        errorMessage.includes("already exists with this identification") ||
        errorMessage.includes("identity information does not match") ||
        errorMessage.includes("Ya existe un cliente con este número de identificación") ||
        errorMessage.includes("información de identidad no coincide");
      
      if (isBusinessValidationError) {
        // Show validation error in modal, keep user on page
        setValidationErrorMessage(errorMessage);
        setShowValidationErrorModal(true);
      } else {
        // Unexpected errors continue to show in status
        setStatus(errorMessage);
      }
    } finally {
      setSubmitting(false);
      console.log("🔵 [runArchiveFlow] FIN");
    }
  };

  return (
    <>
      <ContractAirfareFreshnessGate
        source={airfareSource}
        enabled={airfareFreshnessEnabled}
        recoveryRef={airfareRecoveryRef}
        onRefreshAuthoritativePrice={refreshAuthoritativeTravelPrice}
      >
      <ContractsForm
        agent={agent}
        initialDraftId={initialDraftId}
        initialTravelPackageId={initialTravelPackageId}
        initialInternalTripId={initialInternalTripId}
      mode={mode}
      state={state}
      setState={setState}
      status={status}
      setStatus={setStatus}
      internalTripMeta={internalTripMeta}
      setInternalTripMeta={setInternalTripMeta}
      loadedTravelPackage={loadedTravelPackage}
      setLoadedTravelPackage={setLoadedTravelPackage}
      busyNumber={busyNumber}
      setBusyNumber={setBusyNumber}
      savingDraft={savingDraft}
      setSavingDraft={setSavingDraft}
      activeDraftId={activeDraftId}
      setActiveDraftId={setActiveDraftId}
      previewing={previewing}
      setPreviewing={setPreviewing}
      previewHtml={previewHtml}
      setPreviewHtml={setPreviewHtml}
      submitting={submitting}
      setSubmitting={setSubmitting}
      copiedSignerKey={copiedSignerKey}
      setCopiedSignerKey={setCopiedSignerKey}
      latestSigningLinks={latestSigningLinks}
      setLatestSigningLinks={setLatestSigningLinks}
      holderDocs={holderDocs}
      setHolderDocs={setHolderDocs}
      existingCustomerDocuments={existingCustomerDocuments}
      companionCustomerDocuments={companionCustomerDocuments}
      onViewDocument={handleViewDocument}
      supportDocs={supportDocs}
      setSupportDocs={setSupportDocs}
      reservationProof={reservationProof}
      setReservationProof={setReservationProof}
      companionDocs={companionDocs}
      setCompanionDocs={setCompanionDocs}
      minorDocs={minorDocs}
      setMinorDocs={setMinorDocs}
      showCapacityModal={showCapacityModal}
      setShowCapacityModal={setShowCapacityModal}
      showValidationErrorModal={showValidationErrorModal}
      setShowValidationErrorModal={setShowValidationErrorModal}
      validationErrorMessage={validationErrorMessage}
      setValidationErrorMessage={setValidationErrorMessage}
      showIdentityConflictModal={showIdentityConflictModal}
      setShowIdentityConflictModal={setShowIdentityConflictModal}
      identityConflictMessage={identityConflictMessage}
      setIdentityConflictMessage={setIdentityConflictMessage}
      capacityError={capacityError}
      setCapacityError={setCapacityError}
      autoReservationStarted={autoReservationStarted}
      loadedDraftIdRef={loadedDraftIdRef}
      loadedTravelPackageIdRef={loadedTravelPackageIdRef}
      loadedInternalTripIdRef={loadedInternalTripIdRef}
      todayIso={todayIso}
      isMigrationMode={isMigrationMode}
      isInternalTrip={isInternalTrip}
      packageFieldsLocked={packageFieldsLocked}
      rangeMessage={rangeMessage}
      itineraryMessage={itineraryMessage}
      responsibleAdults={responsibleAdults}
      clientSigningLinks={clientSigningLinks}
      companionSigningLinks={companionSigningLinks}
      saveDraftFlow={saveDraftFlow}
      saveStepDraft={saveStepDraft}
      handleValidateCustomerIdentity={handleValidateCustomerIdentity}
      handleValidateCompanionIdentity={handleValidateCompanionIdentity}
      copySigningUrl={copySigningUrl}
      runPreviewFlow={runPreviewFlow}
      runArchiveFlow={runArchiveFlow}
      collectDocumentsForArchive={collectDocumentsForArchive}
      currentStepId={currentStepId}
      onNext={handleNext}
      onPrevious={handlePrevious}
      canGoNext={navigationEnabled}
      canGoPrevious={canNavigatePrevious}
      currentStepNumber={currentStepNumber}
      totalSteps={totalSteps}
      completedSteps={completedSteps}
    />
      </ContractAirfareFreshnessGate>
      {attachmentViewerData && (
        <AttachmentViewer
          attachments={attachmentViewerData.attachments}
          initialIndex={attachmentViewerData.initialIndex}
          onClose={() => setAttachmentViewerData(null)}
        />
      )}
      <ConfirmModal
        isOpen={Boolean(completion)}
        title="Reserva enviada correctamente"
        message={
          completion
            ? `Contrato: ${completion.contractNumber}\n\nPendiente de aprobación por Administración\n\nEl contrato se está preparando automáticamente en segundo plano.\n\nPuede continuar trabajando mientras la plataforma completa el procesamiento.`
            : ""
        }
        confirmText="Ir al perfil del cliente"
        cancelText="Salir al Dashboard"
        onConfirm={() => {
          if (completion) {
            window.open(`/admin/customers/${encodeURIComponent(completion.customerId)}`, '_blank', 'noopener,noreferrer');
          }
        }}
        onCancel={() => router.push("/agent-dashboard")}
      />
    </>
  );
}
