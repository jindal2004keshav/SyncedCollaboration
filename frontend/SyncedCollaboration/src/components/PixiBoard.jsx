import { useEffect, useRef, useState } from "react";
import { Assets, Sprite, Application, Graphics, Text } from "pixi.js";
import { api } from "../api/axios";
import { useSocket } from "../context/SocketProvider";
import { useAuth } from "../context/AuthProvider";
import "./PixiBoard.css";

export default function PixiBoard({handleCanvasChange, canvas}) {
  const containerRef = useRef(null);
  const appRef = useRef(null);
  const { socket, sendSelectionChange } = useSocket();
  const { auth } = useAuth();

  // Stores the reference to the currently selected sprite
  const selectedSpriteRef = useRef(null);

  // Stores the reference to the selection box
  const selectionBoxRef = useRef(null);

  // Stores the reference to the transformer, resize handles and crop handles
  const transformerRef = useRef(null);
  const handlesRef = useRef({});
  const crophandlesRef = useRef({});

  // Remote presence map: userId -> { box: Graphics, label: Text }
  const remoteSelectionsRef = useRef(new Map());
  const remoteSelectionColorsRef = useRef(new Map()); // userId -> color

  const [selectedIsGraphic, setSelectedIsGraphic] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);

  // When not null, we are broadcasting presence; throttle frequent updates
  const lastPresenceEmitRef = useRef(0);
  const PRESENCE_THROTTLE_MS = 100;

  // Keep current user ID in a ref so handlers always have the latest value
  const currentUserIdRef = useRef(auth?.user?._id);
  useEffect(() => {
    currentUserIdRef.current = auth?.user?._id;
  }, [auth?.user?._id]);

  // IMPORTANT: Pixi event handlers are registered once and may capture stale values.
  // Keep the latest socket + sender in refs so those handlers always use current state.
  const socketRef = useRef(socket);
  const sendSelectionChangeRef = useRef(sendSelectionChange);
  useEffect(() => {
    socketRef.current = socket;
  }, [socket]);
  useEffect(() => {
    sendSelectionChangeRef.current = sendSelectionChange;
  }, [sendSelectionChange]);

  // Helper to assign a stable color per remote user
  const getRemoteUserColor = (userId) => {
    console.log("getRemoteUserColor", userId);
    if (!userId) return 0x34d399;
    const map = remoteSelectionColorsRef.current;
    if (map.has(userId)) return map.get(userId);
    const palette = [0xa855f7, 0x34d399, 0x60a5fa, 0xfbbf24, 0xf87171];
    const color = palette[map.size % palette.length];
    map.set(userId, color);
    return color;
  };

  // always call the latest handleCanvasChange, even from Pixi event handlers
  const handleCanvasChangeRef = useRef(handleCanvasChange);

  useEffect(() => {
    handleCanvasChangeRef.current = handleCanvasChange;
  }, [handleCanvasChange]);

  // Prevent emitting canvas changes when applying remote state from server
  const isApplyingRemoteCanvasRef = useRef(false);

  // --- Handle incoming selectionChange events from other users ---

  useEffect(() => {
    if (!socket) return;

    const handler = (data) => {
      console.log("PixiBoard: handling selection change", data);
      if (!data || !data.userId) return;

      // Ignore our own presence messages (use ref to always get latest user ID)
      const currentUserId = currentUserIdRef.current;
      if (currentUserId && data.userId === currentUserId) {
        return;
      }

      const app = appRef.current;
      if (!app) return;

      const map = remoteSelectionsRef.current;

      // If data has no selection then we distroy the remote presence overlay stored in map for that user
      if (!data.hasSelection) {
        const entry = map.get(data.userId);
        if (entry) {
          entry.box.destroy();
          entry.label.destroy();
          map.delete(data.userId);
        }
        return;
      }

      const color = getRemoteUserColor(data.userId);
      const x = data.x ?? 0;
      const y = data.y ?? 0;
      const rot = data.rotation ?? 0;
      const scaleX = typeof data.scaleX === "number" ? data.scaleX : 1;
      const scaleY = typeof data.scaleY === "number" ? data.scaleY : 1;
      const cropBounds = data.cropBounds || null;
      const baseWidth = typeof data.baseWidth === "number" ? data.baseWidth : null;
      const baseHeight = typeof data.baseHeight === "number" ? data.baseHeight : null;
      
      // Derive box dimensions/offsets from canonical data so it matches transforms exactly
      let w = 0, h = 0, cxOff = 0, cyOff = 0;
      if (cropBounds) {
        w = (cropBounds.right - cropBounds.left) * scaleX;
        h = (cropBounds.bottom - cropBounds.top) * scaleY;
        cxOff = ((cropBounds.left + cropBounds.right) / 2) * scaleX;
        cyOff = ((cropBounds.top + cropBounds.bottom) / 2) * scaleY;
      } else if (baseWidth != null && baseHeight != null) {
        w = baseWidth * scaleX;
        h = baseHeight * scaleY;
        cxOff = 0;
        cyOff = 0;
      } else {
        // Fallback to legacy payload fields if needed
        w = data.width || 0;
        h = data.height || 0;
        cxOff = data.cxOff || 0;
        cyOff = data.cyOff || 0;
      }
      
      // Create or update remote overlay
      let entry = map.get(data.userId);
      // If no entry is found for the user, we create a new one
      if (!entry) {
        const box = new Graphics();
        box.eventMode = "none";
        box.alpha = 2;

        const label = new Text({
          text: data.userId.slice(0, 6),
          style: {
            fill: color,
            fontSize: 12,
          },
        });
        label.eventMode = "none";
        // If supported, anchor bottom-left so "above corner" is natural
        if (label.anchor?.set) label.anchor.set(0, 1);

        app.stage.addChild(box);
        app.stage.addChild(label);
        entry = { box, label, objectId: null, mode: null };
        map.set(data.userId, entry);
      }

      // Track what object this user is selecting so we can clear it
      // if that object is deleted by an authoritative canvas update.
      entry.objectId = data.objectId || null;
      entry.mode = data.mode || null;

      const { box, label } = entry;
      // Keep presence overlays above all other objects by making them the highest z-index
      box.zIndex = 9000;
      label.zIndex = 9001;

      box.clear();
      box.position.set(x, y);
      box.rotation = rot;
      box.rect(cxOff - w / 2, cyOff - h / 2, w, h);
      // Make it thicker & clearly visible
      box.stroke({ width: 3, color, alpha: 1 });
      box.visible = true;

      // Position label above the *screen-space* top-left corner of the rotated box
      label.text = data.userId.slice(0, 6);
      label.style.fill = color;

      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const localCorners = [
        { x: cxOff - w / 2, y: cyOff - h / 2 }, // tl (local)
        { x: cxOff + w / 2, y: cyOff - h / 2 }, // tr
        { x: cxOff + w / 2, y: cyOff + h / 2 }, // br
        { x: cxOff - w / 2, y: cyOff + h / 2 }, // bl
      ];
      const worldCorners = localCorners.map((p) => ({
        x: x + p.x * cos - p.y * sin,
        y: y + p.x * sin + p.y * cos,
      }));
      // "Top-left" in screen coords: smallest y, then smallest x
      const topLeft = worldCorners.reduce((best, p) => {
        if (!best) return p;
        if (p.y < best.y - 0.0001) return p;
        if (Math.abs(p.y - best.y) <= 0.0001 && p.x < best.x) return p;
        return best;
      }, null);

      const LABEL_PAD_X = 0;
      const LABEL_PAD_Y = 6;
      label.position.set(topLeft.x + LABEL_PAD_X, topLeft.y - LABEL_PAD_Y);
      label.visible = true;

      // Also move the actual sprite/graphic so remote users see the live motion
      if (data.objectId) {
        let target = null;
        for (const child of app.stage.children) {
          if (
            (child instanceof Sprite || child instanceof Graphics) &&
            child._id === data.objectId
          ) {
            target = child;
            break;
          }
        }
        if (target) {
          if (typeof x === "number") target.x = x;
          if (typeof y === "number") target.y = y;
          if (typeof data.rotation === "number") target.rotation = data.rotation;
          if (typeof data.scaleX === "number" && typeof data.scaleY === "number") {
            target.scale.set(data.scaleX, data.scaleY);
          }

          if (data.cropBounds) {
            target.__cropBounds = data.cropBounds;
            applyCrop(target, data.cropBounds);
          } else if (target.__cropMask || target.__cropBounds) {
            // Clear crop if the sender has no crop bounds
            if (target.__cropMask) {
              target.__cropMask.destroy();
              target.__cropMask = null;
            }
            if (target.mask) target.mask = null;
            target.__cropBounds = null;
          }

          // Keep crop mask transform in sync while the object is moved/rotated/scaled by presence
          if (target.__cropMask) {
            target.__cropMask.position.set(target.x, target.y);
            target.__cropMask.rotation = target.rotation;
            target.__cropMask.scale.set(target.scale?.x || 1, target.scale?.y || 1);
          }
        }
      }
    };

    socket.on("selectionChange", handler);

    return () => {
      socket.off("selectionChange", handler);
      // Clean up all remote overlays on unmount / socket change
      const app = appRef.current;
      if (app) {
        remoteSelectionsRef.current.forEach(({ box, label }) => {
          box.destroy();
          label.destroy();
        });
      }
      remoteSelectionsRef.current.clear();
      remoteSelectionColorsRef.current.clear();
    };
  }, [socket, auth?.user?._id]);

  // --- Presence helpers (broadcast our current selection/transform) ---
  const buildSelectionPayload = (mode = "idle") => {
    const sprite = selectedSpriteRef.current;
    const currentUserId = currentUserIdRef.current;
    if (!sprite || !currentUserId) {
      return {
        userId: currentUserId || null,
        hasSelection: false,
      };
    }

    // Reuse sizing logic similar to updateTransformer
    const scaleX = sprite.scale?.x || 1;
    const scaleY = sprite.scale?.y || 1;
    const cropBounds = sprite.__cropBounds || null;
    const baseWidth =
      sprite.__baseWidth ?? sprite.texture?.width ?? sprite.width / (scaleX || 1) ?? null;
    const baseHeight =
      sprite.__baseHeight ?? sprite.texture?.height ?? sprite.height / (scaleY || 1) ?? null;

    let w, h, cxOff, cyOff;
    if (cropBounds) {
      w = (cropBounds.right - cropBounds.left) * scaleX;
      h = (cropBounds.bottom - cropBounds.top) * scaleY;
      cxOff = ((cropBounds.left + cropBounds.right) / 2) * scaleX;
      cyOff = ((cropBounds.top + cropBounds.bottom) / 2) * scaleY;
    } else {
      // Prefer base size * scale to avoid any masked-bounds quirks
      w = (baseWidth ?? sprite.width) * scaleX;
      h = (baseHeight ?? sprite.height) * scaleY;
      cxOff = 0;
      cyOff = 0;
    }

    return {
      userId: currentUserId,
      hasSelection: true,
      objectId: sprite._id,
      x: sprite.x,
      y: sprite.y,
      rotation: sprite.rotation,
      scaleX,
      scaleY,
      cropBounds,
      baseWidth,
      baseHeight,
      width: w,
      height: h,
      cxOff,
      cyOff,
      mode,
      isGraphic: sprite instanceof Graphics,
    };
  };

  const sendSelectionPresence = (mode = "idle", { throttle = true } = {}) => {
    const currentUserId = currentUserIdRef.current;
    const s = socketRef.current;
    const send = sendSelectionChangeRef.current;
    if (!s || !send || !currentUserId) return;

    const now = performance.now();
    if (throttle && now - lastPresenceEmitRef.current < PRESENCE_THROTTLE_MS) {
      return;
    }
    lastPresenceEmitRef.current = now;

    const payload = buildSelectionPayload(mode);
    // If no selection, send clear
    if (!payload.hasSelection) {
      send({ userId: currentUserId, hasSelection: false });
      return;
    }
    send(payload);
  };

  const clearOwnSelectionPresence = () => {
    const currentUserId = currentUserIdRef.current;
    const s = socketRef.current;
    const send = sendSelectionChangeRef.current;
    console.log("PixiBoard: clearing own selection presence", currentUserId, { hasSocket: !!s });
    if (!s || !send || !currentUserId) return;
    send({ userId: currentUserId, hasSelection: false });
  };

  // Helpers for transform math across Sprite + Graphics
  const getBaseSize = (obj) => {
    // For Graphics we set __baseWidth/__baseHeight when creating the shape.
    if (obj?.__baseWidth && obj?.__baseHeight) {
      return { w: obj.__baseWidth, h: obj.__baseHeight };
    }

    // For Sprite: use underlying texture size if available.
    if (obj?.texture?.width && obj?.texture?.height) {
      return { w: obj.texture.width, h: obj.texture.height };
    }

    // Fallback: infer unscaled size from current size / scale.
    const sx = obj?.scale?.x || 1;
    const sy = obj?.scale?.y || 1;
    return {
      w: sx ? obj.width / sx : obj.width,
      h: sy ? obj.height / sy : obj.height,
    };
  };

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
    mode: null, // null | "resize" | "rotate"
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

      const uploadRes = await api.post(
        "/api/v1/windows/upload-image",
        formData,
        { headers: { "Content-Type": "multipart/form-data" } }
      );

      if (uploadRes.data.success) {
        setImageUrl(uploadRes.data.data.imageUrl);
      }
    } catch (err) {
      console.error("Upload error:", err);
    } finally {
      e.target.value = "";
    }
  };

  // Selection outline update
  const updateSelectionBox = () => {
    const sprite = selectedSpriteRef.current;
    const selection = selectionBoxRef.current;
    if (!sprite || !selection) return;

    selection.clear();

    // Use crop bounds if available, otherwise use full sprite bounds
    let w, h, cxOff, cyOff;
    if (sprite.__cropBounds) {
      const crop = sprite.__cropBounds;
      const sx = sprite.scale?.x || 1;
      const sy = sprite.scale?.y || 1;
      w = (crop.right - crop.left) * sx;
      h = (crop.bottom - crop.top) * sy;

      // IMPORTANT: crop can be asymmetric, so the cropped rect center can shift
      // relative to the sprite's origin (which is centered due to anchor 0.5).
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

    // Draw rect centered at the CROP center, not always at (0,0)
    selection.rect(cxOff - w / 2, cyOff - h / 2, w, h);
    selection.stroke({ width: 2, color: 0x22c55e, alpha: 1 });
    selection.visible = true;
  };

  const clearSelection = () => {
    selectedSpriteRef.current = null;
    setSelectedId(null);
    setSelectedIsGraphic(false);

    if (selectionBoxRef.current) selectionBoxRef.current.visible = false;

    const transformer = transformerRef.current;
    if (transformer) transformer.visible = false;

    const handles = handlesRef.current;
    Object.values(handles).forEach((h) => (h.visible = false));

    const cropHandles = crophandlesRef.current;
    if (cropHandles) Object.values(cropHandles).forEach((h) => (h.visible = false));

    // Broadcast that we no longer have a selection
    clearOwnSelectionPresence();
  };

  const selectSprite = (sprite) => {
    selectedSpriteRef.current = sprite;
    setSelectedId(sprite._id);
    setSelectedIsGraphic(sprite instanceof Graphics);
    updateSelectionBox();
    // Broadcast initial selection (no throttle so first one is immediate)
    sendSelectionPresence("select", { throttle: false });
  };

  const deleteSelected = () => {
    const sprite = selectedSpriteRef.current;
    if (!sprite) return;

    // Clean up crop mask if exists
    if (sprite.__cropMask) {
      sprite.__cropMask.destroy();
      sprite.__cropMask = null;
    }
    if (sprite.mask === sprite.__cropMask) {
      sprite.mask = null;
    }

    sprite.destroy();
    clearSelection();
    emitCanvasChange();
  };

  // Apply crop mask to sprite or graphic
  const applyCrop = (obj, cropBounds) => {
    if (!obj || !cropBounds) return;

    const app = appRef.current;
    if (!app) return;

    // Remove existing mask if any
    if (obj.__cropMask) {
      obj.__cropMask.destroy();
      obj.__cropMask = null;
    }
    if (obj.mask === obj.__cropMask) {
      obj.mask = null;
    }

    const cropWidth = cropBounds.right - cropBounds.left;
    const cropHeight = cropBounds.bottom - cropBounds.top;

    // Create a mask rectangle in local space (unscaled)
    // Masks work in the object's coordinate space, so they scale automatically
    const mask = new Graphics();
    // Mark so we can ignore it in serialization and cleanup
    mask.__isCropMask = true;
    // Never intercept pointer events / hit-testing
    mask.eventMode = "none";
    // Render invisibly (still usable as a mask)
    mask.alpha = 0;
    // Keep behind everything else
    mask.zIndex = -10000;
    mask.rect(cropBounds.left, cropBounds.top, cropWidth, cropHeight);
    mask.fill(0xffffff);
    
    // Position mask at object's world position
    mask.position.set(obj.x, obj.y);
    mask.rotation = obj.rotation;
    // Scale mask to match object's scale (masks need to be scaled explicitly)
    mask.scale.set(obj.scale?.x || 1, obj.scale?.y || 1);
    
    // Add mask to stage (needs to be in the display tree)
    app.stage.addChild(mask);
    
    // Apply mask to object
    obj.mask = mask;
    obj.__cropMask = mask;
    
    // Store crop bounds for later use
    obj.__cropBounds = cropBounds;
  };

  // Transformer (rectangle + handles)
  const updateTransformer = () => {
    const sprite = selectedSpriteRef.current;
    const transformer = transformerRef.current;
    const handles = handlesRef.current;
    const cropHandles = crophandlesRef.current;

    if (!sprite || !transformer) {
      if (transformer) transformer.visible = false;
      Object.values(handles).forEach((h) => (h.visible = false));
      if (cropHandles) Object.values(cropHandles).forEach((h) => (h.visible = false));
      return;
    }

    transformer.clear();

    // Get base size for calculations
    const base = getBaseSize(sprite);
    const scaleX = sprite.scale?.x || 1;
    const scaleY = sprite.scale?.y || 1;

    // Use crop bounds if available, otherwise use full sprite bounds
    let cropBounds;
    let w, h, cxOff, cyOff;
    if (sprite.__cropBounds) {
      cropBounds = sprite.__cropBounds;
      // Visual dimensions (scaled)
      w = (cropBounds.right - cropBounds.left) * scaleX;
      h = (cropBounds.bottom - cropBounds.top) * scaleY;
      // Cropped rect center offset (scaled)
      cxOff = ((cropBounds.left + cropBounds.right) / 2) * scaleX;
      cyOff = ((cropBounds.top + cropBounds.bottom) / 2) * scaleY;
    } else {
      w = sprite.width;
      h = sprite.height;
      cxOff = 0;
      cyOff = 0;
      // Create default crop bounds for positioning
      cropBounds = {
        left: -base.w / 2,
        right: base.w / 2,
        top: -base.h / 2,
        bottom: base.h / 2,
      };
    }

    transformer.position.set(sprite.x, sprite.y);
    transformer.rotation = sprite.rotation;

    // Rectangle centered at the crop center (can be shifted)
    transformer.rect(cxOff - w / 2, cyOff - h / 2, w, h);
    transformer.stroke({ width: 2, color: 0x22c55e });

    transformer.visible = true;

    // Handle positions: compute corners in sprite's local space (center is at 0,0 due to anchor 0.5)
    // Then transform to world coordinates accounting for rotation
    const cos = Math.cos(sprite.rotation);
    const sin = Math.sin(sprite.rotation);
    const cx = sprite.x;
    const cy = sprite.y;

    // Local corner positions relative to sprite origin (using crop center offset)
    const localCorners = {
      tl: { x: cxOff - w / 2, y: cyOff - h / 2 },
      tr: { x: cxOff + w / 2, y: cyOff - h / 2 },
      bl: { x: cxOff - w / 2, y: cyOff + h / 2 },
      br: { x: cxOff + w / 2, y: cyOff + h / 2 },
      rot: { x: cxOff, y: cyOff - h / 2 - 30 },
    };

    // Crop handle positions: use actual crop bounds positions (scaled to match sprite scale)
    // These are at the actual edges of the crop area
    const cropMidX = (cropBounds.left + cropBounds.right) * scaleX / 2;
    const cropMidY = (cropBounds.top + cropBounds.bottom) * scaleY / 2;
    const localCropHandles = {
      l: { x: cropBounds.left * scaleX, y: cropMidY },
      r: { x: cropBounds.right * scaleX, y: cropMidY },
      t: { x: cropMidX, y: cropBounds.top * scaleY },
      b: { x: cropMidX, y: cropBounds.bottom * scaleY },
    };

    // Transform local coordinates to world coordinates using rotation matrix
    const transformPoint = (local) => {
      return {
        x: cx + local.x * cos - local.y * sin,
        y: cy + local.x * sin + local.y * cos,
      };
    };

    // Set handle positions in world space
    const tlWorld = transformPoint(localCorners.tl);
    const trWorld = transformPoint(localCorners.tr);
    const blWorld = transformPoint(localCorners.bl);
    const brWorld = transformPoint(localCorners.br);
    const rotWorld = transformPoint(localCorners.rot);

    handles.tl.position.set(tlWorld.x, tlWorld.y);
    handles.tr.position.set(trWorld.x, trWorld.y);
    handles.bl.position.set(blWorld.x, blWorld.y);
    handles.br.position.set(brWorld.x, brWorld.y);
    handles.rot.position.set(rotWorld.x, rotWorld.y);

    Object.values(handles).forEach((h) => (h.visible = true));

    // Set crop handle positions in world space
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

    // Update crop mask position, rotation, and scale if it exists
    if (sprite.__cropMask) {
      sprite.__cropMask.position.set(sprite.x, sprite.y);
      sprite.__cropMask.rotation = sprite.rotation;
      sprite.__cropMask.scale.set(sprite.scale?.x || 1, sprite.scale?.y || 1);
    }
  };

  // INIT PIXI ONCE
  useEffect(() => {
    let destroyed = false;

    const init = async () => {
      const app = new Application();
      await app.init({
        background: "#111827",
        resizeTo: containerRef.current,
        antialias: true,
      });

      if (destroyed) return;

      appRef.current = app;
      containerRef.current.appendChild(app.canvas);

      // stage events
      app.stage.eventMode = "static";
      app.stage.hitArea = app.screen;
      // Allow zIndex ordering so presence labels stay on top
      app.stage.sortableChildren = true;

      // selection box
      const selectionBox = new Graphics();
      selectionBox.visible = false;
      selectionBoxRef.current = selectionBox;
      app.stage.addChild(selectionBox);

      // transformer rectangle
      const transformer = new Graphics();
      transformer.visible = false;
      transformerRef.current = transformer;
      app.stage.addChild(transformer);

      // handles
      const handles = {};
      const createHandle = (cursor) => {
        const g = new Graphics();
        g.circle(0, 0, 7);
        g.fill(0xffffff);
        g.stroke({ width: 2, color: 0x22c55e });
        g.eventMode = "static";
        g.cursor = cursor;
        g.visible = false;
        app.stage.addChild(g);
        return g;
      };

      handles.tl = createHandle("nwse-resize");
      handles.tr = createHandle("nesw-resize");
      handles.bl = createHandle("nesw-resize");
      handles.br = createHandle("nwse-resize");
      handles.rot = createHandle("grab");
      handlesRef.current = handles;

      const cropHandles = {};
      const createCropHandle = (cursor) => {
        const g = new Graphics();
        // Draw a square crop handle (different from circular resize handles)
        g.rect(-6, -6, 12, 12);
        g.fill(0xffffff);
        g.stroke({ width: 2, color: 0x22c55e }); 
        g.eventMode = "static";
        g.cursor = cursor;
        g.visible = false;
        app.stage.addChild(g);
        return g;
      };
      cropHandles.l = createCropHandle("ew-resize");
      cropHandles.r = createCropHandle("ew-resize");
      cropHandles.t = createCropHandle("ns-resize");
      cropHandles.b = createCropHandle("ns-resize");
      crophandlesRef.current = cropHandles;

      const t = transformRef.current;

      // clicking empty stage => deselect
      app.stage.on("pointerdown", () => {
        clearSelection();
      });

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

        // IMPORTANT: when cropped, sprite.width/height can shift (mask/localBounds),
        // which causes jitter. Use cropBounds in *local space* as the source of truth.
        const base = getBaseSize(sprite);
        const crop = sprite.__cropBounds || {
          left: -base.w / 2,
          right: base.w / 2,
          top: -base.h / 2,
          bottom: base.h / 2,
        };

        // Local corner positions for the CURRENT cropped rect (unscaled local space)
        const corners = {
          tl: { x: crop.left, y: crop.top },
          tr: { x: crop.right, y: crop.top },
          bl: { x: crop.left, y: crop.bottom },
          br: { x: crop.right, y: crop.bottom },
        };

        // Opposite corners map
        const oppositeCorners = {
          tl: "br",
          tr: "bl",
          bl: "tr",
          br: "tl",
        };

        const draggedLocal = corners[handleKey];
        const fixedLocal = corners[oppositeCorners[handleKey]];

        // World positions based on current transform
        const draggedWorld = sprite.toGlobal(draggedLocal);
        const fixedWorld = sprite.toGlobal(fixedLocal);

        t.mode = "resize";
        t.handle = handleKey;
        t.start = {
          spriteX: sprite.x,
          spriteY: sprite.y,
          spriteRotation: sprite.rotation,
          scaleX: sprite.scale.x,
          scaleY: sprite.scale.y,
          baseWidth: base.w,
          baseHeight: base.h,
          draggedWorldStart: draggedWorld,
          fixedWorld: fixedWorld,
          fixedLocal: { ...fixedLocal },
          cropBounds: { ...crop },
        };
      };

      handles.tl.on("pointerdown", (e) => startResize("tl", e));
      handles.tr.on("pointerdown", (e) => startResize("tr", e));
      handles.bl.on("pointerdown", (e) => startResize("bl", e));
      handles.br.on("pointerdown", (e) => startResize("br", e));

      const startRotate = (e) => {
        e.stopPropagation();
        const sprite = selectedSpriteRef.current;
        if (!sprite) return;

        // Rotate around the true visual center:
        // - if cropped, use the crop center in local space
        // - otherwise use (0,0) which is center for our Sprites (anchor 0.5) and Graphics (drawn centered)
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
        const startAngle = Math.atan2(
          e.global.y - fixedWorld.y,
          e.global.x - fixedWorld.x
        );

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

        // Get current crop bounds (or full bounds if not cropped yet)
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
          spriteX: sprite.x,
          spriteY: sprite.y,
          spriteRotation: sprite.rotation,
          baseWidth: base.w,
          baseHeight: base.h,
          cropBounds: { ...currentCrop },
        };
      };

      handles.rot.on("pointerdown", startRotate);
      crophandlesRef.current.l.on("pointerdown", (e) => startCrop("l", e));
      crophandlesRef.current.r.on("pointerdown", (e) => startCrop("r", e));
      crophandlesRef.current.t.on("pointerdown", (e) => startCrop("t", e));
      crophandlesRef.current.b.on("pointerdown", (e) => startCrop("b", e));

      // ---------- GLOBAL MOVE / UP ----------
      app.stage.on("pointermove", (e) => {
        const sprite = selectedSpriteRef.current;

        // rotate
        if (t.mode === "rotate" && sprite) {
          const fw = t.start.fixedWorld;
          const fl = t.start.fixedLocal;
          const angle = Math.atan2(e.global.y - fw.y, e.global.x - fw.x);
          const newRot = t.start.rotation + (angle - t.start.startAngle);

          // Keep the rotation pivot pinned at fixedWorld (so it rotates around center)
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
          // We only emit on pointerup to keep network traffic low,
          // so no canvas emit here, but we DO broadcast presence.
          sendSelectionPresence("rotate");
          return;
        }

        // resize: keep opposite corner fixed
        if (t.mode === "resize" && sprite) {
          const start = t.start;
          const fixedWorld = start.fixedWorld;
          
          // Current cursor position is where the dragged corner should be
          const newDraggedWorld = { x: e.global.x, y: e.global.y };

          // Calculate the diagonal distance from fixed to dragged corner (new)
          const worldDx = newDraggedWorld.x - fixedWorld.x;
          const worldDy = newDraggedWorld.y - fixedWorld.y;
          const newWorldDistance = Math.sqrt(worldDx * worldDx + worldDy * worldDy);

          // Calculate original diagonal distance from fixed to dragged corner (at start)
          const originalDx = start.draggedWorldStart.x - fixedWorld.x;
          const originalDy = start.draggedWorldStart.y - fixedWorld.y;
          const originalWorldDistance = Math.sqrt(originalDx * originalDx + originalDy * originalDy);

          // Calculate scale factor based on distance ratio
          const scaleFactor = originalWorldDistance > 0 ? newWorldDistance / originalWorldDistance : 1;

          // Apply scale proportionally (uniform scaling keeps it smooth)
          const newScale = Math.max(0.05, start.scaleX * scaleFactor);

          // Compute new sprite position so the fixed LOCAL corner stays at fixedWorld.
          // world = pos + rotate( local * scale )
          const cos = Math.cos(start.spriteRotation);
          const sin = Math.sin(start.spriteRotation);

          const scaledFixedLocalX = start.fixedLocal.x * newScale;
          const scaledFixedLocalY = start.fixedLocal.y * newScale;

          const rotatedX = scaledFixedLocalX * cos - scaledFixedLocalY * sin;
          const rotatedY = scaledFixedLocalX * sin + scaledFixedLocalY * cos;

          // Position that keeps fixed corner pinned:
          const newX = fixedWorld.x - rotatedX;
          const newY = fixedWorld.y - rotatedY;

          sprite.scale.set(newScale, newScale);
          sprite.x = newX;
          sprite.y = newY;
          // Live presence for resize
          sendSelectionPresence("resize");
          return;
        }

        // crop
        if (t.mode === "crop" && sprite) {
          const start = t.start;
          
          // Get current sprite scale
          const currentScaleX = sprite.scale?.x || 1;
          const currentScaleY = sprite.scale?.y || 1;
          
          // Convert mouse movement to local sprite space
          const cos = Math.cos(-start.spriteRotation);
          const sin = Math.sin(-start.spriteRotation);
          
          // Mouse delta in world space
          const worldDx = e.global.x - start.mouse.x;
          const worldDy = e.global.y - start.mouse.y;
          
          // Rotate to local space
          const rotatedDx = worldDx * cos - worldDy * sin;
          const rotatedDy = worldDx * sin + worldDy * cos;
          
          // Divide by scale to get movement in unscaled local space
          // (crop bounds are stored in unscaled local space)
          const localDx = rotatedDx / currentScaleX;
          const localDy = rotatedDy / currentScaleY;
          
          // Get current crop bounds
          const crop = { ...start.cropBounds };
          
          // Update crop bounds based on which handle is being dragged
          const minSize = 20; // Minimum crop size (in unscaled local space)
          
          if (t.handle === "l") {
            // Left handle: move left edge only
            const newLeft = crop.left + localDx;
            if (newLeft < crop.right - minSize) {
              crop.left = Math.max(-start.baseWidth / 2, newLeft);
            }
          } else if (t.handle === "r") {
            // Right handle: move right edge only
            const newRight = crop.right + localDx;
            if (newRight > crop.left + minSize) {
              crop.right = Math.min(start.baseWidth / 2, newRight);
            }
          } else if (t.handle === "t") {
            // Top handle: move top edge only
            const newTop = crop.top + localDy;
            if (newTop < crop.bottom - minSize) {
              crop.top = Math.max(-start.baseHeight / 2, newTop);
            }
          } else if (t.handle === "b") {
            // Bottom handle: move bottom edge only
            const newBottom = crop.bottom + localDy;
            if (newBottom > crop.top + minSize) {
              crop.bottom = Math.min(start.baseHeight / 2, newBottom);
            }
          }
          
          // Store crop bounds
          sprite.__cropBounds = crop;
          
          // Apply crop using mask
          applyCrop(sprite, crop);
          // Live presence for crop
          sendSelectionPresence("crop");
          return;
        }

        // drag move
        const drag = dragStateRef.current;
        if (drag.dragging && drag.target) {
          drag.target.x = e.global.x - drag.offsetX;
          drag.target.y = e.global.y - drag.offsetY;
        // mark as real drag only after some movement to avoid treating clicks as drags
        if (!drag.moved) {
          const dx = e.global.x - drag.startX;
          const dy = e.global.y - drag.startY;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
            drag.moved = true;
          }
        }
          // Live presence for drag
          sendSelectionPresence("drag");
        }
      });

      const endTransforms = () => {
        const drag = dragStateRef.current;
        drag.dragging = false;
        drag.target = null;
        drag.moved = false;

        t.mode = null;
        t.handle = null;
      };

      app.stage.on("pointerup", () => {
        const drag = dragStateRef.current;
        const hadInteraction =
          drag.moved || transformRef.current.mode !== null;
        endTransforms();
        if (hadInteraction) {
          emitCanvasChange();
          // Final presence update at end of interaction
          sendSelectionPresence("idle", { throttle: false });
        }
      });
      app.stage.on("pointerupoutside", () => {
        const drag = dragStateRef.current;
        const hadInteraction =
          drag.moved || transformRef.current.mode !== null;
        endTransforms();
        if (hadInteraction) {
          emitCanvasChange();
          sendSelectionPresence("idle", { throttle: false });
        }
      });

      // ticker updates outlines
      app.ticker.add(() => {
        if (selectedSpriteRef.current) {
          updateSelectionBox();
          updateTransformer();
        }
      });

      return () => {
        window.removeEventListener("keydown", handleKeyDown);
      };
    };

    let cleanupFn;

    init().then((cleanup) => (cleanupFn = cleanup));

    return () => {
      destroyed = true;
      if (cleanupFn) cleanupFn();
      if (appRef.current) {
        appRef.current.destroy(true, { children: true });
        appRef.current = null;
      }
    };
  }, []);

  const addGraphic = (type) => {
    const app = appRef.current;
    if (!app) return;

    const g = new Graphics();
    g.eventMode = "static";
    g.cursor = "pointer";

    // Draw centered shapes so (0,0) is the center (like Sprite with anchor 0.5)
    const size = 160;
    g.clear();

    if (type === "rect") {
      g.rect(-size / 2, -size / 2, size, size);
      g.fill(0x60a5fa);
      g.__baseWidth = size;
      g.__baseHeight = size;
      g.__shapeType = "rect";
    } else if (type === "circle") {
      g.circle(0, 0, size / 2);
      g.fill(0xfbbf24);
      g.__baseWidth = size;
      g.__baseHeight = size;
      g.__shapeType = "circle";
    } else if (type === "triangle") {
      const half = size / 2;
      g.poly([
        0, -half,
        half, half,
        -half, half,
      ]);
      g.fill(0x34d399);
      g.__baseWidth = size;
      g.__baseHeight = size;
      g.__shapeType = "triangle";
    } else {
      return;
    }

    // No stroke (border) for graphics
    g.__strokeWidth = 0;
    g.__strokeColor = 0x000000;

    g._id = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
    g.x = app.screen.width / 2;
    g.y = app.screen.height / 2;
    g.scale.set(1);
    g.rotation = 0;

    g.on("pointerdown", (e) => {
      e.stopPropagation();
      selectSprite(g);

      // start drag only if we are NOT resizing/rotating
      const t = transformRef.current;
      if (t.mode) return;

      const drag = dragStateRef.current;
      drag.dragging = true;
      drag.target = g;
      drag.offsetX = e.global.x - g.x;
      drag.offsetY = e.global.y - g.y;
        drag.startX = e.global.x;
        drag.startY = e.global.y;
        drag.moved = false;
    });

    app.stage.addChild(g);

    // ensure overlays remain top-most
    if (selectionBoxRef.current) app.stage.addChild(selectionBoxRef.current);
    if (transformerRef.current) app.stage.addChild(transformerRef.current);
    Object.values(handlesRef.current).forEach((h) => app.stage.addChild(h));
    if (crophandlesRef.current) Object.values(crophandlesRef.current).forEach((h) => app.stage.addChild(h));

    selectSprite(g);
    emitCanvasChange();
  };

  const recolorSelectedGraphic = (fillColor) => {
    const obj = selectedSpriteRef.current;
    if (!obj) return;
    if (!(obj instanceof Graphics)) return;

    const type = obj.__shapeType;
    const w = obj.__baseWidth || 160;
    const h = obj.__baseHeight || 160;
    const size = Math.min(w, h);

    obj.clear();

    if (type === "rect") {
      obj.rect(-size / 2, -size / 2, size, size);
      obj.fill(fillColor);
    } else if (type === "circle") {
      obj.circle(0, 0, size / 2);
      obj.fill(fillColor);
    } else if (type === "triangle") {
      const half = size / 2;
      obj.poly([0, -half, half, half, -half, half]);
      obj.fill(fillColor);
    }

    obj.__fillColor = fillColor;
    emitCanvasChange();
  };

  // ADD SPRITE WHEN imageUrl changes
  useEffect(() => {
    if (!imageUrl) return;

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
      // store base size for resizing math
      sprite.__baseWidth = sprite.texture.width;
      sprite.__baseHeight = sprite.texture.height;
      sprite.__src = imageUrl; // Store source URL for serialization

      sprite.on("pointerdown", (e) => {
        e.stopPropagation();

        selectSprite(sprite);

        // start drag only if we are NOT resizing/rotating
        const t = transformRef.current;
        if (t.mode) return;

        const drag = dragStateRef.current;
        drag.dragging = true;
        drag.target = sprite;
        drag.offsetX = e.global.x - sprite.x;
        drag.offsetY = e.global.y - sprite.y;
        drag.startX = e.global.x;
        drag.startY = e.global.y;
        drag.moved = false;
      });

      app.stage.addChild(sprite);

      // ensure overlays remain top-most
      if (selectionBoxRef.current) app.stage.addChild(selectionBoxRef.current);
      if (transformerRef.current) app.stage.addChild(transformerRef.current);
      Object.values(handlesRef.current).forEach((h) => app.stage.addChild(h));

      selectSprite(sprite);
      emitCanvasChange();
    };

    add();
  }, [imageUrl]);

  const getCanvasState = () => {
    const app = appRef.current;
    if (!app) return { objects: [] };

    const selection = selectionBoxRef.current;
    const transformer = transformerRef.current;
    const handles = handlesRef.current;
    const cropHandles = crophandlesRef.current;

    const ignore = new Set();
    if (selection) ignore.add(selection);
    if (transformer) ignore.add(transformer);
    Object.values(handles || {}).forEach((h) => ignore.add(h));
    Object.values(cropHandles || {}).forEach((h) => ignore.add(h));

    const objects = [];

    for (const child of app.stage.children) {
      if (ignore.has(child)) continue;

      // Skip crop mask objects added to stage (we persist cropBounds instead)
      if (child.__isCropMask) continue;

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
        // unknown display object type
        objects.push({
          ...common,
          type: "unknown",
        });
      }
    }

    return { objects };
  }

  // Helper to emit canvas changes only when not applying remote state
  const emitCanvasChange = () => {
    if (isApplyingRemoteCanvasRef.current){
      console.log("PixiBoard: not emitting canvas change because we are applying remote canvas state");
      return;
    }
    const state = getCanvasState();
    // if (setCanvas) setCanvas(state); // Keep local React state in sync
    handleCanvasChangeRef.current(state);
  };

  // Apply canvas state from server to PixiBoard whenever canvas prop changes
  useEffect(() => {
    const app = appRef.current;
    if (!app) {
      // App not initialized yet, wait for it
      return;
    }

    const destroyDisplayObject = (obj) => {
      if (!obj) return;
      // Clean up crop mask if it exists
      if (obj.__cropMask) {
        obj.__cropMask.destroy();
        obj.__cropMask = null;
      }
      if (obj.mask === obj.__cropMask) {
        obj.mask = null;
      }
      obj.destroy();
    };

    const clearRemotePresenceForObjectId = (deletedId) => {
      if (!deletedId) return;
      const map = remoteSelectionsRef.current;
      if (!map) return;
      for (const [userId, entry] of map.entries()) {
        if (entry?.objectId === deletedId) {
          entry.box?.destroy();
          entry.label?.destroy();
          map.delete(userId);
        }
      }
    };

    const getStageObjectMap = () => {
      const selection = selectionBoxRef.current;
      const transformer = transformerRef.current;
      const handles = handlesRef.current;
      const cropHandles = crophandlesRef.current;

      const ignore = new Set();
      if (selection) ignore.add(selection);
      if (transformer) ignore.add(transformer);
      Object.values(handles || {}).forEach((h) => ignore.add(h));
      Object.values(cropHandles || {}).forEach((h) => ignore.add(h));

      // Also ignore remote presence overlays (they are ephemeral)
      remoteSelectionsRef.current?.forEach(({ box, label }) => {
        if (box) ignore.add(box);
        if (label) ignore.add(label);
      });

      const map = new Map(); // id -> displayObject
      for (const child of app.stage.children) {
        if (ignore.has(child)) continue;
        if (child?.__isCropMask) continue;
        if (child instanceof Sprite || child instanceof Graphics) {
          if (child._id) map.set(child._id, child);
        }
      }
      return map;
    };

    // Handle empty canvas - canvas might be {} or { objects: [] }
    if (!canvas) {
      // Clear all authoritative objects (sprites/graphics) but keep overlays/handles.
      // Presence overlays should be cleared too since there are no objects left.
      const stageMap = getStageObjectMap();
      for (const [id, obj] of stageMap.entries()) {
        destroyDisplayObject(obj);
        clearRemotePresenceForObjectId(id);
      }

      // Clear all remaining remote overlays (if any)
      remoteSelectionsRef.current?.forEach(({ box, label }) => {
        box?.destroy();
        label?.destroy();
      });
      remoteSelectionsRef.current?.clear();
      remoteSelectionColorsRef.current?.clear();

      clearSelection({ broadcastPresence: false });
      return;
    }

    // Normalize canvas - ensure it has objects array
    const canvasObjects = Array.isArray(canvas.objects) ? canvas.objects : [];
    
    // Compare incoming canvas state with current stage state to prevent unnecessary re-applications
    // Only compare if we have objects (skip comparison for empty canvas to allow clearing)
    if (canvasObjects.length > 0) {
      const currentState = getCanvasState();
      const currentObjects = Array.isArray(currentState.objects) ? currentState.objects : [];
      
      // Quick check: if object counts match, compare normalized content
      if (canvasObjects.length === currentObjects.length) {
        // Sort both arrays by ID for consistent comparison
        const normalizeForCompare = (objs) => {
          return objs
            .map(obj => ({
              type: obj.type,
              id: obj.id,
              x: Math.round(obj.x * 100) / 100, // Round to avoid float precision issues
              y: Math.round(obj.y * 100) / 100,
              rotation: Math.round(obj.rotation * 1000) / 1000,
              scaleX: Math.round(obj.scaleX * 100) / 100,
              scaleY: Math.round(obj.scaleY * 100) / 100,
              src: obj.src,
              shapeType: obj.shapeType,
              fillColor: obj.fillColor,
              cropBounds: obj.cropBounds,
            }))
            .sort((a, b) => (a.id || '').localeCompare(b.id || ''));
        };
        
        const incomingNormalized = normalizeForCompare(canvasObjects);
        const currentNormalized = normalizeForCompare(currentObjects);
        
        if (JSON.stringify(incomingNormalized) === JSON.stringify(currentNormalized)) {
          console.log("PixiBoard: canvas state is identical to current state, skipping application");
          return;
        }
      }
    }
    
    console.log("PixiBoard: applying canvas state", { canvas, objectsCount: canvasObjects.length });

    const applyCanvasState = async () => {
      try {
        isApplyingRemoteCanvasRef.current = true;

        const prevSelectedId = selectedSpriteRef.current?._id || null;
        const stageMap = getStageObjectMap(); // existing authoritative objects by id
        const desiredIds = new Set(canvasObjects.map((o) => o?.id).filter(Boolean));
        const changedIds = new Set();

        // Remove objects that no longer exist
        for (const [id, obj] of stageMap.entries()) {
          if (!desiredIds.has(id)) {
            destroyDisplayObject(obj);
            clearRemotePresenceForObjectId(id);
            changedIds.add(id);
          }
        }

        let reselectTarget = null;

        const wirePointerDownForObject = (displayObj) => {
          displayObj.on("pointerdown", (e) => {
            e.stopPropagation();
            selectSprite(displayObj);
            const t = transformRef.current;
            if (t.mode) return;
            const drag = dragStateRef.current;
            drag.dragging = true;
            drag.target = displayObj;
            drag.offsetX = e.global.x - displayObj.x;
            drag.offsetY = e.global.y - displayObj.y;
            drag.startX = e.global.x;
            drag.startY = e.global.y;
            drag.moved = false;
          });
        };

        const applyCropState = (displayObj, cropBounds) => {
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
        };

        const redrawGraphicIfNeeded = (g, shapeType, baseWidth, baseHeight, fillColor) => {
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
        };

        // Upsert desired objects
        for (const obj of canvasObjects) {
          if (!obj) {
            console.warn("PixiBoard: skipping null/undefined object");
            continue;
          }

          const id = obj.id;
          const existing = id ? stageMap.get(id) : null;

          if (obj.type === "sprite" && obj.src) {
            // Create or update sprite
            const needsRecreate =
              !existing ||
              !(existing instanceof Sprite) ||
              (existing instanceof Sprite && existing.__src && existing.__src !== obj.src);

            let sprite = existing;
            if (needsRecreate) {
              if (existing) {
                destroyDisplayObject(existing);
              }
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
                changedIds.add(sprite._id);
              } catch (err) {
                console.error("Error loading sprite texture for canvas diff apply:", err);
                continue;
              }
            }

            // Apply transforms/properties
            const prev = {
              x: sprite.x, y: sprite.y, r: sprite.rotation,
              sx: sprite.scale?.x, sy: sprite.scale?.y,
              crop: sprite.__cropBounds,
            };
            sprite.x = obj.x ?? sprite.x;
            sprite.y = obj.y ?? sprite.y;
            sprite.rotation = obj.rotation ?? sprite.rotation;
            sprite.scale.set(obj.scaleX ?? 1, obj.scaleY ?? 1);
            sprite.__baseWidth = obj.baseWidth || sprite.__baseWidth || sprite.texture?.width;
            sprite.__baseHeight = obj.baseHeight || sprite.__baseHeight || sprite.texture?.height;
            applyCropState(sprite, obj.cropBounds || null);

            const changed =
              prev.x !== sprite.x ||
              prev.y !== sprite.y ||
              prev.r !== sprite.rotation ||
              prev.sx !== sprite.scale?.x ||
              prev.sy !== sprite.scale?.y ||
              JSON.stringify(prev.crop || null) !== JSON.stringify(sprite.__cropBounds || null);
            if (changed) changedIds.add(sprite._id);

            if (prevSelectedId && sprite._id === prevSelectedId) reselectTarget = sprite;
          } else if (obj.type === "graphic" && obj.shapeType) {
            // Create or update graphic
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
              changedIds.add(g._id);
            }

            const prev = {
              x: g.x, y: g.y, r: g.rotation,
              sx: g.scale?.x, sy: g.scale?.y,
              crop: g.__cropBounds,
              shape: g.__shapeType, bw: g.__baseWidth, bh: g.__baseHeight, fc: g.__fillColor,
            };

            const didRedraw = redrawGraphicIfNeeded(g, obj.shapeType, obj.baseWidth, obj.baseHeight, obj.fillColor);
            g.x = obj.x ?? g.x;
            g.y = obj.y ?? g.y;
            g.rotation = obj.rotation ?? g.rotation;
            g.scale.set(obj.scaleX ?? 1, obj.scaleY ?? 1);
            applyCropState(g, obj.cropBounds || null);

            const changed =
              didRedraw ||
              prev.x !== g.x ||
              prev.y !== g.y ||
              prev.r !== g.rotation ||
              prev.sx !== g.scale?.x ||
              prev.sy !== g.scale?.y ||
              JSON.stringify(prev.crop || null) !== JSON.stringify(g.__cropBounds || null);
            if (changed) changedIds.add(g._id);

            if (prevSelectedId && g._id === prevSelectedId) reselectTarget = g;
          }
        }

        // If selected object still exists, keep selection without broadcasting "clear"
        if (reselectTarget) {
          selectSprite(reselectTarget);
          sendSelectionPresence("idle", { throttle: false });
        } else if (prevSelectedId) {
          // Selected object was deleted: clear selection without emitting presence clear here (DB apply)
          clearSelection({ broadcastPresence: false });
        }

        // If any authoritative deletes happened, remove any remote presence selecting deleted objects
        // (Already handled via clearRemotePresenceForObjectId during delete)

        console.log("PixiBoard: diff-applied canvas state", {
          objectsCount: canvasObjects.length,
          changedIdsCount: changedIds.size,
          stageChildren: app.stage.children.length,
        });
      } catch (err) {
        console.error("PixiBoard: error in applyCanvasState:", err);
      } finally {
        isApplyingRemoteCanvasRef.current = false;
      }
    };

    applyCanvasState();
  }, [canvas]);

  return (
    <>
      <div className="pixi-toolbar">
        <input type="file" accept="image/*" onChange={uploadImage} />

        <button onClick={deleteSelected} disabled={!selectedId}>
          Delete Selected
        </button>

        <span className="pixi-toolbar-selected-text">
          Selected: {selectedId ? selectedId.slice(0, 8) : "none"}
        </span>

        <div className="pixi-toolbar-divider" />

        <div className="pixi-shape-buttons">
          <button
            onClick={() => addGraphic("rect")}
            title="Add rectangle"
            className="pixi-shape-button"
          >
            <img src="/rectangle.svg" alt="rectangle" />
          </button>
          <button
            onClick={() => addGraphic("triangle")}
            title="Add triangle"
            className="pixi-shape-button"
          >
            <img src="/triangle.svg" alt="triangle" />
          </button>
          <button
            onClick={() => addGraphic("circle")}
            title="Add circle"
            className="pixi-shape-button"
          >
            <img src="/circle.svg" alt="circle" />
          </button>
        </div>

        <div className="pixi-toolbar-divider" />

        <div className="pixi-color-buttons">
          {[0x60a5fa, 0x34d399, 0xfbbf24, 0xf87171].map((c) => (
            <button
              key={c}
              disabled={!selectedIsGraphic}
              onClick={() => recolorSelectedGraphic(c)}
              title={selectedIsGraphic ? "Set graphic color" : "Select a graphic to enable colors"}
              className={
                "pixi-color-button " +
                (selectedIsGraphic ? "enabled" : "disabled")
              }
              style={{
                background: `#${c.toString(16).padStart(6, "0")}`,
              }}
            />
          ))}
        </div>
      </div>

      <div ref={containerRef} className="pixi-canvas-container" />
    </>
  );
}
