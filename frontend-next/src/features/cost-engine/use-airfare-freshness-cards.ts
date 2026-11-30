"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getAgentAirfareTravelFreshness,
  type AirfareTravelSource,
} from "@/lib/cost-engine-api";

export type AirfareFreshnessCardState = "checking" | "fresh" | "stale" | "error";

const MAX_CONCURRENT_FRESHNESS_CHECKS = 4;

export function useAirfareFreshnessCards(sources: AirfareTravelSource[], enabled: boolean) {
  const [states, setStates] = useState<Record<string, AirfareFreshnessCardState>>({});
  const sequenceRef = useRef(0);
  const inFlightRef = useRef(new Map<string, Promise<boolean>>());
  const sourceKey = useMemo(
    () => sources.map((source) => identity(source)).sort().join("|"),
    [sources],
  );

  const check = useCallback(async (source: AirfareTravelSource): Promise<boolean> => {
    if (!enabled) return false;
    const key = identity(source);
    const existing = inFlightRef.current.get(key);
    if (existing) return existing;

    setStates((current) => ({ ...current, [key]: "checking" }));
    const requestSequence = sequenceRef.current;
    const request = getAgentAirfareTravelFreshness(source)
      .then((freshness) => {
        const isFresh = freshness.isFresh;
        if (requestSequence === sequenceRef.current) {
          setStates((current) => ({ ...current, [key]: isFresh ? "fresh" : "stale" }));
        }
        return isFresh;
      })
      .catch(() => {
        if (requestSequence === sequenceRef.current) {
          setStates((current) => ({ ...current, [key]: "error" }));
        }
        return false;
      })
      .finally(() => {
        if (inFlightRef.current.get(key) === request) inFlightRef.current.delete(key);
      });
    inFlightRef.current.set(key, request);
    return request;
  }, [enabled]);

  useEffect(() => {
    sequenceRef.current += 1;
    inFlightRef.current.clear();
    if (!enabled || !sources.length) {
      setStates({});
      return;
    }

    const uniqueSources = Array.from(new Map(sources.map((source) => [identity(source), source])).values());
    let cancelled = false;
    let next = 0;
    const worker = async () => {
      while (!cancelled) {
        const source = uniqueSources[next++];
        if (!source) return;
        await check(source);
      }
    };
    void Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_FRESHNESS_CHECKS, uniqueSources.length) }, worker));
    return () => {
      cancelled = true;
      sequenceRef.current += 1;
    };
  }, [check, enabled, sourceKey, sources]);

  return {
    stateFor: (source: AirfareTravelSource) => states[identity(source)] ?? "checking",
    refresh: check,
  };
}

export function airfareFreshnessIdentity(source: AirfareTravelSource) {
  return identity(source);
}

function identity(source: AirfareTravelSource) {
  return `${source.sourceTravelType}:${source.sourceTravelId}`;
}
