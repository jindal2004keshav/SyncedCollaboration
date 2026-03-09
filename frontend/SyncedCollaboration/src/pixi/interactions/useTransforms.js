import { useEffect, useRef } from "react";

/**
 * Wires up Pixi stage/handle interactions (drag/resize/rotate/crop) and ticker updates.
 * Assumes overlays/handles already exist on stage.
 */
export function useTransforms({
  app,
  selectionBoxRef,
  selectedSpriteRef,
  // Optional multi-select inputs (added for group transforms)
  selectedIdsRef,
  selectedSpritesRef,
  handlesRef,
  crophandlesRef,
  transformRef,
  dragStateRef,
  getBaseSize,
  applyCrop,
  clearSelection,
  deleteSelected,
  emitCanvasChange,
  sendSelectionPresence,
  // Optional: emit group presence payloads (objectIds + single delta transform)
  sendGroupSelectionPresence,
  updateSelectionBox,
  updateTransformer,
}) {
  const tickerFnRef = useRef(null);

  useEffect(() => {
    if (!app) return;

    const t = transformRef.current;

    const getSelectedObjects = () => {
      const map = selectedSpritesRef?.current;
      if (map && map.size > 0) return Array.from(map.values()).filter(Boolean);
      const single = selectedSpriteRef.current;
      return single ? [single] : [];
    };

    const isGroupSelected = () => {
      const ids = selectedIdsRef?.current;
      if (ids && ids.size > 1) return true;
      const map = selectedSpritesRef?.current;
      if (map && map.size > 1) return true;
      return false;
    };

    const emitPresence = (mode, payload, { throttle = true } = {}) => {
      // Group presence emitter preferred; fallback to legacy single-object emitter.
      if (payload && sendGroupSelectionPresence) {
        return sendGroupSelectionPresence(mode, payload, { throttle });
      }
      return sendSelectionPresence?.(mode, { throttle });
    };

    const getObjectCropRectLocal = (obj) => {
      const base = getBaseSize(obj);
      const crop = obj.__cropBounds || {
        left: -base.w / 2,
        right: base.w / 2,
        top: -base.h / 2,
        bottom: base.h / 2,
      };
      return crop;
    };

    const getGroupPivotWorld = (objects) => {
      // Compute group AABB in world-space based on each object's crop/local rect corners.
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;

      for (const obj of objects) {
        const crop = getObjectCropRectLocal(obj);
        const corners = [
          obj.toGlobal({ x: crop.left, y: crop.top }),
          obj.toGlobal({ x: crop.right, y: crop.top }),
          obj.toGlobal({ x: crop.left, y: crop.bottom }),
          obj.toGlobal({ x: crop.right, y: crop.bottom }),
        ];
        for (const p of corners) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }

      if (!Number.isFinite(minX)) return { x: 0, y: 0 };
      return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    };

    const computeGroupAabbWorld = (objects) => {
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;

      for (const obj of objects) {
        const crop = getObjectCropRectLocal(obj);
        const corners = [
          obj.toGlobal({ x: crop.left, y: crop.top }),
          obj.toGlobal({ x: crop.right, y: crop.top }),
          obj.toGlobal({ x: crop.left, y: crop.bottom }),
          obj.toGlobal({ x: crop.right, y: crop.bottom }),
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

    const getGroupOverlayBaseline = (objects) => {
      const aabb = computeGroupAabbWorld(objects);
      if (!aabb) return null;
      return {
        cornersWorld: [
          { x: aabb.minX, y: aabb.minY }, // tl
          { x: aabb.maxX, y: aabb.minY }, // tr
          { x: aabb.maxX, y: aabb.maxY }, // br
          { x: aabb.minX, y: aabb.maxY }, // bl
        ],
      };
    };

    // clicking empty stage => deselect
    const onStagePointerDown = () => clearSelection();
    app.stage.on("pointerdown", onStagePointerDown);

    // Keyboard delete
    const handleKeyDown = (e) => {
      if (e.key === "Delete" || e.key === "Backspace") deleteSelected();
    };
    window.addEventListener("keydown", handleKeyDown);

    // ---------- HANDLE EVENTS ----------
    const startResize = (handleKey, e) => {
      e.stopPropagation();

      const objects = getSelectedObjects();
      if (objects.length === 0) return;

      // GROUP: scale from group overlay bounds (fixed opposite corner)
      if (isGroupSelected()) {
        const aabb = computeGroupAabbWorld(objects);
        if (!aabb) return;

        const corners = {
          tl: { x: aabb.minX, y: aabb.minY },
          tr: { x: aabb.maxX, y: aabb.minY },
          bl: { x: aabb.minX, y: aabb.maxY },
          br: { x: aabb.maxX, y: aabb.maxY },
        };
        const opposite = { tl: "br", tr: "bl", bl: "tr", br: "tl" };
        const draggedWorldStart = corners[handleKey] || corners.br;
        const fixedWorld = corners[opposite[handleKey]] || corners.tl;

        const originalDx = draggedWorldStart.x - fixedWorld.x;
        const originalDy = draggedWorldStart.y - fixedWorld.y;
        const originalWorldDistance = Math.hypot(originalDx, originalDy) || 1;

        t.mode = "groupResize";
        t.handle = handleKey;
        t.start = {
          fixedWorld,
          draggedWorldStart,
          originalWorldDistance,
          lastScaleAbs: 1,
          lastSentScaleAbs: 1,
          objects: objects.map((obj) => ({
            id: obj._id,
            obj,
            x: obj.x,
            y: obj.y,
            rotation: obj.rotation,
            scaleX: obj.scale?.x ?? 1,
            scaleY: obj.scale?.y ?? 1,
          })),
        };

        emitPresence(
          "resize",
          {
            selection: { kind: "multi", objectIds: objects.map((o) => o._id).filter(Boolean) },
            delta: { kind: "scale", pivotWorld: fixedWorld, sx: 1, sy: 1 },
            overlay: getGroupOverlayBaseline(objects),
          },
          { throttle: false }
        );
        return;
      }

      // SINGLE
      const sprite = selectedSpriteRef.current;
      if (!sprite) return;

      const base = getBaseSize(sprite);
      const crop = sprite.__cropBounds || {
        left: -base.w / 2,
        right: base.w / 2,
        top: -base.h / 2,
        bottom: base.h / 2,
      };

      const corners = {
        tl: { x: crop.left, y: crop.top },
        tr: { x: crop.right, y: crop.top },
        bl: { x: crop.left, y: crop.bottom },
        br: { x: crop.right, y: crop.bottom },
      };

      const oppositeCorners = { tl: "br", tr: "bl", bl: "tr", br: "tl" };
      const draggedLocal = corners[handleKey];
      const fixedLocal = corners[oppositeCorners[handleKey]];

      const draggedWorld = sprite.toGlobal(draggedLocal);
      const fixedWorld = sprite.toGlobal(fixedLocal);

      t.mode = "resize";
      t.handle = handleKey;
      t.start = {
        spriteRotation: sprite.rotation,
        scaleX: sprite.scale.x,
        scaleY: sprite.scale.y,
        baseWidth: base.w,
        baseHeight: base.h,
        draggedWorldStart: draggedWorld,
        fixedWorld,
        fixedLocal: { ...fixedLocal },
        cropBounds: { ...crop },
      };
    };

    const startRotate = (e) => {
      e.stopPropagation();

      const objects = getSelectedObjects();
      if (objects.length === 0) return;

      // GROUP: rotate about group pivot (single delta transform broadcast)
      if (isGroupSelected()) {
        const aabb = computeGroupAabbWorld(objects);
        if (!aabb) return;
        const pivotWorld = { x: (aabb.minX + aabb.maxX) / 2, y: (aabb.minY + aabb.maxY) / 2 };
        const startAngle = Math.atan2(e.global.y - pivotWorld.y, e.global.x - pivotWorld.x);

        t.mode = "groupRotate";
        t.start = {
          pivotWorld,
          startAngle,
          lastDrot: 0,
          lastSentDrotAbs: 0,
          objects: objects.map((obj) => ({
            id: obj._id,
            obj,
            x: obj.x,
            y: obj.y,
            rotation: obj.rotation,
            scaleX: obj.scale?.x ?? 1,
            scaleY: obj.scale?.y ?? 1,
          })),
        };

        emitPresence(
          "rotate",
          {
            selection: { kind: "multi", objectIds: objects.map((o) => o._id).filter(Boolean) },
            delta: { kind: "rotate", pivotWorld, dRot: 0 },
            overlay: getGroupOverlayBaseline(objects),
          },
          { throttle: false }
        );
        return;
      }

      // SINGLE
      const sprite = selectedSpriteRef.current;
      if (!sprite) return;

      const base = getBaseSize(sprite);
      const crop = sprite.__cropBounds || {
        left: -base.w / 2,
        right: base.w / 2,
        top: -base.h / 2,
        bottom: base.h / 2,
      };
      const fixedLocal = {
        x: (crop.left + crop.right) / 2,
        y: (crop.top + crop.bottom) / 2,
      };
      const fixedWorld = sprite.toGlobal(fixedLocal);
      const startAngle = Math.atan2(e.global.y - fixedWorld.y, e.global.x - fixedWorld.x);

      t.mode = "rotate";
      t.start = {
        fixedWorld,
        fixedLocal,
        startAngle,
        rotation: sprite.rotation,
        scaleX: sprite.scale?.x || 1,
        scaleY: sprite.scale?.y || 1,
      };
    };

    const startCrop = (handleKey, e) => {
      e.stopPropagation();
      const sprite = selectedSpriteRef.current;
      if (!sprite) return;

      const base = getBaseSize(sprite);
      const currentCrop = sprite.__cropBounds || {
        left: -base.w / 2,
        right: base.w / 2,
        top: -base.h / 2,
        bottom: base.h / 2,
      };

      t.mode = "crop";
      t.handle = handleKey;
      t.start = {
        mouse: { x: e.global.x, y: e.global.y },
        spriteRotation: sprite.rotation,
        baseWidth: base.w,
        baseHeight: base.h,
        cropBounds: { ...currentCrop },
      };
    };

    // Bind handle pointerdowns
    handlesRef.current?.tl?.on("pointerdown", (e) => startResize("tl", e));
    handlesRef.current?.tr?.on("pointerdown", (e) => startResize("tr", e));
    handlesRef.current?.bl?.on("pointerdown", (e) => startResize("bl", e));
    handlesRef.current?.br?.on("pointerdown", (e) => startResize("br", e));
    handlesRef.current?.rot?.on("pointerdown", startRotate);

    crophandlesRef.current?.l?.on("pointerdown", (e) => startCrop("l", e));
    crophandlesRef.current?.r?.on("pointerdown", (e) => startCrop("r", e));
    crophandlesRef.current?.t?.on("pointerdown", (e) => startCrop("t", e));
    crophandlesRef.current?.b?.on("pointerdown", (e) => startCrop("b", e));

    // ---------- GLOBAL MOVE / UP ----------
    const onPointerMove = (e) => {
      const sprite = selectedSpriteRef.current;

      // GROUP rotate
      if (t.mode === "groupRotate" && t.start?.pivotWorld && Array.isArray(t.start.objects)) {
        const pivot = t.start.pivotWorld;
        const angle = Math.atan2(e.global.y - pivot.y, e.global.x - pivot.x);
        const dRotAbs = angle - t.start.startAngle;
        // NOTE: We send *incremental* deltas relative to the last *sent* value.
        // This avoids remote drift when presence emits are throttled/skipped.
        const lastSent = typeof t.start.lastSentDrotAbs === "number" ? t.start.lastSentDrotAbs : 0;
        let dRotInc = dRotAbs - lastSent;
        // Wrap-safe incremental delta (avoid +/-2π jumps across atan2 discontinuity)
        const twoPi = Math.PI * 2;
        dRotInc = ((dRotInc + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;

        const cos = Math.cos(dRotAbs);
        const sin = Math.sin(dRotAbs);

        for (const entry of t.start.objects) {
          const obj = entry.obj;
          if (!obj) continue;

          const vx = entry.x - pivot.x;
          const vy = entry.y - pivot.y;
          const rx = vx * cos - vy * sin;
          const ry = vx * sin + vy * cos;

          obj.x = pivot.x + rx;
          obj.y = pivot.y + ry;
          obj.rotation = (entry.rotation ?? 0) + dRotAbs;
        }

        // Only advance lastSent if we actually emitted (not throttled)
        const didSend = emitPresence("rotate", {
          selection: { kind: "multi", objectIds: t.start.objects.map((o) => o.id).filter(Boolean) },
          delta: { kind: "rotate", pivotWorld: pivot, dRot: dRotInc },
        });
        if (didSend) t.start.lastSentDrotAbs = dRotAbs;
        return;
      }

      // GROUP resize (uniform scale about pivot)
      if (t.mode === "groupResize" && t.start?.fixedWorld && Array.isArray(t.start.objects)) {
        const fixed = t.start.fixedWorld;
        const newDraggedWorld = { x: e.global.x, y: e.global.y };
        const worldDx = newDraggedWorld.x - fixed.x;
        const worldDy = newDraggedWorld.y - fixed.y;
        const newWorldDistance = Math.hypot(worldDx, worldDy) || 1;
        const scaleAbs = Math.max(0.05, newWorldDistance / (t.start.originalWorldDistance || 1));

        const lastSentAbs = typeof t.start.lastSentScaleAbs === "number" ? t.start.lastSentScaleAbs : 1;
        const scaleInc = lastSentAbs ? scaleAbs / lastSentAbs : scaleAbs;

        for (const entry of t.start.objects) {
          const obj = entry.obj;
          if (!obj) continue;

          obj.x = fixed.x + (entry.x - fixed.x) * scaleAbs;
          obj.y = fixed.y + (entry.y - fixed.y) * scaleAbs;
          obj.scale.set((entry.scaleX ?? 1) * scaleAbs, (entry.scaleY ?? 1) * scaleAbs);
        }

        const didSend = emitPresence("resize", {
          selection: { kind: "multi", objectIds: t.start.objects.map((o) => o.id).filter(Boolean) },
          delta: { kind: "scale", pivotWorld: fixed, sx: scaleInc, sy: scaleInc },
        });
        if (didSend) t.start.lastSentScaleAbs = scaleAbs;
        return;
      }

      // rotate
      if (t.mode === "rotate" && sprite) {
        const fw = t.start.fixedWorld;
        const fl = t.start.fixedLocal;
        const angle = Math.atan2(e.global.y - fw.y, e.global.x - fw.x);
        const newRot = t.start.rotation + (angle - t.start.startAngle);

        const sx = t.start.scaleX ?? sprite.scale?.x ?? 1;
        const sy = t.start.scaleY ?? sprite.scale?.y ?? 1;
        const cos = Math.cos(newRot);
        const sin = Math.sin(newRot);
        const scaledLocalX = fl.x * sx;
        const scaledLocalY = fl.y * sy;
        const rotatedX = scaledLocalX * cos - scaledLocalY * sin;
        const rotatedY = scaledLocalX * sin + scaledLocalY * cos;

        sprite.rotation = newRot;
        sprite.x = fw.x - rotatedX;
        sprite.y = fw.y - rotatedY;
        emitPresence("rotate");
        return;
      }

      // resize (uniform scaling, fixed opposite corner)
      if (t.mode === "resize" && sprite) {
        const start = t.start;
        const fixedWorld = start.fixedWorld;
        const newDraggedWorld = { x: e.global.x, y: e.global.y };

        const worldDx = newDraggedWorld.x - fixedWorld.x;
        const worldDy = newDraggedWorld.y - fixedWorld.y;
        const newWorldDistance = Math.sqrt(worldDx * worldDx + worldDy * worldDy);

        const originalDx = start.draggedWorldStart.x - fixedWorld.x;
        const originalDy = start.draggedWorldStart.y - fixedWorld.y;
        const originalWorldDistance = Math.sqrt(originalDx * originalDx + originalDy * originalDy);

        const scaleFactor = originalWorldDistance > 0 ? newWorldDistance / originalWorldDistance : 1;
        const newScale = Math.max(0.05, start.scaleX * scaleFactor);

        const cos = Math.cos(start.spriteRotation);
        const sin = Math.sin(start.spriteRotation);
        const scaledFixedLocalX = start.fixedLocal.x * newScale;
        const scaledFixedLocalY = start.fixedLocal.y * newScale;
        const rotatedX = scaledFixedLocalX * cos - scaledFixedLocalY * sin;
        const rotatedY = scaledFixedLocalX * sin + scaledFixedLocalY * cos;

        sprite.scale.set(newScale, newScale);
        sprite.x = fixedWorld.x - rotatedX;
        sprite.y = fixedWorld.y - rotatedY;
        emitPresence("resize");
        return;
      }

      // crop
      if (t.mode === "crop" && sprite) {
        const start = t.start;
        const currentScaleX = sprite.scale?.x || 1;
        const currentScaleY = sprite.scale?.y || 1;

        const cos = Math.cos(-start.spriteRotation);
        const sin = Math.sin(-start.spriteRotation);
        const worldDx = e.global.x - start.mouse.x;
        const worldDy = e.global.y - start.mouse.y;
        const rotatedDx = worldDx * cos - worldDy * sin;
        const rotatedDy = worldDx * sin + worldDy * cos;
        const localDx = rotatedDx / currentScaleX;
        const localDy = rotatedDy / currentScaleY;

        const crop = { ...start.cropBounds };
        const minSize = 20;

        if (t.handle === "l") {
          const newLeft = crop.left + localDx;
          if (newLeft < crop.right - minSize) crop.left = Math.max(-start.baseWidth / 2, newLeft);
        } else if (t.handle === "r") {
          const newRight = crop.right + localDx;
          if (newRight > crop.left + minSize) crop.right = Math.min(start.baseWidth / 2, newRight);
        } else if (t.handle === "t") {
          const newTop = crop.top + localDy;
          if (newTop < crop.bottom - minSize) crop.top = Math.max(-start.baseHeight / 2, newTop);
        } else if (t.handle === "b") {
          const newBottom = crop.bottom + localDy;
          if (newBottom > crop.top + minSize) crop.bottom = Math.min(start.baseHeight / 2, newBottom);
        }

        sprite.__cropBounds = crop;
        applyCrop(sprite, crop);
        emitPresence("crop");
        return;
      }

      // drag
      const drag = dragStateRef.current;
      if (drag.dragging && drag.target) {
        // GROUP drag: translate all selected objects by the same delta
        // NOTE: This requires the caller to NOT collapse multi-selection on click-drag.
        if (isGroupSelected() && Array.isArray(drag.groupStart)) {
          const dxAbs = e.global.x - drag.startX;
          const dyAbs = e.global.y - drag.startY;
          const lastSentDx = typeof drag.lastSentDxAbs === "number" ? drag.lastSentDxAbs : 0;
          const lastSentDy = typeof drag.lastSentDyAbs === "number" ? drag.lastSentDyAbs : 0;
          const dxInc = dxAbs - lastSentDx;
          const dyInc = dyAbs - lastSentDy;
          for (const entry of drag.groupStart) {
            const obj = entry.obj;
            if (!obj) continue;
            obj.x = entry.x + dxAbs;
            obj.y = entry.y + dyAbs;
          }

          const didSend = emitPresence("drag", {
            selection: { kind: "multi", objectIds: drag.groupStart.map((o) => o.id).filter(Boolean) },
            delta: { kind: "translate", dx: dxInc, dy: dyInc },
          });
          if (didSend) {
            drag.lastSentDxAbs = dxAbs;
            drag.lastSentDyAbs = dyAbs;
          }
        } else {
          drag.target.x = e.global.x - drag.offsetX;
          drag.target.y = e.global.y - drag.offsetY;
          emitPresence("drag");
        }
        if (!drag.moved) {
          const dx = e.global.x - drag.startX;
          const dy = e.global.y - drag.startY;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) drag.moved = true;
        }
      }
    };

    app.stage.on("pointermove", onPointerMove);

    const endTransforms = () => {
      const drag = dragStateRef.current;
      drag.dragging = false;
      drag.target = null;
      drag.moved = false;
      drag.groupStart = null;
      drag.lastSentDxAbs = 0;
      drag.lastSentDyAbs = 0;
      t.mode = null;
      t.handle = null;
    };

    const onPointerUp = () => {
      const drag = dragStateRef.current;
      const hadInteraction = drag.moved || transformRef.current.mode !== null;

      // Capture selection state BEFORE endTransforms clears drag.groupStart / t.mode.
      const objectsAtEnd = getSelectedObjects();
      const isGroupAtEnd = isGroupSelected();
      const overlayAtEnd = isGroupAtEnd ? getGroupOverlayBaseline(objectsAtEnd) : null;
      const objectIdsAtEnd = isGroupAtEnd
        ? objectsAtEnd.map((o) => o?._id).filter(Boolean)
        : [];

      endTransforms();
      if (hadInteraction) {
        emitCanvasChange();

        // If a group is still selected, keep the remote group box alive after commit
        // by emitting a group "idle" presence baseline (no delta needed).
        if (isGroupAtEnd && objectIdsAtEnd.length > 1) {
          emitPresence(
            "idle",
            {
              selection: { kind: "multi", objectIds: objectIdsAtEnd },
              overlay: overlayAtEnd,
            },
            { throttle: false }
          );
        } else {
          emitPresence("idle", null, { throttle: false });
        }
      }
    };

    app.stage.on("pointerup", onPointerUp);
    app.stage.on("pointerupoutside", onPointerUp);

    // Clicking the group selection box should start group drag (not only clicking an object)
    const selectionBox = selectionBoxRef?.current;
    const onGroupBoxPointerDown = (e) => {
      // Only active in group selection; `useSelection` sets selectionBox.eventMode="static" for group.
      if (!isGroupSelected()) return;
      const objects = getSelectedObjects();
      if (objects.length < 2) return;

      e.stopPropagation();
      const t = transformRef.current;
      if (t.mode) return;

      const drag = dragStateRef.current;
      drag.groupStart = objects
        .filter(Boolean)
        .map((obj) => ({ id: obj._id, obj, x: obj.x, y: obj.y }));

      drag.dragging = true;
      drag.target = selectionBox;
      drag.offsetX = 0;
      drag.offsetY = 0;
      drag.startX = e.global.x;
      drag.startY = e.global.y;
      drag.moved = false;

      // Send baseline overlay so remotes don't guess initial group box.
      emitPresence(
        "drag",
        {
          selection: { kind: "multi", objectIds: drag.groupStart.map((o) => o.id).filter(Boolean) },
          delta: { kind: "translate", dx: 0, dy: 0 },
          overlay: getGroupOverlayBaseline(objects),
        },
        { throttle: false }
      );
    };
    selectionBox?.on?.("pointerdown", onGroupBoxPointerDown);

    // ticker: keep overlays in sync
    const tickerFn = () => {
      if (selectedSpriteRef.current) {
        updateSelectionBox();
        updateTransformer();
      }
    };
    tickerFnRef.current = tickerFn;
    app.ticker.add(tickerFn);

    return () => {
      app.stage.off("pointerdown", onStagePointerDown);
      app.stage.off("pointermove", onPointerMove);
      app.stage.off("pointerup", onPointerUp);
      app.stage.off("pointerupoutside", onPointerUp);
      selectionBox?.off?.("pointerdown", onGroupBoxPointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      if (tickerFnRef.current) app.ticker.remove(tickerFnRef.current);
    };
  }, [app]);
}

