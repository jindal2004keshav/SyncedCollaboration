import { Sprite, Graphics } from "pixi.js";

/**
 * Serialize authoritative objects on stage to `{ objects: [...] }`.
 * Overlays (selection/transform handles/crop handles/presence overlays/crop masks) are ignored.
 */
export function getCanvasState({
  app,
  selectionBoxRef,
  transformerRef,
  handlesRef,
  crophandlesRef,
  remoteSelectionsRef,
}) {
  if (!app) return { objects: [] };

  const selection = selectionBoxRef?.current;
  const transformer = transformerRef?.current;
  const handles = handlesRef?.current;
  const cropHandles = crophandlesRef?.current;

  const ignore = new Set();
  if (selection) ignore.add(selection);
  if (transformer) ignore.add(transformer);
  Object.values(handles || {}).forEach((h) => ignore.add(h));
  Object.values(cropHandles || {}).forEach((h) => ignore.add(h));

  // Ignore remote presence overlays
  remoteSelectionsRef?.current?.forEach(({ box, label }) => {
    if (box) ignore.add(box);
    if (label) ignore.add(label);
  });

  const objects = [];
  for (const child of app.stage.children) {
    if (ignore.has(child)) continue;
    if (child?.__isCropMask) continue;

    const common = {
      id: child._id || null,
      x: child.x,
      y: child.y,
      rotation: child.rotation,
      scaleX: child.scale?.x ?? 1,
      scaleY: child.scale?.y ?? 1,
      cropBounds: child.__cropBounds || null,
    };

    if (child instanceof Sprite) {
      objects.push({
        ...common,
        type: "sprite",
        src: child.__src || null,
        baseWidth: child.__baseWidth || child.texture?.width || null,
        baseHeight: child.__baseHeight || child.texture?.height || null,
      });
    } else if (child instanceof Graphics) {
      objects.push({
        ...common,
        type: "graphic",
        shapeType: child.__shapeType || null,
        fillColor: child.__fillColor || null,
        baseWidth: child.__baseWidth || null,
        baseHeight: child.__baseHeight || null,
      });
    } else {
      objects.push({ ...common, type: "unknown" });
    }
  }

  return { objects };
}

