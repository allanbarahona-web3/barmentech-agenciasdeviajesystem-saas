import assert from "node:assert/strict";
import test from "node:test";
import {
  AIRFARE_DAILY_TASK_PAGE_SIZE,
  createAirfareDailyTaskPageLoader,
} from "../src/features/cost-engine/airfare-daily-task-page-loader.ts";

function page(pageNumber, tasks, totalPages) {
  return {
    tasks,
    total: totalPages * AIRFARE_DAILY_TASK_PAGE_SIZE,
    page: pageNumber,
    pageSize: AIRFARE_DAILY_TASK_PAGE_SIZE,
    totalPages,
  };
}

test("loads and exposes a fare beyond the first 20 tasks", async () => {
  const requested = [];
  const loader = createAirfareDailyTaskPageLoader(async (pageNumber, pageSize) => {
    requested.push([pageNumber, pageSize]);
    return pageNumber === 2
      ? page(2, [{ costComponentId: "fare-21", travelName: "Viaje página dos" }], 2)
      : page(1, [{ costComponentId: "fare-1", travelName: "Viaje página uno" }], 2);
  });

  const result = await loader.load(2);

  assert.deepEqual(requested, [[2, 20]]);
  assert.equal(result?.page, 2);
  assert.equal(result?.tasks[0].costComponentId, "fare-21");
});

test("after the final page-two fare is completed, reload returns page one", async () => {
  const requested = [];
  const loader = createAirfareDailyTaskPageLoader(async (pageNumber) => {
    requested.push(pageNumber);
    if (pageNumber === 2) return page(2, [], 1);
    return page(1, [{ costComponentId: "fare-1", travelName: "Viaje pendiente" }], 1);
  });

  const result = await loader.load(2);

  assert.deepEqual(requested, [2, 1]);
  assert.equal(result?.page, 1);
  assert.equal(result?.tasks[0].costComponentId, "fare-1");
});

test("a delayed earlier page cannot replace newer navigation", async () => {
  let resolveFirst;
  const firstResponse = new Promise((resolve) => { resolveFirst = resolve; });
  const loader = createAirfareDailyTaskPageLoader((pageNumber) => (
    pageNumber === 1
      ? firstResponse
      : Promise.resolve(page(2, [{ costComponentId: "fare-21" }], 2))
  ));

  const first = loader.load(1);
  const second = loader.load(2);
  assert.equal((await second)?.page, 2);

  resolveFirst(page(1, [{ costComponentId: "fare-1" }], 2));
  assert.equal(await first, null);
});

test("finds a normally page-two trip on filtered page one without local filtering", async () => {
  const requested = [];
  const loader = createAirfareDailyTaskPageLoader(async (pageNumber, pageSize, tripName) => {
    requested.push([pageNumber, pageSize, tripName]);
    return tripName === "Objetivo"
      ? page(1, [{ costComponentId: "fare-21", travelName: "Objetivo" }], 1)
      : page(pageNumber, [{ costComponentId: "fare-1", travelName: "Otro viaje" }], 2);
  });

  const result = await loader.load(1, "Objetivo");

  assert.deepEqual(requested, [[1, 20, "Objetivo"]]);
  assert.equal(result?.tasks[0].costComponentId, "fare-21");
});

test("paging and a registration refresh retain the active trip query", async () => {
  const requested = [];
  const loader = createAirfareDailyTaskPageLoader(async (pageNumber, pageSize, tripName) => {
    requested.push([pageNumber, pageSize, tripName]);
    return page(pageNumber, [{ costComponentId: `fare-${pageNumber}` }], 2);
  });

  await loader.load(2, "Europa");
  await loader.load(2, "Europa");

  assert.deepEqual(requested, [[2, 20, "Europa"], [2, 20, "Europa"]]);
});

test("clearing a no-match query restores the unfiltered page-one results", async () => {
  const requested = [];
  const loader = createAirfareDailyTaskPageLoader(async (pageNumber, pageSize, tripName) => {
    requested.push([pageNumber, pageSize, tripName]);
    return tripName === "Sin coincidencias"
      ? page(1, [], 0)
      : page(1, [{ costComponentId: "fare-1", travelName: "Viaje pendiente" }], 2);
  });

  const noMatches = await loader.load(1, "Sin coincidencias");
  const unfiltered = await loader.load(1, undefined);

  assert.deepEqual(noMatches?.tasks, []);
  assert.equal(unfiltered?.tasks[0].costComponentId, "fare-1");
  assert.deepEqual(requested, [[1, 20, "Sin coincidencias"], [1, 20, undefined]]);
});
