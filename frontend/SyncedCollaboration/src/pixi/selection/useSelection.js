import { useRef, useState } from "react";
import { Graphics, Rectangle } from "pixi.js";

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
  sendGroupSelectionPresenceRef,
}) {
  const selectedSpriteRef = useRef(null);

  // Multi-select (logical) state:
  // - selectedIdsRef: stable set of selected ids
  // - selectedSpritesRef: stable id -> displayObject mapping for selected objects
  const selectedIdsRef = useRef(new Set());
  const selectedSpritesRef = useRef(new Map());
  const [selectedIds, setSelectedIds] = useState([]);

  const [selectedId, setSelectedId] = useState(null);
  const [selectedIsGraphic, setSelectedIsGraphic] = useState(false);

  const syncSelectedIdsState = () => {
    setSelectedIds(Array.from(selectedIdsRef.current));
  };

  const isGroupSelection = () => {
    const map = selectedSpritesRef.current;
    return map && map.size > 1;
  };

  const getLocalRect = (obj) => {
    if (!obj) return null;
    if (obj.__cropBounds) return obj.__cropBounds;
    const base = getBaseSize(obj);
    return { left: -base.w / 2, right: base.w / 2, top: -base.h / 2, bottom: base.h / 2 };
  };

  const computeGroupAabbWorld = () => {
    const sprites = selectedSpritesRef.current;
    if (!sprites || sprites.size === 0) return null;

    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;

    for (const obj of sprites.values()) {
      if (!obj) continue;
      const r = getLocalRect(obj);
      if (!r) continue;
      const corners = [
        obj.toGlobal({ x: r.left, y: r.top }),
        obj.toGlobal({ x: r.right, y: r.top }),
        obj.toGlobal({ x: r.left, y: r.bottom }),
        obj.toGlobal({ x: r.right, y: r.bottom }),
      ];
      for (const p of corners) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }

    if (!Number.isFinite(minX)) return null;
    return { minX, minY, maxX, maxY };
  };

  const computeGroupOverlayBaseline = () => {
    const aabb = computeGroupAabbWorld();
    if (!aabb) return null;
    return {
      cornersWorld: [
        { x: aabb.minX, y: aabb.minY },
        { x: aabb.maxX, y: aabb.minY },
        { x: aabb.maxX, y: aabb.maxY },
        { x: aabb.minX, y: aabb.maxY },
      ],
    };
  };

  const updateSelectionBox = () => {
    const selection = selectionBoxRef.current;
    if (!selection) return;

    selection.clear();

    // GROUP: draw an axis-aligned world-space AABB around all selected objects
    if (isGroupSelection()) {
      const aabb = computeGroupAabbWorld();
      if (!aabb) {
        selection.visible = false;
        return;
      }

      const w = Math.max(1, aabb.maxX - aabb.minX);
      const h = Math.max(1, aabb.maxY - aabb.minY);

      selection.position.set(0, 0);
      selection.rotation = 0;
      selection.rect(aabb.minX, aabb.minY, w, h);
      selection.stroke({ width: 2, color: 0x22c55e, alpha: 1 });
      selection.visible = true;

      // Make the group box clickable/draggable (handled in useTransforms)
      selection.eventMode = "static";
      selection.cursor = "move";
      selection.hitArea = new Rectangle(aabb.minX, aabb.minY, w, h);
      return;
    }

    // SINGLE: legacy behavior (rotated box around primary)
    const sprite = selectedSpriteRef.current;
    if (!sprite) {
      selection.visible = false;
      return;
    }

    // ensure single selection box doesn't capture events
    selection.eventMode = "none";
    selection.cursor = "default";
    selection.hitArea = null;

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

    if (!transformer) {
      Object.values(handles || {}).forEach((h) => (h.visible = false));
      if (cropHandles) Object.values(cropHandles).forEach((h) => (h.visible = false));
      return;
    }

    // GROUP: transformer + handles based on group AABB (no crop handles)
    if (isGroupSelection()) {
      const aabb = computeGroupAabbWorld();
      if (!aabb) {
        transformer.visible = false;
        Object.values(handles || {}).forEach((h) => (h.visible = false));
        if (cropHandles) Object.values(cropHandles).forEach((h) => (h.visible = false));
        return;
      }

      const w = Math.max(1, aabb.maxX - aabb.minX);
      const h = Math.max(1, aabb.maxY - aabb.minY);
      const cx = aabb.minX + w / 2;
      const cy = aabb.minY + h / 2;

      transformer.clear();
      transformer.position.set(0, 0);
      transformer.rotation = 0;
      transformer.rect(aabb.minX, aabb.minY, w, h);
      transformer.stroke({ width: 2, color: 0x22c55e });
      transformer.visible = true;

      if (handles?.tl) handles.tl.position.set(aabb.minX, aabb.minY);
      if (handles?.tr) handles.tr.position.set(aabb.maxX, aabb.minY);
      if (handles?.bl) handles.bl.position.set(aabb.minX, aabb.maxY);
      if (handles?.br) handles.br.position.set(aabb.maxX, aabb.maxY);
      if (handles?.rot) handles.rot.position.set(cx, aabb.minY - 30);
      Object.values(handles || {}).forEach((h) => (h.visible = true));

      if (cropHandles) Object.values(cropHandles).forEach((h) => (h.visible = false));
      return;
    }

    if (!sprite) {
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
    selectedIdsRef.current = new Set();
    selectedSpritesRef.current = new Map();
    syncSelectedIdsState();
    setSelectedId(null);
    setSelectedIsGraphic(false);

    if (selectionBoxRef.current) {
      selectionBoxRef.current.visible = false;
      selectionBoxRef.current.eventMode = "none";
      selectionBoxRef.current.cursor = "default";
      selectionBoxRef.current.hitArea = null;
    }
    if (transformerRef.current) transformerRef.current.visible = false;

    const handles = handlesRef.current;
    Object.values(handles || {}).forEach((h) => (h.visible = false));

    const cropHandles = crophandlesRef.current;
    if (cropHandles) Object.values(cropHandles).forEach((h) => (h.visible = false));

    if (broadcastPresence) clearOwnSelectionPresenceRef?.current?.();
  };

  //Single-select a sprite/graphic (primary selection).
  const selectSprite = (sprite) => {
    const id = sprite?._id || null;
    if (!sprite || !id) return;

    selectedSpriteRef.current = sprite;
    selectedIdsRef.current = new Set([id]);
    selectedSpritesRef.current = new Map([[id, sprite]]);
    syncSelectedIdsState();

    setSelectedId(id);
    setSelectedIsGraphic(sprite instanceof Graphics);
    updateSelectionBox();
    updateTransformer();
    sendSelectionPresenceRef?.current?.("select", { throttle: false });
  };

  /**
   * Toggle a sprite in the multi-selection set.
   * - If this becomes empty, clears selection.
   * - If primary is removed, picks another selected sprite as primary.
   */
  const toggleSelectSprite = (sprite) => {
    const id = sprite?._id || null;
    if (!sprite || !id) return;

    const ids = new Set(selectedIdsRef.current);
    const sprites = new Map(selectedSpritesRef.current);

    if (ids.has(id)) {
      ids.delete(id);
      sprites.delete(id);
    } else {
      ids.add(id);
      sprites.set(id, sprite);
    }

    selectedIdsRef.current = ids;
    selectedSpritesRef.current = sprites;
    syncSelectedIdsState();

    if (ids.size === 0) {
      clearSelection({ broadcastPresence: true });
      return;
    }

    // Ensure we always have a valid primary selection.
    const primary = selectedSpriteRef.current;
    const primaryId = primary?._id || null;
    if (!primaryId || !ids.has(primaryId)) {
      const nextPrimary = sprites.values().next().value || null;
      selectedSpriteRef.current = nextPrimary;
      setSelectedId(nextPrimary?._id || null);
      setSelectedIsGraphic(nextPrimary instanceof Graphics);
    }

    // Keep overlays aligned to the group/primary.
    updateSelectionBox();
    updateTransformer();

    // Broadcast presence:
    // - group: emit group "idle" presence with overlay baseline (so others see it immediately)
    // - single: use legacy single selection presence
    if (sprites.size > 1) {
      sendGroupSelectionPresenceRef?.current?.(
        "idle",
        {
          selection: { kind: "multi", objectIds: Array.from(ids) },
          overlay: computeGroupOverlayBaseline(),
        },
        { throttle: false }
      );
    } else {
      sendSelectionPresenceRef?.current?.("select", { throttle: false });
    }
  };

  /**
   * Called when an authoritative server update deletes an object that we may have selected.
   * Keeps local selection state consistent and broadcasts updated presence.
   */
  const pruneSelectionForDeletedId = (deletedId, { broadcastPresence = true } = {}) => {
    if (!deletedId) return;
    const ids = new Set(selectedIdsRef.current);
    const sprites = new Map(selectedSpritesRef.current);

    if (!ids.has(deletedId)) return;

    ids.delete(deletedId);
    sprites.delete(deletedId);

    selectedIdsRef.current = ids;
    selectedSpritesRef.current = sprites;
    syncSelectedIdsState();

    if (ids.size === 0) {
      clearSelection({ broadcastPresence });
      return;
    }

    // Ensure primary is still valid
    const primary = selectedSpriteRef.current;
    const primaryId = primary?._id || null;
    if (!primaryId || !ids.has(primaryId)) {
      const nextPrimary = sprites.values().next().value || null;
      selectedSpriteRef.current = nextPrimary;
      setSelectedId(nextPrimary?._id || null);
      setSelectedIsGraphic(nextPrimary instanceof Graphics);
    }

    updateSelectionBox();
    updateTransformer();

    if (!broadcastPresence) return;

    if (sprites.size > 1) {
      sendGroupSelectionPresenceRef?.current?.(
        "idle",
        {
          selection: { kind: "multi", objectIds: Array.from(ids) },
          overlay: computeGroupOverlayBaseline(),
        },
        { throttle: false }
      );
    } else {
      sendSelectionPresenceRef?.current?.("select", { throttle: false });
    }
  };

  /**
   * Called when authoritative diff recreates a Pixi object (e.g. sprite src change).
   * Updates refs so multi-select keeps pointing at the new instance.
   */
  const replaceSelectedObject = (id, newObj) => {
    if (!id || !newObj) return;
    const ids = selectedIdsRef.current;
    if (!ids?.has?.(id)) return;

    const sprites = new Map(selectedSpritesRef.current);
    sprites.set(id, newObj);
    selectedSpritesRef.current = sprites;

    const primary = selectedSpriteRef.current;
    if (primary?._id === id) {
      selectedSpriteRef.current = newObj;
      setSelectedId(id);
      setSelectedIsGraphic(newObj instanceof Graphics);
    }

    updateSelectionBox();
    updateTransformer();
  };

  return {
    selectedSpriteRef,
    selectedIdsRef,
    selectedSpritesRef,
    selectedIds,
    selectedId,
    selectedIsGraphic,
    setSelectedId,
    setSelectedIsGraphic,
    updateSelectionBox,
    updateTransformer,
    clearSelection,
    selectSprite,
    toggleSelectSprite,
    pruneSelectionForDeletedId,
    replaceSelectedObject,
  };
}

