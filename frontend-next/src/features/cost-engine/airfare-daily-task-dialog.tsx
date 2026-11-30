"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate } from "@/shared/regional";
import { useTenantDateTimeFormatter } from "@/shared/regional/tenant-regional-provider";
import {
  type AirfareDailyStatus,
  type AirfareDailyTask,
  type AirfareTravelSource,
  listAgentAirfareDailyTasks,
  registerAgentAirfareDailyAuthority,
  retryAgentAirfareEvidence,
} from "@/lib/cost-engine-api";
import {
  completedAirfareTaskCount,
  groupAirfareDailyTasks,
  markAirfareDailyTaskUpdated,
  type AirfareDailyTaskGroup,
} from "./airfare-daily-task-groups";
import { createAirfareDailyTaskPageLoader } from "./airfare-daily-task-page-loader";

const MONEY_PATTERN = /^\d+(?:\.\d{1,5})?$/;

type Props = {
  isOpen: boolean;
  status: AirfareDailyStatus | null;
  source?: AirfareTravelSource | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
};

export function AirfareDailyTaskDialog({ isOpen, status, source = null, onClose, onChanged }: Props) {
  const [tasks, setTasks] = useState<AirfareDailyTask[]>([]);
  const [taskGroups, setTaskGroups] = useState<AirfareDailyTaskGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [selectedTask, setSelectedTask] = useState<AirfareDailyTask | null>(null);
  const [notice, setNotice] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [tripNameInput, setTripNameInput] = useState("");
  const [activeTripName, setActiveTripName] = useState<string | undefined>();
  const pageRef = useRef(1);
  const activeTripNameRef = useRef<string | undefined>(undefined);
  const activeSourceRef = useRef<AirfareTravelSource | undefined>(undefined);
  const visibleRequestRef = useRef(0);
  const pageLoaderRef = useRef<ReturnType<typeof createAirfareDailyTaskPageLoader<AirfareDailyTask>> | null>(null);

  if (!pageLoaderRef.current) {
    pageLoaderRef.current = createAirfareDailyTaskPageLoader(listAgentAirfareDailyTasks);
  }

  const refreshTasks = useCallback(async (
    requestedPage = pageRef.current,
    tripName = activeTripNameRef.current,
    exactSource = activeSourceRef.current,
  ) => {
    const visibleRequest = ++visibleRequestRef.current;
    setLoading(true);
    setLoadError("");
    try {
      const response = await pageLoaderRef.current!.load(requestedPage, tripName, exactSource);
      if (!response || visibleRequest !== visibleRequestRef.current) return null;

      setTasks(response.tasks);
      setTaskGroups(groupAirfareDailyTasks(response.tasks));
      pageRef.current = response.page;
      setPage(response.page);
      setTotalPages(Math.max(1, response.totalPages));
      return response;
    } catch (error) {
      if (visibleRequest === visibleRequestRef.current) {
        setLoadError(message(error, "No se pudieron cargar las tarifas pendientes."));
      }
      return null;
    } finally {
      if (visibleRequest === visibleRequestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      pageLoaderRef.current!.invalidate();
      visibleRequestRef.current += 1;
      setSelectedTask(null);
      setNotice("");
      setTaskGroups([]);
      setTasks([]);
      setTripNameInput("");
      activeTripNameRef.current = undefined;
      setActiveTripName(undefined);
      activeSourceRef.current = undefined;
      pageRef.current = 1;
      setPage(1);
      setTotalPages(1);
      setLoading(false);
      return;
    }
    activeSourceRef.current = source ?? undefined;
    activeTripNameRef.current = undefined;
    setTripNameInput("");
    setActiveTripName(undefined);
    pageRef.current = 1;
    void refreshTasks(1, undefined, source ?? undefined);
  }, [isOpen, refreshTasks, source]);

  const close = () => {
    setSelectedTask(null);
    onClose();
  };

  const applyTripName = () => {
    const tripName = tripNameInput.trim() || undefined;
    activeTripNameRef.current = tripName;
    setActiveTripName(tripName);
    pageRef.current = 1;
    void refreshTasks(1, tripName);
  };

  const clearTripName = () => {
    setTripNameInput("");
    activeTripNameRef.current = undefined;
    setActiveTripName(undefined);
    pageRef.current = 1;
    void refreshTasks(1, undefined);
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>Actualización de tarifas aéreas</DialogTitle>
          <DialogDescription>
            Registra la tarifa observada para cada tramo aéreo pendiente de hoy.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-2">
          <Badge variant="warning">Pendientes: {status?.pendingToday ?? tasks.length}</Badge>
          <Badge variant="success">Actualizadas hoy: {status?.registeredToday ?? 0}</Badge>
        </div>

        {!source ? <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="grid flex-1 gap-1 text-sm font-medium" htmlFor="airfare-trip-name">
            Buscar viaje
            <Input id="airfare-trip-name" value={tripNameInput} onChange={(event) => setTripNameInput(event.target.value)} placeholder="Nombre del viaje" disabled={loading || Boolean(selectedTask)} />
          </label>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={applyTripName} disabled={loading || Boolean(selectedTask)}>Buscar</Button>
            {activeTripName ? <Button type="button" variant="outline" onClick={clearTripName} disabled={loading || Boolean(selectedTask)}>Limpiar</Button> : null}
          </div>
        </div> : null}

        {notice ? <Alert variant="info"><AlertTitle>Tarifas actualizadas</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert> : null}
        {loadError ? <Alert variant="destructive"><AlertTitle>No se pudo cargar la lista</AlertTitle><AlertDescription>{loadError}</AlertDescription></Alert> : null}

        <div className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
          {loading ? <p className="py-8 text-center text-sm text-muted-foreground">Cargando tarifas pendientes…</p> : null}
          {!loading && !loadError && taskGroups.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{activeTripName ? "No se encontraron viajes con tarifas pendientes para esta búsqueda." : "No hay tarifas aéreas pendientes de revisar hoy."}</p>
          ) : null}
          {!loading && taskGroups.map((group) => <AirfareTripCard key={group.key} group={group} onReview={setSelectedTask} />)}
        </div>

        {totalPages > 1 ? (
          <div className="flex items-center justify-center gap-3 text-sm" aria-label="Paginación de tarifas aéreas">
            <Button type="button" variant="outline" size="sm" onClick={() => void refreshTasks(page - 1)} disabled={loading || Boolean(selectedTask) || page <= 1}>Anterior</Button>
            <span aria-live="polite">Página {page} de {totalPages}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void refreshTasks(page + 1)} disabled={loading || Boolean(selectedTask) || page >= totalPages}>Siguiente</Button>
          </div>
        ) : null}

        <DialogFooter>
          {loadError ? <Button type="button" variant="outline" onClick={() => void refreshTasks()} disabled={loading}>Reintentar</Button> : null}
          <Button type="button" variant="outline" onClick={close}>Volver</Button>
        </DialogFooter>
      </DialogContent>

      <AirfareRegistrationDialog
        task={selectedTask}
        onClose={() => setSelectedTask(null)}
        onRegistered={async (completedTask, continueToNext) => {
          setTaskGroups((current) => markAirfareDailyTaskUpdated(current, completedTask.costComponentId));
          const nextTasks = (await refreshTasks())?.tasks ?? null;
          await onChanged();
          if (continueToNext && nextTasks?.length) {
            setSelectedTask(nextTasks[0]);
          } else {
            setSelectedTask(null);
          }
        }}
        onAlreadyRegistered={async (completedTask) => {
          setNotice("Esta tarifa ya fue registrada hoy.");
          setTaskGroups((current) => markAirfareDailyTaskUpdated(current, completedTask.costComponentId));
          setSelectedTask(null);
          await Promise.all([refreshTasks(), onChanged()]);
        }}
      />
    </Dialog>
  );
}

