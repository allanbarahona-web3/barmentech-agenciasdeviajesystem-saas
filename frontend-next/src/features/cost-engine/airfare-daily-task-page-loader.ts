export const AIRFARE_DAILY_TASK_PAGE_SIZE = 20;

type AirfareDailyTaskSource = {
  sourceTravelType: "TRAVEL_PACKAGE" | "INTERNAL_TRIP";
  sourceTravelId: string;
};

export type AirfareDailyTaskPage<T> = {
  tasks: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export function nearestAirfareDailyTaskPage(requestedPage: number, totalPages: number) {
  return Math.max(1, Math.min(Math.max(1, requestedPage), Math.max(1, totalPages)));
}

/**
 * Fetches a requested page while ensuring a response superseded by newer
 * navigation cannot be rendered. If an update removes the last item on a
 * page, it retries the nearest remaining page.
 */
export function createAirfareDailyTaskPageLoader<T>(
  listPage: (page: number, pageSize: number, tripName?: string, source?: AirfareDailyTaskSource) => Promise<AirfareDailyTaskPage<T>>,
) {
  let latestRequest = 0;

  return {
    async load(requestedPage: number, tripName?: string, source?: AirfareDailyTaskSource): Promise<AirfareDailyTaskPage<T> | null> {
      const requestId = ++latestRequest;
      let page = Math.max(1, requestedPage);

      while (true) {
        const response = await listPage(page, AIRFARE_DAILY_TASK_PAGE_SIZE, tripName, source);
        if (requestId !== latestRequest) return null;

        const nearestPage = nearestAirfareDailyTaskPage(page, response.totalPages);
        if (nearestPage === page) return response;
        page = nearestPage;
      }
    },
    invalidate() {
      latestRequest += 1;
    },
  };
}
