type DatedItineraryItem = { date: string };

const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Orders valid date-only itinerary entries for rendering without mutating form
 * state. Equal dates retain their existing array order; undated entries remain
 * in their original slots.
 */
export function contractItineraryForDisplay<T extends DatedItineraryItem>(
  itinerary: readonly T[],
): T[] {
  const dated = itinerary
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => CALENDAR_DATE_PATTERN.test(item.date))
    .sort((left, right) => {
      if (left.item.date < right.item.date) return -1;
      if (left.item.date > right.item.date) return 1;
      return left.index - right.index;
    });

  let nextDatedIndex = 0;
  return itinerary.map((item) =>
    CALENDAR_DATE_PATTERN.test(item.date) ? dated[nextDatedIndex++].item : item,
  );
}