function AirfareTripCard({ group, onReview }: { group: AirfareDailyTaskGroup; onReview: (task: AirfareDailyTask) => void }) {
  const updatedCount = completedAirfareTaskCount(group);
  const pendingCount = group.tasks.length - updatedCount;
  const isUpdated = updatedCount === group.tasks.length;

  return (
    <Card className="shadow-none">
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2"><p className="font-medium">{group.travelName}</p><Badge variant={isUpdated ? "success" : "warning"}>{isUpdated ? "Actualizado hoy" : "Pendiente"}</Badge></div>
            <p className="text-sm text-muted-foreground">Salida del viaje: {formatBusinessDate(group.startDate)}</p>
            <p className="text-xs text-muted-foreground">{group.sourceTravelType === "TRAVEL_PACKAGE" ? "Paquete turístico" : "Viaje interno"} · {pendingCount} {pendingCount === 1 ? "tramo aéreo pendiente" : "tramos aéreos pendientes"}</p>
          </div>
          <p className="shrink-0 text-sm font-medium text-muted-foreground">{updatedCount} de {group.tasks.length} actualizados</p>
        </div>
        <div className="space-y-2">
          {group.tasks.map(({ task, completed }) => <AirfareTaskRow key={task.costComponentId} task={task} completed={completed} onReview={() => onReview(task)} />)}
        </div>
      </CardContent>
    </Card>
  );
}

