export interface ViewportMetrics {
  top: number;
  floor: number;
}

export function scrollMetrics(element: HTMLElement): ViewportMetrics {
  return {
    top: element.scrollTop,
    floor: Math.max(0, element.scrollHeight - element.clientHeight),
  };
}

export class ScrollFollow {
  private target: number | null = null;
  private sampledTop: number | undefined;
  private following: boolean;
  private readonly threshold: number;

  constructor(following: boolean, threshold: number) {
    this.following = following;
    this.threshold = threshold;
  }

  get active(): boolean {
    return this.following;
  }

  setFollowing(active: boolean): void {
    this.following = active;
    if (!active) this.target = null;
  }

  sample(
    metrics: ViewportMetrics,
    movedByReader = this.sampledTop === undefined ||
      Math.abs(metrics.top - this.sampledTop) > 0.5,
  ): boolean {
    this.sampledTop = metrics.top;
    if (this.target === null && movedByReader) {
      this.following = Math.abs(metrics.floor - metrics.top) <= this.threshold;
    }
    return this.active;
  }

  settle(metrics: ViewportMetrics): boolean {
    const target = this.target;
    this.target = null;
    return this.sample(
      metrics,
      target === null
        ? undefined
        : Math.abs(metrics.top - Math.min(target, metrics.floor)) >
            this.threshold,
    );
  }

  jump(element: HTMLElement, metrics: ViewportMetrics, top: number): void {
    const animated = this.target !== null;
    this.target = null;
    const target = Math.max(0, Math.min(metrics.floor, top));
    if (animated) element.scrollTo({ top: target, behavior: "instant" });
    else if (target !== metrics.top) element.scrollTop = target;
    this.sampledTop = element.scrollTop;
    this.following =
      Math.abs(metrics.floor - element.scrollTop) <= this.threshold;
  }

  toBottom(
    element: HTMLElement,
    behavior: "instant" | "smooth" = "instant",
  ): void {
    const metrics = scrollMetrics(element);
    this.following = true;
    if (metrics.top === metrics.floor) {
      this.jump(element, metrics, metrics.floor);
      return;
    }
    if (behavior === "instant" && this.target !== null) {
      if (this.target !== metrics.floor) {
        this.target = metrics.floor;
        element.scrollTo({ top: metrics.floor, behavior: "smooth" });
      }
      return;
    }
    if (
      behavior === "instant" ||
      Math.abs(metrics.floor - metrics.top) <= this.threshold ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      this.jump(element, metrics, metrics.floor);
    } else if (this.target === null) {
      this.target = metrics.floor;
      element.scrollTo({ top: metrics.floor, behavior: "smooth" });
    }
  }

  interrupt(element: HTMLElement): void {
    if (this.target === null) return;
    this.target = null;
    this.sampledTop = element.scrollTop;
    element.scrollTo({ top: element.scrollTop, behavior: "instant" });
  }
}
