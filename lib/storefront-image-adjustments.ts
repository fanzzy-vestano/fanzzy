export type ImageAdjustments = { zoom: number; x: number; y: number; rotate: number };

export const normalizeImageAdjustments = (value: unknown): ImageAdjustments => {
  const source =
    value && typeof value === "object"
      ? (value as Partial<ImageAdjustments>)
      : {};
  const numberOr = (candidate: unknown, fallback: number) =>
    typeof candidate === "number" && Number.isFinite(candidate)
      ? candidate
      : fallback;
  return {
    zoom: Math.min(2, Math.max(1, numberOr(source.zoom, 1))),
    x: Math.min(50, Math.max(-50, numberOr(source.x, 0))),
    y: Math.min(50, Math.max(-50, numberOr(source.y, 0))),
    rotate: Math.min(180, Math.max(-180, numberOr(source.rotate, 0))),
  };
};

export const imageAdjustmentStyle = (value?: ImageAdjustments) => {
  const adjustments = normalizeImageAdjustments(value);
  const translation = adjustments.zoom - 1;
  return {
    objectPosition: "50% 50%",
    transform: `translate(${adjustments.x * translation}%, ${adjustments.y * translation}%) scale(${adjustments.zoom}) rotate(${adjustments.rotate}deg)`,
  };
};
