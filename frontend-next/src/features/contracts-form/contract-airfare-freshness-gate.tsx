"use client";

import { type MutableRefObject, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { AirfareDailyTaskDialog } from "@/features/cost-engine/airfare-daily-task-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  getAgentAirfareTravelFreshness,
  type AirfareTravelSource,
} from "@/lib/cost-engine-api";
import { evaluateContractAirfareFreshness } from "./contract-airfare-freshness";

type FreshnessPhase = "checking" | "fresh" | "stale" | "error";

export type ContractAirfareRecoveryRef = MutableRefObject<(() => void) | null>;

type Props = {
  source: AirfareTravelSource | null;
  enabled: boolean;
  recoveryRef: ContractAirfareRecoveryRef;
  onRefreshAuthoritativePrice: () => Promise<void>;
  children: ReactNode;
};

export function ContractAirfareFreshnessGate({
  source,
  enabled,
  recoveryRef,
  onRefreshAuthoritativePrice,
  children,
}: Props) {
  if (!source || !enabled) return children;
  return (
    <ActiveContractAirfareFreshnessGate
      key={`${source.sourceTravelType}:${source.sourceTravelId}`}
      source={source}
      recoveryRef={recoveryRef}
      onRefreshAuthoritativePrice={onRefreshAuthoritativePrice}
    >
      {children}
    </ActiveContractAirfareFreshnessGate>
  );
}

function ActiveContractAirfareFreshnessGate({
  source,
  recoveryRef,
  onRefreshAuthoritativePrice,
  children,
}: Omit<Props, "enabled"> & { source: AirfareTravelSource }) {
  const sourceKey = `${source.sourceTravelType}:${source.sourceTravelId}`;
  const [phase, setPhase] = useState<FreshnessPhase>("checking");
  const [error, setError] = useState("");
  const [hasFreshEntry, setHasFreshEntry] = useState(false);
  const [airfareOpen, setAirfareOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const requestSequenceRef = useRef(0);
  const inFlightRef = useRef<{ key: string; promise: Promise<boolean> } | null>(null);

  const refreshFreshness = useCallback(async (refreshPrice = false): Promise<boolean> => {
    const key = `${source.sourceTravelType}:${source.sourceTravelId}:${refreshPrice ? "after-update" : "check"}`;
    if (inFlightRef.current?.key === key) return inFlightRef.current.promise;

    const requestSequence = ++requestSequenceRef.current;
    setPhase("checking");
    setError("");
    const promise = evaluateContractAirfareFreshness(
      source,
      getAgentAirfareTravelFreshness,
      refreshPrice ? onRefreshAuthoritativePrice : undefined,
    )
      .then((result) => {
        if (requestSequence !== requestSequenceRef.current) return false;
        if (result === "stale") {
          setPhase("stale");
          return false;
        }
        setHasFreshEntry(true);
        setPhase("fresh");
        return true;
      })
      .catch(() => {
        if (requestSequence === requestSequenceRef.current) {
          setError("No se pudo verificar la actualización de tarifas aéreas.");
          setPhase("error");
        }
        return false;
      })
      .finally(() => {
        if (inFlightRef.current?.promise === promise) inFlightRef.current = null;
      });
    inFlightRef.current = { key, promise };
    return promise;
  }, [onRefreshAuthoritativePrice, source]);

  useEffect(() => {
    void Promise.resolve().then(() => refreshFreshness());
    return () => {
      requestSequenceRef.current += 1;
      inFlightRef.current = null;
    };
  }, [refreshFreshness]);

  useEffect(() => {
    recoveryRef.current = () => {
      setHasFreshEntry(true);
      setPhase("stale");
      setRecoveryOpen(true);
    };
    return () => {
      recoveryRef.current = null;
    };
  }, [recoveryRef, source, sourceKey]);

  const openAirfare = () => {
    setRecoveryOpen(false);
    setAirfareOpen(true);
  };

  const blockedCard = (
    <Card className="contracts-card">
      <CardContent className="space-y-4 p-6">
        {phase === "checking" ? <p className="text-sm text-muted-foreground">Verificando actualización de tarifas aéreas…</p> : null}
        {phase === "error" ? <Alert variant="destructive"><AlertTitle>No se pudo verificar la tarifa aérea</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
        {phase === "stale" ? <AirfareBlockedMessage onUpdate={openAirfare} /> : null}
        {phase === "error" ? <Button type="button" onClick={() => void refreshFreshness()}>Reintentar</Button> : null}
      </CardContent>
    </Card>
  );

  if (!hasFreshEntry && phase !== "fresh") {
    return (
      <>
        {blockedCard}
        <AirfareDailyTaskDialog
          isOpen={airfareOpen}
          status={null}
          source={source}
          onClose={() => {
            setAirfareOpen(false);
            setRecoveryOpen(true);
          }}
          onChanged={async () => {
            await refreshFreshness(true);
          }}
        />
      </>
    );
  }

  return (
    <>
      {children}
      <Dialog open={recoveryOpen} onOpenChange={setRecoveryOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Airfare pendiente de actualización</DialogTitle>
            <DialogDescription>Actualiza las tarifas aéreas de este viaje para continuar con contratos.</DialogDescription>
          </DialogHeader>
          {phase === "error" ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
          <DialogFooter>
            {phase === "error" ? <Button type="button" variant="outline" onClick={() => void refreshFreshness()}>Reintentar</Button> : null}
            <Button type="button" onClick={openAirfare}>Actualizar Airfare</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AirfareDailyTaskDialog
        isOpen={airfareOpen}
        status={null}
        source={source}
        onClose={() => {
          setAirfareOpen(false);
          if (phase !== "fresh") setRecoveryOpen(true);
        }}
        onChanged={async () => {
          const fresh = await refreshFreshness(true);
          if (!fresh) setRecoveryOpen(false);
        }}
      />
    </>
  );
}

function AirfareBlockedMessage({ onUpdate }: { onUpdate: () => void }) {
  return (
    <>
      <div>
        <h1 className="text-lg font-semibold">Airfare pendiente de actualización</h1>
        <p className="mt-1 text-sm text-muted-foreground">Actualiza las tarifas aéreas de este viaje para continuar con contratos.</p>
      </div>
      <Button type="button" onClick={onUpdate}>Actualizar Airfare</Button>
    </>
  );
}
