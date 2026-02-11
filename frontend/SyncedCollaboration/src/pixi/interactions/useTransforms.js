import { useEffect, useRef } from "react";

/**
 * Wires up Pixi stage/handle interactions (drag/resize/rotate/crop) and ticker updates.
 * Assumes overlays/handles already exist on stage.
 */
export function useTransforms({
  app,
  selectedSpriteRef,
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
  updateSelectionBox,
  updateTransformer,
}) {
  const tickerFnRef = useRef(null);

  useEffect(() => {
    if (!app) return;

    const t = transformRef.current;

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
        sendSelectionPresence("rotate");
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
        sendSelectionPresence("resize");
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
        sendSelectionPresence("crop");
        return;
      }

      // drag
      const drag = dragStateRef.current;
      if (drag.dragging && drag.target) {
        drag.target.x = e.global.x - drag.offsetX;
        drag.target.y = e.global.y - drag.offsetY;
        if (!drag.moved) {
          const dx = e.global.x - drag.startX;
          const dy = e.global.y - drag.startY;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) drag.moved = true;
        }
        sendSelectionPresence("drag");
      }
    };

    app.stage.on("pointermove", onPointerMove);

    const endTransforms = () => {
      const drag = dragStateRef.current;
      drag.dragging = false;
      drag.target = null;
      drag.moved = false;
      t.mode = null;
      t.handle = null;
    };

    const onPointerUp = () => {
      const drag = dragStateRef.current;
      const hadInteraction = drag.moved || transformRef.current.mode !== null;
      endTransforms();
      if (hadInteraction) {
        emitCanvasChange();
        sendSelectionPresence("idle", { throttle: false });
      }
    };

    app.stage.on("pointerup", onPointerUp);
    app.stage.on("pointerupoutside", onPointerUp);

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
      window.removeEventListener("keydown", handleKeyDown);
      if (tickerFnRef.current) app.ticker.remove(tickerFnRef.current);
    };
  }, [app]);
}

