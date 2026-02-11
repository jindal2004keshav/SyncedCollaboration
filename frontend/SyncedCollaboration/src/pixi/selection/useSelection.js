import { useRef, useState } from "react";
import { Graphics } from "pixi.js";

/**
 * Local selection + overlay drawing (selection box + transformer + handles).
 *
 * This hook is intentionally "dumb": it draws based on current refs and does not
 * know about authoritative canvas sync.
 */
export function useSelection({
  selectionBoxRef,
  transformerRef,
  handlesRef,
  crophandlesRef,
  getBaseSize,
  // refs to avoid circular dependency with presence hook
  clearOwnSelectionPresenceRef,
  sendSelectionPresenceRef,
}) {
  const selectedSpriteRef = useRef(null);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedIsGraphic, setSelectedIsGraphic] = useState(false);

  const updateSelectionBox = () => {
    const sprite = selectedSpriteRef.current;
    const selection = selectionBoxRef.current;
    if (!sprite || !selection) return;

    selection.clear();

    let w, h, cxOff, cyOff;
    if (sprite.__cropBounds) {
      const crop = sprite.__cropBounds;
      const sx = sprite.scale?.x || 1;
      const sy = sprite.scale?.y || 1;
      w = (crop.right - crop.left) * sx;
      h = (crop.bottom - crop.top) * sy;
      cxOff = ((crop.left + crop.right) / 2) * sx;
      cyOff = ((crop.top + crop.bottom) / 2) * sy;
    } else {
      w = sprite.width;
      h = sprite.height;
      cxOff = 0;
      cyOff = 0;
    }

    selection.position.set(sprite.x, sprite.y);
    selection.rotation = sprite.rotation;
    selection.rect(cxOff - w / 2, cyOff - h / 2, w, h);
    selection.stroke({ width: 2, color: 0x22c55e, alpha: 1 });
    selection.visible = true;
  };

  const updateTransformer = () => {
    const sprite = selectedSpriteRef.current;
    const transformer = transformerRef.current;
    const handles = handlesRef.current;
    const cropHandles = crophandlesRef.current;

    if (!sprite || !transformer) {
      if (transformer) transformer.visible = false;
      Object.values(handles || {}).forEach((h) => (h.visible = false));
      if (cropHandles) Object.values(cropHandles).forEach((h) => (h.visible = false));
      return;
    }

    transformer.clear();

    const base = getBaseSize(sprite);
    const scaleX = sprite.scale?.x || 1;
    const scaleY = sprite.scale?.y || 1;

    let cropBounds;
    let w, h, cxOff, cyOff;
    if (sprite.__cropBounds) {
      cropBounds = sprite.__cropBounds;
      w = (cropBounds.right - cropBounds.left) * scaleX;
      h = (cropBounds.bottom - cropBounds.top) * scaleY;
      cxOff = ((cropBounds.left + cropBounds.right) / 2) * scaleX;
      cyOff = ((cropBounds.top + cropBounds.bottom) / 2) * scaleY;
    } else {
      w = sprite.width;
      h = sprite.height;
      cxOff = 0;
      cyOff = 0;
      cropBounds = {
        left: -base.w / 2,
        right: base.w / 2,
        top: -base.h / 2,
        bottom: base.h / 2,
      };
    }

    transformer.position.set(sprite.x, sprite.y);
    transformer.rotation = sprite.rotation;
    transformer.rect(cxOff - w / 2, cyOff - h / 2, w, h);
    transformer.stroke({ width: 2, color: 0x22c55e });
    transformer.visible = true;

    const cos = Math.cos(sprite.rotation);
    const sin = Math.sin(sprite.rotation);
    const cx = sprite.x;
    const cy = sprite.y;

    const localCorners = {
      tl: { x: cxOff - w / 2, y: cyOff - h / 2 },
      tr: { x: cxOff + w / 2, y: cyOff - h / 2 },
      bl: { x: cxOff - w / 2, y: cyOff + h / 2 },
      br: { x: cxOff + w / 2, y: cyOff + h / 2 },
      rot: { x: cxOff, y: cyOff - h / 2 - 30 },
    };

    const cropMidX = ((cropBounds.left + cropBounds.right) * scaleX) / 2;
    const cropMidY = ((cropBounds.top + cropBounds.bottom) * scaleY) / 2;
    const localCropHandles = {
      l: { x: cropBounds.left * scaleX, y: cropMidY },
      r: { x: cropBounds.right * scaleX, y: cropMidY },
      t: { x: cropMidX, y: cropBounds.top * scaleY },
      b: { x: cropMidX, y: cropBounds.bottom * scaleY },
    };

    const transformPoint = (local) => ({
      x: cx + local.x * cos - local.y * sin,
      y: cy + local.x * sin + local.y * cos,
    });

    const tlWorld = transformPoint(localCorners.tl);
    const trWorld = transformPoint(localCorners.tr);
    const blWorld = transformPoint(localCorners.bl);
    const brWorld = transformPoint(localCorners.br);
    const rotWorld = transformPoint(localCorners.rot);

    if (handles?.tl) handles.tl.position.set(tlWorld.x, tlWorld.y);
    if (handles?.tr) handles.tr.position.set(trWorld.x, trWorld.y);
    if (handles?.bl) handles.bl.position.set(blWorld.x, blWorld.y);
    if (handles?.br) handles.br.position.set(brWorld.x, brWorld.y);
    if (handles?.rot) handles.rot.position.set(rotWorld.x, rotWorld.y);
    Object.values(handles || {}).forEach((h) => (h.visible = true));

    if (cropHandles) {
      const lWorld = transformPoint(localCropHandles.l);
      const rWorld = transformPoint(localCropHandles.r);
      const tWorld = transformPoint(localCropHandles.t);
      const bWorld = transformPoint(localCropHandles.b);
      cropHandles.l.position.set(lWorld.x, lWorld.y);
      cropHandles.r.position.set(rWorld.x, rWorld.y);
      cropHandles.t.position.set(tWorld.x, tWorld.y);
      cropHandles.b.position.set(bWorld.x, bWorld.y);
      cropHandles.l.rotation = sprite.rotation;
      cropHandles.r.rotation = sprite.rotation;
      cropHandles.t.rotation = sprite.rotation;
      cropHandles.b.rotation = sprite.rotation;
      Object.values(cropHandles).forEach((h) => (h.visible = true));
    }

    if (sprite.__cropMask) {
      sprite.__cropMask.position.set(sprite.x, sprite.y);
      sprite.__cropMask.rotation = sprite.rotation;
      sprite.__cropMask.scale.set(sprite.scale?.x || 1, sprite.scale?.y || 1);
    }
  };

  const clearSelection = ({ broadcastPresence = true } = {}) => {
    selectedSpriteRef.current = null;
    setSelectedId(null);
    setSelectedIsGraphic(false);

    if (selectionBoxRef.current) selectionBoxRef.current.visible = false;
    if (transformerRef.current) transformerRef.current.visible = false;

    const handles = handlesRef.current;
    Object.values(handles || {}).forEach((h) => (h.visible = false));

    const cropHandles = crophandlesRef.current;
    if (cropHandles) Object.values(cropHandles).forEach((h) => (h.visible = false));

    if (broadcastPresence) clearOwnSelectionPresenceRef?.current?.();
  };

  const selectSprite = (sprite) => {
    selectedSpriteRef.current = sprite;
    setSelectedId(sprite?._id || null);
    setSelectedIsGraphic(sprite instanceof Graphics);
    updateSelectionBox();
    sendSelectionPresenceRef?.current?.("select", { throttle: false });
  };

  return {
    selectedSpriteRef,
    selectedId,
    selectedIsGraphic,
    setSelectedId,
    setSelectedIsGraphic,
    updateSelectionBox,
    updateTransformer,
    clearSelection,
    selectSprite,
  };
}

