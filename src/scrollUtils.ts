/**
 * Programmatically scrolls an element into view and resolves once scrolling completes.
 * Uses the native scrollIntoView() Promise when supported, falling back to
 * `scrollend` + idle-scroll timeout in browsers where scrollIntoView() returns undefined.
 */
export function scrollIntoViewAsync(
  element: HTMLElement,
  options?: ScrollIntoViewOptions,
  scroller: Window | HTMLElement = window
): Promise<void> {
  const prefersReducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const resolvedOptions: ScrollIntoViewOptions = {
    block: "center",
    ...options,
    behavior: prefersReducedMotion ? "auto" : (options?.behavior ?? "smooth"),
  };

  const result = element.scrollIntoView(resolvedOptions) as unknown;

  // Feature detect: in supporting browsers, scrollIntoView() returns a Promise
  if (result instanceof Promise) {
    return result.then(() => undefined);
  }

  if (resolvedOptions.behavior === "auto" || resolvedOptions.behavior === "instant") {
    return Promise.resolve();
  }

  // Fallback for browsers where scrollIntoView() returns undefined
  return new Promise<void>((resolve) => {
    let timeoutId: number | undefined;

    const finish = () => {
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
      scroller.removeEventListener("scrollend", finish);
      scroller.removeEventListener("scroll", onScroll);
      resolve();
    };

    const onScroll = () => {
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
      timeoutId = window.setTimeout(finish, 100);
    };

    scroller.addEventListener("scrollend", finish, { once: true });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    timeoutId = window.setTimeout(finish, 120);
  });
}
