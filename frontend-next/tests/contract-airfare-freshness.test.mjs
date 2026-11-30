import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  evaluateContractAirfareFreshness,
  isContractAirfareFreshnessRequired,
} from "../src/features/contracts-form/contract-airfare-freshness.ts";
import { createAirfareDailyTaskPageLoader } from "../src/features/cost-engine/airfare-daily-task-page-loader.ts";

const source = { sourceTravelType: "TRAVEL_PACKAGE", sourceTravelId: "package-a" };

function freshness(isFresh, pendingAirfareCount = isFresh ? 0 : 1) {
  return { ...source, businessDate: "2026-11-07", requiredAirfareCount: pendingAirfareCount, pendingAirfareCount, isFresh };
}

test("a stale exact trip stays blocked, while the final update unlocks only after refreshing authoritative price", async () => {
  const requested = [];
  let priceRefreshes = 0;

  const partial = await evaluateContractAirfareFreshness(source, async (received) => {
    requested.push(received);
    return freshness(false, 1);
  }, async () => { priceRefreshes += 1; });
  assert.equal(partial, "stale");
  assert.equal(priceRefreshes, 0);

  const final = await evaluateContractAirfareFreshness(source, async (received) => {
    requested.push(received);
    return freshness(true);
  }, async () => { priceRefreshes += 1; });
  assert.equal(final, "fresh");
  assert.equal(priceRefreshes, 1);
  assert.deepEqual(requested, [source, source]);
});

test("a trip with no required airfare passes the same server-authoritative check", async () => {
  const result = await evaluateContractAirfareFreshness(source, async () => ({
    ...freshness(true),
    requiredAirfareCount: 0,
    pendingAirfareCount: 0,
  }));
  assert.equal(result, "fresh");
});

test("a freshness-read failure can be retried without changing the selected trip", async () => {
  let attempts = 0;
  await assert.rejects(
    evaluateContractAirfareFreshness(source, async () => {
      attempts += 1;
      throw new Error("network unavailable");
    }),
    /network unavailable/,
  );
  const result = await evaluateContractAirfareFreshness(source, async (received) => {
    attempts += 1;
    assert.deepEqual(received, source);
    return freshness(true);
  });
  assert.equal(result, "fresh");
  assert.equal(attempts, 2);
});

test("the contextual dialog loader retains only the exact trip identity through paging and refresh", async () => {
  const requested = [];
  const loader = createAirfareDailyTaskPageLoader(async (page, pageSize, tripName, exactSource) => {
    requested.push({ page, pageSize, tripName, exactSource });
    return { tasks: [{ costComponentId: `fare-${page}` }], total: 2, page, pageSize, totalPages: 2 };
  });

  await loader.load(2, undefined, source);
  await loader.load(2, undefined, source);
  assert.deepEqual(requested, [
    { page: 2, pageSize: 20, tripName: undefined, exactSource: source },
    { page: 2, pageSize: 20, tripName: undefined, exactSource: source },
  ]);
});

test("archive freshness conflicts preserve entered form recovery through the stable backend code", () => {
  assert.equal(isContractAirfareFreshnessRequired({ code: "CONTRACT_AIRFARE_DAILY_FRESHNESS_REQUIRED" }), true);
  assert.equal(isContractAirfareFreshnessRequired(new Error("Conflict")), false);
});

test("both direct Contract routes use the shared freshness gate and the dialog receives its exact source", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const wizard = read("../src/features/contracts-form/wizard/ContractsWizard.tsx");
  const dialog = read("../src/features/cost-engine/airfare-daily-task-dialog.tsx");
  const freshness = read("../src/features/contracts-form/contract-airfare-freshness.ts");
  const contractsRoute = read("../src/app/contracts/page.tsx");
  const internalRoute = read("../src/app/internal-trips/[id]/book/page.tsx");
  assert.match(wizard, /ContractAirfareFreshnessGate/);
  assert.match(wizard, /source=\{airfareSource\}/);
  assert.match(freshness, /CONTRACT_AIRFARE_DAILY_FRESHNESS_REQUIRED/);
  assert.match(dialog, /activeSourceRef\.current = source \?\? undefined/);
  assert.match(dialog, /refreshTasks\(1, undefined, source \?\? undefined\)/);
  assert.match(contractsRoute, /<ContractsWizard/);
  assert.match(contractsRoute, /initialTravelPackageId=/);
  assert.match(internalRoute, /<ContractsWizard/);
  assert.match(internalRoute, /initialInternalTripId=/);
});

test("available-trip cards use exact-source freshness checks and suppress Contract creation for non-AGENT users", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const packages = read("../src/app/trips/page.tsx");
  const internalTrips = read("../src/app/internal-trips-available/page.tsx");
  const cardHook = read("../src/features/cost-engine/use-airfare-freshness-cards.ts");
  const contractsRoute = read("../src/app/contracts/page.tsx");
  const internalRoute = read("../src/app/internal-trips/[id]/book/page.tsx");

  assert.match(packages, /sourceTravelType: "TRAVEL_PACKAGE"/);
  assert.match(internalTrips, /sourceTravelType: 'INTERNAL_TRIP'/);
  assert.match(packages, /<AirfareFreshnessCardNotice/);
  assert.match(internalTrips, /<AirfareFreshnessCardNotice/);
  assert.match(packages, /if \(!isAgent\) return;/);
  assert.match(internalTrips, /if \(!isAgent\) return;/);
  assert.match(cardHook, /MAX_CONCURRENT_FRESHNESS_CHECKS = 4/);
  assert.match(cardHook, /inFlightRef/);
  assert.match(contractsRoute, /role !== "AGENT"/);
  assert.match(internalRoute, /role !== "AGENT"/);
});
