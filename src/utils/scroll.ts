/** Keeps `item` visible inside `container` by adjusting only `container.scrollTop` (never scrolling outer viewports). */
export function scrollItemIntoContainer(container: HTMLElement | null | undefined, item: HTMLElement | null | undefined): void {
  if (!container || !item) return;
  const itemRect = item.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  if (containerRect.height === 0 && container.clientHeight === 0) return;
  const topDelta = itemRect.top - containerRect.top;
  const bottomDelta = itemRect.bottom - containerRect.bottom;
  if (topDelta < 0) {
    container.scrollTop += topDelta;
  } else if (bottomDelta > 0) {
    container.scrollTop += bottomDelta;
  }
}