function AirfareTaskRow({ task, completed, onReview }: { task: AirfareDailyTask; completed: boolean; onReview: () => void }) {
  const route = routeLabel(task);
  const airline = detailText(task, "airline");
  const cabinClass = detailText(task, "cabinClass");
  const departureDate = componentDepartureDate(task);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2"><p className="font-medium">{route}</p><Badge variant={completed ? "success" : "warning"}>{completed ? "Actualizada hoy" : "Pendiente"}</Badge></div>
          <p className="text-sm text-muted-foreground">Salida del tramo: {departureDate}</p>
          <p className="text-xs text-muted-foreground">
            {flightTypeLabel(task)}
            {airline ? ` · ${airline}` : ""}{cabinClass ? ` · ${cabinClass}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3 sm:text-right">
          <div><p className="text-sm font-semibold">{task.currentSnapshot ? `${task.currentSnapshot.amount} ${task.currentSnapshot.currency ?? task.baseCurrency}` : "Sin costo actual"}</p><p className="text-xs text-muted-foreground">Moneda base: {task.baseCurrency}</p></div>
          <Button type="button" size="sm" onClick={onReview} disabled={completed}>{completed ? "Actualizada" : "Revisar"}</Button>
        </div>
    </div>
  );
}

function AirfareRegistrationDialog({ task, onClose, onRegistered, onAlreadyRegistered }: {
  task: AirfareDailyTask | null;
  onClose: () => void;
  onRegistered: (task: AirfareDailyTask, continueToNext: boolean) => Promise<void>;
  onAlreadyRegistered: (task: AirfareDailyTask) => Promise<void>;
}) {
  const formatTenantDateTime = useTenantDateTimeFormatter();
  const [observedAmount, setObservedAmount] = useState("");
  const [sourceReference, setSourceReference] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [reason, setReason] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [pendingEvidence, setPendingEvidence] = useState<{ snapshotId: string; continueToNext: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setObservedAmount("");
    setSourceReference(task?.currentSnapshot?.sourceReference ?? "");
    setSourceUrl(task?.currentSnapshot?.sourceUrl ?? "");
    setReason("");
    setEvidenceFile(null);
    setPendingEvidence(null);
    setError("");
  }, [task?.costComponentId, task?.currentSnapshot?.sourceReference, task?.currentSnapshot?.sourceUrl]);

  const register = async (continueToNext: boolean) => {
    if (!task) return;
    const amount = observedAmount.trim();
    if (!MONEY_PATTERN.test(amount)) {
      setError("Ingresa un precio exacto con hasta cinco decimales.");
      return;
    }
    if (!evidenceFile) {
      setError("El comprobante es requerido.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await registerAgentAirfareDailyAuthority(task.costComponentId, {
        observedAmount: amount,
        sourceReference: sourceReference.trim() || null,
        sourceUrl: sourceUrl.trim() || null,
        reason: reason.trim() || null,
      }, evidenceFile);
      if (!result.evidenceAttached) {
        setPendingEvidence({ snapshotId: result.snapshotId, continueToNext });
        setError(result.evidenceUploadError ?? "La tarifa fue registrada, pero falta adjuntar el comprobante.");
        return;
      }
      await onRegistered(task, continueToNext);
    } catch (caught) {
      if (message(caught, "").includes("AIRFARE_DAILY_AUTHORITY_ALREADY_REGISTERED")) {
        await onAlreadyRegistered(task);
        return;
      }
      setError(message(caught, "No se pudo registrar la tarifa."));
    } finally {
      setSaving(false);
    }
  };

  const retryEvidence = async () => {
    if (!pendingEvidence || !evidenceFile) {
      setError("El comprobante es requerido.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await retryAgentAirfareEvidence(pendingEvidence.snapshotId, evidenceFile);
      if (task) await onRegistered(task, pendingEvidence.continueToNext);
    } catch (caught) {
      setError(message(caught, "No se pudo adjuntar el comprobante."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(task)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Registrar tarifa observada</DialogTitle>
          <DialogDescription>La primera tarifa válida registrada hoy se convierte en la autoridad diaria.</DialogDescription>
        </DialogHeader>
        {task ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
              <p className="font-medium">{task.travelName}</p>
              <p className="mt-1 text-muted-foreground">{routeLabel(task)} · Salida del tramo: {componentDepartureDate(task)} · {flightTypeLabel(task)}</p>
            </div>
            <section className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
              <p className="font-medium">Última tarifa registrada</p>
              {task.currentSnapshot ? <div className="mt-2 space-y-1 text-muted-foreground"><p>{task.currentSnapshot.amount} {task.currentSnapshot.currency ?? task.baseCurrency}</p><p><span className="font-medium text-foreground">Registrado por:</span> {task.currentSnapshot.actorName ?? "No disponible"}</p><p><span className="font-medium text-foreground">Registrado el:</span> {task.currentSnapshot.capturedAt ? formatTenantDateTime(task.currentSnapshot.capturedAt) : "No disponible"}</p>{task.currentSnapshot.sourceReference ? <p><span className="font-medium text-foreground">Referencia / fuente:</span> {task.currentSnapshot.sourceReference}</p> : null}{task.currentSnapshot.sourceUrl ? <a className="block w-fit text-primary hover:underline" href={task.currentSnapshot.sourceUrl} target="_blank" rel="noreferrer">Abrir fuente</a> : null}</div> : <p className="mt-2 text-muted-foreground">No hay una tarifa previa registrada.</p>}
            </section>
            {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
            {!pendingEvidence ? <><label className="block text-sm font-medium">Precio observado hoy *<Input className="mt-1" value={observedAmount} onChange={(event) => setObservedAmount(event.target.value)} inputMode="decimal" placeholder={`Ej. 125.50000 ${task.baseCurrency}`} disabled={saving} /></label><label className="block text-sm font-medium">Referencia / fuente <span className="font-normal text-muted-foreground">(opcional)</span><Input className="mt-1" value={sourceReference} onChange={(event) => setSourceReference(event.target.value)} disabled={saving} /></label><label className="block text-sm font-medium">URL <span className="font-normal text-muted-foreground">(opcional)</span><Input className="mt-1" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} type="url" disabled={saving} /></label></> : <p className="text-sm text-muted-foreground">La tarifa ya fue registrada. Adjunta el comprobante para completar esta observación.</p>}
            <label className="block text-sm font-medium">Comprobante *<Input className="mt-1" type="file" accept="image/jpeg,image/jpg,image/png,image/webp,application/pdf" onChange={(event) => setEvidenceFile(event.target.files?.[0] ?? null)} disabled={saving} />{evidenceFile ? <span className="mt-1 block text-xs font-normal text-muted-foreground">{evidenceFile.name}</span> : null}</label>
            {!pendingEvidence ? <label className="block text-sm font-medium">Observaciones <span className="font-normal text-muted-foreground">(opcional)</span><Textarea className="mt-1" value={reason} onChange={(event) => setReason(event.target.value)} disabled={saving} /></label> : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          {pendingEvidence ? <Button type="button" onClick={() => void retryEvidence()} disabled={saving || !evidenceFile}>{saving ? "Adjuntando…" : "Reintentar comprobante"}</Button> : <><Button type="button" variant="secondary" onClick={() => void register(true)} disabled={saving || !task}>{saving ? "Registrando…" : "Registrar y continuar"}</Button><Button type="button" onClick={() => void register(false)} disabled={saving || !task}>{saving ? "Registrando…" : "Registrar"}</Button></>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function detailText(task: AirfareDailyTask, key: string) {
  const value = task.detailPayload?.[key];
  return typeof value === "string" && value.trim() ? value : null;
}

function routeLabel(task: AirfareDailyTask) {
  const origin = detailText(task, "origin") ?? "Origen pendiente";
  const destination = detailText(task, "destination") ?? "Destino pendiente";
  return `${origin} → ${destination}`;
}

function componentDepartureDate(task: AirfareDailyTask) {
  const departureDate = detailText(task, "departureDate");
  return departureDate ? formatBusinessDate(departureDate) : "Fecha pendiente";
}

function flightTypeLabel(task: AirfareDailyTask) { return detailText(task, "flightType") === "DOMESTIC" ? "Interno" : "Internacional"; }
function message(error: unknown, fallback: string) { return error instanceof Error && error.message ? error.message : fallback; }
