import { useEffect, useRef } from "react";
import { Graphics, Text, Sprite } from "pixi.js";

/**
 * Presence / remote selection overlays + local presence broadcast helpers.
 *
 * This hook is intentionally "Pixi-aware" (draws overlays onto the stage) but
 * does not touch authoritative canvas sync.
 */
export function usePresence({
  socket,
  sendSelectionChange,
  authUserId,
  appRef,
  selectedSpriteRef,
  applyCrop,
  presenceThrottleMs = 100,
}) {
  // Remote presence map: userId -> { box, label, objectId, mode }
  const remoteSelectionsRef = useRef(new Map());
  const remoteSelectionColorsRef = useRef(new Map());

  const currentUserIdRef = useRef(authUserId);
  useEffect(() => {
    currentUserIdRef.current = authUserId;
  }, [authUserId]);

  // Keep latest socket + sender in refs to avoid stale closures
  const socketRef = useRef(socket);
  const sendSelectionChangeRef = useRef(sendSelectionChange);
  const applyCropRef = useRef(applyCrop);
  useEffect(() => {
    socketRef.current = socket;
  }, [socket]);
  useEffect(() => {
    sendSelectionChangeRef.current = sendSelectionChange;
  }, [sendSelectionChange]);
  useEffect(() => {
    applyCropRef.current = applyCrop;
  }, [applyCrop]);

  const lastPresenceEmitRef = useRef(0);

  const getRemoteUserColor = (userId) => {
    if (!userId) return 0x34d399;
    const map = remoteSelectionColorsRef.current;
    if (map.has(userId)) return map.get(userId);
    const palette = [0xa855f7, 0x34d399, 0x60a5fa, 0xfbbf24, 0xf87171];
    const color = palette[map.size % palette.length];
    map.set(userId, color);
    return color;
  };

  // Build presence payload for our current selection
  const buildSelectionPayload = (mode = "idle") => {
    const sprite = selectedSpriteRef.current;
    const currentUserId = currentUserIdRef.current;
    if (!sprite || !currentUserId) {
      return { userId: currentUserId || null, hasSelection: false };
    }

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
    if (throttle && now - lastPresenceEmitRef.current < presenceThrottleMs) return;
    lastPresenceEmitRef.current = now;

    const payload = buildSelectionPayload(mode);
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
    if (!s || !send || !currentUserId) return;
    send({ userId: currentUserId, hasSelection: false });
  };

  // Remote selectionChange handler
  useEffect(() => {
    if (!socket) return;

    const handler = (data) => {
      if (!data || !data.userId) return;

      // Ignore our own presence
      const currentUserId = currentUserIdRef.current;
      if (currentUserId && data.userId === currentUserId) return;

      const app = appRef.current;
      if (!app) return;

      const map = remoteSelectionsRef.current;

      // Clear overlay for this user
      if (!data.hasSelection) {
        const entry = map.get(data.userId);
        if (entry) {
          entry.box?.destroy();
          entry.label?.destroy();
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

      // Derive box dims from canonical data
      let w = 0, h = 0, cxOff = 0, cyOff = 0;
      if (cropBounds) {
        w = (cropBounds.right - cropBounds.left) * scaleX;
        h = (cropBounds.bottom - cropBounds.top) * scaleY;
        cxOff = ((cropBounds.left + cropBounds.right) / 2) * scaleX;
        cyOff = ((cropBounds.top + cropBounds.bottom) / 2) * scaleY;
      } else if (baseWidth != null && baseHeight != null) {
        w = baseWidth * scaleX;
        h = baseHeight * scaleY;
      } else {
        w = data.width || 0;
        h = data.height || 0;
        cxOff = data.cxOff || 0;
        cyOff = data.cyOff || 0;
      }

      // Create/update overlay entry
      let entry = map.get(data.userId);
      if (!entry) {
        const box = new Graphics();
        box.eventMode = "none";
        box.alpha = 2;

        const label = new Text({
          text: data.userId.slice(0, 6),
          style: { fill: color, fontSize: 12 },
        });
        label.eventMode = "none";
        if (label.anchor?.set) label.anchor.set(0, 1);

        app.stage.addChild(box);
        app.stage.addChild(label);
        entry = { box, label, objectId: null, mode: null };
        map.set(data.userId, entry);
      }

      entry.objectId = data.objectId || null;
      entry.mode = data.mode || null;

      const { box, label } = entry;
      box.zIndex = 9000;
      label.zIndex = 9001;

      box.clear();
      box.position.set(x, y);
      box.rotation = rot;
      box.rect(cxOff - w / 2, cyOff - h / 2, w, h);
      box.stroke({ width: 3, color, alpha: 1 });
      box.visible = true;

      // Label above rotated top-left
      label.text = data.userId.slice(0, 6);
      label.style.fill = color;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const localCorners = [
        { x: cxOff - w / 2, y: cyOff - h / 2 },
        { x: cxOff + w / 2, y: cyOff - h / 2 },
        { x: cxOff + w / 2, y: cyOff + h / 2 },
        { x: cxOff - w / 2, y: cyOff + h / 2 },
      ];
      const worldCorners = localCorners.map((p) => ({
        x: x + p.x * cos - p.y * sin,
        y: y + p.x * sin + p.y * cos,
      }));
      const topLeft = worldCorners.reduce((best, p) => {
        if (!best) return p;
        if (p.y < best.y - 0.0001) return p;
        if (Math.abs(p.y - best.y) <= 0.0001 && p.x < best.x) return p;
        return best;
      }, null);
      label.position.set(topLeft.x, topLeft.y - 6);
      label.visible = true;

      // Optionally apply remote live preview to the real object (keeps box and object aligned)
      if (data.objectId) {
        let target = null;
        for (const child of app.stage.children) {
          if ((child instanceof Sprite || child instanceof Graphics) && child._id === data.objectId) {
            target = child;
            break;
          }
        }
        if (target) {
          target.x = x;
          target.y = y;
          if (typeof data.rotation === "number") target.rotation = data.rotation;
          if (typeof data.scaleX === "number" && typeof data.scaleY === "number") {
            target.scale.set(data.scaleX, data.scaleY);
          }

          if (data.cropBounds) {
            target.__cropBounds = data.cropBounds;
            applyCropRef.current?.(target, data.cropBounds);
          } else if (target.__cropMask || target.__cropBounds) {
            if (target.__cropMask) {
              target.__cropMask.destroy();
              target.__cropMask = null;
            }
            if (target.mask) target.mask = null;
            target.__cropBounds = null;
          }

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
      // Clean up overlays
      const app = appRef.current;
      if (app) {
        remoteSelectionsRef.current.forEach(({ box, label }) => {
          box?.destroy();
          label?.destroy();
        });
      }
      remoteSelectionsRef.current.clear();
      remoteSelectionColorsRef.current.clear();
    };
  }, [socket, appRef]);

  return {
    remoteSelectionsRef,
    remoteSelectionColorsRef,
    sendSelectionPresence,
    clearOwnSelectionPresence,
  };
}

