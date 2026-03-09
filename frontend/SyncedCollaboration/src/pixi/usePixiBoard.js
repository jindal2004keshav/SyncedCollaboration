import { useEffect, useRef, useState } from "react";
import { Assets, Sprite, Graphics } from "pixi.js";
import { api } from "../api/axios";
import { useSocket } from "../context/SocketProvider";
import { useAuth } from "../context/AuthProvider";
import { usePixiApp } from "./usePixiApp";
import { useSelection } from "./selection/useSelection";
import { usePresence } from "../presence/usePresence";
import { useCanvasSync } from "./canvas/useCanvasSync";
import { useTransforms } from "./interactions/useTransforms";

/**
 * Controller hook for PixiBoard. Owns Pixi state, sync, interactions.
 * `components/PixiBoard.jsx` should stay UI-only and call this hook.
 */
export function usePixiBoard({ handleCanvasChange, canvas }) {
  const { socket, sendSelectionChange } = useSocket();
  const { auth } = useAuth();

  const { app, containerRef, appRef, selectionBoxRef, transformerRef, handlesRef, crophandlesRef } =
    usePixiApp();

  const [imageUrl, setImageUrl] = useState(null);

  // always call the latest handleCanvasChange, even from Pixi event handlers
  const handleCanvasChangeRef = useRef(handleCanvasChange);
  useEffect(() => {
    handleCanvasChangeRef.current = handleCanvasChange;
  }, [handleCanvasChange]);

  function getBaseSize(obj) {
    if (obj?.__baseWidth && obj?.__baseHeight) return { w: obj.__baseWidth, h: obj.__baseHeight };
    if (obj?.texture?.width && obj?.texture?.height) return { w: obj.texture.width, h: obj.texture.height };
    const sx = obj?.scale?.x || 1;
    const sy = obj?.scale?.y || 1;
    return { w: sx ? obj.width / sx : obj.width, h: sy ? obj.height / sy : obj.height };
  }

  // Selection hook (owns selectedSpriteRef + selectedId state)
  const sendSelectionPresenceRef = useRef(null);
  const sendGroupSelectionPresenceRef = useRef(null);
  const clearOwnSelectionPresenceRef = useRef(null);
  const selection = useSelection({
    selectionBoxRef,
    transformerRef,
    handlesRef,
    crophandlesRef,
    getBaseSize,
    clearOwnSelectionPresenceRef,
    sendSelectionPresenceRef,
    sendGroupSelectionPresenceRef,
  });

  const selectedSpriteRef = selection.selectedSpriteRef;
  const selectedId = selection.selectedId;
  const selectedIsGraphic = selection.selectedIsGraphic;
  const selectedIdsRef = selection.selectedIdsRef;
  const selectedSpritesRef = selection.selectedSpritesRef;
  const updateSelectionBox = selection.updateSelectionBox;
  const updateTransformer = selection.updateTransformer;
  const clearSelection = selection.clearSelection;
  const selectSprite = selection.selectSprite;
  const toggleSelectSprite = selection.toggleSelectSprite;
  const pruneSelectionForDeletedId = selection.pruneSelectionForDeletedId;
  const replaceSelectedObject = selection.replaceSelectedObject;

  // Crop helper
  const applyCrop = (obj, cropBounds) => {
    if (!obj || !cropBounds) return;
    const app = appRef.current;
    if (!app) return;

    if (obj.__cropMask) {
      obj.__cropMask.destroy();
      obj.__cropMask = null;
    }
    if (obj.mask === obj.__cropMask) obj.mask = null;

    const cropWidth = cropBounds.right - cropBounds.left;
    const cropHeight = cropBounds.bottom - cropBounds.top;

    const mask = new Graphics();
    mask.__isCropMask = true;
    mask.eventMode = "none";
    mask.alpha = 0;
    mask.zIndex = -10000;
    mask.rect(cropBounds.left, cropBounds.top, cropWidth, cropHeight);
    mask.fill(0xffffff);

    mask.position.set(obj.x, obj.y);
    mask.rotation = obj.rotation;
    mask.scale.set(obj.scale?.x || 1, obj.scale?.y || 1);

    app.stage.addChild(mask);
    obj.mask = mask;
    obj.__cropMask = mask;
    obj.__cropBounds = cropBounds;
  };

  // Presence hook (needs selectedSpriteRef)
  const {
    remoteSelectionsRef,
    sendSelectionPresence,
    sendGroupSelectionPresence,
    clearOwnSelectionPresence,
  } = usePresence({
    socket,
    sendSelectionChange,
    authUserId: auth?.user?._id,
    appRef,
    selectedSpriteRef,
    applyCrop: (obj, cropBounds) => applyCrop(obj, cropBounds),
    presenceThrottleMs: 100,
  });

  // Wire presence functions back into selection hook (avoids circular dependency)
  useEffect(() => {
    sendSelectionPresenceRef.current = sendSelectionPresence;
    sendGroupSelectionPresenceRef.current = sendGroupSelectionPresence;
    clearOwnSelectionPresenceRef.current = clearOwnSelectionPresence;
  }, [sendSelectionPresence, sendGroupSelectionPresence, clearOwnSelectionPresence]);

  // global drag state
  const dragStateRef = useRef({
    dragging: false,
    target: null,
    offsetX: 0,
    offsetY: 0,
    startX: 0,
    startY: 0,
    moved: false,
  });

  // transform state
  const transformRef = useRef({
    mode: null,
    handle: null,
    start: {},
  });

  // Upload image and set URL
  const uploadImage = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append("image", file);
      const uploadRes = await api.post("/api/v1/windows/upload-image", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      if (uploadRes.data.success) setImageUrl(uploadRes.data.data.imageUrl);
    } catch (err) {
      console.error("Upload error:", err);
    } finally {
      e.target.value = "";
    }
  };

  const wirePointerDownForObjectRef = useRef(null);
  useEffect(() => {
    const getLocalRect = (obj) => {
      if (obj?.__cropBounds) return obj.__cropBounds;
      const base = getBaseSize(obj);
      return { left: -base.w / 2, right: base.w / 2, top: -base.h / 2, bottom: base.h / 2 };
    };

    const computeGroupOverlayBaseline = (objects) => {
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;

      for (const obj of objects) {
        if (!obj) continue;
        const r = getLocalRect(obj);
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
      return {
        cornersWorld: [
          { x: minX, y: minY },
          { x: maxX, y: minY },
          { x: maxX, y: maxY },
          { x: minX, y: maxY },
        ],
      };
    };

    wirePointerDownForObjectRef.current = (displayObj) => {
      displayObj.on("pointerdown", (e) => {
        e.stopPropagation();

        // Shift+click toggles multi-select membership (no drag start yet).
        const shiftKey =
          e?.shiftKey ?? e?.data?.originalEvent?.shiftKey ?? e?.originalEvent?.shiftKey ?? false;
        if (shiftKey) {
          toggleSelectSprite(displayObj);
          return;
        }

        const t = transformRef.current;
        if (t.mode) return;

        const drag = dragStateRef.current;

        // GROUP DRAG:
        // If multiple objects are selected and you click a member of that set,
        // start a "group drag" by snapshotting all selected objects' start poses.
        const id = displayObj?._id || null;
        const selectedIds = selectedIdsRef?.current;
        const selectedMap = selectedSpritesRef?.current;
        const isGroup = (selectedIds?.size || 0) > 1 || (selectedMap?.size || 0) > 1;
        const isMember = id && (selectedIds?.has?.(id) || selectedMap?.has?.(id));

        if (isGroup && isMember) {
          const objects = selectedMap && selectedMap.size > 0 ? Array.from(selectedMap.values()) : [];
          drag.groupStart = objects
            .filter(Boolean)
            .map((obj) => ({ id: obj._id, obj, x: obj.x, y: obj.y }));

          drag.dragging = true;
          drag.target = displayObj; // keeps existing move loop condition satisfied
          drag.offsetX = 0;
          drag.offsetY = 0;
          drag.startX = e.global.x;
          drag.startY = e.global.y;
          drag.moved = false;

          // Send baseline overlay so remotes don't guess initial group box.
          sendGroupSelectionPresence?.(
            "drag",
            {
              selection: { kind: "multi", objectIds: drag.groupStart.map((o) => o.id).filter(Boolean) },
              delta: { kind: "translate", dx: 0, dy: 0 },
              overlay: computeGroupOverlayBaseline(objects),
            },
            { throttle: false }
          );
          return;
        }

        // Normal click (non-group) = single-select + drag.
        selectSprite(displayObj);
        drag.dragging = true;
        drag.target = displayObj;
        drag.offsetX = e.global.x - displayObj.x;
        drag.offsetY = e.global.y - displayObj.y;
        drag.startX = e.global.x;
        drag.startY = e.global.y;
        drag.moved = false;
      });
    };
  }, [selectSprite, toggleSelectSprite]);

  const { emitCanvasChange } = useCanvasSync({
    app,
    appRef,
    canvas,
    handleCanvasChangeRef,
    selectionBoxRef,
    transformerRef,
    handlesRef,
    crophandlesRef,
    remoteSelectionsRef,
    selectedSpriteRef,
    selectedIdsRef,
    selectSprite,
    clearSelection,
    sendSelectionPresence,
    applyCrop,
    wirePointerDownForObjectRef,
    pruneSelectionForDeletedId,
    replaceSelectedObject,
  });

  // Delete selected graphic
  const deleteSelected = () => {
    const sprite = selectedSpriteRef.current;
    if (!sprite) return;
    if (sprite.__cropMask) {
      sprite.__cropMask.destroy();
      sprite.__cropMask = null;
    }
    if (sprite.mask === sprite.__cropMask) sprite.mask = null;
    sprite.destroy();
    clearSelection();
    emitCanvasChange();
  };

  // Add graphic
  const addGraphic = (type) => {
    const app = appRef.current;
    if (!app) return;

    const g = new Graphics();
    g.eventMode = "static";
    g.cursor = "pointer";

    const size = 160;
    g.clear();
    if (type === "rect") {
      g.rect(-size / 2, -size / 2, size, size);
      g.fill(0x60a5fa);
      g.__shapeType = "rect";
    } else if (type === "circle") {
      g.circle(0, 0, size / 2);
      g.fill(0xfbbf24);
      g.__shapeType = "circle";
    } else if (type === "triangle") {
      const half = size / 2;
      g.poly([0, -half, half, half, -half, half]);
      g.fill(0x34d399);
      g.__shapeType = "triangle";
    } else return;

    g.__baseWidth = size;
    g.__baseHeight = size;
    g.__strokeWidth = 0;
    g.__strokeColor = 0x000000;

    g._id = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
    g.x = app.screen.width / 2;
    g.y = app.screen.height / 2;
    g.scale.set(1);
    g.rotation = 0;

    // standard pointerdown wiring
    wirePointerDownForObjectRef.current?.(g);

    app.stage.addChild(g);
    selectSprite(g);
    emitCanvasChange();
  };

  // Recolor selected graphic
  const recolorSelectedGraphic = (fillColor) => {
    const obj = selectedSpriteRef.current;
    if (!obj) return;
    if (!(obj instanceof Graphics)) return;

    const type = obj.__shapeType;
    const w = obj.__baseWidth || 160;
    const h = obj.__baseHeight || 160;
    const size = Math.min(w, h);

    obj.clear();
    if (type === "rect") obj.rect(-size / 2, -size / 2, size, size);
    else if (type === "circle") obj.circle(0, 0, size / 2);
    else if (type === "triangle") {
      const half = size / 2;
      obj.poly([0, -half, half, half, -half, half]);
    }
    obj.fill(fillColor);
    obj.__fillColor = fillColor;
    emitCanvasChange();
  };

  // ADD SPRITE WHEN imageUrl changes
  useEffect(() => {
    if (!imageUrl) return;
    if (!app) return;

    const add = async () => {
      const app = appRef.current;
      if (!app) return;

      const texture = await Assets.load(imageUrl);
      const sprite = new Sprite(texture);

      sprite._id = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
      sprite.eventMode = "static";
      sprite.cursor = "pointer";
      sprite.anchor.set(0.5);
      sprite.x = app.screen.width / 2;
      sprite.y = app.screen.height / 2;

      const maxW = app.screen.width / 3;
      const scale = maxW / sprite.width;
      sprite.scale.set(scale);
      sprite.__baseWidth = sprite.texture.width;
      sprite.__baseHeight = sprite.texture.height;
      sprite.__src = imageUrl;

      wirePointerDownForObjectRef.current?.(sprite);
      app.stage.addChild(sprite);
      selectSprite(sprite);
      emitCanvasChange();
    };

    add();
  }, [imageUrl, app]);

  // Wire up stage/handle interactions + ticker
  useTransforms({
    app,
    selectionBoxRef,
    selectedSpriteRef,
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
    sendGroupSelectionPresence,
    updateSelectionBox,
    updateTransformer,
  });

  return {
    containerRef,
    selectedId,
    selectedIsGraphic,
    uploadImage,
    deleteSelected,
    addGraphic,
    recolorSelectedGraphic,
  };
}

