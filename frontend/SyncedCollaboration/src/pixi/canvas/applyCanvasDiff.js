import { Assets, Sprite, Graphics } from "pixi.js";

function safeJsonEqual(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function destroyDisplayObject(obj) {
  if (!obj) return;
  if (obj.__cropMask) {
    obj.__cropMask.destroy();
    obj.__cropMask = null;
  }
  if (obj.mask === obj.__cropMask) {
    obj.mask = null;
  }
  obj.destroy();
}

function getStageObjectMap({
  app,
  selectionBoxRef,
  transformerRef,
  handlesRef,
  crophandlesRef,
  remoteSelectionsRef,
}) {
  const selection = selectionBoxRef?.current;
  const transformer = transformerRef?.current;
  const handles = handlesRef?.current;
  const cropHandles = crophandlesRef?.current;

  const ignore = new Set();
  if (selection) ignore.add(selection);
  if (transformer) ignore.add(transformer);
  Object.values(handles || {}).forEach((h) => ignore.add(h));
  Object.values(cropHandles || {}).forEach((h) => ignore.add(h));

  // Ignore remote presence overlays (ephemeral)
  remoteSelectionsRef?.current?.forEach(({ box, label }) => {
    if (box) ignore.add(box);
    if (label) ignore.add(label);
  });

  const map = new Map();
  for (const child of app.stage.children) {
    if (ignore.has(child)) continue;
    if (child?.__isCropMask) continue;
    if (child instanceof Sprite || child instanceof Graphics) {
      if (child._id) map.set(child._id, child);
    }
  }
  return map;
}

function applyCropState(displayObj, cropBounds, applyCrop) {
  if (cropBounds) {
    displayObj.__cropBounds = cropBounds;
    applyCrop(displayObj, cropBounds);
  } else if (displayObj.__cropMask || displayObj.__cropBounds) {
    if (displayObj.__cropMask) {
      displayObj.__cropMask.destroy();
      displayObj.__cropMask = null;
    }
    if (displayObj.mask) displayObj.mask = null;
    displayObj.__cropBounds = null;
  }
  if (displayObj.__cropMask) {
    displayObj.__cropMask.position.set(displayObj.x, displayObj.y);
    displayObj.__cropMask.rotation = displayObj.rotation;
    displayObj.__cropMask.scale.set(displayObj.scale?.x || 1, displayObj.scale?.y || 1);
  }
}

function redrawGraphicIfNeeded(g, shapeType, baseWidth, baseHeight, fillColor) {
  const sizeW = baseWidth || 160;
  const sizeH = baseHeight || 160;
  const size = Math.min(sizeW, sizeH);
  const nextFill = fillColor != null ? fillColor : 0x60a5fa;

  const needsRedraw =
    g.__shapeType !== shapeType ||
    g.__baseWidth !== sizeW ||
    g.__baseHeight !== sizeH ||
    (g.__fillColor ?? null) !== (fillColor ?? null);

  if (!needsRedraw) return false;

  g.clear();
  if (shapeType === "rect") {
    g.rect(-size / 2, -size / 2, size, size);
  } else if (shapeType === "circle") {
    g.circle(0, 0, size / 2);
  } else if (shapeType === "triangle") {
    const half = size / 2;
    g.poly([0, -half, half, half, -half, half]);
  }
  g.fill(nextFill);
  g.__baseWidth = sizeW;
  g.__baseHeight = sizeH;
  g.__shapeType = shapeType;
  g.__fillColor = fillColor || null;
  g.__strokeWidth = 0;
  g.__strokeColor = 0x000000;
  return true;
}

/**
 * Apply the difference between the current stage and `nextCanvas` without recreating the entire canvas.
 * This function is authoritative-only:
 * - It never touches presence. Use `onObjectDeleted` to cleanup presence externally.
 * - It never mutates selection; caller can reselect if needed.
 */
export async function applyCanvasDiff({
  app,
  nextCanvas,
  getCurrentCanvasState, // () => {objects:[]}
  applyCrop,
  selectionBoxRef,
  transformerRef,
  handlesRef,
  crophandlesRef,
  remoteSelectionsRef,
  wirePointerDownForObject,
  onObjectDeleted,
}) {
  if (!app) return { applied: false, skipped: true, changedIds: new Set(), deletedIds: new Set(), recreatedById: new Map() };

  // Clear case
  if (!nextCanvas) {
    const stageMap = getStageObjectMap({
      app,
      selectionBoxRef,
      transformerRef,
      handlesRef,
      crophandlesRef,
      remoteSelectionsRef,
    });
    const deletedIds = new Set();
    for (const [id, obj] of stageMap.entries()) {
      destroyDisplayObject(obj);
      deletedIds.add(id);
      onObjectDeleted?.(id);
    }
    return { applied: true, cleared: true, skipped: false, changedIds: deletedIds, deletedIds, recreatedById: new Map() };
  }

  const nextObjects = Array.isArray(nextCanvas.objects) ? nextCanvas.objects : [];

  // Skip application if identical (normalized)
  if (nextObjects.length > 0) {
    const currentState = getCurrentCanvasState?.();
    const currentObjects = Array.isArray(currentState?.objects) ? currentState.objects : [];
    if (nextObjects.length === currentObjects.length) {
      const normalize = (objs) =>
        objs
          .map((obj) => ({
            type: obj.type,
            id: obj.id,
            x: Math.round(obj.x * 100) / 100,
            y: Math.round(obj.y * 100) / 100,
            rotation: Math.round(obj.rotation * 1000) / 1000,
            scaleX: Math.round(obj.scaleX * 100) / 100,
            scaleY: Math.round(obj.scaleY * 100) / 100,
            src: obj.src,
            shapeType: obj.shapeType,
            fillColor: obj.fillColor,
            cropBounds: obj.cropBounds,
          }))
          .sort((a, b) => (a.id || "").localeCompare(b.id || ""));

      if (safeJsonEqual(normalize(nextObjects), normalize(currentObjects))) {
        return { applied: false, skipped: true, changedIds: new Set(), deletedIds: new Set(), recreatedById: new Map() };
      }
    }
  }

  const stageMap = getStageObjectMap({
    app,
    selectionBoxRef,
    transformerRef,
    handlesRef,
    crophandlesRef,
    remoteSelectionsRef,
  });

  const desiredIds = new Set(nextObjects.map((o) => o?.id).filter(Boolean));
  const changedIds = new Set();
  const deletedIds = new Set();
  const recreatedById = new Map(); // id -> newObj

  // Remove objects that no longer exist
  for (const [id, obj] of stageMap.entries()) {
    if (!desiredIds.has(id)) {
      destroyDisplayObject(obj);
      deletedIds.add(id);
      changedIds.add(id);
      onObjectDeleted?.(id);
    }
  }

  // Upsert objects
  for (const obj of nextObjects) {
    if (!obj) continue;
    const id = obj.id;
    const existing = id ? stageMap.get(id) : null;

    if (obj.type === "sprite" && obj.src) {
      const needsRecreate =
        !existing ||
        !(existing instanceof Sprite) ||
        (existing instanceof Sprite && existing.__src && existing.__src !== obj.src);

      let sprite = existing;
      if (needsRecreate) {
        if (existing) destroyDisplayObject(existing);
        try {
          const texture = await Assets.load(obj.src);
          sprite = new Sprite(texture);
          sprite._id = id || crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
          sprite.eventMode = "static";
          sprite.cursor = "pointer";
          sprite.anchor.set(0.5);
          sprite.__src = obj.src;
          sprite.__baseWidth = obj.baseWidth || texture.width;
          sprite.__baseHeight = obj.baseHeight || texture.height;
          wirePointerDownForObject(sprite);
          sprite.visible = true;
          app.stage.addChild(sprite);
          stageMap.set(sprite._id, sprite);
          recreatedById.set(sprite._id, sprite);
          changedIds.add(sprite._id);
        } catch (err) {
          console.error("applyCanvasDiff: failed to load sprite texture", err);
          continue;
        }
      }

      const prev = {
        x: sprite.x,
        y: sprite.y,
        r: sprite.rotation,
        sx: sprite.scale?.x,
        sy: sprite.scale?.y,
        crop: sprite.__cropBounds,
      };

      sprite.x = obj.x ?? sprite.x;
      sprite.y = obj.y ?? sprite.y;
      sprite.rotation = obj.rotation ?? sprite.rotation;
      sprite.scale.set(obj.scaleX ?? 1, obj.scaleY ?? 1);
      sprite.__baseWidth = obj.baseWidth || sprite.__baseWidth || sprite.texture?.width;
      sprite.__baseHeight = obj.baseHeight || sprite.__baseHeight || sprite.texture?.height;
      applyCropState(sprite, obj.cropBounds || null, applyCrop);

      const changed =
        prev.x !== sprite.x ||
        prev.y !== sprite.y ||
        prev.r !== sprite.rotation ||
        prev.sx !== sprite.scale?.x ||
        prev.sy !== sprite.scale?.y ||
        !safeJsonEqual(prev.crop || null, sprite.__cropBounds || null);
      if (changed) changedIds.add(sprite._id);
    } else if (obj.type === "graphic" && obj.shapeType) {
      const needsRecreate = !existing || !(existing instanceof Graphics);
      let g = existing;
      if (needsRecreate) {
        if (existing) destroyDisplayObject(existing);
        g = new Graphics();
        g._id = id || crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
        g.eventMode = "static";
        g.cursor = "pointer";
        wirePointerDownForObject(g);
        g.visible = true;
        app.stage.addChild(g);
        stageMap.set(g._id, g);
        recreatedById.set(g._id, g);
        changedIds.add(g._id);
      }

      const prev = {
        x: g.x,
        y: g.y,
        r: g.rotation,
        sx: g.scale?.x,
        sy: g.scale?.y,
        crop: g.__cropBounds,
      };

      const didRedraw = redrawGraphicIfNeeded(g, obj.shapeType, obj.baseWidth, obj.baseHeight, obj.fillColor);
      g.x = obj.x ?? g.x;
      g.y = obj.y ?? g.y;
      g.rotation = obj.rotation ?? g.rotation;
      g.scale.set(obj.scaleX ?? 1, obj.scaleY ?? 1);
      applyCropState(g, obj.cropBounds || null, applyCrop);

      const changed =
        didRedraw ||
        prev.x !== g.x ||
        prev.y !== g.y ||
        prev.r !== g.rotation ||
        prev.sx !== g.scale?.x ||
        prev.sy !== g.scale?.y ||
        !safeJsonEqual(prev.crop || null, g.__cropBounds || null);
      if (changed) changedIds.add(g._id);
    }
  }

  return { applied: true, skipped: false, changedIds, deletedIds, recreatedById };
}

