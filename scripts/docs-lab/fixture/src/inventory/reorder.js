export const DEFAULT_REORDER_POINT = 10;

export function needsReorder(availableQty, point = DEFAULT_REORDER_POINT) {
  return availableQty <= point;
}
